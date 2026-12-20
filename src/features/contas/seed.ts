import type { Db } from "../../db/prisma.js";
import type { Seeder } from "../../seed/index.js";
import type { CurrentUser } from "../../shared/http.js";
import { newId } from "../../shared/ids.js";
import { hashPassword } from "./password.js";

export type SeedAccount = {
  name: string;
  email: string;
  password: string;
  role: CurrentUser["role"];
};

// Credenciais documentadas no README. Organizador só nasce aqui: o cadastro
// público cria apenas participante.
export const SEED_ACCOUNTS: readonly SeedAccount[] = [
  {
    name: "Organizador A",
    email: "org-a@catraca.test",
    password: "catraca-org-a",
    role: "ORGANIZER",
  },
  {
    name: "Organizador B",
    email: "org-b@catraca.test",
    password: "catraca-org-b",
    role: "ORGANIZER",
  },
  {
    name: "Participante",
    email: "participante@catraca.test",
    password: "catraca-participante",
    role: "PARTICIPANT",
  },
];

/** Idempotente: `upsert` por e-mail, regravando nome, papel e senha. */
export async function seedAccounts(
  db: Db,
  accounts: readonly SeedAccount[] = SEED_ACCOUNTS,
): Promise<void> {
  for (const account of accounts) {
    const passwordHash = await hashPassword(account.password);
    await db.user.upsert({
      where: { email: account.email },
      update: { name: account.name, role: account.role, passwordHash },
      create: {
        id: newId("usr"),
        name: account.name,
        email: account.email,
        passwordHash,
        role: account.role,
      },
    });
  }
}

export const contasSeeder: Seeder = {
  name: "contas",
  run: (db) => seedAccounts(db),
};
