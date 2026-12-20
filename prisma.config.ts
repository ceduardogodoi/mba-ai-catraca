import { defineConfig } from "prisma/config";

// `prisma generate` não acessa o banco, então a URL pode faltar no build da
// imagem. Os comandos de migração falham se ela não estiver definida.
export default defineConfig({
  schema: "prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
  },
});
