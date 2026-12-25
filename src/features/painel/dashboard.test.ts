import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import { countByStatus } from "./dashboard.js";

// Painel (R12) contra o Postgres de verdade. Cada teste cria o próprio evento.

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(options: Omit<TestEventOptions, "organizerId"> = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, ...options });
}

const STATUSES = [
  "PENDING",
  "CONFIRMED",
  "DECLINED",
  "CANCELLED",
  "REFUNDED",
] as const;

describe("countByStatus", () => {
  it("é zero em evento sem ingresso", async () => {
    const event = await newEvent();
    expect(await countByStatus(db, event.id)).toEqual({
      confirmed: 0,
      pending: 0,
      refunded: 0,
    });
  });

  it.each([
    ["PENDING", { confirmed: 0, pending: 1, refunded: 0 }],
    ["CONFIRMED", { confirmed: 1, pending: 0, refunded: 0 }],
    ["REFUNDED", { confirmed: 0, pending: 0, refunded: 1 }],
    ["DECLINED", { confirmed: 0, pending: 0, refunded: 0 }],
    ["CANCELLED", { confirmed: 0, pending: 0, refunded: 0 }],
  ] as const)("um ingresso %s conta %o", async (status, expected) => {
    const event = await newEvent();
    await createTestTicket(db, { eventId: event.id, status });
    expect(await countByStatus(db, event.id)).toEqual(expected);
  });

  it("um ingresso de cada status: um confirmado, um pendente e um estornado", async () => {
    const event = await newEvent();
    for (const status of STATUSES) {
      await createTestTicket(db, { eventId: event.id, status });
    }
    expect(await countByStatus(db, event.id)).toEqual({
      confirmed: 1,
      pending: 1,
      refunded: 1,
    });
  });

  it("conta vários ingressos por status, dos dois canais, e só os do evento", async () => {
    const event = await newEvent();
    const other = await newEvent();
    const tickets = [
      ["CONFIRMED", "WEB"],
      ["CONFIRMED", "PARTNER"],
      ["CONFIRMED", "PARTNER"],
      ["PENDING", "WEB"],
      ["PENDING", "PARTNER"],
      ["REFUNDED", "WEB"],
      ["REFUNDED", "PARTNER"],
      ["REFUNDED", "WEB"],
      ["REFUNDED", "WEB"],
      ["DECLINED", "WEB"],
      ["CANCELLED", "PARTNER"],
    ] as const;
    for (const [status, channel] of tickets) {
      await createTestTicket(db, { eventId: event.id, status, channel });
    }
    for (const status of STATUSES) {
      await createTestTicket(db, { eventId: other.id, status });
      await createTestTicket(db, { eventId: other.id, status });
    }

    expect(await countByStatus(db, event.id)).toEqual({
      confirmed: 3,
      pending: 2,
      refunded: 4,
    });
    expect(await countByStatus(db, other.id)).toEqual({
      confirmed: 2,
      pending: 2,
      refunded: 2,
    });
  });
});
