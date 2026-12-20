import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import {
  findTicketByCode,
  findTicketById,
  listTicketsByBuyer,
  newTicketCode,
  normalizeTicketCode,
  TICKET_STATUS_LABELS,
  toApiStatus,
} from "./tickets.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id });
}

describe("rótulos e valores de status", () => {
  it("TICKET_STATUS_LABELS traz os rótulos do brief", () => {
    expect(TICKET_STATUS_LABELS).toEqual({
      PENDING: "pendente",
      CONFIRMED: "confirmado",
      DECLINED: "recusado",
      CANCELLED: "cancelado",
      REFUNDED: "estornado",
    });
  });

  it.each([
    ["PENDING", "pending"],
    ["CONFIRMED", "confirmed"],
    ["DECLINED", "declined"],
    ["CANCELLED", "cancelled"],
    ["REFUNDED", "refunded"],
  ] as const)("toApiStatus(%s) é %s", (status, value) => {
    expect(toApiStatus(status)).toBe(value);
  });
});

describe("newTicketCode", () => {
  it("gera 8 caracteres do alfabeto sem I, O, 0 e 1", () => {
    const codes = Array.from({ length: 2000 }, () => newTicketCode());
    for (const code of codes) {
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    }
    expect(new Set(codes).size).toBe(2000);
    // Todo caractere do alfabeto aparece.
    expect(new Set(codes.join("")).size).toBe(32);
  });
});

describe("normalizeTicketCode", () => {
  it.each([
    ["k7q2m9xa", "K7Q2M9XA"],
    ["  K7Q2M9XA  ", "K7Q2M9XA"],
    ["\tk7Q2m9Xa\n", "K7Q2M9XA"],
    ["", ""],
  ])("%j vira %j", (text, code) => {
    expect(normalizeTicketCode(text)).toBe(code);
  });
});

describe("findTicketById", () => {
  it("devolve o ingresso", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    expect(await findTicketById(db, ticket.id)).toEqual(ticket);
  });

  it.each(["tkt_naoexiste000", "", "'", "tkt_\u0000", "../x"])(
    "devolve null para o id %j",
    async (id) => {
      expect(await findTicketById(db, id)).toBeNull();
    },
  );
});

describe("findTicketByCode", () => {
  it("acha o ingresso ignorando caixa e espaços nas pontas", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    expect(await findTicketByCode(db, ticket.code)).toEqual(ticket);
    expect(
      await findTicketByCode(db, `  ${ticket.code.toLowerCase()} `),
    ).toEqual(ticket);
  });

  it.each([
    "ZZZZZZZZ",
    "",
    "   ",
    "K7Q2 M9XA",
    "K7Q2M9X",
    "K7Q2M9XAA",
    "K7Q2M9X\u0000",
    "'; DROP TABLE tickets; --",
    "Ｋ７Ｑ２Ｍ９ＸＡ",
  ])("devolve null para o código %j", async (code) => {
    expect(await findTicketByCode(db, code)).toBeNull();
  });

  it("devolve null para o que não é texto", async () => {
    expect(
      await findTicketByCode(db, undefined as unknown as string),
    ).toBeNull();
  });
});

describe("listTicketsByBuyer", () => {
  it("lista só os ingressos da conta, do mais recente para o mais antigo, com o evento", async () => {
    const event = await newEvent();
    const { user: buyer } = await createUser(db, { role: "PARTICIPANT" });
    const { user: other } = await createUser(db, { role: "PARTICIPANT" });
    const first = await createTestTicket(db, {
      eventId: event.id,
      buyerUserId: buyer.id,
    });
    const second = await createTestTicket(db, {
      eventId: event.id,
      buyerUserId: buyer.id,
      status: "DECLINED",
    });
    await db.ticket.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - 60_000) },
    });
    await createTestTicket(db, { eventId: event.id, buyerUserId: other.id });
    await createTestTicket(db, { eventId: event.id, channel: "PARTNER" });

    const tickets = await listTicketsByBuyer(db, buyer.id);
    expect(tickets.map((ticket) => ticket.id)).toEqual([second.id, first.id]);
    expect(tickets[0]?.event).toEqual(event);
    expect(tickets[0]?.buyerEmail).toBe(buyer.email);
  });

  it("devolve lista vazia para conta sem ingresso e para id inseguro", async () => {
    const { user } = await createUser(db, { role: "PARTICIPANT" });
    expect(await listTicketsByBuyer(db, user.id)).toEqual([]);
    expect(await listTicketsByBuyer(db, "usr_\u0000")).toEqual([]);
  });
});
