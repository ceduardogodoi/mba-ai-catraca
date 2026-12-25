import { afterAll, describe, expect, it } from "vitest";
import { toLocalInputValue } from "../../shared/datetime.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { instantGateway, settleGateway } from "../../test/tickets.js";
import { type EventRecord, MESSAGES, updateEvent } from "../eventos/events.js";
import { countOccupiedSeats } from "../eventos/occupancy.js";
import { processDueCharges } from "./gateway.js";
import { type PurchaseResult, purchaseTicket } from "./purchase.js";

// R07 contra o Postgres de verdade. Cada cenário repete 20 vezes, cada vez em
// um evento novo: passar uma vez não prova nada.

const ROUNDS = 20;
const db = createTestDb();
const gateway = instantGateway();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(capacity: number) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, capacity });
}

function buy(eventId: string, cardNumber = "4000000000000001") {
  return purchaseTicket(db, gateway, {
    eventId,
    cardNumber,
    channel: "PARTNER",
    buyerUserId: null,
    buyerEmail: "ana@example.com",
  });
}

function editCapacity(event: EventRecord, capacity: number) {
  return updateEvent(db, event.id, {
    name: event.name,
    venue: event.venue,
    startsAt: toLocalInputValue(event.startsAt),
    capacity: String(capacity),
    price: "50,00",
  });
}

// Os resultados das compras, exigindo que nenhuma tenha terminado em erro.
function fulfilled(
  settled: PromiseSettledResult<PurchaseResult>[],
): PurchaseResult[] {
  const errors = settled.filter((result) => result.status === "rejected");
  expect(errors).toEqual([]);
  return settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
}

function tally(results: PurchaseResult[]) {
  const counts = { ok: 0, sold_out: 0, other: 0 };
  for (const result of results) {
    if (result.ok) {
      counts.ok++;
    } else if (result.reason === "sold_out") {
      counts.sold_out++;
    } else {
      counts.other++;
    }
  }
  return counts;
}

describe("concorrência de compra (R07)", () => {
  it(`rajada de 30 compras em lotação 5: exatamente 5 ingressos e 25 esgotados, sem erro (${ROUNDS} vezes)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent(5);

      const settled = await Promise.allSettled(
        Array.from({ length: 30 }, () => buy(event.id)),
      );

      const results = fulfilled(settled);
      expect(tally(results)).toEqual({ ok: 5, sold_out: 25, other: 0 });
      // No banco: 5 ingressos, todos ocupando vaga, cada um com a cobrança.
      expect(await countOccupiedSeats(db, event.id)).toBe(5);
      const tickets = await db.ticket.findMany({
        where: { eventId: event.id },
        include: { gatewayCharge: true },
      });
      expect(tickets).toHaveLength(5);
      expect(new Set(tickets.map((ticket) => ticket.code)).size).toBe(5);
      for (const ticket of tickets) {
        expect(ticket.status).toBe("PENDING");
        expect(ticket.gatewayCharge).not.toBeNull();
      }
    }
  }, 120_000);

  it(`compras com edições de lotação simultâneas: ocupadas nunca passam da lotação final (${ROUNDS} vezes)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent(10);
      // Reduções e aumentos misturados às compras.
      const capacities = [3, 3, 8, 3, 6, 3, 12, 3, 4, 3];

      const [purchases, edits] = await Promise.all([
        Promise.allSettled(Array.from({ length: 30 }, () => buy(event.id))),
        Promise.allSettled(
          capacities.map((capacity) => editCapacity(event, capacity)),
        ),
      ]);

      const results = fulfilled(purchases);
      const counts = tally(results);
      expect(counts.other).toBe(0);
      expect(counts.ok + counts.sold_out).toBe(30);

      // Cada edição ou foi aceita, ou foi rejeitada pela lotação mínima.
      for (const edit of edits) {
        expect(edit.status).toBe("fulfilled");
        if (edit.status === "fulfilled" && !edit.value.ok) {
          expect(edit.value).toEqual({
            ok: false,
            reason: "invalid",
            errors: { capacity: MESSAGES.capacityBelowOccupied },
          });
        }
      }

      const final = await db.event.findUniqueOrThrow({
        where: { id: event.id },
      });
      const occupied = await countOccupiedSeats(db, event.id);
      expect(occupied).toBe(counts.ok);
      expect(occupied).toBeLessThanOrEqual(final.capacity);
      expect(await db.ticket.count({ where: { eventId: event.id } })).toBe(
        counts.ok,
      );
      // Com a maior lotação pedida em 12, nunca mais que 12 compras passam.
      expect(counts.ok).toBeLessThanOrEqual(12);
    }
  }, 120_000);

  it(`compras, recusas do gateway e leituras simultâneas: a contagem nunca passa da lotação (${ROUNDS} vezes)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent(5);
      let buying = true;
      const seen: number[] = [];

      // Enquanto as compras correm, o gateway recusa metade delas (liberando
      // vagas, que voltam a ser vendidas) e um leitor confere a contagem.
      const deliveries = (async () => {
        while (buying) {
          await processDueCharges(db, { eventId: event.id });
        }
      })();
      const reader = (async () => {
        while (buying) {
          seen.push(await countOccupiedSeats(db, event.id));
        }
      })();
      const settled = await Promise.allSettled(
        Array.from({ length: 30 }, (_, index) =>
          buy(event.id, index % 2 ? "4000000000000001" : "4000000000000002"),
        ),
      );
      buying = false;
      await Promise.all([deliveries, reader]);
      await settleGateway(db, { eventId: event.id });

      const counts = tally(fulfilled(settled));
      expect(counts.other).toBe(0);
      expect(counts.ok).toBeGreaterThanOrEqual(5);
      expect(Math.max(...seen, 0)).toBeLessThanOrEqual(5);
      const confirmed = await db.ticket.count({
        where: { eventId: event.id, status: "CONFIRMED" },
      });
      expect(confirmed).toBeLessThanOrEqual(5);
      expect(await countOccupiedSeats(db, event.id)).toBe(confirmed);
      expect(await db.ticket.count({ where: { eventId: event.id } })).toBe(
        counts.ok,
      );
    }
  }, 120_000);
});
