import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { createTestDb } from "./test/db.js";

const db = createTestDb();
const app = createApp({ db });

afterAll(async () => {
  await db.$disconnect();
});

describe("app", () => {
  it("responde ok no healthcheck com o banco acessível", async () => {
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("renderiza a vitrine na página inicial, em HTML", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("<h1>Eventos</h1>");
  });
});
