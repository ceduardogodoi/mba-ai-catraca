import { describe, expect, it } from "vitest";
import { isSafeId, newId } from "./ids.js";

describe("newId", () => {
  it("devolve o prefixo, um sublinhado e 12 caracteres em base32 minúscula", () => {
    expect(newId("usr")).toMatch(/^usr_[a-z2-7]{12}$/);
    expect(newId("ses")).toMatch(/^ses_[a-z2-7]{12}$/);
  });

  it("não repete identificadores", () => {
    const ids = new Set(Array.from({ length: 5000 }, () => newId("usr")));
    expect(ids.size).toBe(5000);
  });
});

describe("isSafeId", () => {
  it("aceita os ids gerados pelo produto", () => {
    expect(isSafeId(newId("evt"))).toBe(true);
    expect(isSafeId("evt_naoexiste000")).toBe(true);
  });

  it.each([
    "",
    "'",
    "../../etc",
    "evt_\u0000",
    "evt 1",
    "evt-1",
    "évt_1",
    "x".repeat(65),
    undefined,
    null,
    42,
    ["evt_1"],
  ])("recusa %j", (value) => {
    expect(isSafeId(value)).toBe(false);
  });
});
