import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { formatDateTime } from "../../shared/datetime.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import { createTestTicket, settleGateway } from "../../test/tickets.js";
import { createSimulatedGateway } from "./gateway.js";

const db = createTestDb();
// O gateway com o atraso padrão: a cobrança só vence em segundos, então o
// ingresso fica pendente até o teste chamar `settleGateway` para o evento.
const app = createApp({ db, gateway: createSimulatedGateway() });
const CARD = "4000000000000001";

afterAll(async () => {
  await db.$disconnect();
});

async function account(role: "ORGANIZER" | "PARTICIPANT") {
  const { user, password } = await createUser(db, { role });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

async function newEvent(options: Omit<TestEventOptions, "organizerId"> = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, ...options });
}

function get(path: string, cookie?: string) {
  return app.request(path, { headers: cookie ? { Cookie: cookie } : {} });
}

function post(path: string, form: Record<string, string>, cookie?: string) {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(form),
    headers: cookie ? { Cookie: cookie } : {},
  });
}

function buy(eventId: string, cookie?: string, cardNumber = CARD) {
  return post(`/eventos/${eventId}/comprar`, { cardNumber }, cookie);
}

function ticketsOf(eventId: string) {
  return db.ticket.findMany({
    where: { eventId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const INVALID = "Número de cartão inválido: informe 16 dígitos";
const SOLD_OUT = "Ingressos esgotados";

describe("POST /eventos/:id/comprar", () => {
  it("participante compra: 303 para Meus ingressos, e o ingresso nasce pendente", async () => {
    const event = await newEvent({ priceCents: 10_000 });
    const { user, cookie } = await account("PARTICIPANT");

    const res = await buy(event.id, cookie);

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/meus-ingressos");
    const tickets = await ticketsOf(event.id);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({
      status: "PENDING",
      channel: "WEB",
      buyerUserId: user.id,
      buyerEmail: user.email,
      pricePaidCents: 10_000,
      checkedInAt: null,
    });
    expect(tickets[0]?.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(
      await db.simulatedGatewayCharge.count({
        where: { ticketId: tickets[0]?.id },
      }),
    ).toBe(1);
  });

  it("apara espaços nas pontas do cartão", async () => {
    const event = await newEvent();
    const { cookie } = await account("PARTICIPANT");
    const res = await buy(event.id, cookie, `  ${CARD}\t\n`);
    expect(res.headers.get("location")).toBe("/meus-ingressos");
    expect(await ticketsOf(event.id)).toHaveLength(1);
  });

  it("ignora campos extras: comprador, preço, status, canal e código vêm do servidor", async () => {
    const event = await newEvent({ priceCents: 10_000 });
    const other = await account("PARTICIPANT");
    const { user, cookie } = await account("PARTICIPANT");

    const res = await post(
      `/eventos/${event.id}/comprar`,
      {
        cardNumber: CARD,
        buyerEmail: "outro@example.com",
        buyerUserId: other.user.id,
        userId: other.user.id,
        price: "1",
        priceCents: "1",
        pricePaidCents: "1",
        status: "CONFIRMED",
        channel: "PARTNER",
        code: "AAAAAAAA",
        id: "tkt_forjado00000",
        eventId: "evt_outro0000000",
        checkedInAt: "2026-01-01T00:00:00Z",
      },
      cookie,
    );

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/meus-ingressos");
    const tickets = await ticketsOf(event.id);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({
      status: "PENDING",
      channel: "WEB",
      buyerUserId: user.id,
      buyerEmail: user.email,
      pricePaidCents: 10_000,
      checkedInAt: null,
    });
    expect(tickets[0]?.code).not.toBe("AAAAAAAA");
    expect(tickets[0]?.id).not.toBe("tkt_forjado00000");
  });

  it.each([
    "400000000000001",
    "40000000000000011",
    "4000-0000-0000-0001",
    "4000 0000 0000 0001",
    "abcdefghijklmnop",
    "",
    "   ",
    "４０００００００００００００００１",
    "4000000000000001\u0000",
    "9".repeat(5000),
  ])(
    "cartão %j: 303 para a página do evento com a mensagem, sem criar ingresso",
    async (cardNumber) => {
      const event = await newEvent();
      const { cookie } = await account("PARTICIPANT");

      const res = await buy(event.id, cookie, cardNumber);

      expect(res.status).toBe(303);
      const location = res.headers.get("location") ?? "";
      expect(location).toBe(`/eventos/${event.id}?compra=cartao-invalido`);
      const page = await get(location, cookie);
      expect(page.status).toBe(200);
      const body = await page.text();
      expect(body).toContain(INVALID);
      // O formulário continua ali para tentar de novo.
      expect(body).toContain('name="cardNumber"');
      expect(await ticketsOf(event.id)).toHaveLength(0);
      expect(
        await db.simulatedGatewayCharge.count({
          where: { ticket: { eventId: event.id } },
        }),
      ).toBe(0);
    },
  );

  it("formulário sem o campo, corpo vazio, JSON, campo repetido e arquivo: cartão inválido, nunca 500", async () => {
    const event = await newEvent();
    const { cookie } = await account("PARTICIPANT");
    const path = `/eventos/${event.id}/comprar`;
    const headers = { Cookie: cookie };
    const repeated = new URLSearchParams();
    repeated.append("cardNumber[]", CARD);
    repeated.append("cardNumber[]", CARD);
    const upload = new FormData();
    upload.append("cardNumber", new Blob([CARD]), "cartao.txt");

    const responses = [
      await post(path, {}, cookie),
      await app.request(path, { method: "POST", headers }),
      await app.request(path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ cardNumber: CARD }),
      }),
      await app.request(path, {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "multipart/form-data; boundary=x",
        },
        body: "lixo",
      }),
      await app.request(path, { method: "POST", headers, body: repeated }),
      await app.request(path, { method: "POST", headers, body: upload }),
    ];

    for (const res of responses) {
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        `/eventos/${event.id}?compra=cartao-invalido`,
      );
    }
    expect(await ticketsOf(event.id)).toHaveLength(0);
  });

  it("sem vaga: 303 para a página do evento com Ingressos esgotados, sem criar ingresso", async () => {
    const event = await newEvent({ capacity: 1 });
    const first = await account("PARTICIPANT");
    const second = await account("PARTICIPANT");
    expect((await buy(event.id, first.cookie)).headers.get("location")).toBe(
      "/meus-ingressos",
    );

    const res = await buy(event.id, second.cookie);

    expect(res.status).toBe(303);
    const location = res.headers.get("location") ?? "";
    expect(location).toBe(`/eventos/${event.id}?compra=esgotado`);
    const body = await (await get(location, second.cookie)).text();
    expect(body).toContain(SOLD_OUT);
    expect(body).toContain("Vagas disponíveis: 0");
    expect(body).not.toContain("cardNumber");
    expect(await ticketsOf(event.id)).toHaveLength(1);
  });

  it("cartão inválido em evento sem vaga responde cartão inválido", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id });
    const { cookie } = await account("PARTICIPANT");
    const res = await buy(event.id, cookie, "123");
    expect(res.headers.get("location")).toBe(
      `/eventos/${event.id}?compra=cartao-invalido`,
    );
  });

  it("a vaga liberada pela recusa do gateway volta a ser vendida", async () => {
    const event = await newEvent({ capacity: 1 });
    const { cookie } = await account("PARTICIPANT");
    await buy(event.id, cookie, "4000000000000002");
    expect((await buy(event.id, cookie)).headers.get("location")).toBe(
      `/eventos/${event.id}?compra=esgotado`,
    );

    await settleGateway(db, { eventId: event.id });

    expect((await buy(event.id, cookie)).headers.get("location")).toBe(
      "/meus-ingressos",
    );
    const statuses = (await ticketsOf(event.id)).map((ticket) => ticket.status);
    expect(statuses.sort()).toEqual(["DECLINED", "PENDING"]);
  });

  it("visitante é levado ao login e nada é criado", async () => {
    const event = await newEvent();
    const res = await buy(event.id);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `/entrar?next=${encodeURIComponent(`/eventos/${event.id}/comprar`)}`,
    );
    expect(await ticketsOf(event.id)).toHaveLength(0);
  });

  it("organizador recebe 403 e nada é criado, mesmo sendo o dono do evento", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    for (const { cookie } of [owner, await account("ORGANIZER")]) {
      const res = await buy(event.id, cookie);
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("Acesso negado");
    }
    expect(await ticketsOf(event.id)).toHaveLength(0);
  });

  it.each(["DRAFT", "CANCELLED"] as const)(
    "evento %s responde 404, com cartão válido ou inválido, e nada é criado",
    async (status) => {
      const event = await newEvent({ status });
      const { cookie } = await account("PARTICIPANT");
      for (const cardNumber of [CARD, "123"]) {
        const res = await buy(event.id, cookie, cardNumber);
        expect(res.status).toBe(404);
        const body = await res.text();
        expect(body).toContain("Evento não encontrado");
        expect(body).not.toContain(event.name);
      }
      expect(await ticketsOf(event.id)).toHaveLength(0);
    },
  );

  it.each([
    "evt_naoexiste000",
    "%27%00",
    "%00",
    "..%2F..%2Fetc",
    "'%20OR%201=1--",
    "%0d%0aSet-Cookie:x=1",
    "x".repeat(300),
    "%E0%A4%A",
    "évt",
  ])("id de evento %j responde 404", async (id) => {
    const { cookie } = await account("PARTICIPANT");
    const res = await post(
      `/eventos/${id}/comprar`,
      { cardNumber: CARD },
      cookie,
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("location")).toBeNull();
  });
});

