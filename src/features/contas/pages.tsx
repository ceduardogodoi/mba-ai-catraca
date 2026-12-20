import { Layout } from "../../shared/layout.js";

/** Resposta das guardas a quem está logado com o papel errado: só o título. */
export function accessDeniedPage() {
  return (
    <Layout title="Acesso negado">
      <h1>Acesso negado</h1>
    </Layout>
  );
}
