import { z } from "zod";
import type { Db } from "../../db/prisma.js";
import type { CurrentUser } from "../../shared/http.js";
import { newId } from "../../shared/ids.js";
import { hashPassword, verifyPassword } from "./password.js";

export const MESSAGES = {
  nameRequired: "Informe o nome",
  emailInvalid: "Informe um e-mail válido",
  passwordTooShort: "A senha precisa ter pelo menos 8 caracteres",
  emailTaken: "Este e-mail já está cadastrado",
  invalidCredentials: "E-mail ou senha inválidos",
} as const;

export type RegistrationField = "name" | "email" | "password";
export type RegistrationErrors = Partial<Record<RegistrationField, string>>;

/** Valores crus do formulário de cadastro. Não há papel: ele nunca vem de fora. */
export type RegistrationInput = {
  name: unknown;
  email: unknown;
  password: unknown;
};

export type RegistrationResult =
  { ok: true; user: CurrentUser } | { ok: false; errors: RegistrationErrors };

/** E-mail sem espaços nas pontas e em minúsculas. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const registrationSchema = z.object({
  name: z.string(MESSAGES.nameRequired).trim().min(1, MESSAGES.nameRequired),
  email: z
    .string(MESSAGES.emailInvalid)
    .transform(normalizeEmail)
    .pipe(z.email(MESSAGES.emailInvalid)),
  password: z
    .string(MESSAGES.passwordTooShort)
    .min(8, MESSAGES.passwordTooShort),
});

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/**
 * Cadastro público: cria sempre um participante. Devolve as mensagens por
 * campo quando os dados são inválidos ou o e-mail já existe.
 */
export async function registerParticipant(
  db: Db,
  input: RegistrationInput,
): Promise<RegistrationResult> {
  const parsed = registrationSchema.safeParse({
    name: input.name,
    email: input.email,
    password: input.password,
  });
  if (!parsed.success) {
    const errors: RegistrationErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as RegistrationField;
      errors[field] ??= issue.message;
    }
    return { ok: false, errors };
  }

  const { name, email, password } = parsed.data;
  const taken: RegistrationResult = {
    ok: false,
    errors: { email: MESSAGES.emailTaken },
  };
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) {
    return taken;
  }

  const passwordHash = await hashPassword(password);
  try {
    const user = await db.user.create({
      data: {
        id: newId("usr"),
        name,
        email,
        passwordHash,
        role: "PARTICIPANT",
      },
    });
    return {
      ok: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    };
  } catch (error) {
    // Dois cadastros simultâneos com o mesmo e-mail: a restrição única decide.
    if (isUniqueViolation(error)) {
      return taken;
    }
    throw error;
  }
}

// Hash de uma senha que ninguém tem, para gastar o mesmo tempo quando o e-mail
// não existe.
let dummyHash: Promise<string> | undefined;
function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(newId("dummy"));
  return dummyHash;
}

/** Devolve a conta quando e-mail e senha conferem; `null` em qualquer outro caso. */
export async function authenticate(
  db: Db,
  input: { email: unknown; password: unknown },
): Promise<CurrentUser | null> {
  const email =
    typeof input.email === "string" ? normalizeEmail(input.email) : "";
  const password = typeof input.password === "string" ? input.password : "";

  const user = await db.user.findUnique({ where: { email } });
  if (!user) {
    await verifyPassword(password, await getDummyHash());
    return null;
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    return null;
  }
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}
