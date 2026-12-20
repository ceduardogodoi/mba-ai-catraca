import type { Db } from "../db/prisma.js";
import { contasSeeder } from "../features/contas/seed.js";

/**
 * Um seeder grava os dados iniciais de uma feature. Precisa ser idempotente:
 * rodar duas vezes não pode dar erro nem duplicar dados.
 */
export type Seeder = {
  name: string;
  run: (db: Db) => Promise<void>;
};

// Cada feature acrescenta o próprio seeder aqui, em uma linha.
export const seeders: Seeder[] = [contasSeeder];

export async function runSeed(db: Db, list: Seeder[] = seeders): Promise<void> {
  for (const seeder of list) {
    await seeder.run(db);
  }
}
