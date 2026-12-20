import type { Child, FC } from "hono/jsx";
import type { CurrentUser } from "./http.js";

type LayoutProps = {
  title: string;
  /** Usuário logado (`c.var.user`); define os links do cabeçalho. */
  user: CurrentUser | null;
  children?: Child;
};

export const Layout: FC<LayoutProps> = ({ title, user, children }) => (
  <html lang="pt-BR">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} · Catraca</title>
    </head>
    <body>
      <header>
        <a href="/">Catraca</a>
        <nav>
          {user === null && <a href="/entrar">Entrar</a>}
          {user === null && <a href="/cadastro">Criar conta</a>}
          {user !== null && <span>{user.name}</span>}
          {user?.role === "PARTICIPANT" && (
            <a href="/meus-ingressos">Meus ingressos</a>
          )}
          {user?.role === "ORGANIZER" && (
            <a href="/organizador">Área do organizador</a>
          )}
          {user !== null && (
            <form method="post" action="/sair">
              <button type="submit">Sair</button>
            </form>
          )}
        </nav>
      </header>
      <main>{children}</main>
    </body>
  </html>
);
