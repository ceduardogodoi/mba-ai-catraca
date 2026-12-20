import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";

describe("hash de senha", () => {
  it("confere a senha certa e recusa a errada", async () => {
    const hash = await hashPassword("senha-correta");
    expect(await verifyPassword("senha-correta", hash)).toBe(true);
    expect(await verifyPassword("senha-errada", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });

  it("grava no formato scrypt$<salt>$<hash>, sem a senha", async () => {
    const hash = await hashPassword("senha-correta");
    expect(hash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(hash).not.toContain("senha-correta");
  });

  it("gera hashes diferentes para a mesma senha", async () => {
    const [a, b] = await Promise.all([
      hashPassword("mesma-senha"),
      hashPassword("mesma-senha"),
    ]);
    expect(a).not.toBe(b);
    expect(await verifyPassword("mesma-senha", a)).toBe(true);
    expect(await verifyPassword("mesma-senha", b)).toBe(true);
  });

  it("recusa hash gravado em formato desconhecido", async () => {
    expect(await verifyPassword("qualquer", "qualquer")).toBe(false);
    expect(await verifyPassword("qualquer", "scrypt$00$zz")).toBe(false);
    expect(await verifyPassword("qualquer", "bcrypt$aa$bb")).toBe(false);
  });
});
