import { describe, expect, it } from "vitest";
import { newId } from "./ids.js";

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
