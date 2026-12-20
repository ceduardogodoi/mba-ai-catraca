#!/usr/bin/env node
// Roda os gates do projeto dentro do Docker e derruba o ambiente ao terminar.
//
//   npm run gates                      tipos, lint, arquivo de estado e testes
//   npm run test:docker -- <filtro>    só os testes; os argumentos vão ao vitest
//
// A máquina só precisa de Node.js e Docker: dependências, banco de teste e
// ferramentas ficam nos containers.

import { runInGates } from "./compose-gates.mjs";

const args = process.argv.slice(2);
const onlyTests = args[0] === "--tests";
const command = onlyTests
  ? ["npx", "vitest", "run", ...args.slice(1)]
  : ["npm", "run", "gates:inner"];

const status = runInGates(command);
console.log(status === 0 ? "\nGates: passou" : "\nGates: FALHOU");
process.exit(status);
