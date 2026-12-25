import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { instantGateway } from "../../test/tickets.js";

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

type Status = "DRAFT" | "PUBLISHED" | "CANCELLED";

// O HTML da seção `Cancelamento` da página de gestão de um evento novo.
async function section(status: Status, search = "") {
  const owner = await organizer();
  const event = await createTestEvent(db, {
    organizerId: owner.user.id,
    status,
  });
  const res = await app.request(`/organizador/eventos/${event.id}${search}`, {
    headers: { Cookie: owner.cookie },
  });
  expect(res.status).toBe(200);
  const body = await res.text();
  const match = body.match(/<section><h2>Cancelamento<\/h2>.*?<\/section>/s);
  expect(match).not.toBeNull();
  return { owner, event, body, html: match?.[0] ?? "" };
}

function statusOf(html: string) {
  return [...html.matchAll(/<p role="status">([^<]*)<\/p>/g)].map(
    (match) => match[1] ?? "",
  );
}

const WARNING =
  "O cancelamento é irreversível: o evento sai da vitrine, os ingressos confirmados são estornados e os pendentes são cancelados.";
const DRAFT_TEXT = "Só evento publicado pode ser cancelado.";
const CANCELLED_TEXT =
  "Este evento foi cancelado. Os ingressos confirmados foram estornados e os pendentes foram cancelados.";
const BUTTON = '<button type="submit">Cancelar evento</button>';

