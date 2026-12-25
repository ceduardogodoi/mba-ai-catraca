import { Hono } from "hono";
import type { AppEnv } from "../../shared/http.js";
import { eventNotFound, requireOwnedEvent } from "../eventos/ownership.js";
import { CANCEL_QUERY_KEYS, type CancelNotice, cancelEvent } from "./cancel.js";

function managementPath(eventId: string): string {
  return `/organizador/eventos/${eventId}`;
}

function resultPath(eventId: string, notice: CancelNotice): string {
  return `${managementPath(eventId)}?cancelamento=${CANCEL_QUERY_KEYS[notice]}`;
}

export function cancelamentoRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Cancelamento pela página de gestão: enviar, redirecionar, ler. A guarda de
  // dono vem antes de tudo: evento de outro organizador responde igual a
  // evento inexistente, e o formulário nem é lido.
  routes.post(
    "/organizador/eventos/:id/cancelar",
    requireOwnedEvent,
    async (c) => {
      let body: Record<string, unknown> = {};
      try {
        body = await c.req.parseBody();
      } catch {
        // Corpo que não dá para ler é um formulário vazio: sem confirmação.
      }
      // O evento é o da rota, já conferido pela guarda; o serviço lê o estado
      // atual dele depois da trava.
      const eventId = c.var.event.id;

      // A ação é irreversível: só `confirm=sim` cancela. Qualquer outro valor
      // conta como ausente, e a confirmação é verificada antes do status.
      if (body.confirm !== "sim") {
        return c.redirect(resultPath(eventId, "confirm_required"), 303);
      }

      const result = await cancelEvent(c.var.db, eventId);
      if (result.ok) {
        // Evento já cancelado também cai aqui: o reenvio não vira erro.
        return c.redirect(resultPath(eventId, "cancelled"), 303);
      }
      if (result.reason === "not_published") {
        return c.redirect(resultPath(eventId, "not_published"), 303);
      }
      return eventNotFound(c);
    },
  );

  // O visitante que envia o cancelamento vai ao login e volta para este
  // endereço por `GET`: o dono segue para a página de gestão, onde está o
  // formulário. Nada é cancelado por `GET`.
  routes.get("/organizador/eventos/:id/cancelar", requireOwnedEvent, (c) =>
    c.redirect(managementPath(c.var.event.id), 302),
  );

  return routes;
}
