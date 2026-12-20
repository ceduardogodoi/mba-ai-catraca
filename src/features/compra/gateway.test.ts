import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import {
  createTestTicket,
  instantGateway,
  settleGateway,
} from "../../test/tickets.js";
import { countOccupiedSeats } from "../eventos/occupancy.js";
import {
  createSimulatedGateway,
  type PaymentGateway,
  processDueCharges,
  simulatedResponseFor,
} from "./gateway.js";
import type { TicketRecord } from "./tickets.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id });
}

// Um ingresso com a cobrança registrada, como a compra faz.
async function charged(
  eventId: string,
  gateway: PaymentGateway,
  cardNumber: string,
  status: TicketRecord["status"] = "PENDING",
) {
  const ticket = await createTestTicket(db, { eventId, status });
  await db.$transaction((tx) =>
    gateway.charge(tx, { ticketId: ticket.id, cardNumber }),
  );
  const charge = await db.simulatedGatewayCharge.findUniqueOrThrow({
    where: { ticketId: ticket.id },
  });
  return { ticket, charge };
}

async function reload(ticketId: string) {
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    include: { gatewayCharge: true },
  });
  return {
    status: ticket.status,
    deliveredAt: ticket.gatewayCharge?.deliveredAt,
  };
}

const TABLE = [
  ["4000000000000001", "APPROVED", 2_000, 4_000],
  ["4000000000000002", "DECLINED", 2_000, 4_000],
  ["4000000000000003", "APPROVED", 31_000, 38_000],
  ["4000000000000004", "DECLINED", 31_000, 38_000],
  ["4000000000001234", "DECLINED", 2_000, 4_000],
  ["4000000000000000", "DECLINED", 2_000, 4_000],
  ["4000000000010010", "DECLINED", 2_000, 4_000],
  ["0001000100010005", "DECLINED", 2_000, 4_000],
  ["1111111111110003", "APPROVED", 31_000, 38_000],
] as const;

describe("simulatedResponseFor", () => {
  it.each(TABLE)(
    "cartão %s: %s, entre %i e %i ms",
    (cardNumber, outcome, minDelayMs, maxDelayMs) => {
      expect(simulatedResponseFor(cardNumber)).toEqual({
        outcome,
        minDelayMs,
        maxDelayMs,
      });
    },
  );

  it("as faixas cabem na tabela do brief com folga para o worker", () => {
    for (const [cardNumber] of TABLE) {
      const { minDelayMs, maxDelayMs } = simulatedResponseFor(cardNumber);
      const slow = minDelayMs > 10_000;
      expect(minDelayMs).toBeGreaterThanOrEqual(slow ? 30_000 : 2_000);
      // Pelo menos 1 s entre o maior atraso e o limite do brief.
      expect(maxDelayMs).toBeLessThanOrEqual(slow ? 39_000 : 4_000);
    }
  });
});

