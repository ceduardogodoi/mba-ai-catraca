import { afterAll, describe, expect, it } from "vitest";
import { newId } from "../../shared/ids.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function eventData(overrides: {
  capacity?: number;
  priceCents?: number;
}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return {
    id: newId("evt"),
    organizerId: user.id,
    name: `Evento ${newId("nome")}`,
    venue: "Bar do Porão",
    startsAt: new Date(Date.now() + 30 * 864e5),
    capacity: 10,
    priceCents: 5000,
    ...overrides,
  };
}

describe("tabela events", () => {
  it("cria o evento como rascunho, com as datas de criação e atualização", async () => {
    const data = await eventData({});
    const event = await db.event.create({ data });

    expect(event.status).toBe("DRAFT");
    expect(event.createdAt).toBeInstanceOf(Date);
    expect(event.updatedAt).toBeInstanceOf(Date);
    expect(event.startsAt.getTime()).toBe(data.startsAt.getTime());
  });

  it("usa os nomes de tabela e coluna em snake_case", async () => {
    const data = await eventData({});
    await db.event.create({ data });

    const rows = await db.$queryRaw<
      { organizer_id: string; price_cents: number; status: string }[]
    >`SELECT organizer_id, starts_at, price_cents, status::text, created_at, updated_at
      FROM events WHERE id = ${data.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organizer_id: data.organizerId,
      price_cents: 5000,
      status: "DRAFT",
    });
  });

  it("o CHECK recusa lotação menor que 1", async () => {
    for (const capacity of [0, -1]) {
      const data = await eventData({ capacity });
      await expect(db.event.create({ data })).rejects.toThrow();
      expect(await db.event.findUnique({ where: { id: data.id } })).toBeNull();
    }
    const data = await eventData({ capacity: 1 });
    await expect(db.event.create({ data })).resolves.toMatchObject({
      capacity: 1,
    });
  });

  it("o CHECK recusa preço menor ou igual a zero", async () => {
    for (const priceCents of [0, -100]) {
      const data = await eventData({ priceCents });
      await expect(db.event.create({ data })).rejects.toThrow();
      expect(await db.event.findUnique({ where: { id: data.id } })).toBeNull();
    }
    const data = await eventData({ priceCents: 1 });
    await expect(db.event.create({ data })).resolves.toMatchObject({
      priceCents: 1,
    });
  });

  it("o CHECK também vale para UPDATE por fora do serviço", async () => {
    const data = await eventData({});
    await db.event.create({ data });

    await expect(
      db.$executeRaw`UPDATE events SET capacity = 0 WHERE id = ${data.id}`,
    ).rejects.toThrow();
    await expect(
      db.$executeRaw`UPDATE events SET price_cents = 0 WHERE id = ${data.id}`,
    ).rejects.toThrow();
    expect(await db.event.findUnique({ where: { id: data.id } })).toMatchObject(
      { capacity: 10, priceCents: 5000 },
    );
  });

  it("recusa evento de organizador inexistente", async () => {
    const data = await eventData({});
    await expect(
      db.event.create({ data: { ...data, organizerId: "usr_naoexiste" } }),
    ).rejects.toThrow();
  });
});
