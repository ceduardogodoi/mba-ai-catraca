import { Hono } from "hono";
import { toIsoWithOffset } from "../../shared/datetime.js";
import type { AppEnv } from "../../shared/http.js";
import { availableSeatsByEvent } from "../compra/seats.js";
import { listEventsOnSale } from "../eventos/events.js";
import { requirePartnerKey } from "./auth.js";

const PREFIX = "/api/partner";

/**
 * API de parceiros: as três rotas do contrato fixo (PRD, seção 2.5). Tudo sob
 * `/api/partner` responde JSON, e a chave é conferida antes de qualquer outra
 * coisa, inclusive em rota inexistente e em método não suportado.
 */
export function parceirosRoutes({ apiKey }: { apiKey: string }): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.use(PREFIX, requirePartnerKey(apiKey));
  routes.use(`${PREFIX}/*`, requirePartnerKey(apiKey));

  // Eventos à venda, na ordem de `listEventsOnSale`, com as vagas de R05
  // calculadas em uma consulta para a lista inteira.
  routes.get(`${PREFIX}/events`, async (c) => {
    const events = await listEventsOnSale(c.var.db);
    const seats = await availableSeatsByEvent(c.var.db, events);
    return c.json(
      events.map((event) => ({
        id: event.id,
        name: event.name,
        startsAt: toIsoWithOffset(event.startsAt),
        priceCents: event.priceCents,
        availableSeats: seats.get(event.id) ?? 0,
      })),
    );
  });

  // Com chave válida, o que não é uma das rotas acima (caminho ou método)
  // responde `404` em JSON, e não a página de erro da aplicação.
  routes.all(PREFIX, (c) => c.json({ error: "not_found" }, 404));
  routes.all(`${PREFIX}/*`, (c) => c.json({ error: "not_found" }, 404));

  // Erro inesperado: JSON, sem detalhe. O erro vai só para o log.
  routes.onError((error, c) => {
    console.error("Erro inesperado na API de parceiros", error);
    return c.json({ error: "internal_error" }, 500);
  });

  return routes;
}
