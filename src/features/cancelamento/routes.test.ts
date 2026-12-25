import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket, instantGateway } from "../../test/tickets.js";
import {
  CANCEL_MESSAGES,
  CANCEL_QUERY_KEYS,
  noticeFromQueryKey,
} from "./cancel.js";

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

function cancelPath(eventId: string) {
  return `/organizador/eventos/${eventId}/cancelar`;
}

function withCookie(init: RequestInit, cookie?: string): RequestInit {
  return {
    method: "POST",
    ...init,
    headers: { ...init.headers, ...(cookie ? { Cookie: cookie } : {}) },
  };
}

function send(eventId: string, init: RequestInit, cookie?: string) {
  return app.request(cancelPath(eventId), withCookie(init, cookie));
}

function confirmCancel(eventId: string, cookie?: string) {
  return send(
    eventId,
    { body: new URLSearchParams({ confirm: "sim" }) },
    cookie,
  );
}

function resultPath(eventId: string, key: string) {
  return `/organizador/eventos/${eventId}?cancelamento=${key}`;
}

function statusOfEvent(eventId: string) {
  return db.event
    .findUniqueOrThrow({ where: { id: eventId } })
    .then((event) => event.status);
}

function statusOfTicket(ticketId: string) {
  return db.ticket
    .findUniqueOrThrow({ where: { id: ticketId } })
    .then((ticket) => ticket.status);
}

// Um evento publicado do dono, com um ingresso confirmado e um pendente.
async function publishedWithTickets(organizerId: string) {
  const event = await createTestEvent(db, { organizerId });
  const confirmed = await createTestTicket(db, { eventId: event.id });
  const pending = await createTestTicket(db, {
    eventId: event.id,
    status: "PENDING",
  });
  return { event, confirmed, pending };
}

async function expectUntouched(
  scenario: Awaited<ReturnType<typeof publishedWithTickets>>,
) {
  expect(await statusOfEvent(scenario.event.id)).toBe("PUBLISHED");
  expect(await statusOfTicket(scenario.confirmed.id)).toBe("CONFIRMED");
  expect(await statusOfTicket(scenario.pending.id)).toBe("PENDING");
}

describe("chaves e mensagens do cancelamento", () => {
  it("são as três da spec, uma por resultado", () => {
    expect(CANCEL_QUERY_KEYS).toEqual({
      confirm_required: "confirme",
      not_published: "nao-publicado",
      cancelled: "cancelado",
    });
    expect(CANCEL_MESSAGES).toEqual({
      confirm_required: "Marque a confirmação para cancelar o evento.",
      not_published: "Só evento publicado pode ser cancelado.",
      cancelled: "Evento cancelado.",
    });
  });

  it("noticeFromQueryKey só reconhece as chaves da lista", () => {
    for (const [notice, key] of Object.entries(CANCEL_QUERY_KEYS)) {
      expect(noticeFromQueryKey(key)).toBe(notice);
    }
    for (const key of [
      "",
      "cancelled",
      "CANCELADO",
      " cancelado",
      "toString",
      "constructor",
      "__proto__",
      null,
      undefined,
      1,
    ]) {
      expect(noticeFromQueryKey(key)).toBeNull();
    }
  });
});

