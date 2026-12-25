import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/prisma.js";
import {
  createSimulatedGateway,
  startGatewayWorker,
} from "./features/compra/gateway.js";
import { runSeed } from "./seed/index.js";

// As migrações são aplicadas antes deste processo, por `prisma migrate deploy`
// (veja o script `start:migrate` do package.json).
const config = loadConfig();
const db = createDb(config.databaseUrl, config.dbPoolMax);

await runSeed(db);
console.log("Seed concluída");

const gateway = createSimulatedGateway({
  delayScale: config.gatewayDelayScale,
});
const app = createApp({
  db,
  gateway,
  partnerApiKey: config.partnerApiKey,
});
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Catraca ouvindo na porta ${info.port}`);
});

// O worker do gateway só é iniciado aqui, nunca por `createApp`. As cobranças
// ficam no banco: as que venceram com a aplicação parada são entregues agora.
const stopGatewayWorker = startGatewayWorker(db, {
  intervalMs: config.gatewayPollMs,
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  // Para o worker e espera o ciclo em andamento antes de fechar o banco.
  const workerStopped = stopGatewayWorker();
  server.close(() => {
    workerStopped.then(() => db.$disconnect()).finally(() => process.exit(0));
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
