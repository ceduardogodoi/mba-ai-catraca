import type { CurrentUser } from "../../shared/http.js";
import { Layout } from "../../shared/layout.js";

/**
 * Resposta a evento inexistente, de outro organizador ou fora da vitrine: só
 * o título, sem ecoar o id nem qualquer dado.
 */
export function eventNotFoundPage(user: CurrentUser | null) {
  return (
    <Layout title="Evento não encontrado" user={user}>
      <h1>Evento não encontrado</h1>
    </Layout>
  );
}
