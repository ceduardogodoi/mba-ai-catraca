import { createDb, type Db } from "../db/prisma.js";

/** Cliente para testes de integração, apontado para o banco de DATABASE_URL. */
export function createTestDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DATABASE_URL ausente: rode os testes com `npm run gates` ou `npm run test:docker`",
    );
  }
  return createDb(url, 40);
}
