import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket, instantGateway } from "../../test/tickets.js";
import { CHECKIN_MESSAGES, CHECKIN_QUERY_KEYS } from "./checkin.js";

const db = createTestDb();
const app = createApp({ db, gateway: instantGateway() });

afterAll(async () => {
  await db.$disconnect();
});

async function organizer() {
  const { user, password } = await createUser(db, { role: "ORGANIZER" });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

// O HTML da seção `Check-in` da página de gestão, do `<section>` ao `</section>`.
async function section(eventId: string, cookie: string, search = "") {
  const res = await app.request(`/organizador/eventos/${eventId}${search}`, {
    headers: { Cookie: cookie },
  });
  expect(res.status).toBe(200);
  const body = await res.text();
  const match = body.match(/<section><h2>Check-in<\/h2>.*?<\/section>/s);
  expect(match).not.toBeNull();
  return { body, html: match?.[0] ?? "" };
}

function statusOf(html: string) {
  return [...html.matchAll(/<p role="status">([^<]*)<\/p>/g)].map(
    (match) => match[1] ?? "",
  );
}

const LITERALS = [
  ["invalido", "Ingresso inválido para este evento"],
  ["evento-cancelado", "Evento cancelado"],
  ["nao-confirmado", "Ingresso não confirmado"],
  ["ja-utilizado", "Ingresso já utilizado"],
  ["liberada", "Entrada liberada"],
] as const;

describe("seção Check-in da página de gestão", () => {
  it.each(["PUBLISHED", "DRAFT", "CANCELLED"] as const)(
    "evento %s: traz o formulário, sem mensagem e sem o aviso de em breve",
    async (status) => {
      const owner = await organizer();
      const event = await createTestEvent(db, {
        organizerId: owner.user.id,
        status,
      });

      const { body, html } = await section(event.id, owner.cookie);

      expect(html).toContain(
        `<form method="post" action="/organizador/eventos/${event.id}/check-in">`,
      );
      expect(html).toContain('<label for="code">Código do ingresso</label>');
      expect(html).toMatch(/<input id="code" name="code" type="text"[^>]*>/);
      expect(html).toContain('<button type="submit">Fazer check-in</button>');
      expect(html).not.toContain("Disponível em breve.");
      expect(statusOf(html)).toEqual([]);
      // As outras seções continuam na página.
      const titles = [...body.matchAll(/<section><h2>([^<]+)<\/h2>/g)].map(
        (match) => match[1],
      );
      expect(titles).toEqual([
        "Dados do evento",
        "Check-in",
        "Painel",
        "Cancelamento",
      ]);
    },
  );

  it.each(LITERALS)(
    "?checkin=%s mostra a mensagem literal, antes do formulário",
    async (key, message) => {
      const owner = await organizer();
      const event = await createTestEvent(db, { organizerId: owner.user.id });

      const { body, html } = await section(
        event.id,
        owner.cookie,
        `?checkin=${key}`,
      );

      expect(statusOf(html)).toEqual([message]);
      expect(statusOf(body)).toEqual([message]);
      expect(html.indexOf('<p role="status">')).toBeLessThan(
        html.indexOf("<form"),
      );
      expect(html).toContain('<button type="submit">Fazer check-in</button>');
    },
  );

  it("as chaves e as mensagens do serviço são as da spec", () => {
    expect(
      Object.entries(CHECKIN_QUERY_KEYS).map(([outcome, key]) => [
        key,
        CHECKIN_MESSAGES[outcome as keyof typeof CHECKIN_MESSAGES],
      ]),
    ).toEqual(LITERALS);
  });

  it.each([
    "?checkin=",
    "?checkin=desconhecida",
    "?checkin=admitted",
    "?checkin=LIBERADA",
    "?checkin=liberada%20",
    "?checkin=toString",
    "?checkin=__proto__",
    "?checkin=constructor",
    "?checkin[]=liberada",
    "?checkin=%3Cscript%3Ealert(1)%3C%2Fscript%3E",
    "?checkin=%00",
    "?checkin=%E0%A4%A",
    `?checkin=${"a".repeat(5000)}`,
    "?outra=liberada",
  ])("chave fora da lista (%s) não mostra nada, sem erro", async (search) => {
    const owner = await organizer();
    const event = await createTestEvent(db, { organizerId: owner.user.id });

    const { body, html } = await section(event.id, owner.cookie, search);

    expect(statusOf(body)).toEqual([]);
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(html).toContain('<button type="submit">Fazer check-in</button>');
  });

  it("parâmetro repetido: vale o primeiro, e só uma mensagem aparece", async () => {
    const owner = await organizer();
    const event = await createTestEvent(db, { organizerId: owner.user.id });

    const { html } = await section(
      event.id,
      owner.cookie,
      "?checkin=invalido&checkin=liberada",
    );

    expect(statusOf(html)).toEqual(["Ingresso inválido para este evento"]);
  });

  it("?checkin=liberada forjado na URL só mostra o texto: nenhuma marca é gravada", async () => {
    const owner = await organizer();
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: event.id });

    const { html } = await section(
      event.id,
      owner.cookie,
      `?checkin=liberada&code=${ticket.code}`,
    );

    expect(statusOf(html)).toEqual(["Entrada liberada"]);
    const now = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(now.checkedInAt).toBeNull();
  });

  it("outro organizador não vê a seção, com ou sem a chave na URL", async () => {
    const owner = await organizer();
    const intruder = await organizer();
    const event = await createTestEvent(db, { organizerId: owner.user.id });

    const res = await app.request(
      `/organizador/eventos/${event.id}?checkin=liberada`,
      { headers: { Cookie: intruder.cookie } },
    );
    const body = await res.text();

    expect(res.status).toBe(404);
    expect(body).not.toContain("Entrada liberada");
    expect(body).not.toContain("Fazer check-in");
  });

  it("do formulário à mensagem: enviar, redirecionar, ler", async () => {
    const owner = await organizer();
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const ticket = await createTestTicket(db, { eventId: event.id });

    const seen: string[] = [];
    for (const code of [ticket.code, ticket.code, "ZZZZZZZZ"]) {
      const res = await app.request(
        `/organizador/eventos/${event.id}/check-in`,
        {
          method: "POST",
          body: new URLSearchParams({ code }),
          headers: { Cookie: owner.cookie },
        },
      );
      expect(res.status).toBe(303);
      const location = res.headers.get("location") ?? "";
      const { html } = await section(
        event.id,
        owner.cookie,
        location.slice(location.indexOf("?")),
      );
      seen.push(...statusOf(html));
    }

    expect(seen).toEqual([
      "Entrada liberada",
      "Ingresso já utilizado",
      "Ingresso inválido para este evento",
    ]);
  });
});
