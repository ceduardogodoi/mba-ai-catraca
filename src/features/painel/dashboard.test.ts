import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import { type Dashboard, getDashboard } from "./dashboard.js";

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

// Evento de lotação 10 e R$ 50,00, sem ingresso.
const EMPTY: Dashboard = {
  confirmed: 0,
  pending: 0,
  checkIns: 0,
  availableSeats: 10,
  revenueCents: 0,
  refunded: 0,
};

describe("getDashboard", () => {
  it("evento sem ingresso: zeros e vagas iguais à lotação", async () => {
    const event = await newEvent({ capacity: 7 });
    expect(await getDashboard(db, event)).toEqual({
      ...EMPTY,
      availableSeats: 7,
    });
  });

  it("rascunho sem ingresso: zeros e vagas iguais à lotação", async () => {
    const event = await newEvent({ status: "DRAFT", capacity: 4 });
    expect(await getDashboard(db, event)).toEqual({
      ...EMPTY,
      availableSeats: 4,
    });
  });

  it.each([
    ["PENDING", { pending: 1, availableSeats: 9 }],
    ["CONFIRMED", { confirmed: 1, revenueCents: 5000, availableSeats: 9 }],
    ["REFUNDED", { refunded: 1 }],
    ["DECLINED", {}],
    ["CANCELLED", {}],
  ] as const)("um ingresso %s muda só %o", async (status, changed) => {
    const event = await newEvent();
    await createTestTicket(db, { eventId: event.id, status });
    expect(await getDashboard(db, event)).toEqual({ ...EMPTY, ...changed });
  });

  it("um ingresso de cada status: um confirmado, um pendente e um estornado", async () => {
    const event = await newEvent();
    for (const status of STATUSES) {
      await createTestTicket(db, { eventId: event.id, status });
    }
    expect(await getDashboard(db, event)).toEqual({
      confirmed: 1,
      pending: 1,
      checkIns: 0,
      availableSeats: 8,
      revenueCents: 5000,
      refunded: 1,
    });
  });

  it("Confirmados inclui quem fez check-in; Check-ins conta só os confirmados com a marca", async () => {
    const event = await newEvent();
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    await createTestTicket(db, { eventId: event.id });
    await createTestTicket(db, { eventId: event.id });
    expect(await getDashboard(db, event)).toEqual({
      ...EMPTY,
      confirmed: 4,
      checkIns: 2,
      availableSeats: 6,
      revenueCents: 20000,
    });
  });

  it("ingresso estornado com marca de check-in conta em Estornados, não em Check-ins nem em Confirmados", async () => {
    const event = await newEvent();
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
      checkedIn: true,
    });
    expect(await getDashboard(db, event)).toEqual({
      ...EMPTY,
      confirmed: 1,
      checkIns: 1,
      availableSeats: 9,
      revenueCents: 5000,
      refunded: 1,
    });
  });

  it.each(["PENDING", "DECLINED", "CANCELLED", "REFUNDED"] as const)(
    "marca de check-in em ingresso %s não conta em Check-ins",
    async (status) => {
      const event = await newEvent();
      await createTestTicket(db, {
        eventId: event.id,
        status,
        checkedIn: true,
      });
      expect((await getDashboard(db, event)).checkIns).toBe(0);
    },
  );

  it("Receita soma o valor pago em cada compra, com preços diferentes do preço atual", async () => {
    const event = await newEvent({ priceCents: 99900 });
    await createTestTicket(db, { eventId: event.id, pricePaidCents: 10000 });
    await createTestTicket(db, { eventId: event.id, pricePaidCents: 15000 });
    await createTestTicket(db, { eventId: event.id, pricePaidCents: 1 });
    const dashboard = await getDashboard(db, event);
    expect(dashboard.confirmed).toBe(3);
    expect(dashboard.revenueCents).toBe(25001);
  });

  it("Receita não soma pendentes, recusados, cancelados nem estornados", async () => {
    const event = await newEvent();
    await createTestTicket(db, { eventId: event.id, pricePaidCents: 12345 });
    const others = [
      ["PENDING", 100],
      ["DECLINED", 2000],
      ["CANCELLED", 30000],
      ["REFUNDED", 400000],
    ] as const;
    for (const [status, pricePaidCents] of others) {
      await createTestTicket(db, { eventId: event.id, status, pricePaidCents });
    }
    expect(await getDashboard(db, event)).toEqual({
      confirmed: 1,
      pending: 1,
      checkIns: 0,
      availableSeats: 8,
      revenueCents: 12345,
      refunded: 1,
    });
  });

  it("Receita passa de 2^31 centavos sem estourar", async () => {
    const event = await newEvent();
    await createTestTicket(db, {
      eventId: event.id,
      pricePaidCents: 2_000_000_000,
    });
    await createTestTicket(db, {
      eventId: event.id,
      pricePaidCents: 2_000_000_000,
    });
    const dashboard = await getDashboard(db, event);
    expect(dashboard.revenueCents).toBe(4_000_000_000);
  });

  it("conta os dois canais de venda nas mesmas contas", async () => {
    const event = await newEvent();
    const { user: buyer } = await createUser(db, { role: "PARTICIPANT" });
    await createTestTicket(db, { eventId: event.id, buyerUserId: buyer.id });
    await createTestTicket(db, {
      eventId: event.id,
      channel: "PARTNER",
      pricePaidCents: 7000,
      checkedIn: true,
    });
    await createTestTicket(db, {
      eventId: event.id,
      channel: "PARTNER",
      status: "PENDING",
    });
    await createTestTicket(db, {
      eventId: event.id,
      channel: "PARTNER",
      status: "REFUNDED",
    });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    expect(await getDashboard(db, event)).toEqual({
      confirmed: 2,
      pending: 1,
      checkIns: 1,
      availableSeats: 7,
      revenueCents: 12000,
      refunded: 2,
    });
  });

  it("evento cancelado: Vagas disponíveis é zero, mesmo com lotação livre", async () => {
    const event = await newEvent({ status: "CANCELLED" });
    expect(await getDashboard(db, event)).toEqual({
      ...EMPTY,
      availableSeats: 0,
    });
  });

  it("evento cancelado com ingressos: vagas zero e os demais números pelos ingressos", async () => {
    const event = await newEvent({ status: "CANCELLED" });
    await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
      checkedIn: true,
    });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
    // Estado que o cancelamento não deixa, mas que o painel conta como está.
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    expect(await getDashboard(db, event)).toEqual({
      confirmed: 1,
      pending: 1,
      checkIns: 1,
      availableSeats: 0,
      revenueCents: 5000,
      refunded: 2,
    });
  });

  it("evento lotado: Vagas disponíveis é zero", async () => {
    const event = await newEvent({ capacity: 2 });
    await createTestTicket(db, { eventId: event.id });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    expect((await getDashboard(db, event)).availableSeats).toBe(0);
  });

  it("ignora os ingressos de outro evento, inclusive do mesmo organizador", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const event = await createTestEvent(db, { organizerId: user.id });
    const other = await createTestEvent(db, {
      organizerId: user.id,
      capacity: 20,
      priceCents: 700,
    });
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    for (const status of STATUSES) {
      await createTestTicket(db, { eventId: other.id, status });
      await createTestTicket(db, {
        eventId: other.id,
        status,
        checkedIn: true,
      });
    }

    expect(await getDashboard(db, event)).toEqual({
      ...EMPTY,
      confirmed: 1,
      checkIns: 1,
      availableSeats: 9,
      revenueCents: 5000,
    });
    expect(await getDashboard(db, other)).toEqual({
      confirmed: 2,
      pending: 2,
      checkIns: 1,
      availableSeats: 16,
      revenueCents: 1400,
      refunded: 2,
    });
  });
});
