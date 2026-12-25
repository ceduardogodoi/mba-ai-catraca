import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import {
  createTestTicket,
  instantGateway,
  settleGateway,
} from "../../test/tickets.js";
import { createSimulatedGateway } from "../compra/gateway.js";
import { purchaseTicket } from "../compra/purchase.js";
import { cancelEvent } from "./cancel.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(status: "PUBLISHED" | "DRAFT" | "CANCELLED") {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, status });
}

function statusOfEvent(eventId: string) {
  return db.event
    .findUniqueOrThrow({ where: { id: eventId } })
    .then((event) => event.status);
}

async function reload(ticketId: string) {
  return db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
}

async function buy(eventId: string, cardNumber: string, slow = false) {
  const result = await purchaseTicket(
    db,
    // O gateway padrão segue a tabela do brief: a resposta só é devida em
    // segundos, então o ingresso fica pendente até `settleGateway`.
    slow ? createSimulatedGateway() : instantGateway(),
    {
      eventId,
      cardNumber,
      channel: "PARTNER",
      buyerUserId: null,
      buyerEmail: "comprador@teste.example",
    },
  );
  if (!result.ok) {
    throw new Error(`Compra recusada: ${result.reason}`);
  }
  return result.ticket;
}

describe("cancelEvent", () => {
  it("evento publicado: grava CANCELLED, estorna os confirmados e cancela os pendentes", async () => {
    const event = await newEvent("PUBLISHED");
    const confirmed = await createTestTicket(db, { eventId: event.id });
    const checkedIn = await createTestTicket(db, {
      eventId: event.id,
      checkedIn: true,
    });
    const pending = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    const declined = await createTestTicket(db, {
      eventId: event.id,
      status: "DECLINED",
    });
    const refunded = await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
    });
    const cancelled = await createTestTicket(db, {
      eventId: event.id,
      status: "CANCELLED",
    });

    const result = await cancelEvent(db, event.id);

    expect(result).toEqual({
      ok: true,
      alreadyCancelled: false,
      refunded: 2,
      cancelled: 1,
    });
    expect(await statusOfEvent(event.id)).toBe("CANCELLED");
    expect((await reload(confirmed.id)).status).toBe("REFUNDED");
    expect((await reload(pending.id)).status).toBe("CANCELLED");
    expect((await reload(declined.id)).status).toBe("DECLINED");
    expect((await reload(refunded.id)).status).toBe("REFUNDED");
    expect((await reload(cancelled.id)).status).toBe("CANCELLED");
    // A marca de check-in não é apagada.
    const after = await reload(checkedIn.id);
    expect(after.status).toBe("REFUNDED");
    expect(after.checkedInAt).toEqual(checkedIn.checkedInAt);
  });

  it("evento publicado sem ingressos: cancela com as contagens zeradas", async () => {
    const event = await newEvent("PUBLISHED");

    expect(await cancelEvent(db, event.id)).toEqual({
      ok: true,
      alreadyCancelled: false,
      refunded: 0,
      cancelled: 0,
    });
    expect(await statusOfEvent(event.id)).toBe("CANCELLED");
  });

  it("não toca nos ingressos nem no status de outro evento", async () => {
    const event = await newEvent("PUBLISHED");
    const other = await newEvent("PUBLISHED");
    const foreignConfirmed = await createTestTicket(db, { eventId: other.id });
    const foreignPending = await createTestTicket(db, {
      eventId: other.id,
      status: "PENDING",
    });

    await cancelEvent(db, event.id);

    expect(await statusOfEvent(other.id)).toBe("PUBLISHED");
    expect((await reload(foreignConfirmed.id)).status).toBe("CONFIRMED");
    expect((await reload(foreignPending.id)).status).toBe("PENDING");
  });

  it("rascunho: not_published, sem mudar o evento nem os ingressos", async () => {
    const event = await newEvent("DRAFT");
    const confirmed = await createTestTicket(db, { eventId: event.id });
    const pending = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });

    expect(await cancelEvent(db, event.id)).toEqual({
      ok: false,
      reason: "not_published",
    });
    expect(await statusOfEvent(event.id)).toBe("DRAFT");
    expect((await reload(confirmed.id)).status).toBe("CONFIRMED");
    expect((await reload(pending.id)).status).toBe("PENDING");
  });

  it.each([
    "evt_naoexiste000",
    "",
    "1' OR '1'='1",
    "../etc/passwd",
    "evt_\u0000",
  ])("evento inexistente ou de id inseguro (%j): not_found", async (id) => {
    expect(await cancelEvent(db, id)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("já cancelado: alreadyCancelled, sem tocar de novo nos ingressos", async () => {
    const event = await newEvent("PUBLISHED");
    const before = await createTestTicket(db, { eventId: event.id });
    await cancelEvent(db, event.id);
    // Ingressos que não deveriam existir em evento cancelado: se o segundo
    // cancelamento rodasse a transição de novo, eles mudariam.
    const lateConfirmed = await createTestTicket(db, { eventId: event.id });
    const latePending = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });

    const again = await cancelEvent(db, event.id);

    expect(again).toEqual({
      ok: true,
      alreadyCancelled: true,
      refunded: 0,
      cancelled: 0,
    });
    expect(await statusOfEvent(event.id)).toBe("CANCELLED");
    expect((await reload(before.id)).status).toBe("REFUNDED");
    expect((await reload(lateConfirmed.id)).status).toBe("CONFIRMED");
    expect((await reload(latePending.id)).status).toBe("PENDING");
  });

  it("dois cancelamentos simultâneos: um cancela, o outro encontra cancelado", async () => {
    const event = await newEvent("PUBLISHED");
    await createTestTicket(db, { eventId: event.id });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });

    const results = await Promise.all([
      cancelEvent(db, event.id),
      cancelEvent(db, event.id),
      cancelEvent(db, event.id),
    ]);

    expect(results.filter((r) => r.ok && !r.alreadyCancelled)).toEqual([
      { ok: true, alreadyCancelled: false, refunded: 1, cancelled: 1 },
    ]);
    expect(results.filter((r) => r.ok && r.alreadyCancelled)).toHaveLength(2);
  });
});

