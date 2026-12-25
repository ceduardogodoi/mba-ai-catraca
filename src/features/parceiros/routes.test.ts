import { Hono } from "hono";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Db } from "../../db/prisma.js";
import type { AppEnv } from "../../shared/http.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import {
  createTestTicket,
  instantGateway,
  settleGateway,
} from "../../test/tickets.js";
import { DEFAULT_PARTNER_API_KEY } from "./auth.js";
import { parceirosRoutes } from "./routes.js";

const db = createTestDb();
const gateway = instantGateway();
const app = createApp({ db, gateway });
const KEY = DEFAULT_PARTNER_API_KEY;
const VALID_BODY = {
  buyerEmail: "ana@example.com",
  cardNumber: "4000000000000001",
};

afterAll(async () => {
  await db.$disconnect();
});

async function newEvent(options: Omit<TestEventOptions, "organizerId"> = {}) {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, ...options });
}

function api(path: string, init: RequestInit = {}, key: string | null = KEY) {
  const headers = new Headers(init.headers);
  if (key !== null) {
    headers.set("X-Api-Key", key);
  }
  return app.request(path, { ...init, headers });
}

type ListedEvent = {
  id: string;
  name: string;
  startsAt: string;
  priceCents: number;
  availableSeats: number;
};

async function listEvents(): Promise<ListedEvent[]> {
  const res = await api("/api/partner/events");
  expect(res.status).toBe(200);
  return (await res.json()) as ListedEvent[];
}

async function listed(eventId: string): Promise<ListedEvent | undefined> {
  return (await listEvents()).find((event) => event.id === eventId);
}

function purchase(
  eventId: string,
  body: unknown = VALID_BODY,
  key: string | null = KEY,
) {
  return api(
    `/api/partner/events/${eventId}/purchases`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    key,
  );
}

async function expectError(res: Response, status: number, error: string) {
  expect(res.status).toBe(status);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.text()).toBe(JSON.stringify({ error }));
}

function ticketCount(eventId: string) {
  return db.ticket.count({ where: { eventId } });
}

describe("chave de parceiro (F04-C01)", () => {
  const BAD_KEYS: [string, string | null][] = [
    ["sem o cabeçalho", null],
    ["com o cabeçalho vazio", ""],
    ["com chave errada", "errada"],
    ["com a chave em maiúsculas", KEY.toUpperCase()],
    ["com a chave seguida de x", `${KEY}x`],
    ["com espaço a mais no meio da chave", KEY.replace("_", " _")],
  ];

  it.each(BAD_KEYS)(
    "%s, as três rotas respondem 401 e nenhuma compra acontece",
    async (_name, key) => {
      const event = await newEvent();
      const ticket = await createTestTicket(db, { eventId: event.id });

      await expectError(
        await api("/api/partner/events", {}, key),
        401,
        "unauthorized",
      );
      await expectError(
        await purchase(event.id, VALID_BODY, key),
        401,
        "unauthorized",
      );
      await expectError(
        await api(`/api/partner/tickets/${ticket.id}`, {}, key),
        401,
        "unauthorized",
      );
      expect(await ticketCount(event.id)).toBe(1);
    },
  );

  it("a chave vem antes de corpo inválido, id inexistente, rota inexistente e método não suportado", async () => {
    await expectError(
      await purchase("evt_naoexiste000", {}, null),
      401,
      "unauthorized",
    );
    await expectError(
      await purchase("evt_naoexiste000", '{"buyerEmail":', "errada"),
      401,
      "unauthorized",
    );
    await expectError(
      await api("/api/partner/tickets/tkt_naoexiste000", {}, null),
      401,
      "unauthorized",
    );
    for (const path of [
      "/api/partner",
      "/api/partner/",
      "/api/partner/inexistente",
      "/api/partner/events/",
      "/api/partner/events/evt_x/purchases/extra",
    ]) {
      await expectError(await api(path, {}, null), 401, "unauthorized");
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      await expectError(
        await api("/api/partner/events", { method }, null),
        401,
        "unauthorized",
      );
    }
  });

  it("cabeçalho da chave repetido responde 401", async () => {
    const headers = new Headers();
    headers.append("X-Api-Key", KEY);
    headers.append("X-Api-Key", KEY);
    await expectError(
      await app.request("/api/partner/events", { headers }),
      401,
      "unauthorized",
    );
  });

  it("sessão de login não substitui a chave", async () => {
    const { user, password } = await createUser(db, { role: "ORGANIZER" });
    const Cookie = await loginAs(app, { email: user.email, password });
    await expectError(
      await api("/api/partner/events", { headers: { Cookie } }, null),
      401,
      "unauthorized",
    );
    // E, com a chave, o cookie não muda o resultado.
    const res = await api("/api/partner/events", { headers: { Cookie } });
    expect(res.status).toBe(200);
  });

  it("a aplicação aceita outra chave por configuração, e a padrão deixa de valer", async () => {
    const other = createApp({ db, gateway, partnerApiKey: "pk_outra" });
    const ok = await other.request("/api/partner/events", {
      headers: { "X-Api-Key": "pk_outra" },
    });
    expect(ok.status).toBe(200);
    await expectError(
      await other.request("/api/partner/events", {
        headers: { "X-Api-Key": KEY },
      }),
      401,
      "unauthorized",
    );
  });
});

