import { afterAll, describe, expect, it } from "vitest";
import { createTestDb } from "../test/db.js";

const db = createTestDb();
const table = `tx_test_${process.pid}_${Date.now()}`;

afterAll(async () => {
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS ${table}`);
  await db.$disconnect();
});

describe("transação interativa", () => {
  it("desfaz as escritas quando a função lança erro", async () => {
    await db.$executeRawUnsafe(`CREATE TABLE ${table} (id INT)`);

    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`INSERT INTO ${table} VALUES (1)`);
        throw new Error("falha proposital");
      }),
    ).rejects.toThrow("falha proposital");

    const rows = await db.$queryRawUnsafe<unknown[]>(`SELECT id FROM ${table}`);
    expect(rows).toHaveLength(0);
  });

  it("aguenta mais transações simultâneas do que conexões no pool", async () => {
    const results = await Promise.all(
      Array.from({ length: 120 }, (_, i) =>
        db.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<
            { n: number }[]
          >`SELECT ${i}::int AS n FROM (SELECT pg_sleep(0.01)) AS pausa`;
          return rows[0]?.n;
        }),
      ),
    );
    expect(results).toEqual(Array.from({ length: 120 }, (_, i) => i));
  });
});
