import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../shared/http.js";
import {
  DEFAULT_PARTNER_API_KEY,
  isPartnerKey,
  requirePartnerKey,
} from "./auth.js";

const KEY = "pk_teste_da_guarda";

describe("isPartnerKey", () => {
  it("aceita só a chave exata", () => {
    expect(isPartnerKey(KEY, KEY)).toBe(true);
  });

  it.each([
    ["ausente", undefined],
    ["nula", null],
    ["vazia", ""],
    ["errada", "errada"],
    ["em outra caixa", KEY.toUpperCase()],
    ["com um caractere a mais", `${KEY}x`],
    ["com um caractere a menos", KEY.slice(0, -1)],
    ["com espaço no fim", `${KEY} `],
    ["com espaço no começo", ` ${KEY}`],
    ["repetida, como chega um cabeçalho duplicado", `${KEY}, ${KEY}`],
    ["muito maior", KEY.repeat(1000)],
    ["que não é texto", 123],
  ])("recusa a chave %s", (_name, received) => {
    expect(isPartnerKey(received, KEY)).toBe(false);
  });

  it("recusa tudo quando a chave esperada é vazia", () => {
    expect(isPartnerKey("", "")).toBe(false);
    expect(isPartnerKey("x", "")).toBe(false);
  });
});

describe("DEFAULT_PARTNER_API_KEY", () => {
  it("é a chave documentada no README", () => {
    expect(DEFAULT_PARTNER_API_KEY).toBe("pk_catraca_demo_2026");
  });
});

describe("requirePartnerKey", () => {
  function guarded() {
    const app = new Hono<AppEnv>();
    let reached = 0;
    app.use("/guardado/*", requirePartnerKey(KEY));
    app.all("/guardado/*", (c) => {
      reached++;
      return c.json({ ok: true });
    });
    return { app, reached: () => reached };
  }

  it("deixa passar com a chave certa, em qualquer caixa do nome do cabeçalho", async () => {
    const { app, reached } = guarded();
    for (const name of ["X-Api-Key", "x-api-key", "X-API-KEY"]) {
      const res = await app.request("/guardado/rota", {
        headers: { [name]: KEY },
      });
      expect(res.status).toBe(200);
    }
    expect(reached()).toBe(3);
  });

  it.each([
    ["sem o cabeçalho", {}],
    ["com valor vazio", { "X-Api-Key": "" }],
    ["com chave errada", { "X-Api-Key": "errada" }],
    ["com a chave em maiúsculas", { "X-Api-Key": KEY.toUpperCase() }],
    ["com a chave seguida de x", { "X-Api-Key": `${KEY}x` }],
    ["com espaço no meio da chave", { "X-Api-Key": KEY.replace("_", " ") }],
    ["com a chave em outro cabeçalho", { Authorization: `Bearer ${KEY}` }],
  ])("responde 401 em JSON %s, sem chegar à rota", async (_name, headers) => {
    const { app, reached } = guarded();
    for (const method of ["GET", "POST", "DELETE"]) {
      const res = await app.request("/guardado/rota", { method, headers });
      expect(res.status).toBe(401);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.text()).toBe('{"error":"unauthorized"}');
    }
    expect(reached()).toBe(0);
  });

  it("responde 401 com o cabeçalho repetido, mesmo com a chave certa nas duas vezes", async () => {
    const { app, reached } = guarded();
    const headers = new Headers();
    headers.append("X-Api-Key", KEY);
    headers.append("X-Api-Key", KEY);
    const res = await app.request("/guardado/rota", { headers });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(reached()).toBe(0);
  });
});
