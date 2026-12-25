import { Hono } from "hono";
import { toIsoWithOffset } from "../../shared/datetime.js";
import type { AppEnv } from "../../shared/http.js";
import { purchaseTicket } from "../compra/purchase.js";
import { availableSeatsByEvent } from "../compra/seats.js";
import { findTicketById, toApiStatus } from "../compra/tickets.js";
import { listEventsOnSale } from "../eventos/events.js";
import { requirePartnerKey } from "./auth.js";
import { readPurchaseBody } from "./purchase-body.js";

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

  // Compra. A ordem dos erros é a do contrato: corpo (`422`), evento (`404`),
  // vaga (`409`). O id do evento só é consultado com o corpo válido, e as duas
  // últimas verificações são de `purchaseTicket`, com o evento travado.
  routes.post(`${PREFIX}/events/:eventId/purchases`, async (c) => {
    const body = await readPurchaseBody(c.req.raw);
    if (!body) {
      return c.json({ error: "invalid_request" }, 422);
    }
    const result = await purchaseTicket(c.var.db, c.var.gateway, {
      eventId: c.req.param("eventId"),
      cardNumber: body.cardNumber,
      channel: "PARTNER",
      // Compra de parceiro nunca tem conta, mesmo com e-mail de participante.
      buyerUserId: null,
      buyerEmail: body.buyerEmail,
    });
    if (!result.ok) {
      switch (result.reason) {
        case "event_not_available":
          return c.json({ error: "event_not_available" }, 404);
        case "sold_out":
          return c.json({ error: "sold_out" }, 409);
        default:
          return c.json({ error: "invalid_request" }, 422);
      }
    }
    const { ticket } = result;
    return c.json(
      {
        ticketId: ticket.id,
        code: ticket.code,
        status: toApiStatus(ticket.status),
      },
      202,
    );
  });

  // Ingresso de qualquer canal de venda. Id inexistente ou inseguro: `404`.
  routes.get(`${PREFIX}/tickets/:ticketId`, async (c) => {
    const ticket = await findTicketById(c.var.db, c.req.param("ticketId"));
    if (!ticket) {
      return c.json({ error: "ticket_not_found" }, 404);
    }
    return c.json({
      ticketId: ticket.id,
      code: ticket.code,
      eventId: ticket.eventId,
      status: toApiStatus(ticket.status),
      checkedIn: ticket.checkedInAt !== null,
    });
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
