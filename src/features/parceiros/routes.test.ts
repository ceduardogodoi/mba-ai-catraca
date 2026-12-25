import { Hono } from "hono";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../app.js";
import type { Db } from "../../db/prisma.js";
import type { AppEnv } from "../../shared/http.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import { createTestTicket, instantGateway } from "../../test/tickets.js";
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
