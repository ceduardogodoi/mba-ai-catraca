import { afterAll, describe, expect, it } from "vitest";
import { toLocalInputValue } from "../../shared/datetime.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import { MESSAGES, updateEvent } from "../eventos/events.js";

// Lotação mínima (R03) com ingressos de verdade: `updateEvent` chama
// `countOccupiedSeats`, que esta feature preenche. Nada aqui é mock.

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function eventWithTickets() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  const event = await createTestEvent(db, {
    organizerId: user.id,
    capacity: 5,
  });
  // Duas vagas ocupadas: um pendente e um confirmado. Os outros não contam.
  await createTestTicket(db, { eventId: event.id, status: "PENDING" });
  await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
  await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
  await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
  await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
  return event;
}

function input(event: { name: string; venue: string }, capacity: number) {
  return {
    name: event.name,
    venue: event.venue,
    startsAt: toLocalInputValue(new Date(Date.now() + 10 * 864e5)),
    capacity: String(capacity),
    price: "50,00",
  };
}

describe("updateEvent com ingressos reais", () => {
  it("rejeita a lotação menor que as vagas ocupadas", async () => {
    const event = await eventWithTickets();
    const result = await updateEvent(db, event.id, input(event, 1));
    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: { capacity: MESSAGES.capacityBelowOccupied },
    });
    const stored = await db.event.findUnique({ where: { id: event.id } });
    expect(stored?.capacity).toBe(5);
  });

  it("aceita a lotação igual às vagas ocupadas", async () => {
    const event = await eventWithTickets();
    const result = await updateEvent(db, event.id, input(event, 2));
    expect(result.ok).toBe(true);
    const stored = await db.event.findUnique({ where: { id: event.id } });
    expect(stored?.capacity).toBe(2);
  });

  it("aceita a lotação acima das vagas ocupadas", async () => {
    const event = await eventWithTickets();
    const result = await updateEvent(db, event.id, input(event, 9));
    expect(result.ok).toBe(true);
    const stored = await db.event.findUnique({ where: { id: event.id } });
    expect(stored?.capacity).toBe(9);
  });

  it("aceita qualquer lotação válida quando só há ingressos que não ocupam vaga", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const event = await createTestEvent(db, {
      organizerId: user.id,
      capacity: 5,
    });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    const result = await updateEvent(db, event.id, input(event, 1));
    expect(result.ok).toBe(true);
  });
});
