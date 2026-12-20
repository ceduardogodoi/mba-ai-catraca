import { Hono } from "hono";
import type { Db } from "./db/prisma.js";
import { Layout } from "./shared/layout.js";

export type AppDeps = {
  db: Db;
};

export function createApp({ db }: AppDeps): Hono {
  const app = new Hono();

  app.get("/healthz", async (c) => {
    await db.$queryRaw`SELECT 1`;
    return c.json({ status: "ok" });
  });

  // Página inicial provisória: a vitrine chega com a feature F02.
  app.get("/", (c) =>
    c.html(
      <Layout title="Eventos">
        <h1>Catraca</h1>
        <p>Ingressos para eventos pequenos.</p>
      </Layout>,
    ),
  );

  // Cada feature monta as próprias rotas aqui, em uma linha.

  return app;
}
