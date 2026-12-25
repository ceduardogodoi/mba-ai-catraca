import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { instantGateway, settleGateway } from "../../test/tickets.js";
import { countOccupiedSeats } from "../eventos/occupancy.js";
import { DEFAULT_PARTNER_API_KEY } from "./auth.js";

// F04-C07 (R07) pela rota, contra o Postgres de verdade. A rajada repete 20
// vezes, cada vez em um evento novo: passar uma vez não prova nada.

const ROUNDS = 20;
const BURST = 30;
const CAPACITY = 5;
const db = createTestDb();
const app = createApp({ db, gateway: instantGateway() });

afterAll(async () => {
  await db.$disconnect();
});

function purchase(eventId: string, index: number) {
  return app.request(`/api/partner/events/${eventId}/purchases`, {
    method: "POST",
    headers: {
      "X-Api-Key": DEFAULT_PARTNER_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      buyerEmail: `carga${index}@example.com`,
      cardNumber: "4000000000000001",
    }),
  });
}

describe("rajada de compras pela API de parceiros (F04-C07)", () => {
  it(`30 compras simultâneas em lotação 5: exatamente 5 respostas 202 e 25 respostas 409, nenhum outro status (${ROUNDS} vezes)`, async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    for (let round = 0; round < ROUNDS; round++) {
      const event = await createTestEvent(db, {
        organizerId: user.id,
        capacity: CAPACITY,
      });

      const responses = await Promise.all(
        Array.from({ length: BURST }, (_, index) => purchase(event.id, index)),
      );

      const statuses: Record<number, number> = {};
      const ticketIds: string[] = [];
      for (const res of responses) {
        statuses[res.status] = (statuses[res.status] ?? 0) + 1;
        const body = (await res.json()) as Record<string, string>;
        if (res.status === 202) {
          expect(Object.keys(body).sort()).toEqual([
            "code",
            "status",
            "ticketId",
          ]);
          expect(body.status).toBe("pending");
          ticketIds.push(body.ticketId ?? "");
        } else {
          expect(body).toEqual({ error: "sold_out" });
        }
      }
      expect(statuses).toEqual({ 202: CAPACITY, 409: BURST - CAPACITY });

      // No banco: só os 5 ingressos respondidos, pendentes e de parceiro.
      const tickets = await db.ticket.findMany({
        where: { eventId: event.id },
      });
      expect(tickets.map((ticket) => ticket.id).sort()).toEqual(
        ticketIds.sort(),
      );
      expect(new Set(tickets.map((ticket) => ticket.code)).size).toBe(CAPACITY);
      for (const ticket of tickets) {
        expect(ticket).toMatchObject({
          status: "PENDING",
          channel: "PARTNER",
          buyerUserId: null,
        });
      }
      expect(await countOccupiedSeats(db, event.id)).toBe(CAPACITY);

      // A listagem mostra o evento sem vagas, e o gateway confirma os 5.
      const list = (await (
        await app.request("/api/partner/events", {
          headers: { "X-Api-Key": DEFAULT_PARTNER_API_KEY },
        })
      ).json()) as { id: string; availableSeats: number }[];
      expect(list.find((item) => item.id === event.id)?.availableSeats).toBe(0);
      expect(await settleGateway(db, { eventId: event.id })).toBe(CAPACITY);
      expect(
        await db.ticket.count({
          where: { eventId: event.id, status: "CONFIRMED" },
        }),
      ).toBe(CAPACITY);
    }
  }, 120_000);
});