describe("seção Cancelamento da página de gestão", () => {
  it("evento publicado: aviso, caixa de confirmação obrigatória e botão", async () => {
    const { event, body, html } = await section("PUBLISHED");

    expect(html).toContain(`<p>${WARNING}</p>`);
    expect(html).toContain(
      `<form method="post" action="/organizador/eventos/${event.id}/cancelar">`,
    );
    const input = html.match(/<input [^>]*name="confirm"[^>]*>/)?.[0] ?? "";
    expect(input).toContain('id="confirm"');
    expect(input).toContain('type="checkbox"');
    expect(input).toContain('value="sim"');
    expect(input).toMatch(/ required(=""|[ />])/);
    expect(input).not.toContain("checked");
    expect(html).toContain(
      '<label for="confirm">Confirmo o cancelamento deste evento</label>',
    );
    expect(html).toContain(BUTTON);
    expect(html).not.toContain("Disponível em breve.");
    expect(html).not.toContain(CANCELLED_TEXT);
    expect(statusOf(body)).toEqual([]);
    // As outras seções continuam na página, na mesma ordem.
    const titles = [...body.matchAll(/<section><h2>([^<]+)<\/h2>/g)].map(
      (match) => match[1],
    );
    expect(titles).toEqual([
      "Dados do evento",
      "Check-in",
      "Painel",
      "Cancelamento",
    ]);
  });

  it("rascunho: só o texto, sem formulário", async () => {
    const { body, html } = await section("DRAFT");

    expect(html).toBe(
      `<section><h2>Cancelamento</h2><p>${DRAFT_TEXT}</p></section>`,
    );
    expect(body).not.toContain(">Cancelar evento<");
    expect(body).not.toContain('name="confirm"');
    expect(body).not.toContain("/cancelar");
  });

  it("cancelado: só o texto, sem formulário, e a página não oferece edição nem publicação", async () => {
    const { event, body, html } = await section("CANCELLED");

    expect(html).toBe(
      `<section><h2>Cancelamento</h2><p>${CANCELLED_TEXT}</p></section>`,
    );
    expect(body).toContain(`<h1>${event.name}</h1>`);
    expect(body).toContain("<dd>Cancelado</dd>");
    for (const label of [">Salvar<", ">Publicar<", ">Cancelar evento<"]) {
      expect(body).not.toContain(label);
    }
    expect(body).not.toContain("/cancelar");
    // Painel e check-in continuam.
    expect(body).toContain("<h2>Check-in</h2>");
    expect(body).toContain('<dd data-metric="available-seats">0</dd>');
  });

  it.each([
    ["PUBLISHED", "confirme", "Marque a confirmação para cancelar o evento."],
    ["DRAFT", "confirme", "Marque a confirmação para cancelar o evento."],
    ["CANCELLED", "confirme", "Marque a confirmação para cancelar o evento."],
    ["DRAFT", "nao-publicado", "Só evento publicado pode ser cancelado."],
    ["CANCELLED", "cancelado", "Evento cancelado."],
  ] as const)(
    "evento %s com ?cancelamento=%s mostra a mensagem, antes do conteúdo",
    async (status, key, message) => {
      const { body, html } = await section(status, `?cancelamento=${key}`);

      expect(statusOf(html)).toEqual([message]);
      expect(statusOf(body)).toEqual([message]);
      expect(
        html.startsWith(
          `<section><h2>Cancelamento</h2><p role="status">${message}</p><`,
        ),
      ).toBe(true);
      expect(html.includes(BUTTON)).toBe(status === "PUBLISHED");
    },
  );

  it.each([
    ["PUBLISHED", "cancelado"],
    ["DRAFT", "cancelado"],
    ["PUBLISHED", "nao-publicado"],
  ] as const)(
    "evento %s com ?cancelamento=%s: a mensagem que o estado desmente não aparece",
    async (status, key) => {
      const { body } = await section(status, `?cancelamento=${key}`);

      expect(statusOf(body)).toEqual([]);
      expect(body).not.toContain("Evento cancelado.");
    },
  );

  it.each([
    "?cancelamento=",
    "?cancelamento=desconhecida",
    "?cancelamento=cancelled",
    "?cancelamento=CONFIRME",
    "?cancelamento=confirme%20",
    "?cancelamento=toString",
    "?cancelamento=__proto__",
    "?cancelamento=constructor",
    "?cancelamento[]=confirme",
    "?cancelamento=%3Cscript%3Ealert(1)%3C%2Fscript%3E",
    "?cancelamento=%00",
    "?cancelamento=%E0%A4%A",
    `?cancelamento=${"a".repeat(5000)}`,
    "?outra=confirme",
    "?checkin=confirme",
  ])("chave fora da lista (%s) não mostra nada, sem erro", async (search) => {
    const { body, html } = await section("PUBLISHED", search);

    expect(statusOf(body)).toEqual([]);
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(html).toContain(BUTTON);
  });

  it("parâmetro repetido: vale o primeiro, e só uma mensagem aparece", async () => {
    const { body } = await section(
      "DRAFT",
      "?cancelamento=confirme&cancelamento=nao-publicado",
    );

    expect(statusOf(body)).toEqual([
      "Marque a confirmação para cancelar o evento.",
    ]);
  });

  it("a mensagem do cancelamento e a do check-in convivem, cada uma na sua seção", async () => {
    const { body, html } = await section(
      "CANCELLED",
      "?cancelamento=cancelado&checkin=evento-cancelado",
    );

    expect(statusOf(html)).toEqual(["Evento cancelado."]);
    expect(statusOf(body)).toEqual(["Evento cancelado", "Evento cancelado."]);
  });

  it("enviar, redirecionar, ler: o formulário da seção cancela e a página mostra o resultado", async () => {
    const { owner, event } = await section("PUBLISHED");

    const res = await app.request(`/organizador/eventos/${event.id}/cancelar`, {
      method: "POST",
      headers: { Cookie: owner.cookie },
      body: new URLSearchParams({ confirm: "sim" }),
    });
    expect(res.status).toBe(303);
    const page = await app.request(res.headers.get("location") ?? "", {
      headers: { Cookie: owner.cookie },
    });
    const body = await page.text();

    expect(page.status).toBe(200);
    expect(statusOf(body)).toEqual(["Evento cancelado."]);
    expect(body).toContain("<dd>Cancelado</dd>");
    expect(body).toContain(CANCELLED_TEXT);
    expect(body).not.toContain(">Cancelar evento<");
  });
});