describe("respostas fora das três rotas", () => {
  it("rota inexistente sob o prefixo, com chave válida, responde 404 em JSON", async () => {
    for (const path of [
      "/api/partner",
      "/api/partner/",
      "/api/partner/inexistente",
      "/api/partner/events/",
      "/api/partner/events/evt_x",
      "/api/partner/events/evt_x/purchases/extra",
      "/api/partner/tickets",
      "/api/partner/tickets/tkt_x/extra",
    ]) {
      await expectError(await api(path), 404, "not_found");
    }
  });

  it("método não suportado em rota existente responde 404 em JSON, sem efeito", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      await expectError(
        await api("/api/partner/events", { method }),
        404,
        "not_found",
      );
      await expectError(
        await api(`/api/partner/tickets/${ticket.id}`, { method }),
        404,
        "not_found",
      );
    }
    for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
      await expectError(
        await api(`/api/partner/events/${event.id}/purchases`, { method }),
        404,
        "not_found",
      );
    }
    expect(await ticketCount(event.id)).toBe(1);
  });

  it("erro inesperado responde 500 em JSON, sem detalhe", async () => {
    // Um banco que falha em qualquer uso: não é regra de negócio, é só o
    // caminho do erro inesperado.
    const broken = new Proxy(
      {},
      {
        get() {
          throw new Error("segredo do banco");
        },
      },
    ) as Db;
    const failing = new Hono<AppEnv>();
    failing.use(async (c, next) => {
      c.set("db", broken);
      c.set("gateway", gateway);
      await next();
    });
    failing.route("/", parceirosRoutes({ apiKey: KEY }));

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await failing.request("/api/partner/events", {
      headers: { "X-Api-Key": KEY },
    });
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toContain("application/json");
    const text = await res.text();
    expect(text).toBe('{"error":"internal_error"}');
    expect(text).not.toContain("segredo");
  });
});

