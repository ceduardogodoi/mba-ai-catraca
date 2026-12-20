import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../../shared/http.js";
import { isSafeId } from "../../shared/ids.js";
import { requireOrganizer } from "../contas/session.js";
import type { EventRecord } from "./events.js";
import { eventNotFoundPage } from "./pages.js";

/** `AppEnv` com o evento carregado pela guarda de dono em `c.var.event`. */
export type OwnedEventEnv = {
  Variables: AppEnv["Variables"] & { event: EventRecord };
};

/**
 * Resposta `404` com a página `Evento não encontrado`. É a mesma para evento
 * inexistente e para evento de outro organizador: mesmo status e mesmo corpo.
 */
export function eventNotFound<E extends AppEnv>(c: Context<E>) {
  return c.html(eventNotFoundPage(c.var.user), 404);
}

/**
 * Guarda de dono, para rotas com `:id` de evento. Visitante vai para o login e
 * participante recebe `403`, como em `requireOrganizer`. Para o organizador,
 * carrega o evento pelo id da rota e pelo dono na mesma consulta: achando,
 * grava `c.var.event` e segue; senão responde `eventNotFound`.
 */
export const requireOwnedEvent = createMiddleware<OwnedEventEnv>(
  async (c, next) => {
    let isOrganizer = false;
    // O contexto desta guarda é o de `requireOrganizer` mais `event`, que ela
    // não lê nem grava.
    const denied = await requireOrganizer(
      c as unknown as Context<AppEnv>,
      async () => {
        isOrganizer = true;
      },
    );
    const user = c.var.user;
    if (!isOrganizer || !user) {
      return denied;
    }

    const id = c.req.param("id");
    if (!isSafeId(id)) {
      return eventNotFound(c);
    }
    const event = await c.var.db.event.findFirst({
      where: { id, organizerId: user.id },
    });
    if (!event) {
      return eventNotFound(c);
    }
    c.set("event", event);
    await next();
  },
);
