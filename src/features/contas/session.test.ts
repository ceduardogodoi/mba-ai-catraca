import { Hono } from "hono";
import { afterAll, describe, expect, it } from "vitest";
import type { Db } from "../../db/prisma.js";
import type { AppEnv } from "../../shared/http.js";
import { newId } from "../../shared/ids.js";
import { createTestDb } from "../../test/db.js";
import {
  createSession,
  loadSession,
  requireOrganizer,
  requireParticipant,
  SESSION_COOKIE,
} from "./session.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

// Aplicação mínima, só com o que as guardas precisam.
function buildApp(database: Db): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set("db", database);
    await next();
  });
  app.use(loadSession);
  app.get("/quem", (c) => c.json({ user: c.var.user }));
  app.get("/so-organizador", requireOrganizer, (c) =>
    c.text(`segredo do organizador ${c.var.user?.name}`),
  );
  app.get("/so-participante", requireParticipant, (c) =>
    c.text(`segredo do participante ${c.var.user?.name}`),
  );
  return app;
}

const app = buildApp(db);

async function createAccount(role: "PARTICIPANT" | "ORGANIZER") {
  return db.user.create({
    data: {
      id: newId("usr"),
      name: `Conta ${role}`,
      email: `${newId("sessao")}@teste.example`,
      passwordHash: "scrypt$00$00",
      role,
    },
  });
}

async function cookieFor(userId: string): Promise<string> {
  return `${SESSION_COOKIE}=${await createSession(db, userId)}`;
}

describe("loadSession", () => {
  it("grava null para quem não tem cookie", async () => {
    const res = await app.request("/quem");
    expect(await res.json()).toEqual({ user: null });
  });

  it("grava a conta da sessão, sem o hash da senha", async () => {
    const account = await createAccount("PARTICIPANT");
    const res = await app.request("/quem", {
      headers: { Cookie: await cookieFor(account.id) },
    });

    expect(await res.json()).toEqual({
      user: {
        id: account.id,
        name: account.name,
        email: account.email,
        role: "PARTICIPANT",
      },
    });
  });

  it("guarda no banco o SHA-256 do token, nunca o token", async () => {
    const account = await createAccount("PARTICIPANT");
    const token = await createSession(db, account.id);

    const sessions = await db.session.findMany({
      where: { userId: account.id },
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.id).toMatch(/^ses_[a-z2-7]{12}$/);
    expect(sessions[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(sessions[0]?.tokenHash).not.toBe(token);
  });

  it("trata token desconhecido como visitante", async () => {
    const res = await app.request("/quem", {
      headers: { Cookie: `${SESSION_COOKIE}=token-que-nao-existe` },
    });
    expect(await res.json()).toEqual({ user: null });
  });

  it("trata sessão expirada como visitante", async () => {
    const account = await createAccount("ORGANIZER");
    const cookie = await cookieFor(account.id);
    await db.session.updateMany({
      where: { userId: account.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await app.request("/quem", { headers: { Cookie: cookie } });
    expect(await res.json()).toEqual({ user: null });

    const guarded = await app.request("/so-organizador", {
      headers: { Cookie: cookie },
    });
    expect(guarded.status).toBe(302);
  });
});

describe.each([
  {
    guard: "requireOrganizer",
    path: "/so-organizador",
    allowed: "ORGANIZER",
    denied: "PARTICIPANT",
  },
  {
    guard: "requireParticipant",
    path: "/so-participante",
    allowed: "PARTICIPANT",
    denied: "ORGANIZER",
  },
] as const)("$guard", ({ path, allowed, denied }) => {
  it("leva o visitante ao login, guardando o caminho pedido", async () => {
    const res = await app.request(`${path}?aba=1&x=a b`);

    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith("/entrar?next=")).toBe(true);
    expect(new URLSearchParams(location.split("?")[1]).get("next")).toBe(
      `${path}?aba=1&x=a%20b`,
    );
    expect(await res.text()).not.toContain("segredo");
  });

  it("nega o papel errado com 403, sem o conteúdo da rota", async () => {
    const account = await createAccount(denied);
    const res = await app.request(path, {
      headers: { Cookie: await cookieFor(account.id) },
    });

    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).toContain("<h1>Acesso negado</h1>");
    expect(body).not.toContain("segredo");
  });

  it("deixa o papel certo seguir", async () => {
    const account = await createAccount(allowed);
    const res = await app.request(path, {
      headers: { Cookie: await cookieFor(account.id) },
    });

    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`segredo`);
  });
});
