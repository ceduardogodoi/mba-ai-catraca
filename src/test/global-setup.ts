import { execFileSync } from "node:child_process";

// Roda uma vez antes de todos os arquivos de teste: aplica as migrações do
// Prisma no banco de teste.
export default function setup(): void {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL ausente: rode os testes com `npm run gates` ou `npm run test:docker`",
    );
  }
  execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit" });
}
