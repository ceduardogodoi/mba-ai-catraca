#!/usr/bin/env node
// Cria uma migração do Prisma a partir das mudanças em prisma/models/.
//
//   npm run migrate:new -- f02_eventos
//
// Roda `prisma migrate dev --create-only` em um container com um banco
// descartável e grava o SQL em prisma/migrations/. A migração só é criada,
// não fica aplicada em lugar nenhum: `npm run up` e `npm run gates` aplicam.

import path from "node:path";
import { root, runInGates } from "./compose-gates.mjs";

const name = process.argv[2];
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error(
    "Informe o nome da migração em minúsculas, com letras, números e _.\n" +
      "Exemplo: npm run migrate:new -- f02_eventos",
  );
  process.exit(1);
}

const status = runInGates(
  ["npx", "prisma", "migrate", "dev", "--create-only", "--name", name],
  ["--volume", `${path.join(root, "prisma")}:/app/prisma`],
);
process.exit(status);