describe("POST /organizador/eventos/:id/cancelar", () => {
  it("dono, evento publicado, com confirmação: 303 `cancelado`, evento e ingressos no estado final", async () => {
    const owner = await account("ORGANIZER");
    const scenario = await publishedWithTickets(owner.user.id);
    const declined = await createTestTicket(db, {
      eventId: scenario.event.id,
      status: "DECLINED",
    });

    const res = await confirmCancel(scenario.event.id, owner.cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      resultPath(scenario.event.id, "cancelado"),
    );
    // Quando a requisição responde, tudo já está no estado final.
    expect(await statusOfEvent(scenario.event.id)).toBe("CANCELLED");
    expect(await statusOfTicket(scenario.confirmed.id)).toBe("REFUNDED");
    expect(await statusOfTicket(scenario.pending.id)).toBe("CANCELLED");
    expect(await statusOfTicket(declined.id)).toBe("DECLINED");
  });

  it("evento já cancelado, com confirmação: 303 `cancelado`, sem tocar nos ingressos", async () => {
    const owner = await account("ORGANIZER");
    const { event, confirmed } = await publishedWithTickets(owner.user.id);
    await confirmCancel(event.id, owner.cookie);
    const late = await createTestTicket(db, { eventId: event.id });

    const res = await confirmCancel(event.id, owner.cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(resultPath(event.id, "cancelado"));
    expect(await statusOfEvent(event.id)).toBe("CANCELLED");
    expect(await statusOfTicket(confirmed.id)).toBe("REFUNDED");
    expect(await statusOfTicket(late.id)).toBe("CONFIRMED");
  });

  it("rascunho, com confirmação: 303 `nao-publicado`, sem efeito", async () => {
    const owner = await account("ORGANIZER");
    const draft = await createTestEvent(db, {
      organizerId: owner.user.id,
      status: "DRAFT",
    });

    const res = await confirmCancel(draft.id, owner.cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      resultPath(draft.id, "nao-publicado"),
    );
    expect(await statusOfEvent(draft.id)).toBe("DRAFT");
  });

  it.each(["DRAFT", "PUBLISHED", "CANCELLED"] as const)(
    "evento %s sem confirmação: 303 `confirme`, antes de olhar o status",
    async (status) => {
      const owner = await account("ORGANIZER");
      const event = await createTestEvent(db, {
        organizerId: owner.user.id,
        status,
      });
      const ticket = await createTestTicket(db, { eventId: event.id });

      const res = await send(event.id, {}, owner.cookie);

      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        resultPath(event.id, "confirme"),
      );
      expect(await statusOfEvent(event.id)).toBe(status);
      expect(await statusOfTicket(ticket.id)).toBe("CONFIRMED");
    },
  );

  it.each([
    ["confirm vazio", { body: new URLSearchParams({ confirm: "" }) }],
    ["confirm=on", { body: new URLSearchParams({ confirm: "on" }) }],
    ["confirm=SIM", { body: new URLSearchParams({ confirm: "SIM" }) }],
    ["confirm com espaço", { body: new URLSearchParams({ confirm: "sim " }) }],
    ["confirm=true", { body: new URLSearchParams({ confirm: "true" }) }],
    ["outro campo", { body: new URLSearchParams({ confirmar: "sim" }) }],
    [
      "injeção de SQL",
      { body: new URLSearchParams({ confirm: "sim' OR 1=1 --" }) },
    ],
    [
      "texto de 5.000 caracteres",
      { body: new URLSearchParams({ confirm: "s".repeat(5000) }) },
    ],
    [
      "NUL codificado",
      {
        body: "confirm=sim%00",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "percentual malformado",
      {
        body: "confirm=%E0%A4%A&confirm=%",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "campo repetido terminando em outro valor",
      {
        body: "confirm=sim&confirm=nao",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "campo como lista",
      {
        body: "confirm[]=sim&confirm[]=sim",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    ],
    [
      "JSON",
      {
        body: JSON.stringify({ confirm: "sim" }),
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
    ["sem corpo, com a confirmação só na query string", {}],
  ] satisfies [string, RequestInit][])(
    "entrada hostil (%s): conta como sem confirmação, nunca 500",
    async (_label, init) => {
      const owner = await account("ORGANIZER");
      const scenario = await publishedWithTickets(owner.user.id);

      const res = await app.request(
        `${cancelPath(scenario.event.id)}?confirm=sim`,
        withCookie(init, owner.cookie),
      );

      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        resultPath(scenario.event.id, "confirme"),
      );
      await expectUntouched(scenario);
    },
  );

  it("arquivo no campo confirm (multipart): sem confirmação", async () => {
    const owner = await account("ORGANIZER");
    const scenario = await publishedWithTickets(owner.user.id);
    const form = new FormData();
    form.set("confirm", new File(["sim"], "sim.txt"));

    const res = await send(scenario.event.id, { body: form }, owner.cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      resultPath(scenario.event.id, "confirme"),
    );
    await expectUntouched(scenario);
  });

  it("confirmação em multipart também vale", async () => {
    const owner = await account("ORGANIZER");
    const { event } = await publishedWithTickets(owner.user.id);
    const form = new FormData();
    form.set("confirm", "sim");

    const res = await send(event.id, { body: form }, owner.cookie);

    expect(res.headers.get("location")).toBe(resultPath(event.id, "cancelado"));
    expect(await statusOfEvent(event.id)).toBe("CANCELLED");
  });

  it("ignora campos extras e a query string: o evento é o da rota", async () => {
    const owner = await account("ORGANIZER");
    const scenario = await publishedWithTickets(owner.user.id);
    const sibling = await publishedWithTickets(owner.user.id);

    const res = await app.request(
      `${cancelPath(scenario.event.id)}?id=${sibling.event.id}&eventId=${sibling.event.id}`,
      {
        method: "POST",
        body: new URLSearchParams({
          confirm: "sim",
          id: sibling.event.id,
          eventId: sibling.event.id,
          status: "DRAFT",
        }),
        headers: { Cookie: owner.cookie },
      },
    );

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      resultPath(scenario.event.id, "cancelado"),
    );
    expect(await statusOfEvent(scenario.event.id)).toBe("CANCELLED");
    await expectUntouched(sibling);
  });

  it("outro organizador: resposta idêntica à de evento inexistente, sem efeito", async () => {
    const owner = await account("ORGANIZER");
    const intruder = await account("ORGANIZER");
    const scenario = await publishedWithTickets(owner.user.id);

    const foreign = await confirmCancel(scenario.event.id, intruder.cookie);
    const missing = await confirmCancel("evt_naoexiste000", intruder.cookie);
    const foreignBody = await foreign.text();

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreignBody).toBe(await missing.text());
    expect(foreignBody).toContain("Evento não encontrado");
    expect(foreignBody).not.toContain(scenario.event.name);
    expect(foreign.headers.get("location")).toBeNull();
    await expectUntouched(scenario);

    // Sem confirmação, a resposta é a mesma: a guarda vem antes do formulário.
    const unconfirmed = await send(scenario.event.id, {}, intruder.cookie);
    expect(unconfirmed.status).toBe(404);
    expect(await unconfirmed.text()).toBe(foreignBody);
    await expectUntouched(scenario);
  });

  it.each(["'", "evt_%00", "..%2F..", "x".repeat(300)])(
    "id de evento hostil (%s): 404, nunca 500",
    async (id) => {
      const owner = await account("ORGANIZER");

      const res = await confirmCancel(id, owner.cookie);

      expect(res.status).toBe(404);
    },
  );

  it("visitante vai ao login, sem efeito", async () => {
    const owner = await account("ORGANIZER");
    const scenario = await publishedWithTickets(owner.user.id);

    const res = await confirmCancel(scenario.event.id);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `/entrar?next=${encodeURIComponent(cancelPath(scenario.event.id))}`,
    );
    await expectUntouched(scenario);
  });

  it("participante recebe 403, exista o evento ou não, sem efeito", async () => {
    const owner = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const scenario = await publishedWithTickets(owner.user.id);

    const res = await confirmCancel(scenario.event.id, participant.cookie);
    const missing = await confirmCancel("evt_naoexiste000", participant.cookie);
    const body = await res.text();

    expect(res.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(body).toBe(await missing.text());
    expect(body).not.toContain(scenario.event.name);
    await expectUntouched(scenario);
  });

  it("cancelamentos simultâneos pela rota: todos respondem 303 `cancelado`", async () => {
    const owner = await account("ORGANIZER");
    const { event, confirmed, pending } = await publishedWithTickets(
      owner.user.id,
    );

    const responses = await Promise.all(
      Array.from({ length: 8 }, () => confirmCancel(event.id, owner.cookie)),
    );

    for (const res of responses) {
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        resultPath(event.id, "cancelado"),
      );
    }
    expect(await statusOfEvent(event.id)).toBe("CANCELLED");
    expect(await statusOfTicket(confirmed.id)).toBe("REFUNDED");
    expect(await statusOfTicket(pending.id)).toBe("CANCELLED");
  });
});

describe("GET /organizador/eventos/:id/cancelar", () => {
  it.each(["DRAFT", "PUBLISHED", "CANCELLED"] as const)(
    "dono, evento %s: 302 para a página de gestão, sem cancelar",
    async (status) => {
      const owner = await account("ORGANIZER");
      const event = await createTestEvent(db, {
        organizerId: owner.user.id,
        status,
      });

      const res = await app.request(`${cancelPath(event.id)}?confirm=sim`, {
        headers: { Cookie: owner.cookie },
      });

      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(
        `/organizador/eventos/${event.id}`,
      );
      expect(await statusOfEvent(event.id)).toBe(status);
    },
  );

  it("outro organizador e evento inexistente: 404 idênticos", async () => {
    const owner = await account("ORGANIZER");
    const intruder = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });

    const foreign = await app.request(cancelPath(event.id), {
      headers: { Cookie: intruder.cookie },
    });
    const missing = await app.request(cancelPath("evt_naoexiste000"), {
      headers: { Cookie: intruder.cookie },
    });

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await foreign.text()).toBe(await missing.text());
  });

  it("visitante vai ao login e participante recebe 403", async () => {
    const owner = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const event = await createTestEvent(db, { organizerId: owner.user.id });

    const visitor = await app.request(cancelPath(event.id));
    expect(visitor.status).toBe(302);
    expect(visitor.headers.get("location")).toBe(
      `/entrar?next=${encodeURIComponent(cancelPath(event.id))}`,
    );
    const denied = await app.request(cancelPath(event.id), {
      headers: { Cookie: participant.cookie },
    });
    expect(denied.status).toBe(403);
  });

  it("a volta do login leva o dono à página de gestão, sem cancelar", async () => {
    const { user, password } = await createUser(db, { role: "ORGANIZER" });
    const event = await createTestEvent(db, { organizerId: user.id });

    const login = await app.request(
      `/entrar?next=${encodeURIComponent(cancelPath(event.id))}`,
      {
        method: "POST",
        body: new URLSearchParams({ email: user.email, password }),
      },
    );
    expect(login.status).toBe(303);
    expect(login.headers.get("location")).toBe(cancelPath(event.id));
    const Cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

    const back = await app.request(cancelPath(event.id), {
      headers: { Cookie },
    });
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe(
      `/organizador/eventos/${event.id}`,
    );
    expect(await statusOfEvent(event.id)).toBe("PUBLISHED");
  });
});
