import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import { lockEvent } from "../eventos/lock.js";
import { type CheckinOutcome, checkIn } from "./checkin.js";

// F05-C04 contra o Postgres de verdade. Cada cenário repete 20 vezes, cada vez
// com um ingresso novo: passar uma vez não prova nada.

const ROUNDS = 20;
const BURST = 20;
const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id });
}

// Os resultados dos check-ins, exigindo que nenhum tenha terminado em erro.
function fulfilled(
  settled: PromiseSettledResult<CheckinOutcome>[],
): CheckinOutcome[] {
  const errors = settled.filter((result) => result.status === "rejected");
  expect(errors).toEqual([]);
  return settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
}

function tally(outcomes: CheckinOutcome[]) {
  const counts: Partial<Record<CheckinOutcome, number>> = {};
  for (const outcome of outcomes) {
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return counts;
}

describe("concorrência de check-in (F05-C04)", () => {
  it(`${BURST} check-ins simultâneos do mesmo código: exatamente 1 admitted e ${BURST - 1} already_used (${ROUNDS} vezes)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent();
      const ticket = await createTestTicket(db, { eventId: event.id });
      // Caixa e espaços variam entre as chamadas: é o mesmo código.
      const spellings = [
        ticket.code,
        ticket.code.toLowerCase(),
        `  ${ticket.code} `,
      ];

      const settled = await Promise.allSettled(
        Array.from({ length: BURST }, (_, index) =>
          checkIn(db, event.id, spellings[index % spellings.length] ?? ""),
        ),
      );

      expect(tally(fulfilled(settled))).toEqual({
        admitted: 1,
        already_used: BURST - 1,
      });
      const now = await db.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      expect(now.status).toBe("CONFIRMED");
      expect(now.checkedInAt).not.toBeNull();
    }
  }, 120_000);

  it(`rajada sobre vários ingressos do mesmo evento: cada um é liberado uma única vez (${ROUNDS} vezes)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent();
      const tickets = await Promise.all(
        Array.from({ length: 4 }, () =>
          createTestTicket(db, { eventId: event.id }),
        ),
      );
      const pending = await createTestTicket(db, {
        eventId: event.id,
        status: "PENDING",
      });
      const codes = [...tickets, pending].flatMap((ticket) =>
        Array.from({ length: 5 }, () => ticket.code),
      );

      const settled = await Promise.allSettled(
        codes.map((code) => checkIn(db, event.id, code)),
      );

      expect(tally(fulfilled(settled))).toEqual({
        admitted: 4,
        already_used: 16,
        not_confirmed: 5,
      });
      expect(
        await db.ticket.count({
          where: { eventId: event.id, checkedInAt: { not: null } },
        }),
      ).toBe(4);
    }
  }, 120_000);

  it(`check-ins simultâneos ao cancelamento do evento: no máximo uma entrada, e nenhuma depois do cancelamento (${ROUNDS} vezes)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent();
      const ticket = await createTestTicket(db, { eventId: event.id });
      let cancelledAt: Date | null = null;

      // O cancelamento usa a mesma trava do evento (regra 3 de domínio).
      const cancel = async () => {
        await db.$transaction(async (tx) => {
          await lockEvent(tx, event.id);
          await tx.event.update({
            where: { id: event.id },
            data: { status: "CANCELLED" },
          });
          cancelledAt = new Date();
        });
      };
      const calls: Promise<CheckinOutcome>[] = [];
      for (let index = 0; index < BURST; index++) {
        calls.push(checkIn(db, event.id, ticket.code));
      }
      const [settled] = await Promise.all([
        Promise.allSettled(calls),
        cancel(),
      ]);

      const counts = tally(fulfilled(settled));
      const admitted = counts.admitted ?? 0;
      expect(admitted).toBeLessThanOrEqual(1);
      expect(
        admitted + (counts.already_used ?? 0) + (counts.event_cancelled ?? 0),
      ).toBe(BURST);

      const now = await db.ticket.findUniqueOrThrow({
        where: { id: ticket.id },
      });
      expect(now.status).toBe("CONFIRMED");
      // A marca existe se, e só se, uma entrada foi liberada.
      expect(now.checkedInAt !== null).toBe(admitted === 1);
      // Depois do cancelamento, o mesmo código nunca mais libera.
      expect(cancelledAt).not.toBeNull();
      expect(await checkIn(db, event.id, ticket.code)).toBe("event_cancelled");
    }
  }, 120_000);
});
