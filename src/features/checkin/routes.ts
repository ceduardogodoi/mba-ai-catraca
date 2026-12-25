import { Hono } from "hono";
import type { AppEnv } from "../../shared/http.js";
import { requireOwnedEvent } from "../eventos/ownership.js";
import { CHECKIN_QUERY_KEYS, checkIn } from "./checkin.js";

function managementPath(eventId: string): string {
  return `/organizador/eventos/${eventId}`;
}

export function checkinRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Check-in pela página de gestão: enviar, redirecionar, ler. A guarda de
  // dono vem antes de tudo: evento de outro organizador responde igual a
  // evento inexistente, e o código nem é lido.
  routes.post(
    "/organizador/eventos/:id/check-in",
    requireOwnedEvent,
    async (c) => {
      let body: Record<string, unknown> = {};
      try {
        body = await c.req.parseBody();
      } catch {
        // Corpo que não dá para ler é um formulário vazio: ingresso inválido.
      }
      // Só `code` sai do formulário. O evento é o da rota, já conferido pela
      // guarda; o serviço lê o estado atual dele depois da trava.
      const code = typeof body.code === "string" ? body.code : "";
      const eventId = c.var.event.id;

      const outcome = await checkIn(c.var.db, eventId, code);
      return c.redirect(
        `${managementPath(eventId)}?checkin=${CHECKIN_QUERY_KEYS[outcome]}`,
        303,
      );
    },
  );

  // O visitante que envia o check-in vai ao login e volta para este endereço
  // por `GET`: o dono segue para a página de gestão, onde está o formulário.
  routes.get("/organizador/eventos/:id/check-in", requireOwnedEvent, (c) =>
    c.redirect(managementPath(c.var.event.id), 302),
  );

  return routes;
}
