import { afterAll, describe, expect, it } from "vitest";
import { newId } from "../../shared/ids.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function ticketData(overrides: { pricePaidCents?: number } = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  const event = await createTestEvent(db, { organizerId: user.id });
  return {
    id: newId("tkt"),
    code: newId("cod"),
    eventId: event.id,
    channel: "PARTNER" as const,
    buyerEmail: "ana@example.com",
    pricePaidCents: 5000,
    ...overrides,
  };
}

describe("tabela tickets", () => {
  it("cria o ingresso pendente, sem conta e sem check-in", async () => {
    const data = await ticketData();
    const ticket = await db.ticket.create({ data });

    expect(ticket.status).toBe("PENDING");
    expect(ticket.buyerUserId).toBeNull();
    expect(ticket.checkedInAt).toBeNull();
    expect(ticket.createdAt).toBeInstanceOf(Date);
    expect(ticket.updatedAt).toBeInstanceOf(Date);
  });

  it("tem só as colunas da spec, em snake_case", async () => {
    const rows = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name::text FROM information_schema.columns
      WHERE table_name = 'tickets' ORDER BY column_name`;
    expect(rows.map((row) => row.column_name)).toEqual([
      "buyer_email",
      "buyer_user_id",
      "channel",
      "checked_in_at",
      "code",
      "created_at",
      "event_id",
      "id",
      "price_paid_cents",
      "status",
      "updated_at",
    ]);
  });

  it("o código é único", async () => {
    const first = await ticketData();
    await db.ticket.create({ data: first });
    const second = { ...(await ticketData()), code: first.code };
    await expect(db.ticket.create({ data: second })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("o CHECK recusa valor pago menor ou igual a zero", async () => {
    for (const pricePaidCents of [0, -1]) {
      const data = await ticketData({ pricePaidCents });
      await expect(db.ticket.create({ data })).rejects.toThrow();
      expect(await db.ticket.findUnique({ where: { id: data.id } })).toBeNull();
    }
  });

  it("recusa ingresso de evento que não existe", async () => {
    const data = { ...(await ticketData()), eventId: "evt_naoexiste000" };
    await expect(db.ticket.create({ data })).rejects.toThrow();
  });
});

describe("tabela simulated_gateway_charges", () => {
  it("tem só as colunas da spec: nenhuma guarda dado de cartão", async () => {
    const rows = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name::text FROM information_schema.columns
      WHERE table_name = 'simulated_gateway_charges' ORDER BY column_name`;
    expect(rows.map((row) => row.column_name)).toEqual([
      "created_at",
      "delivered_at",
      "due_at",
      "id",
      "outcome",
      "ticket_id",
    ]);
  });

  it("aceita uma cobrança por ingresso", async () => {
    const ticket = await db.ticket.create({ data: await ticketData() });
    const charge = {
      ticketId: ticket.id,
      outcome: "APPROVED" as const,
      dueAt: new Date(),
    };
    const created = await db.simulatedGatewayCharge.create({
      data: { id: newId("chg"), ...charge },
    });
    expect(created.deliveredAt).toBeNull();
    await expect(
      db.simulatedGatewayCharge.create({
        data: { id: newId("chg"), ...charge },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });
});
