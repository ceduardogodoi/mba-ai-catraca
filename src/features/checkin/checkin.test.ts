import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import { createTestTicket } from "../../test/tickets.js";
import type { TicketRecord } from "../compra/tickets.js";
import { CHECKIN_MESSAGES, checkIn } from "./checkin.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(options: Omit<TestEventOptions, "organizerId"> = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, ...options });
}

function reload(ticket: TicketRecord) {
  return db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
}

// O ingresso ficou exatamente como estava: sem marca nova e sem outro status.
async function expectUntouched(ticket: TicketRecord) {
  const now = await reload(ticket);
  expect(now.status).toBe(ticket.status);
  expect(now.checkedInAt).toEqual(ticket.checkedInAt);
}

const NOT_CONFIRMED = ["PENDING", "DECLINED", "CANCELLED", "REFUNDED"] as const;
const ALL_STATUSES = ["CONFIRMED", ...NOT_CONFIRMED] as const;

describe("CHECKIN_MESSAGES", () => {
  it("traz as cinco mensagens de R10, literais e na ordem da lista", () => {
    expect(Object.entries(CHECKIN_MESSAGES)).toEqual([
      ["invalid", "Ingresso inválido para este evento"],
      ["event_cancelled", "Evento cancelado"],
      ["not_confirmed", "Ingresso não confirmado"],
      ["already_used", "Ingresso já utilizado"],
      ["admitted", "Entrada liberada"],
    ]);
  });
});

describe("checkIn: os cinco resultados", () => {
  it("admitted: ingresso confirmado sem check-in recebe a marca, e o status não muda", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    const before = Date.now();

    expect(await checkIn(db, event.id, ticket.code)).toBe("admitted");

    const now = await reload(ticket);
    expect(now.status).toBe("CONFIRMED");
    expect(now.checkedInAt).not.toBeNull();
    expect(now.checkedInAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(now.checkedInAt?.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("already_used: o segundo check-in não libera e não mexe na marca", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });

    expect(await checkIn(db, event.id, ticket.code)).toBe("admitted");
    const first = await reload(ticket);
    expect(await checkIn(db, event.id, ticket.code)).toBe("already_used");
    expect(await checkIn(db, event.id, ticket.code)).toBe("already_used");

    const now = await reload(ticket);
    expect(now.checkedInAt).toEqual(first.checkedInAt);
    expect(now.status).toBe("CONFIRMED");
  });

  it.each(NOT_CONFIRMED)(
    "not_confirmed: ingresso %s em evento publicado, sem marca",
    async (status) => {
      const event = await newEvent();
      const ticket = await createTestTicket(db, { eventId: event.id, status });

      expect(await checkIn(db, event.id, ticket.code)).toBe("not_confirmed");

      await expectUntouched(ticket);
      expect((await reload(ticket)).checkedInAt).toBeNull();
    },
  );

  it("not_confirmed vem antes de already_used: ingresso estornado que já tinha a marca", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
      checkedIn: true,
    });

    expect(await checkIn(db, event.id, ticket.code)).toBe("not_confirmed");
    await expectUntouched(ticket);
  });

  it("invalid: código que não existe", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });

    expect(await checkIn(db, event.id, "ZZZZZZZZ")).toBe("invalid");
    await expectUntouched(ticket);
  });

  it("invalid: ingresso de outro evento, inclusive do mesmo organizador, sem marca", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const event = await createTestEvent(db, { organizerId: user.id });
    const sibling = await createTestEvent(db, { organizerId: user.id });
    const stranger = await newEvent();
    const fromSibling = await createTestTicket(db, { eventId: sibling.id });
    const fromStranger = await createTestTicket(db, { eventId: stranger.id });

    expect(await checkIn(db, event.id, fromSibling.code)).toBe("invalid");
    expect(await checkIn(db, event.id, fromStranger.code)).toBe("invalid");

    await expectUntouched(fromSibling);
    await expectUntouched(fromStranger);
    // No evento certo, o mesmo código libera a entrada.
    expect(await checkIn(db, sibling.id, fromSibling.code)).toBe("admitted");
  });

  it("invalid: evento em rascunho não tem ingressos", async () => {
    const draft = await newEvent({ status: "DRAFT" });
    const other = await newEvent();
    const ticket = await createTestTicket(db, { eventId: other.id });

    expect(await checkIn(db, draft.id, ticket.code)).toBe("invalid");
    expect(await checkIn(db, draft.id, "ZZZZZZZZ")).toBe("invalid");
    await expectUntouched(ticket);
  });

  it.each(["evt_naoexiste000", "", "'", "evt_\u0000", "x".repeat(5000)])(
    "invalid: evento inexistente ou de id inseguro (%j)",
    async (eventId) => {
      const event = await newEvent();
      const ticket = await createTestTicket(db, { eventId: event.id });

      expect(await checkIn(db, eventId, ticket.code)).toBe("invalid");
      await expectUntouched(ticket);
    },
  );
});

