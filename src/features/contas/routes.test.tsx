import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { newId } from "../../shared/ids.js";
import { createTestDb } from "../../test/db.js";
import { hashPassword } from "./password.js";
import { safeNext } from "./routes.js";
import { SESSION_COOKIE } from "./session.js";

const db = createTestDb();
const app = createApp({ db });

afterAll(async () => {
  await db.$disconnect();
});

function uniqueEmail(): string {
  return `${newId("rota")}@teste.example`;
}

function post(
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(fields),
    headers,
  });
}

/** Extrai `nome=valor` do cabeçalho `Set-Cookie` da resposta. */
function sessionCookie(res: Response): string {
  const header = res.headers.get("set-cookie") ?? "";
  const pair = header.split(";")[0] ?? "";
  if (!pair.startsWith(`${SESSION_COOKIE}=`) || pair.endsWith("=")) {
    throw new Error(`Resposta sem cookie de sessão: ${header}`);
  }
  return pair;
}

async function createUser(role: "PARTICIPANT" | "ORGANIZER") {
  const password = `senha-${newId("pw")}`;
  const user = await db.user.create({
    data: {
      id: newId("usr"),
      name: `Conta ${newId("nome")}`,
      email: uniqueEmail(),
      passwordHash: await hashPassword(password),
      role,
    },
  });
  return { user, password };
}

async function loginAs(email: string, password: string): Promise<string> {
  const res = await post("/entrar", { email, password });
  expect(res.status).toBe(303);
  return sessionCookie(res);
}

describe("cadastro", () => {
  it("mostra o formulário com name, email e password", async () => {
    const res = await app.request("/cadastro");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('name="name"');
    expect(body).toContain('name="email"');
    expect(body).toContain('name="password"');
  });

  it("cria o participante, abre a sessão e redireciona para a raiz", async () => {
    const email = uniqueEmail();
    const res = await post("/cadastro", {
      name: "Bia Lima",
      email,
      password: "senha-da-bia",
    });

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=604800");
    expect(setCookie).not.toContain("Secure");

    const home = await app.request("/", {
      headers: { Cookie: sessionCookie(res) },
    });
    const body = await home.text();
    expect(body).toContain("Bia Lima");
    expect(body).toContain("Sair");
    expect(body).not.toContain("Criar conta");

    const row = await db.user.findUniqueOrThrow({ where: { email } });
    expect(row.role).toBe("PARTICIPANT");
  });

  it("a conta criada entra pelo login depois de sair", async () => {
    const email = uniqueEmail();
    const signup = await post("/cadastro", {
      name: "Bia",
      email,
      password: "senha-da-bia",
    });
    await post("/sair", {}, { Cookie: sessionCookie(signup) });

    const cookie = await loginAs(email, "senha-da-bia");
    const home = await app.request("/", { headers: { Cookie: cookie } });
    expect(await home.text()).toContain("Sair");
  });

  it.each([
    [{ name: "" }, "Informe o nome"],
    [{ email: "sem-arroba" }, "Informe um e-mail válido"],
    [{ password: "1234567" }, "A senha precisa ter pelo menos 8 caracteres"],
  ])("responde 422 com a mensagem para %j", async (override, message) => {
    const email = uniqueEmail();
    const fields = {
      name: "Caio Reis",
      email,
      password: "senha-secreta-do-caio",
      ...override,
    };
    const res = await post("/cadastro", fields);

    expect(res.status).toBe(422);
    expect(res.headers.get("set-cookie")).toBeNull();
    const body = await res.text();
    expect(body).toContain(message);
    expect(body).toContain('name="password"');
    // O formulário volta com nome e e-mail, nunca com a senha.
    if (fields.name) {
      expect(body).toContain('value="Caio Reis"');
    }
    expect(body).toContain(`value="${fields.email}"`);
    expect(body).not.toContain(fields.password);
    expect(await db.user.count({ where: { email } })).toBe(0);
  });

  it("responde 422 para e-mail já cadastrado em outra caixa", async () => {
    const { user } = await createUser("PARTICIPANT");
    const res = await post("/cadastro", {
      name: "Impostor",
      email: user.email.toUpperCase(),
      password: "senha-do-impostor",
    });

    expect(res.status).toBe(422);
    expect(await res.text()).toContain("Este e-mail já está cadastrado");
    expect(await db.user.count({ where: { email: user.email } })).toBe(1);
  });

  it("ignora campos de papel no corpo e na query string", async () => {
    const extras = {
      role: "ORGANIZER",
      papel: "organizador",
      isOrganizer: "true",
    };

    const inBody = uniqueEmail();
    const bodyRes = await post("/cadastro", {
      name: "Dani",
      email: inBody,
      password: "senha-da-dani",
      ...extras,
    });
    expect(bodyRes.status).toBe(303);

    const inQuery = uniqueEmail();
    const queryRes = await post(`/cadastro?${new URLSearchParams(extras)}`, {
      name: "Dani",
      email: inQuery,
      password: "senha-da-dani",
      ...extras,
    });
    expect(queryRes.status).toBe(303);

    for (const [email, res] of [
      [inBody, bodyRes],
      [inQuery, queryRes],
    ] as const) {
      const row = await db.user.findUniqueOrThrow({ where: { email } });
      expect(row.role).toBe("PARTICIPANT");
      const area = await app.request("/organizador", {
        headers: { Cookie: sessionCookie(res) },
      });
      expect(area.status).toBe(403);
    }
  });
});

