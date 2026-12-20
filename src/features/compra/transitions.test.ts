import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import { lockEvent } from "../eventos/lock.js";
import { countOccupiedSeats } from "../eventos/occupancy.js";
import type { TicketRecord } from "./tickets.js";
import { applyGatewayResponse, refundAndCancelTickets } from "./transitions.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

type Status = TicketRecord["status"];

async function newEvent() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id });
}

async function statusOf(ticketId: string): Promise<Status | undefined> {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId } });
  return ticket?.status;
}

function respond(
  eventId: string,
  ticketId: string,
  outcome: "APPROVED" | "DECLINED",
) {
  return db.$transaction(async (tx) => {
    await lockEvent(tx, eventId);
    return applyGatewayResponse(tx, ticketId, outcome);
  });
}

function cancel(eventId: string) {
  return db.$transaction(async (tx) => {
    await lockEvent(tx, eventId);
    return refundAndCancelTickets(tx, eventId);
  });
}

describe("applyGatewayResponse", () => {
  it("aprovação confirma o ingresso pendente", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    expect(await respond(event.id, ticket.id, "APPROVED")).toBe(true);
    expect(await statusOf(ticket.id)).toBe("CONFIRMED");
    expect(await countOccupiedSeats(db, event.id)).toBe(1);
  });

  it("recusa deixa o ingresso recusado e libera a vaga", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    expect(await countOccupiedSeats(db, event.id)).toBe(1);
    expect(await respond(event.id, ticket.id, "DECLINED")).toBe(true);
    expect(await statusOf(ticket.id)).toBe("DECLINED");
    expect(await countOccupiedSeats(db, event.id)).toBe(0);
  });

  const SETTLED: Status[] = ["CONFIRMED", "DECLINED", "CANCELLED", "REFUNDED"];
  for (const status of SETTLED) {
    for (const outcome of ["APPROVED", "DECLINED"] as const) {
      it(`não muda ingresso ${status} com a resposta ${outcome}`, async () => {
        const event = await newEvent();
        const ticket = await createTestTicket(db, {
          eventId: event.id,
          status,
        });
        expect(await respond(event.id, ticket.id, outcome)).toBe(false);
        const after = await db.ticket.findUnique({ where: { id: ticket.id } });
        expect(after?.status).toBe(status);
        expect(after?.updatedAt).toEqual(ticket.updatedAt);
      });
    }
  }

  it("só muda o ingresso informado", async () => {
    const event = await newEvent();
    const target = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    const other = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    await respond(event.id, target.id, "APPROVED");
    expect(await statusOf(target.id)).toBe("CONFIRMED");
    expect(await statusOf(other.id)).toBe("PENDING");
  });

  it("a segunda resposta para o mesmo ingresso não muda nada", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    expect(await respond(event.id, ticket.id, "DECLINED")).toBe(true);
    expect(await respond(event.id, ticket.id, "APPROVED")).toBe(false);
    expect(await statusOf(ticket.id)).toBe("DECLINED");
  });

  it.each(["tkt_naoexiste000", "", "'", "tkt_\u0000"])(
    "devolve false para o id %j",
    async (id) => {
      const event = await newEvent();
      expect(await respond(event.id, id, "APPROVED")).toBe(false);
    },
  );

  it("devolve false para um desfecho desconhecido", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    expect(await respond(event.id, ticket.id, "OUTRO" as "APPROVED")).toBe(
      false,
    );
    expect(await statusOf(ticket.id)).toBe("PENDING");
  });
});

describe("refundAndCancelTickets", () => {
  it("estorna os confirmados, cancela os pendentes e não toca nos outros", async () => {
    const event = await newEvent();
    const other = await newEvent();
    const make = (eventId: string, status: Status, checkedIn = false) =>
      createTestTicket(db, { eventId, status, checkedIn });
    const confirmed = await make(event.id, "CONFIRMED");
    const checkedIn = await make(event.id, "CONFIRMED", true);
    const pending = await make(event.id, "PENDING");
    const partner = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
      channel: "PARTNER",
    });
    const declined = await make(event.id, "DECLINED");
    const cancelled = await make(event.id, "CANCELLED");
    const refunded = await make(event.id, "REFUNDED");
    const elsewhere = await make(other.id, "CONFIRMED");
    const elsewherePending = await make(other.id, "PENDING");

    expect(await cancel(event.id)).toEqual({ refunded: 2, cancelled: 2 });

    expect(await statusOf(confirmed.id)).toBe("REFUNDED");
    expect(await statusOf(checkedIn.id)).toBe("REFUNDED");
    expect(await statusOf(pending.id)).toBe("CANCELLED");
    expect(await statusOf(partner.id)).toBe("CANCELLED");
    expect(await statusOf(declined.id)).toBe("DECLINED");
    expect(await statusOf(cancelled.id)).toBe("CANCELLED");
    expect(await statusOf(refunded.id)).toBe("REFUNDED");
    expect(await statusOf(elsewhere.id)).toBe("CONFIRMED");
    expect(await statusOf(elsewherePending.id)).toBe("PENDING");
    expect(await countOccupiedSeats(db, event.id)).toBe(0);
  });

  it("rodar de novo não muda mais nada", async () => {
    const event = await newEvent();
    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    expect(await cancel(event.id)).toEqual({ refunded: 1, cancelled: 1 });
    expect(await cancel(event.id)).toEqual({ refunded: 0, cancelled: 0 });
  });

  it("devolve zeros para evento sem ingresso, inexistente ou de id inseguro", async () => {
    const event = await newEvent();
    const zeros = { refunded: 0, cancelled: 0 };
    expect(await cancel(event.id)).toEqual(zeros);
    expect(await cancel("evt_naoexiste000")).toEqual(zeros);
    expect(await cancel("evt_\u0000")).toEqual(zeros);
  });
});

describe("resposta do gateway depois do cancelamento (R11)", () => {
  it.each(["APPROVED", "DECLINED"] as const)(
    "a resposta %s não muda o ingresso cancelado nem o estornado",
    async (outcome) => {
      const event = await newEvent();
      const wasPending = await createTestTicket(db, {
        eventId: event.id,
        status: "PENDING",
      });
      const wasConfirmed = await createTestTicket(db, {
        eventId: event.id,
        status: "CONFIRMED",
      });
      await cancel(event.id);

      expect(await respond(event.id, wasPending.id, outcome)).toBe(false);
      expect(await respond(event.id, wasConfirmed.id, outcome)).toBe(false);
      expect(await statusOf(wasPending.id)).toBe("CANCELLED");
      expect(await statusOf(wasConfirmed.id)).toBe("REFUNDED");
      expect(await countOccupiedSeats(db, event.id)).toBe(0);
    },
  );

  it("resposta e cancelamento simultâneos nunca deixam o ingresso ocupando vaga", async () => {
    for (let round = 0; round < 20; round++) {
      const event = await newEvent();
      const tickets = await Promise.all(
        Array.from({ length: 4 }, () =>
          createTestTicket(db, { eventId: event.id, status: "PENDING" }),
        ),
      );
      await Promise.all([
        ...tickets.map((ticket, index) =>
          respond(event.id, ticket.id, index % 2 ? "APPROVED" : "DECLINED"),
        ),
        cancel(event.id),
      ]);
      const after = await db.ticket.findMany({ where: { eventId: event.id } });
      for (const ticket of after) {
        expect(["CANCELLED", "REFUNDED", "DECLINED"]).toContain(ticket.status);
      }
      expect(await countOccupiedSeats(db, event.id)).toBe(0);
    }
  });
});
