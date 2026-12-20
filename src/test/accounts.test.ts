import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { createUser, loginAs } from "./accounts.js";
import { createTestDb } from "./db.js";

const db = createTestDb();
const app = createApp({ db });

afterAll(async () => {
  await db.$disconnect();
});

describe("apoio aos testes de contas", () => {
  it("createUser cria contas distintas com o papel pedido", async () => {
    const a = await createUser(db, { role: "ORGANIZER" });
    const b = await createUser(db, { role: "PARTICIPANT" });

    expect(a.user.role).toBe("ORGANIZER");
    expect(b.user.role).toBe("PARTICIPANT");
    expect(a.user.email).not.toBe(b.user.email);
    const row = await db.user.findUniqueOrThrow({ where: { id: a.user.id } });
    expect(row.passwordHash).not.toContain(a.password);
  });

  it("loginAs devolve um Cookie que identifica a conta", async () => {
    const { user, password } = await createUser(db, { role: "ORGANIZER" });
    const Cookie = await loginAs(app, { email: user.email, password });

    const res = await app.request("/organizador", { headers: { Cookie } });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(user.name);
  });

  it("loginAs falha com credenciais erradas", async () => {
    const { user } = await createUser(db, { role: "PARTICIPANT" });
    await expect(
      loginAs(app, { email: user.email, password: "senha-errada" }),
    ).rejects.toThrow("falhou");
  });
});
