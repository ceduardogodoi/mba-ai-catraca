import { afterAll, describe, expect, it } from "vitest";
import { newId } from "../../shared/ids.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import {
  countOccupiedSeats,
  countOccupiedSeatsByEvent,
} from "../eventos/occupancy.js";
import { availableSeats, availableSeatsByEvent } from "./seats.js";
import { newTicketCode } from "./tickets.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

type EventOptions = {
  capacity?: number;
  status?: "DRAFT" | "PUBLISHED" | "CANCELLED";
};

async function newEvent(options: EventOptions = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, ...options });
}

const STATUSES = [
  ["PENDING", 1],
  ["CONFIRMED", 1],
  ["DECLINED", 0],
  ["CANCELLED", 0],
  ["REFUNDED", 0],
] as const;

describe("countOccupiedSeats", () => {
  it("é zero em evento sem ingresso", async () => {
    const event = await newEvent();
    expect(await countOccupiedSeats(db, event.id)).toBe(0);
  });

  it.each(STATUSES)(
    "ingresso %s conta %i vaga ocupada",
    async (status, expected) => {
      const event = await newEvent();
      await createTestTicket(db, { eventId: event.id, status });
      expect(await countOccupiedSeats(db, event.id)).toBe(expected);
    },
  );

  it("soma pendentes e confirmados, de qualquer canal, e só do evento", async () => {
    const event = await newEvent();
    const other = await newEvent();
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
      channel: "PARTNER",
    });
    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    await createTestTicket(db, {
      eventId: event.id,
      status: "CONFIRMED",
      checkedIn: true,
    });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    await createTestTicket(db, { eventId: other.id, status: "CONFIRMED" });

    expect(await countOccupiedSeats(db, event.id)).toBe(4);
    expect(await countOccupiedSeats(db, other.id)).toBe(1);
  });

  it("aceita o cliente de uma transação e enxerga o que ela gravou", async () => {
    const event = await newEvent();
    const attempt = db.$transaction(async (tx) => {
      expect(await countOccupiedSeats(tx, event.id)).toBe(0);
      await tx.ticket.create({
        data: {
          id: newId("tkt"),
          code: newTicketCode(),
          eventId: event.id,
          channel: "WEB",
          buyerEmail: "ana@example.com",
          pricePaidCents: 100,
        },
      });
      expect(await countOccupiedSeats(tx, event.id)).toBe(1);
      // Fora da transação, o ingresso ainda não existe.
      expect(await countOccupiedSeats(db, event.id)).toBe(0);
      throw new Error("desfaz");
    });
    await expect(attempt).rejects.toThrow("desfaz");
    expect(await countOccupiedSeats(db, event.id)).toBe(0);
  });

  it.each(["evt_naoexiste000", "", "'", "evt_\u0000"])(
    "é zero para o id %j",
    async (id) => {
      expect(await countOccupiedSeats(db, id)).toBe(0);
    },
  );
});

describe("countOccupiedSeatsByEvent", () => {
  it("devolve a contagem de cada evento, com zero para quem não tem ingresso", async () => {
    const a = await newEvent();
    const b = await newEvent();
    const empty = await newEvent();
    await createTestTicket(db, { eventId: a.id, status: "PENDING" });
    await createTestTicket(db, { eventId: a.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: a.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: b.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: b.id, status: "REFUNDED" });
    await createTestTicket(db, { eventId: b.id, status: "CANCELLED" });

    const occupied = await countOccupiedSeatsByEvent(db, [
      a.id,
      b.id,
      empty.id,
      "evt_naoexiste000",
      "evt_\u0000",
    ]);
    expect([...occupied]).toEqual([
      [a.id, 2],
      [b.id, 1],
      [empty.id, 0],
      ["evt_naoexiste000", 0],
      ["evt_\u0000", 0],
    ]);
  });

  it("devolve um Map vazio para uma lista vazia", async () => {
    expect((await countOccupiedSeatsByEvent(db, [])).size).toBe(0);
  });

  it("bate com countOccupiedSeats", async () => {
    const event = await newEvent();
    for (const [status] of STATUSES) {
      await createTestTicket(db, { eventId: event.id, status });
    }
    const occupied = await countOccupiedSeatsByEvent(db, [event.id]);
    expect(occupied.get(event.id)).toBe(await countOccupiedSeats(db, event.id));
  });
});

describe("availableSeats", () => {
  it("é a lotação em evento sem ingresso", async () => {
    const event = await newEvent({ capacity: 7 });
    expect(await availableSeats(db, event)).toBe(7);
  });

  it("é a lotação menos pendentes e confirmados", async () => {
    const event = await newEvent({ capacity: 5 });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    expect(await availableSeats(db, event)).toBe(3);
  });

  it("um ingresso pendente já reduz as vagas disponíveis", async () => {
    const event = await newEvent({ capacity: 2 });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    expect(await availableSeats(db, event)).toBe(1);
  });

  it("as vagas disponíveis são zero em evento cancelado, mesmo com lotação livre", async () => {
    const event = await newEvent({ capacity: 10, status: "CANCELLED" });
    expect(await availableSeats(db, event)).toBe(0);

    const withTickets = await newEvent({ capacity: 10, status: "CANCELLED" });
    await createTestTicket(db, { eventId: withTickets.id, status: "REFUNDED" });
    await createTestTicket(db, {
      eventId: withTickets.id,
      status: "CANCELLED",
    });
    expect(await availableSeats(db, withTickets)).toBe(0);
    const byEvent = await availableSeatsByEvent(db, [event, withTickets]);
    expect(byEvent.get(event.id)).toBe(0);
    expect(byEvent.get(withTickets.id)).toBe(0);
  });

  it("vale para rascunho como para publicado", async () => {
    const event = await newEvent({ capacity: 4, status: "DRAFT" });
    expect(await availableSeats(db, event)).toBe(4);
  });

  it("nunca é negativo", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    expect(await availableSeats(db, event)).toBe(0);
    expect((await availableSeatsByEvent(db, [event])).get(event.id)).toBe(0);
  });

  it("usa a lotação do evento recebido", async () => {
    const event = await newEvent({ capacity: 3 });
    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    expect(await availableSeats(db, { ...event, capacity: 8 })).toBe(7);
  });
});

describe("availableSeatsByEvent", () => {
  it("devolve as vagas de cada evento e bate com availableSeats", async () => {
    const full = await newEvent({ capacity: 2 });
    const half = await newEvent({ capacity: 4 });
    const empty = await newEvent({ capacity: 6 });
    const cancelled = await newEvent({ capacity: 9, status: "CANCELLED" });
    await createTestTicket(db, { eventId: full.id, status: "PENDING" });
    await createTestTicket(db, { eventId: full.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: half.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: half.id, status: "PENDING" });
    await createTestTicket(db, { eventId: half.id, status: "DECLINED" });

    const events = [full, half, empty, cancelled];
    const seats = await availableSeatsByEvent(db, events);
    expect([...seats]).toEqual([
      [full.id, 0],
      [half.id, 2],
      [empty.id, 6],
      [cancelled.id, 0],
    ]);
    for (const event of events) {
      expect(seats.get(event.id)).toBe(await availableSeats(db, event));
    }
  });

  it("devolve um Map vazio para uma lista vazia", async () => {
    expect((await availableSeatsByEvent(db, [])).size).toBe(0);
  });
});
