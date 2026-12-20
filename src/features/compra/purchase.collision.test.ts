import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket, instantGateway } from "../../test/tickets.js";
import { purchaseTicket } from "./purchase.js";
import { newTicketCode } from "./tickets.js";

// O sorteio do código é trocado para forçar a colisão; o resto do módulo, o
// banco e a restrição única são os de verdade.
const forced = vi.hoisted(() => [] as string[]);
vi.mock(import("./tickets.js"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    newTicketCode: vi.fn(() => forced.shift() ?? original.newTicketCode()),
  };
});

const db = createTestDb();

beforeEach(() => {
  forced.length = 0;
  vi.mocked(newTicketCode).mockClear();
});

afterAll(async () => {
  await db.$disconnect();
});

async function setup() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  const event = await createTestEvent(db, {
    organizerId: user.id,
    capacity: 5,
  });
  // Um ingresso que já existe: o código dele é o que vai colidir.
  const existing = await createTestTicket(db, { eventId: event.id });
  vi.mocked(newTicketCode).mockClear();
  return { event, existing };
}

function input(eventId: string) {
  return {
    eventId,
    cardNumber: "4000000000000001",
    channel: "PARTNER" as const,
    buyerUserId: null,
    buyerEmail: "ana@example.com",
  };
}

describe("colisão do código do ingresso", () => {
  it("repete a compra inteira com outro código", async () => {
    const { event, existing } = await setup();
    forced.push(existing.code);

    const result = await purchaseTicket(db, instantGateway(), input(event.id));

    if (!result.ok) {
      throw new Error(`Compra recusada: ${result.reason}`);
    }
    expect(newTicketCode).toHaveBeenCalledTimes(2);
    expect(result.ticket.code).not.toBe(existing.code);
    expect(result.ticket.status).toBe("PENDING");
    // A tentativa abortada não deixou ingresso nem cobrança.
    expect(await db.ticket.count({ where: { eventId: event.id } })).toBe(2);
    expect(
      await db.simulatedGatewayCharge.count({
        where: { ticket: { eventId: event.id } },
      }),
    ).toBe(1);
  });

  it("aguenta duas colisões seguidas", async () => {
    const { event, existing } = await setup();
    forced.push(existing.code, existing.code);

    const result = await purchaseTicket(db, instantGateway(), input(event.id));

    expect(result.ok).toBe(true);
    expect(newTicketCode).toHaveBeenCalledTimes(3);
  });

  it("desiste depois de três tentativas, sem criar ingresso", async () => {
    const { event, existing } = await setup();
    forced.push(existing.code, existing.code, existing.code);

    await expect(
      purchaseTicket(db, instantGateway(), input(event.id)),
    ).rejects.toMatchObject({ code: "P2002" });
    expect(newTicketCode).toHaveBeenCalledTimes(3);
    expect(await db.ticket.count({ where: { eventId: event.id } })).toBe(1);

    // A trava do evento foi liberada.
    const next = await purchaseTicket(db, instantGateway(), input(event.id));
    expect(next.ok).toBe(true);
  });

  it("a colisão não consome vaga: a última vaga ainda é vendida", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const event = await createTestEvent(db, {
      organizerId: user.id,
      capacity: 2,
    });
    const existing = await createTestTicket(db, { eventId: event.id });
    forced.push(existing.code);

    const last = await purchaseTicket(db, instantGateway(), input(event.id));
    expect(last.ok).toBe(true);
    expect(await purchaseTicket(db, instantGateway(), input(event.id))).toEqual(
      { ok: false, reason: "sold_out" },
    );
  });
});
