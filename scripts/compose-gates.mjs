// Apoio aos scripts que usam o ambiente descartável de compose.gates.yaml.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

// Um projeto do Compose por pasta, separado do produto: worktrees diferentes
// rodam ao mesmo tempo sem colidir, e derrubar este ambiente não mexe no
// produto que estiver de pé.
const slug = path
  .basename(root)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "-")
  .replace(/^-+|-+$/g, "");
const project = `${slug || "catraca"}-gates`;
const compose = ["compose", "-p", project, "-f", "compose.gates.yaml"];

function docker(args) {
  const result = spawnSync("docker", args, { cwd: root, stdio: "inherit" });
  if (result.error) {
    console.error(
      `Não foi possível executar o Docker: ${result.error.message}`,
    );
    return 1;
  }
  return result.status ?? 1;
}

/**
 * Constrói a imagem, roda `command` no serviço `gates` com o banco de teste de
 * pé e derruba tudo ao terminar. Devolve o código de saída.
 */
export function runInGates(command, runOptions = []) {
  let status = docker([...compose, "build", "--quiet", "gates"]);
  if (status === 0) {
    status = docker([
      ...compose,
      "run",
      "--rm",
      ...runOptions,
      "gates",
      ...command,
    ]);
  }
  const downStatus = docker([
    ...compose,
    "down",
    "--volumes",
    "--remove-orphans",
  ]);
  return status === 0 ? downStatus : status;
}
