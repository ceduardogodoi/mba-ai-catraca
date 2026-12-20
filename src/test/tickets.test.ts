import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "./accounts.js";
import { createTestDb } from "./db.js";
import { createTestEvent } from "./events.js";
import { createTestTicket } from "./tickets.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

describe("createTestTicket", () => {
  it("cria um ingresso confirmado, da vitrine, com o preço do evento e sem cobrança", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const event = await createTestEvent(db, {
      organizerId: user.id,
      priceCents: 7300,
    });
    const ticket = await createTestTicket(db, { eventId: event.id });

    expect(ticket).toMatchObject({
      eventId: event.id,
      status: "CONFIRMED",
      channel: "WEB",
      buyerUserId: null,
      pricePaidCents: 7300,
      checkedInAt: null,
    });
    expect(ticket.id).toMatch(/^tkt_[a-z2-7]{12}$/);
    expect(ticket.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(
      await db.simulatedGatewayCharge.count({ where: { ticketId: ticket.id } }),
    ).toBe(0);
  });

  it("aceita status, canal, comprador, valor e check-in", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const { user: buyer } = await createUser(db, { role: "PARTICIPANT" });
    const event = await createTestEvent(db, { organizerId: user.id });
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
      channel: "PARTNER",
      buyerUserId: buyer.id,
      pricePaidCents: 123,
      checkedIn: true,
    });

    expect(ticket).toMatchObject({
      status: "REFUNDED",
      channel: "PARTNER",
      buyerUserId: buyer.id,
      buyerEmail: buyer.email,
      pricePaidCents: 123,
    });
    expect(ticket.checkedInAt).toBeInstanceOf(Date);
  });
});
