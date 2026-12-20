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
// Só os testes: o relatório lista cada teste pelo nome, e não só os arquivos,
// para que a saída mostre qual teste passou.
const command = onlyTests
  ? ["npx", "vitest", "run", "--reporter=verbose", ...args.slice(1)]
  : ["npm", "run", "gates:inner"];

const status = runInGates(command);
console.log(status === 0 ? "\nGates: passou" : "\nGates: FALHOU");
process.exit(status);
