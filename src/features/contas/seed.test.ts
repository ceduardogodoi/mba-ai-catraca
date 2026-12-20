import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { runSeed, seeders } from "../../seed/index.js";
import { createTestDb } from "../../test/db.js";
import { contasSeeder, SEED_ACCOUNTS } from "./seed.js";

const db = createTestDb();
const app = createApp({ db });

afterAll(async () => {
  await db.$disconnect();
});

const emails = SEED_ACCOUNTS.map((account) => account.email);

function seedRows() {
  return db.user.findMany({
    where: { email: { in: emails } },
    orderBy: { email: "asc" },
  });
}

describe("seed de contas", () => {
  it("está na lista de seeders da aplicação", () => {
    expect(seeders).toContain(contasSeeder);
  });

  it("rodar duas vezes mantém três contas, com os papéis certos", async () => {
    await runSeed(db);
    const first = await seedRows();
    await runSeed(db);
    const second = await seedRows();

    expect(
      second.map(({ email, name, role }) => ({ email, name, role })),
    ).toEqual([
      { email: "org-a@catraca.test", name: "Organizador A", role: "ORGANIZER" },
      { email: "org-b@catraca.test", name: "Organizador B", role: "ORGANIZER" },
      {
        email: "participante@catraca.test",
        name: "Participante",
        role: "PARTICIPANT",
      },
    ]);
    // As mesmas linhas: a segunda rodada não recria as contas.
    expect(second.map((row) => row.id)).toEqual(first.map((row) => row.id));
    expect(
      await db.user.count({ where: { email: { endsWith: "@catraca.test" } } }),
    ).toBe(3);
  });

  it("grava as senhas em hash, com sal próprio por conta", async () => {
    await runSeed(db);
    const rows = await seedRows();

    for (const row of rows) {
      expect(row.passwordHash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
      expect(row.passwordHash).not.toContain("catraca-");
    }
    expect(new Set(rows.map((row) => row.passwordHash)).size).toBe(3);
  });

  it("as três credenciais entram pelo login depois de duas rodadas", async () => {
    await runSeed(db);
    await runSeed(db);

    for (const account of SEED_ACCOUNTS) {
      const res = await app.request("/entrar", {
        method: "POST",
        body: new URLSearchParams({
          email: account.email,
          password: account.password,
        }),
      });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        account.role === "ORGANIZER" ? "/organizador" : "/",
      );
    }
  });

  it("regrava nome, papel e senha de uma conta alterada", async () => {
    await runSeed(db);
    await db.user.update({
      where: { email: "org-b@catraca.test" },
      data: { name: "Outro nome", role: "PARTICIPANT", passwordHash: "x" },
    });

    await runSeed(db);

    const row = await db.user.findUniqueOrThrow({
      where: { email: "org-b@catraca.test" },
    });
    expect(row.name).toBe("Organizador B");
    expect(row.role).toBe("ORGANIZER");
    expect(row.passwordHash).toMatch(/^scrypt\$/);
  });
});
