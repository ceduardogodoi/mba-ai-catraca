import { afterAll, describe, expect, it } from "vitest";
import type { DbTx } from "../../db/prisma.js";
import { toLocalInputValue } from "../../shared/datetime.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import {
  createTestTicket,
  instantGateway,
  settleGateway,
} from "../../test/tickets.js";
import { updateEvent } from "../eventos/events.js";
import { countOccupiedSeats } from "../eventos/occupancy.js";
import type { PaymentGateway } from "./gateway.js";
import {
  isValidCardNumber,
  type PurchaseInput,
  purchaseTicket,
} from "./purchase.js";

const db = createTestDb();
const gateway = instantGateway();
const CARD = "4000000000000001";

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(options: Omit<TestEventOptions, "organizerId"> = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, ...options });
}

async function newBuyer() {
  const { user } = await createUser(db, { role: "PARTICIPANT" });
  return user;
}

function webInput(
  eventId: string,
  buyer: { id: string; email: string },
  cardNumber = CARD,
): PurchaseInput {
  return {
    eventId,
    cardNumber,
    channel: "WEB",
    buyerUserId: buyer.id,
    buyerEmail: buyer.email,
  };
}

function partnerInput(eventId: string, cardNumber = CARD): PurchaseInput {
  return {
    eventId,
    cardNumber,
    channel: "PARTNER",
    buyerUserId: null,
    buyerEmail: "ana@example.com",
  };
}

async function counts(eventId: string) {
  return {
    tickets: await db.ticket.count({ where: { eventId } }),
    charges: await db.simulatedGatewayCharge.count({
      where: { ticket: { eventId } },
    }),
  };
}

const INVALID_CARDS = [
  "400000000000001",
  "40000000000000011",
  "4000-0000-0000-0001",
  "4000 0000 0000 0001",
  " 4000000000000001",
  "4000000000000001 ",
  "4000000000000001\n",
  "abcdefghijklmnop",
  "400000000000000a",
  "",
  "                ",
  "４０００００００００００００００１",
  "٤٠٠٠٠٠٠٠٠٠٠٠٠٠٠١",
  "+400000000000001",
  "4e15000000000000",
  "4000000000000001\u0000",
];

describe("isValidCardNumber", () => {
  it.each(["4000000000000001", "0000000000000000", "9999999999999999"])(
    "aceita %j",
    (text) => {
      expect(isValidCardNumber(text)).toBe(true);
    },
  );

  it.each(INVALID_CARDS)("recusa %j", (text) => {
    expect(isValidCardNumber(text)).toBe(false);
  });

  it.each([undefined, null, 4000000000000001, ["4000000000000001"], {}])(
    "recusa o que não é texto (%j)",
    (value) => {
      expect(isValidCardNumber(value as unknown as string)).toBe(false);
    },
  );
});