describe("login", () => {
  it("leva o participante para a raiz e o organizador para a área dele", async () => {
    const participant = await createUser("PARTICIPANT");
    const organizer = await createUser("ORGANIZER");

    const p = await post("/entrar", {
      email: participant.user.email,
      password: participant.password,
    });
    expect(p.status).toBe(303);
    expect(p.headers.get("location")).toBe("/");

    const o = await post("/entrar", {
      email: organizer.user.email,
      password: organizer.password,
    });
    expect(o.status).toBe(303);
    expect(o.headers.get("location")).toBe("/organizador");
  });

  it("aceita o e-mail em outra caixa e com espaços", async () => {
    const { user, password } = await createUser("PARTICIPANT");
    const res = await post("/entrar", {
      email: `  ${user.email.toUpperCase()} `,
      password,
    });
    expect(res.status).toBe(303);
  });

  it("responde igual para e-mail desconhecido e senha errada", async () => {
    const { user } = await createUser("ORGANIZER");
    const unknownEmail = uniqueEmail();

    const unknown = await post("/entrar", {
      email: unknownEmail,
      password: "qualquer-senha",
    });
    const wrong = await post("/entrar", {
      email: user.email,
      password: "senha-errada",
    });

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.headers.get("set-cookie")).toBeNull();
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const unknownBody = await unknown.text();
    const wrongBody = await wrong.text();
    expect(unknownBody).toContain("E-mail ou senha inválidos");
    expect(wrongBody).toContain("E-mail ou senha inválidos");
    expect(wrongBody).not.toContain("senha-errada");
    expect(unknownBody.replace(unknownEmail, "")).toBe(
      wrongBody.replace(user.email, ""),
    );
  });

  it("segue o next local, pela query string ou pelo formulário", async () => {
    const { user, password } = await createUser("ORGANIZER");
    const credentials = { email: user.email, password };

    const byQuery = await post("/entrar?next=/organizador?aba=1", credentials);
    expect(byQuery.headers.get("location")).toBe("/organizador?aba=1");

    const byField = await post("/entrar", { ...credentials, next: "/eventos" });
    expect(byField.headers.get("location")).toBe("/eventos");
  });

  it.each([
    "https://example.com",
    "//example.com",
    "/\\example.com",
    "example.com",
    "",
  ])("ignora o next %j", async (next) => {
    const { user, password } = await createUser("PARTICIPANT");
    const credentials = { email: user.email, password };

    const byQuery = await post(
      `/entrar?next=${encodeURIComponent(next)}`,
      credentials,
    );
    expect(byQuery.status).toBe(303);
    expect(byQuery.headers.get("location")).toBe("/");

    const byField = await post("/entrar", { ...credentials, next });
    expect(byField.status).toBe(303);
    expect(byField.headers.get("location")).toBe("/");
  });

  it("o formulário preserva o next local e descarta o externo", async () => {
    const local = await app.request("/entrar?next=/organizador");
    expect(await local.text()).toContain(
      '<input type="hidden" name="next" value="/organizador"/>',
    );

    const external = await app.request("/entrar?next=//example.com");
    const body = await external.text();
    expect(body).not.toContain('name="next"');
    expect(body).not.toContain("example.com");
  });

  it("mantém o next quando as credenciais são recusadas", async () => {
    const res = await post("/entrar?next=/organizador", {
      email: uniqueEmail(),
      password: "qualquer-senha",
    });
    expect(res.status).toBe(401);
    expect(await res.text()).toContain('name="next" value="/organizador"');
  });
});

