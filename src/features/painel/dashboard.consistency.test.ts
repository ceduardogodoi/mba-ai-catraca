import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import {
  createTestTicket,
  instantGateway,
  settleGateway,
} from "../../test/tickets.js";
import { purchaseTicket } from "../compra/purchase.js";
import { refundAndCancelTickets } from "../compra/transitions.js";
import { lockEvent } from "../eventos/lock.js";
import { type Dashboard, getDashboard } from "./dashboard.js";

// Leitura consistente do painel contra o Postgres de verdade. Cada cenário
// repete várias vezes, cada vez em um evento novo: passar uma vez não prova
// nada.

const ROUNDS = 10;
const READERS = 4;
const PRICE_CENTS = 5000;
const db = createTestDb();
const gateway = instantGateway();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(capacity: number) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, {
    organizerId: user.id,
    capacity,
    priceCents: PRICE_CENTS,
  });
}

/**
 * Lê o painel sem parar, em `READERS` leitores simultâneos, até `work`
 * terminar, e devolve todas as leituras. `work` só começa depois da primeira
 * leitura de cada leitor.
 */
async function readWhile(
  read: () => Promise<Dashboard>,
  work: () => Promise<unknown>,
): Promise<Dashboard[]> {
  const readings: Dashboard[] = [];
  let running = true;
  const firstReads = Array.from({ length: READERS }, () => read());
  readings.push(...(await Promise.all(firstReads)));
  const readers = Array.from({ length: READERS }, async () => {
    while (running) {
      readings.push(await read());
    }
  });
  try {
    await work();
  } finally {
    running = false;
  }
  await Promise.all(readers);
  readings.push(await read());
  return readings;
}

describe("leitura consistente do painel", () => {
  it(`painel lido durante rajada de compras: em toda leitura, confirmados + pendentes + vagas disponíveis = lotação (${ROUNDS} vezes)`, async () => {
    const capacity = 12;
    let intermediate = 0;

    for (let round = 0; round < ROUNDS; round++) {
      const event = await newEvent(capacity);

      const readings = await readWhile(
        () => getDashboard(db, event),
        async () => {
          let buying = true;
          // As respostas do gateway chegam no meio da rajada: aprovações
          // (pendente vira confirmado) e recusas (a vaga volta).
          const settler = (async () => {
            while (buying) {
              await settleGateway(db, { eventId: event.id });
            }
          })();
          const purchases = await Promise.all(
            Array.from({ length: 30 }, (_, index) =>
              purchaseTicket(db, gateway, {
                eventId: event.id,
                cardNumber:
                  index % 3 === 2 ? "4000000000000002" : "4000000000000001",
                channel: index % 2 === 0 ? "WEB" : "PARTNER",
                buyerUserId: null,
                buyerEmail: "ana@example.com",
              }),
            ),
          );
          buying = false;
          await settler;
          await settleGateway(db, { eventId: event.id });
          expect(purchases.some((purchase) => purchase.ok)).toBe(true);
        },
      );

      for (const reading of readings) {
        expect(
          reading.confirmed + reading.pending + reading.availableSeats,
          JSON.stringify(reading),
        ).toBe(capacity);
        expect(reading.revenueCents, JSON.stringify(reading)).toBe(
          reading.confirmed * PRICE_CENTS,
        );
        expect(reading.checkIns).toBe(0);
        expect(reading.refunded).toBe(0);
      }
      expect(readings[0]).toEqual({
        confirmed: 0,
        pending: 0,
        checkIns: 0,
        availableSeats: capacity,
        revenueCents: 0,
        refunded: 0,
      });

      // A última leitura bate com o banco, parado.
      const last = readings.at(-1);
      const confirmed = await db.ticket.count({
        where: { eventId: event.id, status: "CONFIRMED" },
      });
      expect(last).toEqual({
        confirmed,
        pending: 0,
        checkIns: 0,
        availableSeats: capacity - confirmed,
        revenueCents: confirmed * PRICE_CENTS,
        refunded: 0,
      });
      expect(confirmed).toBeGreaterThan(0);

      intermediate += readings.filter(
        (reading) =>
          reading.availableSeats < capacity &&
          (reading.pending > 0 || reading.confirmed < confirmed),
      ).length;
    }

    // Sem leitura no meio da rajada o teste não exercitaria nada.
    expect(intermediate).toBeGreaterThan(0);
  });

  it(`painel lido durante o cancelamento do evento: ou o estado de antes, ou o de depois, nunca uma mistura (${ROUNDS * 2} vezes)`, async () => {
    const capacity = 10;
    const before: Dashboard = {
      confirmed: 4,
      pending: 2,
      checkIns: 1,
      availableSeats: 4,
      revenueCents: 4 * PRICE_CENTS,
      refunded: 1,
    };
    const after: Dashboard = {
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: 0,
      revenueCents: 0,
      refunded: 5,
    };

    for (let round = 0; round < ROUNDS * 2; round++) {
      const event = await newEvent(capacity);
      await createTestTicket(db, { eventId: event.id, checkedIn: true });
      await createTestTicket(db, { eventId: event.id, channel: "PARTNER" });
      await createTestTicket(db, { eventId: event.id });
      await createTestTicket(db, { eventId: event.id });
      await createTestTicket(db, { eventId: event.id, status: "PENDING" });
      await createTestTicket(db, { eventId: event.id, status: "PENDING" });
      await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
      await createTestTicket(db, { eventId: event.id, status: "DECLINED" });

      // O evento é o que a página leu antes do cancelamento: a guarda de dono
      // entrega o registro, e o painel é montado depois.
      const readings = await readWhile(
        () => getDashboard(db, event),
        () =>
          db.$transaction(async (tx) => {
            await lockEvent(tx, event.id);
            await refundAndCancelTickets(tx, event.id);
            await tx.event.update({
              where: { id: event.id },
              data: { status: "CANCELLED" },
            });
          }),
      );

      expect(readings[0]).toEqual(before);
      expect(readings.at(-1)).toEqual(after);
      for (const reading of readings) {
        expect([before, after]).toContainEqual(reading);
      }
    }
  });
});
