import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/prisma.js";
import { runSeed } from "./seed/index.js";

// As migrações são aplicadas antes deste processo, por `prisma migrate deploy`
// (veja o script `start:migrate` do package.json).
const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);

await runSeed(db);
console.log("Seed concluída");

const app = createApp({ db });
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Catraca ouvindo na porta ${info.port}`);
});

function shutdown() {
  server.close(() => {
    db.$disconnect().finally(() => process.exit(0));
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