describe("purchaseTicket", () => {
  it("cria o ingresso pendente da vitrine, com o comprador, o preço do evento e a cobrança", async () => {
    const event = await newEvent({ priceCents: 10_000 });
    const buyer = await newBuyer();

    const result = await purchaseTicket(db, gateway, webInput(event.id, buyer));

    if (!result.ok) {
      throw new Error(`Compra recusada: ${result.reason}`);
    }
    expect(result.ticket).toMatchObject({
      eventId: event.id,
      channel: "WEB",
      buyerUserId: buyer.id,
      buyerEmail: buyer.email,
      status: "PENDING",
      pricePaidCents: 10_000,
      checkedInAt: null,
    });
    expect(result.ticket.id).toMatch(/^tkt_[a-z2-7]{12}$/);
    expect(result.ticket.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const stored = await db.ticket.findUnique({
      where: { id: result.ticket.id },
      include: { gatewayCharge: true },
    });
    expect(stored).toMatchObject({ code: result.ticket.code });
    expect(stored?.gatewayCharge).toMatchObject({
      outcome: "APPROVED",
      deliveredAt: null,
    });
    expect(await countOccupiedSeats(db, event.id)).toBe(1);
  });

  it("cria o ingresso de parceiro sem conta", async () => {
    const event = await newEvent();
    const result = await purchaseTicket(db, gateway, partnerInput(event.id));
    if (!result.ok) {
      throw new Error(`Compra recusada: ${result.reason}`);
    }
    expect(result.ticket).toMatchObject({
      channel: "PARTNER",
      buyerUserId: null,
      buyerEmail: "ana@example.com",
      status: "PENDING",
    });
  });

  it("entrega ao gateway o ingresso e o cartão, na transação da compra", async () => {
    const event = await newEvent();
    const calls: { ticketId: string; cardNumber: string; visible: boolean }[] =
      [];
    const recording: PaymentGateway = {
      async charge(tx: DbTx, { ticketId, cardNumber }) {
        // O ingresso existe para a transação, e ainda não para fora dela.
        const inside = await tx.ticket.findUnique({ where: { id: ticketId } });
        const outside = await db.ticket.findUnique({ where: { id: ticketId } });
        calls.push({
          ticketId,
          cardNumber,
          visible: inside !== null && outside === null,
        });
      },
    };

    const result = await purchaseTicket(db, recording, partnerInput(event.id));

    expect(result.ok).toBe(true);
    expect(calls).toEqual([
      {
        ticketId: result.ok ? result.ticket.id : "",
        cardNumber: CARD,
        visible: true,
      },
    ]);
  });

  it("se o gateway falhar ao registrar a cobrança, nenhum ingresso é criado", async () => {
    const event = await newEvent();
    const broken: PaymentGateway = {
      async charge() {
        throw new Error("gateway fora do ar");
      },
    };
    await expect(
      purchaseTicket(db, broken, partnerInput(event.id)),
    ).rejects.toThrow("gateway fora do ar");
    expect(await counts(event.id)).toEqual({ tickets: 0, charges: 0 });
    // A trava foi liberada: a próxima compra passa.
    const next = await purchaseTicket(db, gateway, partnerInput(event.id));
    expect(next.ok).toBe(true);
  });

  it.each(INVALID_CARDS)(
    "recusa o cartão %j sem criar ingresso nem cobrança",
    async (cardNumber) => {
      const event = await newEvent();
      const result = await purchaseTicket(
        db,
        gateway,
        partnerInput(event.id, cardNumber),
      );
      expect(result).toEqual({ ok: false, reason: "invalid_card" });
      expect(await counts(event.id)).toEqual({ tickets: 0, charges: 0 });
    },
  );

  it("recusa cartão que não é texto", async () => {
    const event = await newEvent();
    const input = {
      ...partnerInput(event.id),
      cardNumber: 4000000000000001 as unknown as string,
    };
    expect(await purchaseTicket(db, gateway, input)).toEqual({
      ok: false,
      reason: "invalid_card",
    });
  });

  it.each(["DRAFT", "CANCELLED"] as const)(
    "recusa evento %s sem criar ingresso nem cobrança",
    async (status) => {
      const event = await newEvent({ status });
      const result = await purchaseTicket(db, gateway, partnerInput(event.id));
      expect(result).toEqual({ ok: false, reason: "event_not_available" });
      expect(await counts(event.id)).toEqual({ tickets: 0, charges: 0 });
    },
  );

  it.each([
    "evt_naoexiste000",
    "",
    "'",
    "evt_\u0000",
    "'; DROP TABLE tickets; --",
    "x".repeat(500),
  ])("recusa o evento de id %j", async (eventId) => {
    const result = await purchaseTicket(db, gateway, partnerInput(eventId));
    expect(result).toEqual({ ok: false, reason: "event_not_available" });
  });

  it("vende até a lotação e depois recusa por falta de vaga", async () => {
    const event = await newEvent({ capacity: 2 });
    const first = await purchaseTicket(db, gateway, partnerInput(event.id));
    const second = await purchaseTicket(db, gateway, partnerInput(event.id));
    const third = await purchaseTicket(db, gateway, partnerInput(event.id));

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(third).toEqual({ ok: false, reason: "sold_out" });
    expect(await counts(event.id)).toEqual({ tickets: 2, charges: 2 });
    if (first.ok && second.ok) {
      expect(first.ticket.code).not.toBe(second.ticket.code);
    }
  });

  it("pendente e confirmado ocupam vaga; recusado, cancelado e estornado não", async () => {
    const event = await newEvent({ capacity: 2 });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });

    const last = await purchaseTicket(db, gateway, partnerInput(event.id));
    expect(last.ok).toBe(true);
    expect(await purchaseTicket(db, gateway, partnerInput(event.id))).toEqual({
      ok: false,
      reason: "sold_out",
    });
  });

  it("a recusa do gateway libera a vaga para outra compra", async () => {
    const event = await newEvent({ capacity: 1 });
    const declinedCard = "4000000000000002";
    const first = await purchaseTicket(
      db,
      gateway,
      partnerInput(event.id, declinedCard),
    );
    expect(first.ok).toBe(true);
    expect(await purchaseTicket(db, gateway, partnerInput(event.id))).toEqual({
      ok: false,
      reason: "sold_out",
    });

    await settleGateway(db, { eventId: event.id });

    const again = await purchaseTicket(db, gateway, partnerInput(event.id));
    expect(again.ok).toBe(true);
    expect(await countOccupiedSeats(db, event.id)).toBe(1);
  });

  describe("ordem das verificações", () => {
    it("cartão inválido vem antes de evento indisponível", async () => {
      const draft = await newEvent({ status: "DRAFT" });
      for (const eventId of [draft.id, "evt_naoexiste000", "evt_\u0000"]) {
        expect(
          await purchaseTicket(db, gateway, partnerInput(eventId, "123")),
        ).toEqual({ ok: false, reason: "invalid_card" });
      }
    });

    it("cartão inválido vem antes de falta de vaga", async () => {
      const event = await newEvent({ capacity: 1 });
      await createTestTicket(db, { eventId: event.id });
      expect(
        await purchaseTicket(db, gateway, partnerInput(event.id, "123")),
      ).toEqual({ ok: false, reason: "invalid_card" });
    });

    it.each(["DRAFT", "CANCELLED"] as const)(
      "evento %s lotado responde evento indisponível, não falta de vaga",
      async (status) => {
        const event = await newEvent({ capacity: 1, status });
        await createTestTicket(db, { eventId: event.id });
        expect(
          await purchaseTicket(db, gateway, partnerInput(event.id)),
        ).toEqual({ ok: false, reason: "event_not_available" });
      },
    );
  });

  it("grava o preço da hora da compra; mudar o preço não altera ingressos já comprados", async () => {
    const event = await newEvent({ priceCents: 10_000, capacity: 5 });
    const before = await purchaseTicket(db, gateway, partnerInput(event.id));

    const edited = await updateEvent(db, event.id, {
      name: event.name,
      venue: event.venue,
      startsAt: toLocalInputValue(event.startsAt),
      capacity: "5",
      price: "150,00",
    });
    expect(edited.ok).toBe(true);
    const after = await purchaseTicket(db, gateway, partnerInput(event.id));

    if (!before.ok || !after.ok) {
      throw new Error("Compra recusada");
    }
    expect(after.ticket.pricePaidCents).toBe(15_000);
    const first = await db.ticket.findUnique({
      where: { id: before.ticket.id },
    });
    expect(first?.pricePaidCents).toBe(10_000);
  });

  it("o número de compras aceitas acompanha a lotação editada", async () => {
    const event = await newEvent({ capacity: 1 });
    expect((await purchaseTicket(db, gateway, partnerInput(event.id))).ok).toBe(
      true,
    );
    expect((await purchaseTicket(db, gateway, partnerInput(event.id))).ok).toBe(
      false,
    );
    await updateEvent(db, event.id, {
      name: event.name,
      venue: event.venue,
      startsAt: toLocalInputValue(event.startsAt),
      capacity: "2",
      price: "50,00",
    });
    expect((await purchaseTicket(db, gateway, partnerInput(event.id))).ok).toBe(
      true,
    );
    expect(await purchaseTicket(db, gateway, partnerInput(event.id))).toEqual({
      ok: false,
      reason: "sold_out",
    });
  });

  it("compras de eventos diferentes não se bloqueiam", async () => {
    const held = await newEvent();
    const free = await newEvent();
    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: () => void = () => {};
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const holding: PaymentGateway = {
      async charge() {
        locked();
        await hold;
      },
    };
    const slow = purchaseTicket(db, holding, partnerInput(held.id));
    await isLocked;
    // Com o primeiro evento travado no meio da compra, o segundo vende.
    const other = await purchaseTicket(db, gateway, partnerInput(free.id));
    expect(other.ok).toBe(true);
    release();
    expect((await slow).ok).toBe(true);
  });
});
