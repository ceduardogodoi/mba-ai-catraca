import { afterAll, describe, expect, it } from "vitest";
import { createTestDb } from "../test/db.js";
import { runSeed, type Seeder } from "./index.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

describe("runSeed", () => {
  it("roda os seeders em ordem e pode rodar de novo sem erro", async () => {
    const calls: string[] = [];
    const list: Seeder[] = [
      { name: "a", run: async () => void calls.push("a") },
      { name: "b", run: async () => void calls.push("b") },
    ];

    await runSeed(db, list);
    await runSeed(db, list);

    expect(calls).toEqual(["a", "b", "a", "b"]);
  });
});
