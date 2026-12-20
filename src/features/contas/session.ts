import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Db } from "../../db/prisma.js";
import type { AppEnv, CurrentUser } from "../../shared/http.js";
import { newId } from "../../shared/ids.js";
import { safeNext } from "./next.js";
import { accessDeniedPage } from "./pages.js";

export const SESSION_COOKIE = "catraca_session";
const SESSION_DAYS = 7;
const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;

// O banco guarda só o SHA-256 do token: quem lê a tabela não consegue montar
// um cookie válido.
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Grava uma sessão para a conta e devolve o token que vai no cookie. */
export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.session.create({
    data: {
      id: newId("ses"),
      tokenHash: hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000),
    },
  });
  return token;
}

/** Abre a sessão da conta e define o cookie na resposta. */
export async function startSession(
  c: Context<AppEnv>,
  userId: string,
): Promise<void> {
  const token = await createSession(c.var.db, userId);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
}

/** Apaga a sessão do cookie recebido e expira o cookie. */
export async function endSession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.var.db.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

async function findUserByToken(
  db: Db,
  token: string,
): Promise<CurrentUser | null> {
  const session = await db.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.expiresAt.getTime() <= Date.now()) {
    return null;
  }
  const { id, name, email, role } = session.user;
  return { id, name, email, role };
}

/** Middleware global: grava em `c.var.user` a conta da sessão, ou `null`. */
export const loadSession = createMiddleware<AppEnv>(async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  c.set("user", token ? await findUserByToken(c.var.db, token) : null);
  await next();
});

function loginRedirectPath(c: Context<AppEnv>): string {
  const url = new URL(c.req.url);
  // Caminho que o login recusaria como `next` nem é enviado.
  const next = safeNext(url.pathname + url.search);
  return next ? `/entrar?next=${encodeURIComponent(next)}` : "/entrar";
}

function requireRole(role: CurrentUser["role"]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const user = c.var.user;
    if (!user) {
      return c.redirect(loginRedirectPath(c), 302);
    }
    if (user.role !== role) {
      return c.html(accessDeniedPage(user), 403);
    }
    await next();
  });
}

/** Visitante vai para o login; organizador recebe `403`; participante segue. */
export const requireParticipant = requireRole("PARTICIPANT");

/** Visitante vai para o login; participante recebe `403`; organizador segue. */
export const requireOrganizer = requireRole("ORGANIZER");