describe("resposta do gateway depois do cancelamento (F07-C04)", () => {
  it.each([
    ["aprovação", "4000000000000003"],
    ["recusa", "4000000000000004"],
  ])(
    "%s tardia: o ingresso continua CANCELLED e a cobrança é marcada como entregue",
    async (_name, cardNumber) => {
      const event = await newEvent("PUBLISHED");
      const ticket = await buy(event.id, cardNumber, true);
      expect(ticket.status).toBe("PENDING");

      expect(await cancelEvent(db, event.id)).toEqual({
        ok: true,
        alreadyCancelled: false,
        refunded: 0,
        cancelled: 1,
      });
      expect((await reload(ticket.id)).status).toBe("CANCELLED");

      // A resposta chega: é entregue, e não muda nada.
      expect(await settleGateway(db, { eventId: event.id })).toBe(1);

      expect((await reload(ticket.id)).status).toBe("CANCELLED");
      const charge = await db.simulatedGatewayCharge.findFirstOrThrow({
        where: { ticketId: ticket.id },
      });
      expect(charge.deliveredAt).not.toBeNull();
      // Não volta à fila.
      expect(await settleGateway(db, { eventId: event.id })).toBe(0);
    },
  );

  it("ingresso confirmado pelo gateway antes do cancelamento vira REFUNDED e assim fica", async () => {
    const event = await newEvent("PUBLISHED");
    const approved = await buy(event.id, "4000000000000001");
    const declined = await buy(event.id, "4000000000000002");
    await settleGateway(db, { eventId: event.id });
    expect((await reload(approved.id)).status).toBe("CONFIRMED");
    const slow = await buy(event.id, "4000000000000003", true);

    expect(await cancelEvent(db, event.id)).toEqual({
      ok: true,
      alreadyCancelled: false,
      refunded: 1,
      cancelled: 1,
    });
    await settleGateway(db, { eventId: event.id });

    expect((await reload(approved.id)).status).toBe("REFUNDED");
    expect((await reload(declined.id)).status).toBe("DECLINED");
    expect((await reload(slow.id)).status).toBe("CANCELLED");
    expect(
      await db.simulatedGatewayCharge.count({
        where: { ticket: { eventId: event.id }, deliveredAt: null },
      }),
    ).toBe(0);
  });
});