describe("createSimulatedGateway", () => {
  it.each(TABLE)(
    "com a escala padrão, o cartão %s grava %s com a resposta devida entre %i e %i ms",
    async (cardNumber, outcome, minDelayMs, maxDelayMs) => {
      const event = await newEvent();
      const gateway = createSimulatedGateway();
      for (let i = 0; i < 15; i++) {
        const before = Date.now();
        const { ticket, charge } = await charged(event.id, gateway, cardNumber);
        const after = Date.now();

        expect(charge.outcome).toBe(outcome);
        expect(charge.deliveredAt).toBeNull();
        expect(charge.id).toMatch(/^chg_[a-z2-7]{12}$/);
        expect(charge.dueAt.getTime()).toBeGreaterThanOrEqual(
          before + minDelayMs,
        );
        expect(charge.dueAt.getTime()).toBeLessThanOrEqual(after + maxDelayMs);
        // Registrar a cobrança não muda o ingresso.
        expect((await reload(ticket.id)).status).toBe("PENDING");
      }
    },
  );

  it("sorteia atrasos diferentes dentro da faixa", async () => {
    const event = await newEvent();
    const gateway = createSimulatedGateway();
    const delays = new Set<number>();
    for (let i = 0; i < 10; i++) {
      const { charge } = await charged(event.id, gateway, "4000000000000001");
      delays.add(charge.dueAt.getTime() - charge.createdAt.getTime());
    }
    expect(delays.size).toBeGreaterThan(1);
  });

  it("com escala zero, a resposta é devida na hora", async () => {
    const event = await newEvent();
    for (const cardNumber of ["4000000000000001", "4000000000000003"]) {
      const before = Date.now();
      const { charge } = await charged(event.id, instantGateway(), cardNumber);
      expect(charge.dueAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(charge.dueAt.getTime()).toBeLessThanOrEqual(Date.now());
    }
  });

  it("a escala multiplica o atraso", async () => {
    const event = await newEvent();
    const gateway = createSimulatedGateway({ delayScale: 0.01 });
    const before = Date.now();
    const { charge } = await charged(event.id, gateway, "4000000000000003");
    expect(charge.dueAt.getTime()).toBeGreaterThanOrEqual(before + 310);
    expect(charge.dueAt.getTime()).toBeLessThanOrEqual(Date.now() + 380);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    "escala inválida (%s) vale como a padrão",
    async (delayScale) => {
      const event = await newEvent();
      const gateway = createSimulatedGateway({ delayScale });
      const before = Date.now();
      const { charge } = await charged(event.id, gateway, "4000000000000001");
      expect(charge.dueAt.getTime()).toBeGreaterThanOrEqual(before + 2_000);
      expect(charge.dueAt.getTime()).toBeLessThanOrEqual(Date.now() + 4_000);
    },
  );

  it("não grava o número do cartão em nenhuma coluna", async () => {
    const event = await newEvent();
    const { ticket } = await charged(
      event.id,
      createSimulatedGateway(),
      "4929123456780001",
    );
    const rows = await db.$queryRaw<{ line: string }[]>`
      SELECT t::text || c::text AS line
      FROM tickets t JOIN simulated_gateway_charges c ON c.ticket_id = t.id
      WHERE t.id = ${ticket.id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.line).not.toContain("4929");
    expect(rows[0]?.line).not.toContain("0001");
  });

  it("a cobrança some junto se a transação da compra falhar", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    const attempt = db.$transaction(async (tx) => {
      await instantGateway().charge(tx, {
        ticketId: ticket.id,
        cardNumber: "4000000000000001",
      });
      throw new Error("desfaz");
    });
    await expect(attempt).rejects.toThrow("desfaz");
    expect(
      await db.simulatedGatewayCharge.count({ where: { ticketId: ticket.id } }),
    ).toBe(0);
  });
});

describe("processDueCharges", () => {
  it("só entrega as cobranças vencidas", async () => {
    const event = await newEvent();
    const gateway = createSimulatedGateway();
    const fast = await charged(event.id, gateway, "4000000000000001");
    const slow = await charged(event.id, gateway, "4000000000000003");
    const scope = { eventId: event.id };

    // Agora, nenhuma venceu.
    expect(await processDueCharges(db, scope)).toBe(0);
    expect(await reload(fast.ticket.id)).toEqual({
      status: "PENDING",
      deliveredAt: null,
    });

    // Um milissegundo antes do vencimento da rápida: ainda nada.
    const justBefore = new Date(fast.charge.dueAt.getTime() - 1);
    expect(await processDueCharges(db, { ...scope, now: justBefore })).toBe(0);
    expect((await reload(fast.ticket.id)).status).toBe("PENDING");

    // No vencimento da rápida: só ela.
    const before = Date.now();
    expect(
      await processDueCharges(db, { ...scope, now: fast.charge.dueAt }),
    ).toBe(1);
    const delivered = await reload(fast.ticket.id);
    expect(delivered.status).toBe("CONFIRMED");
    expect(delivered.deliveredAt?.getTime()).toBeGreaterThanOrEqual(before);
    expect(await reload(slow.ticket.id)).toEqual({
      status: "PENDING",
      deliveredAt: null,
    });

    // No vencimento da lenta: a que faltava.
    expect(
      await processDueCharges(db, { ...scope, now: slow.charge.dueAt }),
    ).toBe(1);
    expect((await reload(slow.ticket.id)).status).toBe("CONFIRMED");

    // Nada mais a entregar.
    expect(await settleGateway(db, scope)).toBe(0);
  });

  it("aprovação confirma; recusa deixa recusado e libera a vaga", async () => {
    const event = await newEvent();
    const gateway = instantGateway();
    const approved = await charged(event.id, gateway, "4000000000000001");
    const declined = await charged(event.id, gateway, "4000000000000002");
    const other = await charged(event.id, gateway, "4000000000009999");
    expect(await countOccupiedSeats(db, event.id)).toBe(3);

    expect(await processDueCharges(db, { eventId: event.id })).toBe(3);

    expect((await reload(approved.ticket.id)).status).toBe("CONFIRMED");
    expect((await reload(declined.ticket.id)).status).toBe("DECLINED");
    expect((await reload(other.ticket.id)).status).toBe("DECLINED");
    expect(await countOccupiedSeats(db, event.id)).toBe(1);
  });

  it.each(["CANCELLED", "REFUNDED", "CONFIRMED", "DECLINED"] as const)(
    "resposta para ingresso %s não muda o status e marca a cobrança como entregue",
    async (status) => {
      const event = await newEvent();
      const approved = await charged(
        event.id,
        instantGateway(),
        "4000000000000001",
        status,
      );
      const declined = await charged(
        event.id,
        instantGateway(),
        "4000000000000002",
        status,
      );

      expect(await processDueCharges(db, { eventId: event.id })).toBe(2);

      for (const { ticket } of [approved, declined]) {
        const after = await reload(ticket.id);
        expect(after.status).toBe(status);
        expect(after.deliveredAt).toBeInstanceOf(Date);
      }
      // Entregue uma vez, não volta à fila.
      expect(await settleGateway(db, { eventId: event.id })).toBe(0);
    },
  );

  it("execuções simultâneas entregam cada cobrança uma vez só", async () => {
    for (let round = 0; round < 10; round++) {
      const event = await newEvent();
      const gateway = instantGateway();
      const created = [];
      for (let i = 0; i < 12; i++) {
        created.push(
          await charged(
            event.id,
            gateway,
            i % 2 ? "4000000000000001" : "4000000000000002",
          ),
        );
      }

      const counts = await Promise.all(
        Array.from({ length: 4 }, () =>
          processDueCharges(db, { eventId: event.id }),
        ),
      );

      // Cada execução conta só o que ela mesma entregou.
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(12);
      for (const [index, { ticket }] of created.entries()) {
        const after = await reload(ticket.id);
        expect(after.status).toBe(index % 2 ? "CONFIRMED" : "DECLINED");
        expect(after.deliveredAt).toBeInstanceOf(Date);
      }
      expect(await countOccupiedSeats(db, event.id)).toBe(6);
      expect(await processDueCharges(db, { eventId: event.id })).toBe(0);
    }
  });

  it("restrita a um evento, não entrega cobranças de outro", async () => {
    const event = await newEvent();
    const other = await newEvent();
    const gateway = createSimulatedGateway();
    const mine = await charged(event.id, gateway, "4000000000000001");
    const theirs = await charged(other.id, gateway, "4000000000000001");

    expect(await settleGateway(db, { eventId: event.id })).toBe(1);
    expect((await reload(mine.ticket.id)).status).toBe("CONFIRMED");
    expect(await reload(theirs.ticket.id)).toEqual({
      status: "PENDING",
      deliveredAt: null,
    });
    expect(await settleGateway(db, { eventId: "evt_\u0000" })).toBe(0);
    expect(await settleGateway(db, { eventId: "evt_naoexiste000" })).toBe(0);
  });

  // Os testes dividem o banco, e uma execução sem restrição entregaria as
  // cobranças dos outros. Aqui ela roda com um instante em que nada venceu;
  // a entrega sem restrição de verdade é exercitada com o produto de pé.
  it("sem restrição e sem nada vencido, não entrega nada", async () => {
    const event = await newEvent();
    const { ticket } = await charged(
      event.id,
      instantGateway(),
      "4000000000000001",
    );
    expect(await processDueCharges(db, { now: new Date(0) })).toBe(0);
    expect((await reload(ticket.id)).deliveredAt).toBeNull();
  });
});

describe("settleGateway", () => {
  it("entrega as cobranças pendentes, vencidas ou não", async () => {
    const event = await newEvent();
    const gateway = createSimulatedGateway();
    const slowApproved = await charged(event.id, gateway, "4000000000000003");
    const slowDeclined = await charged(event.id, gateway, "4000000000000004");

    expect(await settleGateway(db, { eventId: event.id })).toBe(2);
    expect((await reload(slowApproved.ticket.id)).status).toBe("CONFIRMED");
    expect((await reload(slowDeclined.ticket.id)).status).toBe("DECLINED");
  });
});
