import type { Hono } from "hono";
import type { Db } from "../db/prisma.js";
import { hashPassword } from "../features/contas/password.js";
import type { AppEnv, CurrentUser } from "../shared/http.js";
import { newId } from "../shared/ids.js";

export type TestAccount = {
  user: CurrentUser;
  password: string;
};

/**
 * Cria uma conta com nome e e-mail únicos, direto no banco (é assim que os
 * testes obtêm um organizador), e devolve a conta e a senha em texto puro.
 */
export async function createUser(
  db: Db,
  { role }: { role: CurrentUser["role"] },
): Promise<TestAccount> {
  const password = `senha-${newId("pw")}`;
  const { id, name, email } = await db.user.create({
    data: {
      id: newId("usr"),
      name: `Conta ${newId("nome")}`,
      email: `${newId("conta")}@teste.example`,
      passwordHash: await hashPassword(password),
      role,
    },
  });
  return { user: { id, name, email, role }, password };
}

/**
 * Faz o login pela rota `POST /entrar` e devolve o valor do cabeçalho `Cookie`
 * para as próximas requisições: `app.request(path, { headers: { Cookie } })`.
 */
export async function loginAs(
  app: Hono<AppEnv>,
  { email, password }: { email: string; password: string },
): Promise<string> {
  const res = await app.request("/entrar", {
    method: "POST",
    body: new URLSearchParams({ email, password }),
  });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  if (res.status !== 303 || !cookie.includes("=")) {
    throw new Error(`Login de ${email} falhou com status ${res.status}`);
  }
  return cookie;
}
