import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

export type Db = PrismaClient;

/**
 * Cliente de uma transação interativa: o parâmetro `tx` de `db.$transaction`.
 * Funções que precisam rodar dentro de uma transação recebem este tipo.
 */
export type DbTx = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export function createDb(databaseUrl: string, poolMax = 20): Db {
  const adapter = new PrismaPg({
    connectionString: databaseUrl,
    max: poolMax,
  });
  return new PrismaClient({
    adapter,
    // Sob rajada, as transações esperam na fila do pool e na trava do evento.
    // Os padrões do Prisma (2 s e 5 s) derrubariam requisições legítimas.
    transactionOptions: { maxWait: 15_000, timeout: 20_000 },
  });
}
