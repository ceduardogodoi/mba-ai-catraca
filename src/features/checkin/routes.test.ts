import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket, instantGateway } from "../../test/tickets.js";
import type { TicketRecord } from "../compra/tickets.js";
import { CHECKIN_QUERY_KEYS, outcomeFromQueryKey } from "./checkin.js";

const db = createTestDb();
const app = createApp({ db, gateway: instantGateway() });

afterAll(async () => {
  await db.$disconnect();
});

async function account(role: "ORGANIZER" | "PARTICIPANT") {
  const { user, password } = await createUser(db, { role });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

function checkinPath(eventId: string) {
  return `/organizador/eventos/${eventId}/check-in`;
}

function send(eventId: string, init: RequestInit, cookie?: string) {
  return app.request(checkinPath(eventId), {
    method: "POST",
    ...init,
    headers: { ...init.headers, ...(cookie ? { Cookie: cookie } : {}) },
  });
}

function post(eventId: string, code: string, cookie?: string) {
  return send(eventId, { body: new URLSearchParams({ code }) }, cookie);
}

function resultPath(eventId: string, key: string) {
  return `/organizador/eventos/${eventId}?checkin=${key}`;
}

function reload(ticket: TicketRecord) {
  return db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
}

describe("chaves da query string", () => {
  it("são as cinco da spec, uma por resultado", () => {
    expect(CHECKIN_QUERY_KEYS).toEqual({
      invalid: "invalido",
      event_cancelled: "evento-cancelado",
      not_confirmed: "nao-confirmado",
      already_used: "ja-utilizado",
      admitted: "liberada",
    });
  });

  it("outcomeFromQueryKey só reconhece as chaves da lista", () => {
    for (const [outcome, key] of Object.entries(CHECKIN_QUERY_KEYS)) {
      expect(outcomeFromQueryKey(key)).toBe(outcome);
    }
    for (const key of [
      "",
      "admitted",
      "LIBERADA",
      " liberada",
      "toString",
      "constructor",
      "__proto__",
      null,
      undefined,
      1,
    ]) {
      expect(outcomeFromQueryKey(key)).toBeNull();
    }
  });
});

describe("POST /organizador/eventos/:id/check-in", () => {
  it("dono: 303 com cada chave, na ordem de R10", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const sibling = await createTestEvent(db, { organizerId: owner.user.id });
    const confirmed = await createTestTicket(db, { eventId: event.id });
    const pending = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    const foreign = await createTestTicket(db, { eventId: sibling.id });

    const steps: [string, string][] = [
      [confirmed.code, "liberada"],
      [confirmed.code, "ja-utilizado"],
      [pending.code, "nao-confirmado"],
      [foreign.code, "invalido"],
      ["ZZZZZZZZ", "invalido"],
    ];
    for (const [code, key] of steps) {
      const res = await post(event.id, code, owner.cookie);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(resultPath(event.id, key));
    }

    await db.event.update({
      where: { id: event.id },
      data: { status: "CANCELLED" },
    });
    const cancelledSteps: [string, string][] = [
      [confirmed.code, "evento-cancelado"],
      [pending.code, "evento-cancelado"],
      [foreign.code, "invalido"],
    ];
    for (const [code, key] of cancelledSteps) {
      const res = await post(event.id, code, owner.cookie);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(resultPath(event.id, key));
    }

    expect((await reload(confirmed)).checkedInAt).not.toBeNull();
    expect((await reload(pending)).checkedInAt).toBeNull();
    expect((await reload(foreign)).checkedInAt).toBeNull();
  });

  it("aceita o código em minúsculas e com espaços nas pontas", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: event.id });

    const res = await post(
      event.id,
      `  ${ticket.code.toLowerCase()}  `,
      owner.cookie,
    );

    expect(res.headers.get("location")).toBe(resultPath(event.id, "liberada"));
    expect((await reload(ticket)).checkedInAt).not.toBeNull();
  });

  it("evento em rascunho: todo código é inválido", async () => {
    const owner = await account("ORGANIZER");
    const draft = await createTestEvent(db, {
      organizerId: owner.user.id,
      status: "DRAFT",
    });
    const other = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: other.id });

    const res = await post(draft.id, ticket.code, owner.cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(resultPath(draft.id, "invalido"));
    expect((await reload(ticket)).checkedInAt).toBeNull();
  });

  it.each([
    ["código vazio", { body: new URLSearchParams({ code: "" }) }],
    ["sem o campo code", { body: new URLSearchParams({ outro: "x" }) }],
    ["sem corpo", {}],
    ["injeção de SQL", { body: new URLSearchParams({ code: "' OR 1=1 --" }) }],
    [
      "texto de 5.000 caracteres",
      { body: new URLSearchParams({ code: "A".repeat(5000) }) },
    ],
    [
      "NUL codificado",
      {
        body: "code=%00",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "percentual malformado",
      {
        body: "code=%E0%A4%A&code=%",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "campo repetido",
      {
        body: "code=AAAAAAAA&code=BBBBBBBB",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "campo como lista",
      {
        body: "code[]=AAAAAAAA&code[]=BBBBBBBB",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "JSON",
      {
        body: JSON.stringify({ code: { $ne: null } }),
        headers: { "Content-Type": "application/json" },
      },
    ],
    [
      "multipart malformado",
      {
        body: "lixo",
        headers: { "Content-Type": "multipart/form-data; boundary=x" },
      },
    ],
    [
      "multipart sem boundary",
      { body: "lixo", headers: { "Content-Type": "multipart/form-data" } },
    ],
  ] satisfies [string, RequestInit][])(
    "entrada hostil (%s): inválido, nunca 500",
    async (_label, init) => {
      const owner = await account("ORGANIZER");
      const event = await createTestEvent(db, { organizerId: owner.user.id });
      const ticket = await createTestTicket(db, { eventId: event.id });

      const res = await send(event.id, init, owner.cookie);

      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        resultPath(event.id, "invalido"),
      );
      expect((await reload(ticket)).checkedInAt).toBeNull();
    },
  );

  it("arquivo no campo code (multipart): inválido", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: event.id });
    const form = new FormData();
    form.set("code", new File([ticket.code], "codigo.txt"));

    const res = await send(event.id, { body: form }, owner.cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(resultPath(event.id, "invalido"));
    expect((await reload(ticket)).checkedInAt).toBeNull();
  });

  it("ignora campos extras e a query string: o evento é o da rota", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const sibling = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: sibling.id });

    const res = await app.request(
      `${checkinPath(event.id)}?id=${sibling.id}&eventId=${sibling.id}&checkin=liberada`,
      {
        method: "POST",
        body: new URLSearchParams({
          code: ticket.code,
          eventId: sibling.id,
          id: sibling.id,
          checkin: "liberada",
          status: "CONFIRMED",
        }),
        headers: { Cookie: owner.cookie },
      },
    );

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(resultPath(event.id, "invalido"));
    expect((await reload(ticket)).checkedInAt).toBeNull();
  });

  it("outro organizador: resposta idêntica à de evento inexistente, sem marca", async () => {
    const owner = await account("ORGANIZER");
    const intruder = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: event.id });

    const foreign = await post(event.id, ticket.code, intruder.cookie);
    const missing = await post(
      "evt_naoexiste000",
      ticket.code,
      intruder.cookie,
    );
    const foreignBody = await foreign.text();

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreignBody).toBe(await missing.text());
    expect(foreignBody).toContain("Evento não encontrado");
    expect(foreignBody).not.toContain(event.name);
    expect(foreignBody).not.toContain(ticket.code);
    expect(foreign.headers.get("location")).toBeNull();
    expect((await reload(ticket)).checkedInAt).toBeNull();

    // O intruso também não usa o ingresso alheio no próprio evento.
    const own = await createTestEvent(db, { organizerId: intruder.user.id });
    const res = await post(own.id, ticket.code, intruder.cookie);
    expect(res.headers.get("location")).toBe(resultPath(own.id, "invalido"));
    expect((await reload(ticket)).checkedInAt).toBeNull();
  });

  it.each(["'", "evt_%00", "..%2F..", "x".repeat(300)])(
    "id de evento hostil (%s): 404, nunca 500",
    async (id) => {
      const owner = await account("ORGANIZER");

      const res = await post(id, "ZZZZZZZZ", owner.cookie);

      expect(res.status).toBe(404);
    },
  );

  it("visitante vai ao login, sem marca", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: event.id });

    const res = await post(event.id, ticket.code);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `/entrar?next=${encodeURIComponent(checkinPath(event.id))}`,
    );
    expect((await reload(ticket)).checkedInAt).toBeNull();
  });

  it("participante recebe 403, exista o evento ou não, sem marca", async () => {
    const owner = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      buyerUserId: participant.user.id,
    });

    for (const id of [event.id, "evt_naoexiste000"]) {
      const res = await post(id, ticket.code, participant.cookie);
      const body = await res.text();
      expect(res.status).toBe(403);
      expect(body).toContain("Acesso negado");
      expect(body).not.toContain(event.name);
    }
    expect((await reload(ticket)).checkedInAt).toBeNull();
  });

  it("20 envios simultâneos do mesmo código pela rota: 1 liberada e 19 ja-utilizado (5 vezes)", async () => {
    const owner = await account("ORGANIZER");
    for (let round = 0; round < 5; round++) {
      const event = await createTestEvent(db, { organizerId: owner.user.id });
      const ticket = await createTestTicket(db, { eventId: event.id });

      const responses = await Promise.all(
        Array.from({ length: 20 }, () =>
          post(event.id, ticket.code, owner.cookie),
        ),
      );

      expect(responses.map((res) => res.status)).toEqual(
        Array.from({ length: 20 }, () => 303),
      );
      const locations = responses.map((res) => res.headers.get("location"));
      expect(
        locations.filter((to) => to === resultPath(event.id, "liberada")),
      ).toHaveLength(1);
      expect(
        locations.filter((to) => to === resultPath(event.id, "ja-utilizado")),
      ).toHaveLength(19);
    }
  }, 60_000);
});

describe("GET /organizador/eventos/:id/check-in", () => {
  it("leva o dono à página de gestão, depois do login", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });

    const res = await app.request(checkinPath(event.id), {
      headers: { Cookie: owner.cookie },
    });

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `/organizador/eventos/${event.id}`,
    );
  });

  it("passa pela guarda de dono", async () => {
    const owner = await account("ORGANIZER");
    const intruder = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const path = checkinPath(event.id);

    const foreign = await app.request(path, {
      headers: { Cookie: intruder.cookie },
    });
    const missing = await app.request(checkinPath("evt_naoexiste000"), {
      headers: { Cookie: intruder.cookie },
    });
    expect(foreign.status).toBe(404);
    expect(await foreign.text()).toBe(await missing.text());
    expect((await app.request(path)).status).toBe(302);
    expect(
      (await app.request(path, { headers: { Cookie: participant.cookie } }))
        .status,
    ).toBe(403);
  });
});
