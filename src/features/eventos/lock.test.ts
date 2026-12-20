import { afterAll, describe, expect, it } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { lockEvent } from "./lock.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function newEvent() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id, capacity: 10 });
}

describe("lockEvent", () => {
  it("devolve o evento atual", async () => {
    const event = await newEvent();
    const locked = await db.$transaction((tx) => lockEvent(tx, event.id));
    expect(locked).toEqual(event);
  });

  it.each(["evt_naoexiste000", "", "'; DROP TABLE events; --", "evt_\u0000"])(
    "devolve null para o id %j",
    async (id) => {
      expect(await db.$transaction((tx) => lockEvent(tx, id))).toBeNull();
    },
  );

  it("a segunda transação só prossegue depois que a primeira termina", async () => {
    for (let round = 0; round < 5; round++) {
      const event = await newEvent();
      const order: string[] = [];
      let firstHoldsLock: () => void = () => {};
      const firstLocked = new Promise<void>((resolve) => {
        firstHoldsLock = resolve;
      });

      const first = db.$transaction(async (tx) => {
        await lockEvent(tx, event.id);
        order.push("primeira travou");
        firstHoldsLock();
        await sleep(200);
        await tx.event.update({
          where: { id: event.id },
          data: { capacity: 77 },
        });
        order.push("primeira terminou");
      });

      await firstLocked;
      const second = db.$transaction(async (tx) => {
        order.push("segunda pediu a trava");
        const current = await lockEvent(tx, event.id);
        order.push("segunda travou");
        return current;
      });

      const [, seen] = await Promise.all([first, second]);
      expect(order).toEqual([
        "primeira travou",
        "segunda pediu a trava",
        "primeira terminou",
        "segunda travou",
      ]);
      // A segunda enxerga o que a primeira gravou.
      expect(seen?.capacity).toBe(77);
    }
  });

  it("não segura outro evento", async () => {
    const a = await newEvent();
    const b = await newEvent();
    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let aLocked: () => void = () => {};
    const aHoldsLock = new Promise<void>((resolve) => {
      aLocked = resolve;
    });

    const first = db.$transaction(async (tx) => {
      await lockEvent(tx, a.id);
      aLocked();
      await hold;
    });
    await aHoldsLock;
    // Se a trava fosse da tabela, isto ficaria esperando para sempre.
    const other = await db.$transaction((tx) => lockEvent(tx, b.id));
    expect(other?.id).toBe(b.id);
    release();
    await first;
  });

  it("libera a trava quando a transação falha", async () => {
    const event = await newEvent();
    await expect(
      db.$transaction(async (tx) => {
        await lockEvent(tx, event.id);
        throw new Error("falha de propósito");
      }),
    ).rejects.toThrow("falha de propósito");

    const locked = await db.$transaction((tx) => lockEvent(tx, event.id));
    expect(locked?.id).toBe(event.id);
  });
});