describe("rajada de compras pela rota", () => {
  it("30 envios simultâneos em lotação 5: 5 compras e 25 esgotados, nenhum erro (5 vezes)", async () => {
    for (let round = 0; round < 5; round++) {
      const event = await newEvent({ capacity: 5 });
      const { cookie } = await account("PARTICIPANT");

      const responses = await Promise.all(
        Array.from({ length: 30 }, () => buy(event.id, cookie)),
      );

      const destinations = new Map<string, number>();
      for (const res of responses) {
        const key = `${res.status} ${res.headers.get("location")}`;
        destinations.set(key, (destinations.get(key) ?? 0) + 1);
      }
      expect(Object.fromEntries(destinations)).toEqual({
        "303 /meus-ingressos": 5,
        [`303 /eventos/${event.id}?compra=esgotado`]: 25,
      });
      expect(await ticketsOf(event.id)).toHaveLength(5);
      const body = await (await get(`/eventos/${event.id}`)).text();
      expect(body).toContain("Vagas disponíveis: 0");
    }
  }, 60_000);
});

describe("GET /eventos/:id/comprar", () => {
  it("leva à página do evento (volta do login do visitante)", async () => {
    const event = await newEvent();
    const res = await get(`/eventos/${event.id}/comprar`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/eventos/${event.id}`);
    expect(await ticketsOf(event.id)).toHaveLength(0);
  });

  it.each(["evt_naoexiste000", "%27%00"])("id %j responde 404", async (id) => {
    expect((await get(`/eventos/${id}/comprar`)).status).toBe(404);
  });
});

describe("GET /meus-ingressos", () => {
  it("visitante é levado ao login; organizador recebe 403", async () => {
    const visitor = await get("/meus-ingressos");
    expect(visitor.status).toBe(302);
    expect(visitor.headers.get("location")).toBe(
      `/entrar?next=${encodeURIComponent("/meus-ingressos")}`,
    );
    const { cookie } = await account("ORGANIZER");
    expect((await get("/meus-ingressos", cookie)).status).toBe(403);
  });

  it("sem ingressos, mostra a mensagem", async () => {
    const { cookie } = await account("PARTICIPANT");
    const res = await get("/meus-ingressos", cookie);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<title>Meus ingressos · Catraca</title>");
    expect(body).toContain("<h1>Meus ingressos</h1>");
    expect(body).toContain("Você ainda não comprou nenhum ingresso.");
  });

  it("mostra evento, data, status e código da compra; pendente e depois confirmado", async () => {
    const event = await newEvent({
      name: `Jazz <no> "Porão" & Cia ${Date.now()}`,
    });
    const { cookie } = await account("PARTICIPANT");
    await buy(event.id, cookie);
    const [ticket] = await ticketsOf(event.id);

    const pending = await (await get("/meus-ingressos", cookie)).text();
    expect(pending).toContain("<h1>Meus ingressos</h1>");
    expect(pending).toContain(escapeHtml(event.name));
    expect(pending).not.toContain(event.name);
    expect(pending).toContain(formatDateTime(event.startsAt));
    expect(pending).toContain("<td>pendente</td>");
    expect(pending).toContain(ticket?.code);

    await settleGateway(db, { eventId: event.id });

    const confirmed = await (await get("/meus-ingressos", cookie)).text();
    expect(confirmed).toContain("<td>confirmado</td>");
    expect(confirmed).not.toContain("pendente");
    expect(confirmed).toContain(ticket?.code);
  });

  it("mostra o rótulo de cada status, do ingresso mais recente para o mais antigo", async () => {
    const event = await newEvent();
    const { user, cookie } = await account("PARTICIPANT");
    const statuses = [
      ["PENDING", "pendente"],
      ["CONFIRMED", "confirmado"],
      ["DECLINED", "recusado"],
      ["CANCELLED", "cancelado"],
      ["REFUNDED", "estornado"],
    ] as const;
    const codes: string[] = [];
    for (const [index, [status]] of statuses.entries()) {
      const ticket = await createTestTicket(db, {
        eventId: event.id,
        status,
        buyerUserId: user.id,
      });
      await db.ticket.update({
        where: { id: ticket.id },
        data: { createdAt: new Date(Date.now() - (10 - index) * 60_000) },
      });
      codes.push(ticket.code);
    }

    const body = await (await get("/meus-ingressos", cookie)).text();

    const rows = body.split("<tr>").slice(2);
    expect(rows).toHaveLength(5);
    for (const [index, [, label]] of [...statuses].reverse().entries()) {
      expect(rows[index]).toContain(`<td>${label}</td>`);
      expect(rows[index]).toContain(codes[4 - index]);
    }
  });

  it("só mostra os ingressos da própria conta", async () => {
    const event = await newEvent();
    const one = await account("PARTICIPANT");
    const two = await account("PARTICIPANT");
    await buy(event.id, one.cookie);
    await buy(event.id, one.cookie);
    await buy(event.id, two.cookie);
    // Ingresso de parceiro com o e-mail da conta: não se vincula a ela.
    const partner = await db.ticket.create({
      data: {
        id: `tkt_p${event.id.slice(5)}`,
        code: `P${event.id.slice(4, 11).toUpperCase()}`,
        eventId: event.id,
        channel: "PARTNER",
        buyerEmail: one.user.email,
        pricePaidCents: 100,
      },
    });
    const tickets = await ticketsOf(event.id);
    const mine = tickets.filter((t) => t.buyerUserId === one.user.id);
    const theirs = tickets.filter((t) => t.buyerUserId === two.user.id);
    expect(mine).toHaveLength(2);
    expect(theirs).toHaveLength(1);

    const pageOne = await (await get("/meus-ingressos", one.cookie)).text();
    const pageTwo = await (await get("/meus-ingressos", two.cookie)).text();

    for (const ticket of mine) {
      expect(pageOne).toContain(ticket.code);
      expect(pageTwo).not.toContain(ticket.code);
    }
    expect(pageTwo).toContain(theirs[0]?.code);
    expect(pageOne).not.toContain(theirs[0]?.code);
    expect(pageOne).not.toContain(partner.code);
    // Nenhum parâmetro troca a conta consultada.
    const forged = await (
      await get(`/meus-ingressos?userId=${one.user.id}`, two.cookie)
    ).text();
    expect(forged).not.toContain(mine[0]?.code);
  });
});

describe("espaço da compra na página do evento", () => {
  it("visitante vê as vagas e o link para entrar, sem formulário", async () => {
    const event = await newEvent({ capacity: 7 });
    const body = await (await get(`/eventos/${event.id}`)).text();
    expect(body).toContain("Vagas disponíveis: 7");
    expect(body).toContain(
      `<a href="/entrar?next=/eventos/${event.id}">Entre para comprar</a>`,
    );
    expect(body).not.toContain("cardNumber");
    expect(body).not.toContain(SOLD_OUT);
  });

  it("o link do visitante leva, depois do login, de volta à página do evento", async () => {
    const event = await newEvent();
    const { user, password } = await createUser(db, { role: "PARTICIPANT" });
    const res = await post(`/entrar?next=/eventos/${event.id}`, {
      email: user.email,
      password,
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/eventos/${event.id}`);
  });

  it("organizador vê que não compra, sem formulário", async () => {
    const event = await newEvent({ capacity: 3 });
    const { cookie } = await account("ORGANIZER");
    const body = await (await get(`/eventos/${event.id}`, cookie)).text();
    expect(body).toContain("Vagas disponíveis: 3");
    expect(body).toContain("Organizadores não compram ingressos.");
    expect(body).not.toContain("cardNumber");
  });

  it("participante vê o formulário de compra", async () => {
    const event = await newEvent({ capacity: 3 });
    const { cookie } = await account("PARTICIPANT");
    const body = await (await get(`/eventos/${event.id}`, cookie)).text();
    expect(body).toContain("Vagas disponíveis: 3");
    expect(body).toContain(
      `<form method="post" action="/eventos/${event.id}/comprar">`,
    );
    expect(body).toContain('<label for="cardNumber">Número do cartão</label>');
    expect(body).toContain('name="cardNumber"');
    expect(body).toContain('<button type="submit">Comprar</button>');
    expect(body).not.toContain(SOLD_OUT);
    expect(body).not.toContain(INVALID);
  });

  it("ingresso pendente e confirmado reduzem as vagas; os demais não", async () => {
    const event = await newEvent({ capacity: 5 });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    const body = await (await get(`/eventos/${event.id}`)).text();
    expect(body).toContain("Vagas disponíveis: 3");
  });

  it("sem vaga, mostra Ingressos esgotados no lugar da compra, para qualquer pessoa", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    const cookies = [
      undefined,
      (await account("PARTICIPANT")).cookie,
      (await account("ORGANIZER")).cookie,
    ];
    for (const cookie of cookies) {
      const body = await (await get(`/eventos/${event.id}`, cookie)).text();
      expect(body).toContain("Vagas disponíveis: 0");
      expect(body).toContain(SOLD_OUT);
      expect(body).not.toContain("cardNumber");
      expect(body).not.toContain("Entre para comprar");
      expect(body).not.toContain("Organizadores não compram");
    }
  });

  it("com compra=esgotado, mostra Ingressos esgotados sem formulário, mesmo havendo vaga", async () => {
    const event = await newEvent({ capacity: 2 });
    const { cookie } = await account("PARTICIPANT");
    const body = await (
      await get(`/eventos/${event.id}?compra=esgotado`, cookie)
    ).text();
    expect(body).toContain("Vagas disponíveis: 2");
    expect(body).toContain(SOLD_OUT);
    expect(body).not.toContain("cardNumber");
  });

  it("com compra=cartao-invalido, mostra a mensagem junto do formulário", async () => {
    const event = await newEvent();
    const { cookie } = await account("PARTICIPANT");
    const body = await (
      await get(`/eventos/${event.id}?compra=cartao-invalido`, cookie)
    ).text();
    expect(body).toContain(INVALID);
    expect(body).toContain('name="cardNumber"');
  });

  it.each(["", "outro", "<script>alert(1)</script>", "esgotado%00"])(
    "ignora compra=%j",
    async (value) => {
      const event = await newEvent();
      const { cookie } = await account("PARTICIPANT");
      const res = await get(`/eventos/${event.id}?compra=${value}`, cookie);
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).toContain('name="cardNumber"');
      expect(body).not.toContain(SOLD_OUT);
      expect(body).not.toContain(INVALID);
      expect(body).not.toContain("<script>");
    },
  );
});

