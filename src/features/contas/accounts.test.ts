import { afterAll, describe, expect, it } from "vitest";
import { newId } from "../../shared/ids.js";
import { createTestDb } from "../../test/db.js";
import { authenticate, registerParticipant } from "./accounts.js";

const db = createTestDb();

afterAll(async () => {
  await db.$disconnect();
});

function uniqueEmail(): string {
  return `${newId("conta")}@teste.example`;
}

async function countByEmail(email: string): Promise<number> {
  return db.user.count({ where: { email } });
}

describe("registerParticipant", () => {
  it("cria um participante com a senha em hash", async () => {
    const email = uniqueEmail();
    const result = await registerParticipant(db, {
      name: "  Ana Souza  ",
      email,
      password: "senha-da-ana",
    });

    expect(result).toEqual({
      ok: true,
      user: {
        id: expect.stringMatching(/^usr_[a-z2-7]{12}$/),
        name: "Ana Souza",
        email,
        role: "PARTICIPANT",
      },
    });
    const row = await db.user.findUniqueOrThrow({ where: { email } });
    expect(row.role).toBe("PARTICIPANT");
    expect(row.passwordHash).toMatch(/^scrypt\$/);
    expect(row.passwordHash).not.toContain("senha-da-ana");
  });

  it("normaliza o e-mail: sem espaços nas pontas e em minúsculas", async () => {
    const email = uniqueEmail();
    const result = await registerParticipant(db, {
      name: "Ana",
      email: `  ${email.toUpperCase()} `,
      password: "senha-da-ana",
    });

    expect(result.ok).toBe(true);
    expect(await countByEmail(email)).toBe(1);
  });

  it.each([
    ["vazio", ""],
    ["só com espaços", "   "],
    ["ausente", undefined],
  ])("rejeita nome %s", async (_caso, name) => {
    const email = uniqueEmail();
    const result = await registerParticipant(db, {
      name,
      email,
      password: "senha-valida",
    });

    expect(result).toEqual({ ok: false, errors: { name: "Informe o nome" } });
    expect(await countByEmail(email)).toBe(0);
  });

  it.each([
    ["sem arroba", "sem-arroba"],
    ["sem domínio", "ana@"],
    ["vazio", ""],
    ["ausente", undefined],
  ])("rejeita e-mail %s", async (_caso, email) => {
    const result = await registerParticipant(db, {
      name: "Ana",
      email,
      password: "senha-valida",
    });

    expect(result).toEqual({
      ok: false,
      errors: { email: "Informe um e-mail válido" },
    });
  });

  it.each([
    ["com 7 caracteres", "1234567"],
    ["vazia", ""],
    ["ausente", undefined],
  ])("rejeita senha %s", async (_caso, password) => {
    const email = uniqueEmail();
    const result = await registerParticipant(db, {
      name: "Ana",
      email,
      password,
    });

    expect(result).toEqual({
      ok: false,
      errors: { password: "A senha precisa ter pelo menos 8 caracteres" },
    });
    expect(await countByEmail(email)).toBe(0);
  });

  it("aceita senha com exatamente 8 caracteres", async () => {
    const result = await registerParticipant(db, {
      name: "Ana",
      email: uniqueEmail(),
      password: "12345678",
    });
    expect(result.ok).toBe(true);
  });

  it("devolve todas as mensagens quando vários campos estão errados", async () => {
    const result = await registerParticipant(db, {
      name: "",
      email: "sem-arroba",
      password: "curta",
    });

    expect(result).toEqual({
      ok: false,
      errors: {
        name: "Informe o nome",
        email: "Informe um e-mail válido",
        password: "A senha precisa ter pelo menos 8 caracteres",
      },
    });
  });

  it("rejeita e-mail já cadastrado, inclusive com outra caixa", async () => {
    const email = uniqueEmail();
    await registerParticipant(db, {
      name: "Ana",
      email,
      password: "senha-da-ana",
    });

    for (const repeated of [email, email.toUpperCase(), ` ${email} `]) {
      const result = await registerParticipant(db, {
        name: "Outra Ana",
        email: repeated,
        password: "outra-senha",
      });
      expect(result).toEqual({
        ok: false,
        errors: { email: "Este e-mail já está cadastrado" },
      });
    }
    expect(await countByEmail(email)).toBe(1);
    const row = await db.user.findUniqueOrThrow({ where: { email } });
    expect(row.name).toBe("Ana");
  });

  it("cadastros simultâneos com o mesmo e-mail criam uma conta só", async () => {
    for (let round = 0; round < 5; round++) {
      const email = uniqueEmail();
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          registerParticipant(db, {
            name: `Ana ${i}`,
            email,
            password: "senha-da-ana",
          }),
        ),
      );

      expect(results.filter((r) => r.ok)).toHaveLength(1);
      for (const result of results.filter((r) => !r.ok)) {
        expect(result).toEqual({
          ok: false,
          errors: { email: "Este e-mail já está cadastrado" },
        });
      }
      expect(await countByEmail(email)).toBe(1);
    }
  });
});

describe("authenticate", () => {
  it("devolve a conta com e-mail e senha certos, em qualquer caixa", async () => {
    const email = uniqueEmail();
    await registerParticipant(db, {
      name: "Ana",
      email,
      password: "senha-da-ana",
    });

    const user = await authenticate(db, { email, password: "senha-da-ana" });
    expect(user).toEqual({
      id: expect.stringMatching(/^usr_/),
      name: "Ana",
      email,
      role: "PARTICIPANT",
    });
    expect(
      await authenticate(db, {
        email: ` ${email.toUpperCase()} `,
        password: "senha-da-ana",
      }),
    ).toEqual(user);
  });

  it("devolve null para senha errada, e-mail desconhecido e campos ausentes", async () => {
    const email = uniqueEmail();
    await registerParticipant(db, {
      name: "Ana",
      email,
      password: "senha-da-ana",
    });

    expect(
      await authenticate(db, { email, password: "senha-errada" }),
    ).toBeNull();
    expect(await authenticate(db, { email, password: "" })).toBeNull();
    expect(await authenticate(db, { email, password: undefined })).toBeNull();
    expect(
      await authenticate(db, {
        email: uniqueEmail(),
        password: "senha-da-ana",
      }),
    ).toBeNull();
    expect(
      await authenticate(db, { email: undefined, password: "senha-da-ana" }),
    ).toBeNull();
  });
});
