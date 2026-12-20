import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";
import type { AppEnv } from "../../shared/http.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { contasRoutes } from "../contas/routes.js";
import { loadSession } from "../contas/session.js";
import { eventNotFound, requireOwnedEvent } from "./ownership.js";

const db = createTestDb();

// Aplicação mínima: a sessão de F01 e duas rotas atrás da guarda, que ecoam o
// evento carregado. Se a guarda deixar passar quem não deve, o nome aparece.
let handlerCalls = 0;
const app = new Hono<AppEnv>();
app.use(async (c, next) => {
  c.set("db", db);
  await next();
});
app.use(loadSession);
app.route("/", contasRoutes());
app.get("/guarda/:id", requireOwnedEvent, (c) => {
  handlerCalls++;
  return c.text(`leitura de ${c.var.event.name} (${c.var.event.id})`);
});
app.post("/guarda/:id/acao", requireOwnedEvent, (c) => {
  handlerCalls++;
  return c.text(`ação em ${c.var.event.name} (${c.var.event.id})`);
});
app.get("/nao-encontrado", (c) => eventNotFound(c));

afterAll(async () => {
  await db.$disconnect();
});

async function account(role: "ORGANIZER" | "PARTICIPANT") {
  const { user, password } = await createUser(db, { role });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

const ROUTES = [
  ["GET", (id: string) => `/guarda/${id}`],
  ["POST", (id: string) => `/guarda/${id}/acao`],
] as const;

describe.each(ROUTES)("requireOwnedEvent em %s", (method, path) => {
  it("leva o visitante ao login", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const before = handlerCalls;

    const res = await app.request(path(event.id), { method });

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      `/entrar?next=${encodeURIComponent(path(event.id))}`,
    );
    expect(await res.text()).not.toContain(event.name);
    expect(handlerCalls).toBe(before);
  });

  it("nega o participante com 403, exista o evento ou não", async () => {
    const owner = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const before = handlerCalls;

    for (const id of [event.id, "evt_naoexiste000", "'"]) {
      const res = await app.request(path(id), {
        method,
        headers: { Cookie: participant.cookie },
      });
      const body = await res.text();
      expect(res.status).toBe(403);
      expect(body).toContain("Acesso negado");
      expect(body).not.toContain(event.name);
    }
    expect(handlerCalls).toBe(before);
  });

  it("deixa o dono passar, com o evento em c.var.event", async () => {
    const owner = await account("ORGANIZER");
    for (const status of ["DRAFT", "PUBLISHED", "CANCELLED"] as const) {
      const event = await createTestEvent(db, {
        organizerId: owner.user.id,
        status,
      });
      const res = await app.request(path(event.id), {
        method,
        headers: { Cookie: owner.cookie },
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(`${event.name} (${event.id})`);
    }
  });

  it("responde ao não dono igual a evento inexistente", async () => {
    const owner = await account("ORGANIZER");
    const other = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: owner.user.id });
    const before = handlerCalls;
    const headers = { Cookie: other.cookie };

    const foreign = await app.request(path(event.id), { method, headers });
    const missing = await app.request(path("evt_naoexiste000"), {
      method,
      headers,
    });
    const foreignBody = await foreign.text();

    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreignBody).toBe(await missing.text());
    expect(foreignBody).toContain("<h1>Evento não encontrado</h1>");
    expect(foreignBody).not.toContain(event.name);
    expect(foreignBody).not.toContain(event.venue);
    expect(foreignBody).not.toContain(event.id);
    expect([...foreign.headers]).toEqual([...missing.headers]);
    expect(handlerCalls).toBe(before);
  });

  it.each([
    "%27",
    "..%2F..%2Fetc",
    "evt_%00",
    "%00",
    "%E0%A4%A",
    "%ff",
    "evt_%0d%0aSet-Cookie:x=1",
    "<script>alert(1)</script>",
    "1%20OR%201=1",
    "x".repeat(5000),
    "-1",
    "99999999999999999999",
  ])("responde 404, e nunca 500, para o id %j", async (id) => {
    const organizer = await account("ORGANIZER");
    const res = await app.request(path(id), {
      method,
      headers: { Cookie: organizer.cookie },
    });
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).not.toContain("script>alert");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("eventNotFound", () => {
  it("responde 404 com a página Evento não encontrado", async () => {
    const res = await app.request("/nao-encontrado");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("<h1>Evento não encontrado</h1>");
  });
});
