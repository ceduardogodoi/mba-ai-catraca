import { Hono } from "hono";
import type { Db } from "./db/prisma.js";
import { contasRoutes } from "./features/contas/routes.js";
import { loadSession } from "./features/contas/session.js";
import { eventosRoutes } from "./features/eventos/routes.js";
import type { AppEnv } from "./shared/http.js";
import { Layout } from "./shared/layout.js";

export type AppDeps = {
  db: Db;
};

export function createApp({ db }: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // Toda rota recebe o banco em `c.var.db` e o usuário logado em `c.var.user`.
  app.use(async (c, next) => {
    c.set("db", db);
    await next();
  });
  app.use(loadSession);

  app.get("/healthz", async (c) => {
    await c.var.db.$queryRaw`SELECT 1`;
    return c.json({ status: "ok" });
  });

  // Página inicial provisória: a vitrine chega com a feature F02.
  app.get("/", (c) =>
    c.html(
      <Layout title="Eventos" user={c.var.user}>
        <h1>Catraca</h1>
        <p>Ingressos para eventos pequenos.</p>
      </Layout>,
    ),
  );

  // Cada feature monta as próprias rotas aqui, em uma linha.
  app.route("/", contasRoutes());
  app.route("/", eventosRoutes());

  return app;
}
