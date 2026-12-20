#!/usr/bin/env node
// Confere o arquivo de estado (docs/state.json) contra o sistema de arquivos.
// Falha se uma feature apontar para um artefato que não existe ou se estiver
// concluída sem relatório de avaliação.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const statePath = path.join(root, "docs", "state.json");
const STATUSES = [
  "pendente",
  "especificada",
  "em_implementacao",
  "em_avaliacao",
  "em_correcao",
  "concluida",
];
// A partir de "especificada", spec, plano e contrato precisam existir.
const ARTIFACTS = ["spec.md", "plano.md", "contrato.md"];

const errors = [];
const state = JSON.parse(readFileSync(statePath, "utf8"));

if (!Array.isArray(state.features) || state.features.length === 0) {
  errors.push("docs/state.json não lista nenhuma feature");
}

for (const feature of state.features ?? []) {
  const { id, status, pasta, relatorio } = feature;
  if (!STATUSES.includes(status)) {
    errors.push(`${id}: status desconhecido "${status}"`);
    continue;
  }
  if (status !== "pendente") {
    for (const file of ARTIFACTS) {
      if (!existsSync(path.join(root, pasta, file))) {
        errors.push(`${id}: falta ${pasta}/${file}`);
      }
    }
  }
  if (relatorio !== null && !existsSync(path.join(root, relatorio))) {
    errors.push(`${id}: relatório não encontrado em ${relatorio}`);
  }
  if (relatorio !== null && !relatorio.startsWith(`${pasta}/avaliacoes/`)) {
    errors.push(`${id}: o relatório precisa ficar em ${pasta}/avaliacoes/`);
  }
  if (status === "concluida" && relatorio === null) {
    errors.push(`${id}: concluída sem relatório de avaliação`);
  }
}

if (errors.length > 0) {
  console.error("Arquivo de estado inconsistente:");
  for (const error of errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}
console.log(`Arquivo de estado ok: ${state.features.length} features`);
