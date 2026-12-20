import type { Context } from "hono";
import { Hono } from "hono";
import type { AppEnv } from "../../shared/http.js";
import { availableSeatsByEvent } from "../compra/seats.js";
import { requireOrganizer } from "../contas/session.js";
import {
  createEvent,
  type EventInput,
  findEventOnSale,
  listEventsByOrganizer,
  listEventsOnSale,
  publishEvent,
  updateEvent,
} from "./events.js";
import { eventNotFound, requireOwnedEvent } from "./ownership.js";
import {
  type EventFormValues,
  EventPublicPage,
  ManagementPage,
  NewEventPage,
  OrganizerHomePage,
  ShowcasePage,
} from "./pages.js";

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

type EventForm = {
  /** Vai ao serviço como chegou: é ele quem valida. */
  input: EventInput;
  /** Para reexibir o formulário depois de um erro. */
  values: EventFormValues;
};

// Só os cinco campos do formulário saem da requisição. Organizador e status
// não são lidos de lugar nenhum.
async function readEventForm<E extends AppEnv>(
  c: Context<E>,
): Promise<EventForm> {
  let body: Record<string, unknown> = {};
  try {
    body = await c.req.parseBody();
  } catch {
    // Corpo que não dá para ler é um formulário vazio: a validação responde.
  }
  const { name, startsAt, venue, capacity, price } = body;
  return {
    input: { name, startsAt, venue, capacity, price },
    values: {
      name: text(name),
      startsAt: text(startsAt),
      venue: text(venue),
      capacity: text(capacity),
      price: text(price),
    },
  };
}

function managementPath(eventId: string): string {
  return `/organizador/eventos/${eventId}`;
}

function queryOf<E extends AppEnv>(c: Context<E>): URLSearchParams {
  return new URL(c.req.url).searchParams;
}

export function eventosRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Vitrine: aberta a todos.
  routes.get("/", async (c) => {
    const events = await listEventsOnSale(c.var.db);
    // Uma consulta para a lista inteira; a conta de vagas é de F03.
    const seats = await availableSeatsByEvent(c.var.db, events);
    return c.html(
      <ShowcasePage user={c.var.user} events={events} seats={seats} />,
    );
  });

  // Página pública: só evento à venda. Rascunho e cancelado respondem igual a
  // evento inexistente.
  routes.get("/eventos/:id", async (c) => {
    const event = await findEventOnSale(c.var.db, c.req.param("id"));
    if (!event) {
      return eventNotFound(c);
    }
    return c.html(
      <EventPublicPage
        user={c.var.user}
        event={event}
        db={c.var.db}
        query={queryOf(c)}
      />,
    );
  });

  routes.get("/organizador", requireOrganizer, async (c) => {
    const user = c.var.user;
    if (!user) {
      // A guarda já barrou o visitante; isto só estreita o tipo.
      return c.redirect("/entrar", 302);
    }
    const events = await listEventsByOrganizer(c.var.db, user.id);
    return c.html(<OrganizerHomePage user={user} events={events} />);
  });

  routes.get("/organizador/eventos/novo", requireOrganizer, (c) => {
    const user = c.var.user;
    if (!user) {
      return c.redirect("/entrar", 302);
    }
    return c.html(<NewEventPage user={user} />);
  });

  routes.post("/organizador/eventos", requireOrganizer, async (c) => {
    const user = c.var.user;
    if (!user) {
      return c.redirect("/entrar", 302);
    }
    const form = await readEventForm(c);
    // O dono é sempre quem está logado.
    const result = await createEvent(c.var.db, user.id, form.input);
    if (!result.ok) {
      return c.html(
        <NewEventPage
          user={user}
          values={form.values}
          errors={result.errors}
        />,
        422,
      );
    }
    return c.redirect(managementPath(result.event.id), 303);
  });

  // Daqui para baixo, toda rota com `:id` passa pela guarda de dono.

  routes.get("/organizador/eventos/:id", requireOwnedEvent, (c) => {
    const user = c.var.user;
    if (!user) {
      return c.redirect("/entrar", 302);
    }
    return c.html(
      <ManagementPage
        user={user}
        event={c.var.event}
        db={c.var.db}
        query={queryOf(c)}
      />,
    );
  });

  routes.post("/organizador/eventos/:id", requireOwnedEvent, async (c) => {
    const user = c.var.user;
    if (!user) {
      return c.redirect("/entrar", 302);
    }
    const event = c.var.event;
    const form = await readEventForm(c);
    const result = await updateEvent(c.var.db, event.id, form.input);
    if (result.ok) {
      return c.redirect(managementPath(event.id), 303);
    }
    if (result.reason === "not_found") {
      return eventNotFound(c);
    }
    if (result.reason === "cancelled") {
      return c.html(
        <ManagementPage
          user={user}
          event={{ ...event, status: "CANCELLED" }}
          db={c.var.db}
          query={queryOf(c)}
          alert={result.message}
        />,
        409,
      );
    }
    return c.html(
      <ManagementPage
        user={user}
        event={event}
        db={c.var.db}
        query={queryOf(c)}
        values={form.values}
        errors={result.errors}
      />,
      422,
    );
  });

  routes.post(
    "/organizador/eventos/:id/publicar",
    requireOwnedEvent,
    async (c) => {
      const user = c.var.user;
      if (!user) {
        return c.redirect("/entrar", 302);
      }
      const event = c.var.event;
      const result = await publishEvent(c.var.db, event.id);
      if (result.ok) {
        return c.redirect(managementPath(event.id), 303);
      }
      if (result.reason === "not_found") {
        return eventNotFound(c);
      }
      return c.html(
        <ManagementPage
          user={user}
          event={{ ...event, status: "CANCELLED" }}
          db={c.var.db}
          query={queryOf(c)}
          alert={result.message}
        />,
        409,
      );
    },
  );

  return routes;
}
