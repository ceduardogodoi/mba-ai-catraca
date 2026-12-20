import type { Child, FC } from "hono/jsx";

type LayoutProps = {
  title: string;
  children?: Child;
};

export const Layout: FC<LayoutProps> = ({ title, children }) => (
  <html lang="pt-BR">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} · Catraca</title>
    </head>
    <body>
      <header>
        <a href="/">Catraca</a>
      </header>
      <main>{children}</main>
    </body>
  </html>
);