describe("safeNext", () => {
  it("só aceita caminho que começa com uma barra", () => {
    expect(safeNext("/")).toBe("/");
    expect(safeNext("/eventos/evt_1?x=1")).toBe("/eventos/evt_1?x=1");
    expect(safeNext("//example.com")).toBeNull();
    expect(safeNext("https://example.com")).toBeNull();
    expect(safeNext("/\\example.com")).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext(["/a", "/b"])).toBeNull();
  });
});

describe("logout", () => {
  it("apaga a sessão: o cookie antigo deixa de valer", async () => {
    const { user, password } = await createUser("ORGANIZER");
    const cookie = await loginAs(user.email, password);

    const before = await app.request("/organizador", {
      headers: { Cookie: cookie },
    });
    expect(before.status).toBe(200);

    const logout = await post("/sair", {}, { Cookie: cookie });
    expect(logout.status).toBe(303);
    expect(logout.headers.get("location")).toBe("/");
    const cleared = logout.headers.get("set-cookie") ?? "";
    expect(cleared).toContain(`${SESSION_COOKIE}=;`);
    expect(cleared).toContain("Max-Age=0");
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);

    const after = await app.request("/organizador", {
      headers: { Cookie: cookie },
    });
    expect(after.status).toBe(302);
    expect(after.headers.get("location")).toBe("/entrar?next=%2Forganizador");
  });

  it("encerra só a sessão do cookie enviado", async () => {
    const { user, password } = await createUser("ORGANIZER");
    const first = await loginAs(user.email, password);
    const second = await loginAs(user.email, password);

    await post("/sair", {}, { Cookie: first });

    const res = await app.request("/organizador", {
      headers: { Cookie: second },
    });
    expect(res.status).toBe(200);
  });

  it("responde 303 mesmo sem sessão", async () => {
    const res = await post("/sair", {});
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
  });
});

describe("área do organizador", () => {
  it("leva o visitante ao login", async () => {
    const res = await app.request("/organizador");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/entrar?next=%2Forganizador");
  });

  it("nega o participante sem mostrar nada da área", async () => {
    const { user, password } = await createUser("PARTICIPANT");
    const res = await app.request("/organizador", {
      headers: { Cookie: await loginAs(user.email, password) },
    });

    expect(res.status).toBe(403);
    const body = await res.text();
    expect(body).toContain("Acesso negado");
    expect(body).not.toContain("Área do organizador");
  });

  it("mostra o título ao organizador", async () => {
    const { user, password } = await createUser("ORGANIZER");
    const res = await app.request("/organizador", {
      headers: { Cookie: await loginAs(user.email, password) },
    });

    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<h1>Área do organizador</h1>");
  });
});

describe("cabeçalho", () => {
  it("mostra Entrar e Criar conta ao visitante", async () => {
    const body = await (await app.request("/")).text();
    expect(body).toContain('<a href="/entrar">Entrar</a>');
    expect(body).toContain('<a href="/cadastro">Criar conta</a>');
    expect(body).not.toContain("Sair");
    expect(body).not.toContain("Área do organizador");
  });

  it("mostra nome e Sair ao participante", async () => {
    const { user, password } = await createUser("PARTICIPANT");
    const res = await app.request("/", {
      headers: { Cookie: await loginAs(user.email, password) },
    });
    const body = await res.text();

    expect(body).toContain(user.name);
    expect(body).toContain('<button type="submit">Sair</button>');
    expect(body).not.toContain("Criar conta");
    expect(body).not.toContain("Entrar");
    expect(body).not.toContain("Área do organizador");
  });

  it("mostra nome, Área do organizador e Sair ao organizador", async () => {
    const { user, password } = await createUser("ORGANIZER");
    const res = await app.request("/", {
      headers: { Cookie: await loginAs(user.email, password) },
    });
    const body = await res.text();

    expect(body).toContain(user.name);
    expect(body).toContain('<a href="/organizador">Área do organizador</a>');
    expect(body).toContain('<button type="submit">Sair</button>');
    expect(body).not.toContain("Criar conta");
  });

  it("escapa o nome do usuário", async () => {
    const res = await post("/cadastro", {
      name: "<script>alert(1)</script>",
      email: uniqueEmail(),
      password: "senha-valida",
    });
    const home = await app.request("/", {
      headers: { Cookie: sessionCookie(res) },
    });
    const body = await home.text();
    expect(body).not.toContain("<script>alert(1)</script>");
    expect(body).toContain("&lt;script&gt;");
  });
});
