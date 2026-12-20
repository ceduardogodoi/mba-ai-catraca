import { Hono } from "hono";
import type { AppEnv } from "../../shared/http.js";
import { requireParticipant } from "../contas/session.js";
import { findEventOnSale } from "../eventos/events.js";
import { eventNotFound } from "../eventos/ownership.js";
import { MyTicketsPage } from "./pages.js";
import { purchaseTicket } from "./purchase.js";
import { listTicketsByBuyer } from "./tickets.js";

function eventPath(eventId: string, result?: string): string {
  const path = `/eventos/${eventId}`;
  return result ? `${path}?compra=${result}` : path;
}

export function compraRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Compra pela página do evento: enviar, redirecionar, ler. Só participante
  // compra: visitante vai para o login e organizador recebe `403`.
  routes.post("/eventos/:id/comprar", requireParticipant, async (c) => {
    const user = c.var.user;
    if (!user) {
      // A guarda já barrou o visitante; isto só estreita o tipo.
      return c.redirect("/entrar", 302);
    }
    // Evento inexistente, rascunho, cancelado ou de id inseguro: `404`, antes
    // de olhar o formulário. Daqui em diante o id usado é o que veio do banco.
    const event = await findEventOnSale(c.var.db, c.req.param("id"));
    if (!event) {
      return eventNotFound(c);
    }

    let body: Record<string, unknown> = {};
    try {
      body = await c.req.parseBody();
    } catch {
      // Corpo que não dá para ler é um formulário vazio: cartão inválido.
    }
    // Só `cardNumber` sai do formulário. Comprador, preço, canal e status
    // nunca vêm de fora.
    const cardNumber =
      typeof body.cardNumber === "string" ? body.cardNumber.trim() : "";

    const result = await purchaseTicket(c.var.db, c.var.gateway, {
      eventId: event.id,
      cardNumber,
      channel: "WEB",
      buyerUserId: user.id,
      buyerEmail: user.email,
    });
    if (result.ok) {
      return c.redirect("/meus-ingressos", 303);
    }
    switch (result.reason) {
      case "invalid_card":
        return c.redirect(eventPath(event.id, "cartao-invalido"), 303);
      case "sold_out":
        return c.redirect(eventPath(event.id, "esgotado"), 303);
      default:
        // O evento saiu de venda entre a leitura acima e a compra.
        return eventNotFound(c);
    }
  });

  // O visitante que envia a compra vai ao login e volta para este endereço
  // por `GET`: ele segue para a página do evento, onde está o formulário.
  routes.get("/eventos/:id/comprar", async (c) => {
    const event = await findEventOnSale(c.var.db, c.req.param("id"));
    if (!event) {
      return eventNotFound(c);
    }
    return c.redirect(eventPath(event.id), 302);
  });

  routes.get("/meus-ingressos", requireParticipant, async (c) => {
    const user = c.var.user;
    if (!user) {
      return c.redirect("/entrar", 302);
    }
    // A lista sai da conta da sessão: não há id de comprador na requisição.
    const tickets = await listTicketsByBuyer(c.var.db, user.id);
    return c.html(<MyTicketsPage user={user} tickets={tickets} />);
  });

  return routes;
}
