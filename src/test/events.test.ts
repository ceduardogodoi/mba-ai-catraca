import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "./accounts.js";
import { createTestDb } from "./db.js";
import { createTestEvent } from "./events.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

describe("createTestEvent", () => {
  it("cria um evento publicado, com lotação 10, R$ 50,00 e início em 30 dias", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const before = Date.now();
    const event = await createTestEvent(db, { organizerId: user.id });

    expect(event.id).toMatch(/^evt_/);
    expect(event).toMatchObject({
      organizerId: user.id,
      status: "PUBLISHED",
      capacity: 10,
      priceCents: 5000,
    });
    const days = (event.startsAt.getTime() - before) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThanOrEqual(30);
    expect(days).toBeLessThan(30.01);
  });

  it("dá nome único a cada evento e aceita os valores informados", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const a = await createTestEvent(db, { organizerId: user.id });
    const b = await createTestEvent(db, { organizerId: user.id });
    expect(a.name).not.toBe(b.name);

    const startsAt = new Date("2099-01-01T00:00:00.000Z");
    const custom = await createTestEvent(db, {
      organizerId: user.id,
      status: "DRAFT",
      capacity: 3,
      priceCents: 123,
      startsAt,
      name: "Nome escolhido",
    });
    expect(custom).toMatchObject({
      status: "DRAFT",
      capacity: 3,
      priceCents: 123,
      startsAt,
      name: "Nome escolhido",
    });
  });
});