describe("checkIn: precedência em evento cancelado", () => {
  it("código de outro evento ou inexistente: invalid, antes de event_cancelled", async () => {
    const { user } = await createUser(db, { role: "ORGANIZER" });
    const cancelled = await createTestEvent(db, {
      organizerId: user.id,
      status: "CANCELLED",
    });
    const sibling = await createTestEvent(db, { organizerId: user.id });
    const foreign = await createTestTicket(db, { eventId: sibling.id });

    expect(await checkIn(db, cancelled.id, foreign.code)).toBe("invalid");
    expect(await checkIn(db, cancelled.id, "ZZZZZZZZ")).toBe("invalid");
    expect(await checkIn(db, cancelled.id, "")).toBe("invalid");
    await expectUntouched(foreign);
  });

  it.each(ALL_STATUSES)(
    "ingresso %s do próprio evento: event_cancelled, sem marca",
    async (status) => {
      const event = await newEvent({ status: "CANCELLED" });
      const ticket = await createTestTicket(db, { eventId: event.id, status });

      expect(await checkIn(db, event.id, ticket.code)).toBe("event_cancelled");

      await expectUntouched(ticket);
      expect((await reload(ticket)).checkedInAt).toBeNull();
    },
  );

  it("ingresso confirmado e já usado: event_cancelled, antes de already_used", async () => {
    const event = await newEvent({ status: "CANCELLED" });
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      checkedIn: true,
    });

    expect(await checkIn(db, event.id, ticket.code)).toBe("event_cancelled");
    await expectUntouched(ticket);
  });

  it("o evento vale como está no banco na hora da avaliação", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    await db.event.update({
      where: { id: event.id },
      data: { status: "CANCELLED" },
    });

    expect(await checkIn(db, event.id, ticket.code)).toBe("event_cancelled");
    await expectUntouched(ticket);
  });
});

describe("checkIn: normalização do código", () => {
  it.each([
    ["minúsculas", (code: string) => code.toLowerCase()],
    ["espaços nas pontas", (code: string) => `  ${code}  `],
    [
      "minúsculas com espaços, tabulação e quebra de linha nas pontas",
      (code: string) => ` \t${code.toLowerCase()}\r\n `,
    ],
    [
      "caixa misturada",
      (code: string) => code.slice(0, 4).toLowerCase() + code.slice(4),
    ],
  ])("aceita o código em %s", async (_label, disguise) => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });

    expect(await checkIn(db, event.id, disguise(ticket.code))).toBe("admitted");
    expect((await reload(ticket)).checkedInAt).not.toBeNull();
  });

  it("só as pontas são aparadas: espaço no meio do código é invalid", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    const spaced = ticket.code.split("").join(" ");
    const halved = `${ticket.code.slice(0, 4)} ${ticket.code.slice(4)}`;

    expect(await checkIn(db, event.id, spaced)).toBe("invalid");
    expect(await checkIn(db, event.id, halved)).toBe("invalid");
    await expectUntouched(ticket);
  });

  it.each([
    ["vazio", ""],
    ["só espaços", "    "],
    ["injeção de SQL", "' OR 1=1 --"],
    ["curinga de LIKE", "%%%%%%%%"],
    ["texto enorme", "A".repeat(5000)],
    ["texto enorme com espaços", " ".repeat(5000)],
    ["NUL", "\u0000"],
    ["NUL no meio", "ABCD\u0000EFG"],
    [
      "caracteres de controle",
      "\u0001\u0002\u001b\u007f\u0008\u000c\u0085\u2028",
    ],
    ["fora do alfabeto do código", "ABCDEFG0"],
    ["acentos e emoji", "ÁÉÍÓÚÇÃ🎟"],
    ["par substituto solto", "\ud800ABCDEFG"],
    ["curto demais", "ABCDEFG"],
    ["longo demais", "ABCDEFGHJ"],
  ])("entrada hostil (%s) é invalid, sem erro", async (_label, code) => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });

    expect(await checkIn(db, event.id, code)).toBe("invalid");
    await expectUntouched(ticket);
  });

  it("um código com sufixo ou prefixo a mais não acha o ingresso", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });

    expect(await checkIn(db, event.id, `${ticket.code}A`)).toBe("invalid");
    expect(await checkIn(db, event.id, `A${ticket.code}`)).toBe("invalid");
    expect(await checkIn(db, event.id, `${ticket.code}\u0000`)).toBe("invalid");
    await expectUntouched(ticket);
  });

  it("valor que não é texto é invalid, sem erro", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });

    for (const value of [undefined, null, 42, {}, [ticket.code]]) {
      expect(await checkIn(db, event.id, value as unknown as string)).toBe(
        "invalid",
      );
    }
    await expectUntouched(ticket);
  });
});

describe("checkIn: isolamento", () => {
  it("só o ingresso do código recebe a marca", async () => {
    const event = await newEvent();
    const target = await createTestTicket(db, { eventId: event.id });
    const neighbour = await createTestTicket(db, { eventId: event.id });

    expect(await checkIn(db, event.id, target.code)).toBe("admitted");

    await expectUntouched(neighbour);
    expect(
      await db.ticket.count({
        where: { eventId: event.id, checkedInAt: { not: null } },
      }),
    ).toBe(1);
  });
});