describe("GET /api/partner/events (F04-C02)", () => {
  it("lista só os eventos publicados, com exatamente as chaves do contrato", async () => {
    const published = await newEvent({
      name: "Jazz no Porão",
      capacity: 2,
      priceCents: 10000,
      startsAt: new Date("2031-12-06T00:00:00.000Z"),
    });
    const draft = await newEvent({ status: "DRAFT" });
    const cancelled = await newEvent({ status: "CANCELLED" });

    const res = await api("/api/partner/events");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const events = (await res.json()) as ListedEvent[];
    expect(Array.isArray(events)).toBe(true);

    const ids = events.map((event) => event.id);
    expect(ids).toContain(published.id);
    expect(ids).not.toContain(draft.id);
    expect(ids).not.toContain(cancelled.id);

    const mine = events.find((event) => event.id === published.id);
    expect(mine).toEqual({
      id: published.id,
      name: "Jazz no Porão",
      // 00:00 UTC do dia 6 são 21:00 do dia 5 em `-03:00`.
      startsAt: "2031-12-05T21:00:00-03:00",
      priceCents: 10000,
      availableSeats: 2,
    });
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual([
        "availableSeats",
        "id",
        "name",
        "priceCents",
        "startsAt",
      ]);
      expect(event.startsAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/,
      );
    }
  });

  it("segue a ordem dos eventos à venda: por início e depois por id", async () => {
    const later = await newEvent({
      startsAt: new Date("2032-03-02T12:00:00.000Z"),
    });
    const sooner = await newEvent({
      startsAt: new Date("2032-03-01T12:00:00.000Z"),
    });
    const ids = (await listEvents()).map((event) => event.id);
    expect(ids.indexOf(sooner.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(sooner.id)).toBeLessThan(ids.indexOf(later.id));
  });

  it("availableSeats cai com ingresso pendente e confirmado e volta com a recusa (R05)", async () => {
    const event = await newEvent({ capacity: 3 });
    expect((await listed(event.id))?.availableSeats).toBe(3);

    await createTestTicket(db, { eventId: event.id, status: "CONFIRMED" });
    expect((await listed(event.id))?.availableSeats).toBe(2);

    const pending = await createTestTicket(db, {
      eventId: event.id,
      status: "PENDING",
    });
    expect((await listed(event.id))?.availableSeats).toBe(1);

    // Recusado, cancelado e estornado não ocupam vaga.
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    expect((await listed(event.id))?.availableSeats).toBe(1);

    await db.ticket.delete({ where: { id: pending.id } });
    expect((await listed(event.id))?.availableSeats).toBe(2);
  });

  it("evento esgotado continua na lista, com availableSeats 0", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id });
    expect(await listed(event.id)).toMatchObject({ availableSeats: 0 });
  });

  it("evento que passa a cancelado sai da lista", async () => {
    const event = await newEvent();
    expect(await listed(event.id)).toBeDefined();
    await db.event.update({
      where: { id: event.id },
      data: { status: "CANCELLED" },
    });
    expect(await listed(event.id)).toBeUndefined();
  });
});

