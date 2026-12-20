import type { FC } from "hono/jsx";
import type { CurrentUser } from "../../shared/http.js";
import { Layout } from "../../shared/layout.js";
import type { RegistrationErrors } from "./accounts.js";

/** Resposta das guardas a quem está logado com o papel errado: só o título. */
export function accessDeniedPage(user: CurrentUser | null) {
  return (
    <Layout title="Acesso negado" user={user}>
      <h1>Acesso negado</h1>
    </Layout>
  );
}

type RegisterPageProps = {
  user: CurrentUser | null;
  /** Valores reexibidos depois de um erro. A senha nunca volta. */
  values?: { name: string; email: string };
  errors?: RegistrationErrors;
};

export const RegisterPage: FC<RegisterPageProps> = ({
  user,
  values = { name: "", email: "" },
  errors = {},
}) => (
  <Layout title="Criar conta" user={user}>
    <h1>Criar conta</h1>
    <form method="post" action="/cadastro">
      <p>
        <label for="name">Nome</label>
        <input id="name" name="name" type="text" value={values.name} />
      </p>
      {errors.name && <p role="alert">{errors.name}</p>}
      <p>
        <label for="email">E-mail</label>
        <input id="email" name="email" type="text" value={values.email} />
      </p>
      {errors.email && <p role="alert">{errors.email}</p>}
      <p>
        <label for="password">Senha</label>
        <input id="password" name="password" type="password" />
      </p>
      {errors.password && <p role="alert">{errors.password}</p>}
      <button type="submit">Criar conta</button>
    </form>
    <p>
      Já tem conta? <a href="/entrar">Entrar</a>
    </p>
  </Layout>
);

type LoginPageProps = {
  user: CurrentUser | null;
  /** Caminho local para onde ir depois do login, já validado. */
  next?: string | null;
  email?: string;
  error?: string;
};

export const LoginPage: FC<LoginPageProps> = ({
  user,
  next = null,
  email = "",
  error,
}) => (
  <Layout title="Entrar" user={user}>
    <h1>Entrar</h1>
    {error && <p role="alert">{error}</p>}
    <form method="post" action="/entrar">
      {next && <input type="hidden" name="next" value={next} />}
      <p>
        <label for="email">E-mail</label>
        <input id="email" name="email" type="text" value={email} />
      </p>
      <p>
        <label for="password">Senha</label>
        <input id="password" name="password" type="password" />
      </p>
      <button type="submit">Entrar</button>
    </form>
    <p>
      Ainda não tem conta? <a href="/cadastro">Criar conta</a>
    </p>
  </Layout>
);

export const OrganizerHomePage: FC<{ user: CurrentUser }> = ({ user }) => (
  <Layout title="Área do organizador" user={user}>
    <h1>Área do organizador</h1>
  </Layout>
);
