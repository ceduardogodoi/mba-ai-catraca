import { Hono } from "hono";
import type { Db } from "./db/prisma.js";
import { checkinRoutes } from "./features/checkin/routes.js";
import {
  createSimulatedGateway,
  type PaymentGateway,
} from "./features/compra/gateway.js";
import { compraRoutes } from "./features/compra/routes.js";
import { contasRoutes } from "./features/contas/routes.js";
import { loadSession } from "./features/contas/session.js";
import { eventosRoutes } from "./features/eventos/routes.js";
import type { AppEnv } from "./shared/http.js";

export type AppDeps = {
  db: Db;
  /** O padrão é o gateway simulado, com o atraso da tabela do brief. */
  gateway?: PaymentGateway;
};

export function createApp({
  db,
  gateway = createSimulatedGateway(),
}: AppDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // Toda rota recebe o banco em `c.var.db`, o gateway em `c.var.gateway` e o
  // usuário logado em `c.var.user`.
  app.use(async (c, next) => {
    c.set("db", db);
    c.set("gateway", gateway);
    await next();
  });
  app.use(loadSession);

  app.get("/healthz", async (c) => {
    await c.var.db.$queryRaw`SELECT 1`;
    return c.json({ status: "ok" });
  });

  // Cada feature monta as próprias rotas aqui, em uma linha.
  app.route("/", contasRoutes());
  app.route("/", eventosRoutes());
  app.route("/", compraRoutes());
  app.route("/", checkinRoutes());

  return app;
}