describe("POST /api/partner/events/:eventId/purchases (F04-C03, F04-C06)", () => {
  it("responde 202 com ticketId, code e status pending, e o ingresso nasce PARTNER, sem conta, com o preço do evento", async () => {
    const event = await newEvent({ capacity: 3, priceCents: 7300 });

    const res = await purchase(event.id);
    expect(res.status).toBe(202);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual(["code", "status", "ticketId"]);
    expect(body.status).toBe("pending");
    expect(body.ticketId).toMatch(/^tkt_[a-z2-7]{12}$/);
    expect(body.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: body.ticketId },
      include: { gatewayCharge: true },
    });
    expect(ticket).toMatchObject({
      code: body.code,
      eventId: event.id,
      status: "PENDING",
      channel: "PARTNER",
      buyerUserId: null,
      buyerEmail: "ana@example.com",
      pricePaidCents: 7300,
      checkedInAt: null,
    });
    expect(ticket.gatewayCharge).not.toBeNull();
    expect((await listed(event.id))?.availableSeats).toBe(2);
  });

  it("o gateway resolve o ingresso: 0001 confirma, 0002 recusa e devolve a vaga", async () => {
    const event = await newEvent({ capacity: 2 });
    const approved = (await (await purchase(event.id)).json()) as {
      ticketId: string;
    };
    const declined = (await (
      await purchase(event.id, {
        ...VALID_BODY,
        cardNumber: "4000000000000002",
      })
    ).json()) as { ticketId: string };
    expect((await listed(event.id))?.availableSeats).toBe(0);

    await settleGateway(db, { eventId: event.id });

    const statusOf = async (id: string) =>
      (await db.ticket.findUniqueOrThrow({ where: { id } })).status;
    expect(await statusOf(approved.ticketId)).toBe("CONFIRMED");
    expect(await statusOf(declined.ticketId)).toBe("DECLINED");
    expect((await listed(event.id))?.availableSeats).toBe(1);
  });

  it("com o e-mail de um participante, o ingresso não fica vinculado à conta nem aparece em Meus ingressos", async () => {
    const { user, password } = await createUser(db, { role: "PARTICIPANT" });
    const Cookie = await loginAs(app, { email: user.email, password });
    const event = await newEvent();

    // Mesmo enviando o cookie do participante junto com a chave.
    const res = await api(`/api/partner/events/${event.id}/purchases`, {
      method: "POST",
      headers: { Cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ ...VALID_BODY, buyerEmail: user.email }),
    });
    expect(res.status).toBe(202);
    const { ticketId, code } = (await res.json()) as Record<string, string>;

    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    expect(ticket).toMatchObject({
      buyerUserId: null,
      buyerEmail: user.email,
      channel: "PARTNER",
    });
    const page = await app.request("/meus-ingressos", { headers: { Cookie } });
    expect(page.status).toBe(200);
    expect(await page.text()).not.toContain(code);
  });

  it("ignora campos extras: comprador, canal, status e preço nunca vêm do corpo", async () => {
    const { user } = await createUser(db, { role: "PARTICIPANT" });
    const event = await newEvent({ priceCents: 5000 });
    const res = await purchase(event.id, {
      ...VALID_BODY,
      buyerUserId: user.id,
      channel: "WEB",
      status: "confirmed",
      pricePaidCents: 1,
      priceCents: 1,
      eventId: "evt_outro",
    });
    expect(res.status).toBe(202);
    const { ticketId } = (await res.json()) as Record<string, string>;
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    ).toMatchObject({
      eventId: event.id,
      buyerUserId: null,
      channel: "PARTNER",
      status: "PENDING",
      pricePaidCents: 5000,
    });
  });

  it("não depende do Content-Type", async () => {
    const event = await newEvent();
    for (const contentType of ["text/plain", "application/xml", null]) {
      const headers = new Headers();
      if (contentType) {
        headers.set("Content-Type", contentType);
      }
      const res = await api(`/api/partner/events/${event.id}/purchases`, {
        method: "POST",
        headers,
        body: new TextEncoder().encode(JSON.stringify(VALID_BODY)),
      });
      expect(res.status).toBe(202);
    }
    expect(await ticketCount(event.id)).toBe(3);
  });
});