describe("vitrine", () => {
  function itemOf(body: string, eventId: string): string {
    const item = body
      .split("<li>")
      .find((part) => part.includes(`href="/eventos/${eventId}"`));
    if (!item) {
      throw new Error(`Evento ${eventId} fora da vitrine`);
    }
    return item.slice(0, item.indexOf("</li>"));
  }

  it("marca Ingressos esgotados só no evento sem vaga", async () => {
    const full = await newEvent({ capacity: 2 });
    const pendingFull = await newEvent({ capacity: 1 });
    const freed = await newEvent({ capacity: 1 });
    const open = await newEvent({ capacity: 2 });
    await createTestTicket(db, { eventId: full.id, status: "CONFIRMED" });
    await createTestTicket(db, { eventId: full.id, status: "PENDING" });
    await createTestTicket(db, { eventId: pendingFull.id, status: "PENDING" });
    await createTestTicket(db, { eventId: freed.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: open.id, status: "CONFIRMED" });

    const body = await (await get("/")).text();

    expect(itemOf(body, full.id)).toContain(SOLD_OUT);
    expect(itemOf(body, pendingFull.id)).toContain(SOLD_OUT);
    expect(itemOf(body, freed.id)).not.toContain(SOLD_OUT);
    expect(itemOf(body, open.id)).not.toContain(SOLD_OUT);
    // Ao lado do preço.
    expect(itemOf(body, full.id)).toContain(
      "R$ 50,00<strong> Ingressos esgotados</strong>",
    );
  });

  it("a compra da última vaga marca o evento como esgotado na vitrine", async () => {
    const event = await newEvent({ capacity: 1 });
    const { cookie } = await account("PARTICIPANT");
    expect(itemOf(await (await get("/")).text(), event.id)).not.toContain(
      SOLD_OUT,
    );
    await buy(event.id, cookie);
    expect(itemOf(await (await get("/")).text(), event.id)).toContain(SOLD_OUT);
  });
});

describe("cabeçalho", () => {
  it("mostra o link Meus ingressos só para o participante", async () => {
    const link = '<a href="/meus-ingressos">Meus ingressos</a>';
    const participant = await account("PARTICIPANT");
    const organizer = await account("ORGANIZER");
    expect(await (await get("/", participant.cookie)).text()).toContain(link);
    expect(await (await get("/", organizer.cookie)).text()).not.toContain(link);
    expect(await (await get("/")).text()).not.toContain(link);
  });
});
