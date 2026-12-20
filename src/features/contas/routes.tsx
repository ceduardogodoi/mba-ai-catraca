import { Hono } from "hono";
import type { AppEnv } from "../../shared/http.js";
import { authenticate, MESSAGES, registerParticipant } from "./accounts.js";
import { LoginPage, OrganizerHomePage, RegisterPage } from "./pages.js";
import { endSession, requireOrganizer, startSession } from "./session.js";

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * `next` só vale como caminho local: começa com `/` e não com `//`. A barra
 * invertida também é recusada, porque navegadores a leem como `/`.
 */
export function safeNext(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\")
  ) {
    return null;
  }
  return value;
}

export function contasRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/cadastro", (c) => c.html(<RegisterPage user={c.var.user} />));

  routes.post("/cadastro", async (c) => {
    const body = await c.req.parseBody();
    // Só estes três campos saem da requisição. O papel não é lido de lugar
    // nenhum: o serviço grava participante.
    const result = await registerParticipant(c.var.db, {
      name: body.name,
      email: body.email,
      password: body.password,
    });
    if (!result.ok) {
      return c.html(
        <RegisterPage
          user={c.var.user}
          values={{ name: text(body.name), email: text(body.email) }}
          errors={result.errors}
        />,
        422,
      );
    }
    await startSession(c, result.user.id);
    return c.redirect("/", 303);
  });

  routes.get("/entrar", (c) =>
    c.html(
      <LoginPage user={c.var.user} next={safeNext(c.req.query("next"))} />,
    ),
  );

  routes.post("/entrar", async (c) => {
    const body = await c.req.parseBody();
    const next = safeNext(c.req.query("next")) ?? safeNext(body.next);
    const user = await authenticate(c.var.db, {
      email: body.email,
      password: body.password,
    });
    if (!user) {
      return c.html(
        <LoginPage
          user={c.var.user}
          next={next}
          email={text(body.email)}
          error={MESSAGES.invalidCredentials}
        />,
        401,
      );
    }
    await startSession(c, user.id);
    return c.redirect(
      next ?? (user.role === "ORGANIZER" ? "/organizador" : "/"),
      303,
    );
  });

  routes.post("/sair", async (c) => {
    await endSession(c);
    return c.redirect("/", 303);
  });

  routes.get("/organizador", requireOrganizer, (c) => {
    const user = c.var.user;
    if (!user) {
      // A guarda já barrou o visitante; isto só estreita o tipo.
      return c.redirect("/entrar", 302);
    }
    return c.html(<OrganizerHomePage user={user} />);
  });

  return routes;
}