describe("compra: corpo inválido (F04-C04)", () => {
  const CARD = VALID_BODY.cardNumber;
  const EMAIL = VALID_BODY.buyerEmail;
  const INVALID_BODIES: [string, unknown][] = [
    ["sem buyerEmail", { cardNumber: CARD }],
    ["sem cardNumber", { buyerEmail: EMAIL }],
    ["objeto vazio", {}],
    ["e-mail sem arroba", { buyerEmail: "ana-sem-arroba", cardNumber: CARD }],
    ["e-mail sem domínio", { buyerEmail: "ana@", cardNumber: CARD }],
    ["e-mail vazio", { buyerEmail: "", cardNumber: CARD }],
    [
      "e-mail com espaço na ponta",
      { buyerEmail: ` ${EMAIL}`, cardNumber: CARD },
    ],
    ["e-mail com espaço no fim", { buyerEmail: `${EMAIL} `, cardNumber: CARD }],
    [
      "e-mail com quebra de linha",
      { buyerEmail: `${EMAIL}\n`, cardNumber: CARD },
    ],
    [
      "e-mail com NUL",
      { buyerEmail: "a\u0000na@example.com", cardNumber: CARD },
    ],
    [
      "dois e-mails",
      { buyerEmail: `${EMAIL},b@example.com`, cardNumber: CARD },
    ],
    [
      "e-mail com mais de 254 caracteres",
      { buyerEmail: `${"a".repeat(243)}@example.com`, cardNumber: CARD },
    ],
    ["e-mail que é número", { buyerEmail: 123, cardNumber: CARD }],
    ["e-mail nulo", { buyerEmail: null, cardNumber: CARD }],
    ["e-mail que é lista", { buyerEmail: [EMAIL], cardNumber: CARD }],
    ["e-mail que é objeto", { buyerEmail: { value: EMAIL }, cardNumber: CARD }],
    ["cartão curto", { buyerEmail: EMAIL, cardNumber: "123" }],
    ["cartão de 15 dígitos", { buyerEmail: EMAIL, cardNumber: CARD.slice(1) }],
    ["cartão de 17 dígitos", { buyerEmail: EMAIL, cardNumber: `${CARD}1` }],
    ["cartão vazio", { buyerEmail: EMAIL, cardNumber: "" }],
    ["cartão com espaço no fim", { buyerEmail: EMAIL, cardNumber: `${CARD} ` }],
    [
      "cartão com espaço no começo",
      { buyerEmail: EMAIL, cardNumber: ` ${CARD}` },
    ],
    [
      "cartão com espaços no meio",
      { buyerEmail: EMAIL, cardNumber: "4000 0000 0000 0001" },
    ],
    ["cartão com letra", { buyerEmail: EMAIL, cardNumber: "400000000000000a" }],
    [
      "cartão com dígitos não ASCII",
      { buyerEmail: EMAIL, cardNumber: "４０００００００００００００００１" },
    ],
    [
      "cartão com quebra de linha",
      { buyerEmail: EMAIL, cardNumber: `${CARD}\n` },
    ],
    ["cartão nulo", { buyerEmail: EMAIL, cardNumber: null }],
    ["cartão que é lista", { buyerEmail: EMAIL, cardNumber: [CARD] }],
    ["cartão booleano", { buyerEmail: EMAIL, cardNumber: true }],
    [
      "cartão como número JSON",
      `{"buyerEmail":"${EMAIL}","cardNumber":4000000000000001}`,
    ],
    ["JSON malformado", '{"buyerEmail":'],
    [
      "JSON com vírgula sobrando",
      `{"buyerEmail":"${EMAIL}","cardNumber":"${CARD}",}`,
    ],
    [
      "dois objetos",
      `${JSON.stringify(VALID_BODY)}${JSON.stringify(VALID_BODY)}`,
    ],
    ["corpo vazio", ""],
    ["só espaços", "   "],
    ["lista vazia", "[]"],
    ["lista com o objeto válido", [VALID_BODY]],
    ["texto JSON", '"texto"'],
    ["número JSON", "42"],
    ["null", "null"],
    ["true", "true"],
    ["formulário", `buyerEmail=${EMAIL}&cardNumber=${CARD}`],
    [
      "campos válidos só dentro de __proto__",
      `{"__proto__":${JSON.stringify(VALID_BODY)}}`,
    ],
    [
      "campos com outra caixa",
      {
        buyeremail: EMAIL,
        cardnumber: CARD,
        BuyerEmail: EMAIL,
        CardNumber: CARD,
      },
    ],
    ["JSON aninhado demais", `${"[".repeat(200_000)}${"]".repeat(200_000)}`],
    [
      "corpo enorme, mesmo com os campos válidos",
      JSON.stringify({ ...VALID_BODY, extra: "x".repeat(2_000_000) }),
    ],
  ];

  it.each(INVALID_BODIES)(
    "%s: 422 invalid_request, sem criar ingresso",
    async (_name, body) => {
      const event = await newEvent();
      await expectError(await purchase(event.id, body), 422, "invalid_request");
      expect(await ticketCount(event.id)).toBe(0);
    },
  );

  it("sem corpo nenhum: 422", async () => {
    const event = await newEvent();
    const res = await api(`/api/partner/events/${event.id}/purchases`, {
      method: "POST",
    });
    await expectError(res, 422, "invalid_request");
  });

  it("corpo com bytes que não são UTF-8: 422", async () => {
    const event = await newEvent();
    const res = await api(`/api/partner/events/${event.id}/purchases`, {
      method: "POST",
      body: new Uint8Array([0xff, 0xfe, 0x00, 0x7b, 0xc3, 0x28]),
    });
    await expectError(res, 422, "invalid_request");
  });

  it("aceita __proto__ e constructor como campos extras, sem efeito", async () => {
    const event = await newEvent();
    const res = await purchase(
      event.id,
      `{"__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}},"buyerEmail":"ana@example.com","cardNumber":"4000000000000001"}`,
    );
    expect(res.status).toBe(202);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it("com chave repetida no JSON vale a última", async () => {
    const event = await newEvent();
    await expectError(
      await purchase(
        event.id,
        `{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001","cardNumber":"123"}`,
      ),
      422,
      "invalid_request",
    );
  });
});

describe("compra: evento indisponível e sem vaga (F04-C04)", () => {
  it.each([
    ["inexistente", "evt_naoexiste000"],
    ["de id com aspas e NUL", "%27%00"],
    ["de id com caracteres de controle", "evt%0A%0D%09"],
    ["de id com injeção", encodeURIComponent("' OR 1=1 --")],
    ["de id enorme", "e".repeat(5000)],
    ["de id com percent-encoding inválido", "%E0%A4%A"],
    ["de id não ASCII", encodeURIComponent("evt_ação✓")],
  ])("evento %s: 404 event_not_available", async (_name, id) => {
    await expectError(await purchase(id), 404, "event_not_available");
  });

  it("evento em rascunho ou cancelado: 404 event_not_available, sem criar ingresso", async () => {
    for (const status of ["DRAFT", "CANCELLED"] as const) {
      const event = await newEvent({ status });
      await expectError(await purchase(event.id), 404, "event_not_available");
      expect(await ticketCount(event.id)).toBe(0);
    }
  });

  it("sem vaga: 409 sold_out, com a vaga tomada por ingresso pendente ou confirmado", async () => {
    for (const status of ["PENDING", "CONFIRMED"] as const) {
      const event = await newEvent({ capacity: 1 });
      await createTestTicket(db, { eventId: event.id, status });
      await expectError(await purchase(event.id), 409, "sold_out");
      expect(await ticketCount(event.id)).toBe(1);
    }
  });

  it("a última vaga vendida pela API esgota o evento, e a recusa do gateway a devolve", async () => {
    const event = await newEvent({ capacity: 1 });
    const declinedCard = { ...VALID_BODY, cardNumber: "4000000000000002" };
    expect((await purchase(event.id, declinedCard)).status).toBe(202);
    await expectError(await purchase(event.id), 409, "sold_out");

    await settleGateway(db, { eventId: event.id });
    expect((await purchase(event.id)).status).toBe(202);
    await expectError(await purchase(event.id), 409, "sold_out");
    expect(await ticketCount(event.id)).toBe(2);
  });
});

describe("compra: ordem dos erros (F04-C04)", () => {
  it("corpo inválido com evento inexistente ou de id hostil: 422", async () => {
    for (const id of ["evt_naoexiste000", "%27%00"]) {
      await expectError(
        await purchase(id, { cardNumber: "123" }),
        422,
        "invalid_request",
      );
    }
  });

  it("corpo inválido em evento em rascunho ou cancelado: 422", async () => {
    for (const status of ["DRAFT", "CANCELLED"] as const) {
      const event = await newEvent({ status });
      await expectError(await purchase(event.id, {}), 422, "invalid_request");
    }
  });

  it("corpo inválido em evento esgotado: 422", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id });
    await expectError(
      await purchase(event.id, { cardNumber: "123" }),
      422,
      "invalid_request",
    );
  });

  it("corpo válido em evento cancelado e esgotado: 404", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id });
    await db.event.update({
      where: { id: event.id },
      data: { status: "CANCELLED" },
    });
    await expectError(await purchase(event.id), 404, "event_not_available");
  });

  it("corpo válido em evento esgotado: 409", async () => {
    const event = await newEvent({ capacity: 1 });
    await createTestTicket(db, { eventId: event.id });
    await expectError(await purchase(event.id), 409, "sold_out");
  });
});

describe("GET /api/partner/tickets/:ticketId (F04-C05)", () => {
  function getTicket(id: string) {
    return api(`/api/partner/tickets/${id}`);
  }

  it("responde 200 com exatamente as chaves do contrato", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      channel: "PARTNER",
    });

    const res = await getTicket(ticket.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual([
      "checkedIn",
      "code",
      "eventId",
      "status",
      "ticketId",
    ]);
    expect(body).toEqual({
      ticketId: ticket.id,
      code: ticket.code,
      eventId: event.id,
      status: "confirmed",
      checkedIn: false,
    });
  });

  it.each([
    ["PENDING", "pending"],
    ["CONFIRMED", "confirmed"],
    ["DECLINED", "declined"],
    ["CANCELLED", "cancelled"],
    ["REFUNDED", "refunded"],
  ] as const)("traduz o status %s para %s", async (status, expected) => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id, status });
    const body = (await (await getTicket(ticket.id)).json()) as {
      status: string;
    };
    expect(body.status).toBe(expected);
  });

  it("checkedIn é verdadeiro quando o ingresso tem a marca de check-in", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    expect(await (await getTicket(ticket.id)).json()).toMatchObject({
      checkedIn: false,
    });

    await db.ticket.update({
      where: { id: ticket.id },
      data: { checkedInAt: new Date() },
    });
    expect(await (await getTicket(ticket.id)).json()).toMatchObject({
      status: "confirmed",
      checkedIn: true,
    });
  });

  it("consulta o ingresso comprado pela API e acompanha a resposta do gateway", async () => {
    const event = await newEvent();
    const bought = (await (await purchase(event.id)).json()) as Record<
      string,
      string
    >;

    expect(await (await getTicket(bought.ticketId ?? "")).json()).toEqual({
      ticketId: bought.ticketId,
      code: bought.code,
      eventId: event.id,
      status: "pending",
      checkedIn: false,
    });
    await settleGateway(db, { eventId: event.id });
    expect(await (await getTicket(bought.ticketId ?? "")).json()).toMatchObject(
      { status: "confirmed", checkedIn: false },
    );
  });

  it("consulta também o ingresso comprado na vitrine, com o código de Meus ingressos", async () => {
    const { user, password } = await createUser(db, { role: "PARTICIPANT" });
    const Cookie = await loginAs(app, { email: user.email, password });
    const event = await newEvent();
    const bought = await app.request(`/eventos/${event.id}/comprar`, {
      method: "POST",
      headers: { Cookie },
      body: new URLSearchParams({ cardNumber: "4000000000000001" }),
    });
    expect(bought.status).toBe(303);
    await settleGateway(db, { eventId: event.id });
    const ticket = await db.ticket.findFirstOrThrow({
      where: { eventId: event.id },
    });
    expect(ticket.channel).toBe("WEB");

    expect(await (await getTicket(ticket.id)).json()).toEqual({
      ticketId: ticket.id,
      code: ticket.code,
      eventId: event.id,
      status: "confirmed",
      checkedIn: false,
    });
    const page = await app.request("/meus-ingressos", { headers: { Cookie } });
    expect(await page.text()).toContain(ticket.code);
  });

  it("ingresso de evento cancelado continua consultável", async () => {
    const event = await newEvent({ status: "CANCELLED" });
    const ticket = await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
    });
    expect(await (await getTicket(ticket.id)).json()).toMatchObject({
      status: "refunded",
      eventId: event.id,
    });
  });

  it.each([
    ["inexistente", "tkt_naoexiste000"],
    ["com aspas", "%27"],
    ["com NUL", "%00"],
    ["com aspas e NUL", "%27%00"],
    ["com caracteres de controle", "tkt%0A%0D%1B"],
    ["com injeção", encodeURIComponent("' OR '1'='1")],
    ["de 5.000 caracteres", "t".repeat(5000)],
    ["com percent-encoding inválido", "%E0%A4%A"],
    ["não ASCII", encodeURIComponent("tkt_ação✓")],
    ["com barra codificada", "tkt_a%2Fb"],
    ["com ponto e traço", "tkt_a.b-c"],
  ])("id %s: 404 ticket_not_found", async (_name, id) => {
    await expectError(await getTicket(id), 404, "ticket_not_found");
  });

  it("o código do ingresso e o id de um evento não servem como id de ingresso", async () => {
    const event = await newEvent();
    const ticket = await createTestTicket(db, { eventId: event.id });
    await expectError(await getTicket(ticket.code), 404, "ticket_not_found");
    await expectError(await getTicket(event.id), 404, "ticket_not_found");
    await expectError(
      await getTicket(ticket.id.toUpperCase()),
      404,
      "ticket_not_found",
    );
  });
});
