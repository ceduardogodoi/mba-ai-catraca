import type { FC } from "hono/jsx";
import type { Db } from "../../db/prisma.js";
import { formatDateTime, toLocalInputValue } from "../../shared/datetime.js";
import type { CurrentUser } from "../../shared/http.js";
import { Layout } from "../../shared/layout.js";
import { formatCents } from "../../shared/money.js";
import {
  type EventErrors,
  type EventField,
  type EventRecord,
  STATUS_LABELS,
} from "./events.js";
import { CancelSection } from "./sections/cancel-section.js";
import { CheckinSection } from "./sections/checkin-section.js";
import { DashboardSection } from "./sections/dashboard-section.js";
import { PurchaseSection } from "./sections/purchase-section.js";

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

/**
 * Vitrine: os eventos à venda, com link para a página pública de cada um. O
 * evento sem vaga disponível (`seats`, de `availableSeatsByEvent`, F03) leva
 * `Ingressos esgotados` ao lado do preço.
 */
export const ShowcasePage: FC<{
  user: CurrentUser | null;
  events: EventRecord[];
  seats?: Map<string, number>;
}> = ({ user, events, seats }) => (
  <Layout title="Eventos" user={user}>
    <h1>Eventos</h1>
    {events.length === 0 ? (
      <p>Nenhum evento disponível no momento.</p>
    ) : (
      <ul>
        {events.map((event) => (
          <li>
            <a href={`/eventos/${event.id}`}>{event.name}</a>
            <p>{formatDateTime(event.startsAt)}</p>
            <p>{event.venue}</p>
            <p>
              {formatCents(event.priceCents)}
              {seats?.get(event.id) === 0 && (
                <strong> Ingressos esgotados</strong>
              )}
            </p>
          </li>
        ))}
      </ul>
    )}
  </Layout>
);

type EventPublicPageProps = {
  user: CurrentUser | null;
  event: EventRecord;
  db: Db;
  query: URLSearchParams;
};

/** Página pública de um evento à venda, com o espaço da compra (F03). */
export const EventPublicPage: FC<EventPublicPageProps> = ({
  user,
  event,
  db,
  query,
}) => (
  <Layout title={event.name} user={user}>
    <h1>{event.name}</h1>
    <dl>
      <dt>Data e hora de início</dt>
      <dd>{formatDateTime(event.startsAt)}</dd>
      <dt>Local</dt>
      <dd>{event.venue}</dd>
      <dt>Preço</dt>
      <dd>{formatCents(event.priceCents)}</dd>
    </dl>
    <PurchaseSection event={event} db={db} user={user} query={query} />
  </Layout>
);

/** Textos do formulário de evento, como foram digitados. */
export type EventFormValues = Record<EventField, string>;

const EMPTY_VALUES: EventFormValues = {
  name: "",
  startsAt: "",
  venue: "",
  capacity: "",
  price: "",
};

/** Os dados gravados, no formato que o formulário aceita de volta. */
export function formValuesOf(event: EventRecord): EventFormValues {
  return {
    name: event.name,
    startsAt: toLocalInputValue(event.startsAt),
    venue: event.venue,
    capacity: String(event.capacity),
    // `R$ 1.234,56` sem o prefixo: `1.234,56`.
    price: formatCents(event.priceCents).slice(3),
  };
}

type EventFormProps = {
  action: string;
  submitLabel: string;
  values: EventFormValues;
  errors: EventErrors;
};

const EventForm: FC<EventFormProps> = ({
  action,
  submitLabel,
  values,
  errors,
}) => (
  <form method="post" action={action}>
    <p>
      <label for="name">Nome</label>
      <input id="name" name="name" type="text" value={values.name} />
    </p>
    {errors.name && <p role="alert">{errors.name}</p>}
    <p>
      <label for="startsAt">Data e hora de início</label>
      <input
        id="startsAt"
        name="startsAt"
        type="datetime-local"
        value={values.startsAt}
      />
    </p>
    {errors.startsAt && <p role="alert">{errors.startsAt}</p>}
    <p>
      <label for="venue">Local</label>
      <input id="venue" name="venue" type="text" value={values.venue} />
    </p>
    {errors.venue && <p role="alert">{errors.venue}</p>}
    <p>
      <label for="capacity">Lotação</label>
      <input
        id="capacity"
        name="capacity"
        type="number"
        min="1"
        step="1"
        value={values.capacity}
      />
    </p>
    {errors.capacity && <p role="alert">{errors.capacity}</p>}
    <p>
      <label for="price">Preço (R$)</label>
      <input
        id="price"
        name="price"
        type="text"
        inputmode="decimal"
        value={values.price}
      />
    </p>
    {errors.price && <p role="alert">{errors.price}</p>}
    <button type="submit">{submitLabel}</button>
  </form>
);

type OrganizerHomePageProps = {
  user: CurrentUser;
  events: EventRecord[];
};

export const OrganizerHomePage: FC<OrganizerHomePageProps> = ({
  user,
  events,
}) => (
  <Layout title="Área do organizador" user={user}>
    <h1>Área do organizador</h1>
    <p>
      <a href="/organizador/eventos/novo">Criar evento</a>
    </p>
    {events.length === 0 ? (
      <p>Você ainda não criou nenhum evento.</p>
    ) : (
      <table>
        <thead>
          <tr>
            <th>Evento</th>
            <th>Data</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr>
              <td>
                <a href={`/organizador/eventos/${event.id}`}>{event.name}</a>
              </td>
              <td>{formatDateTime(event.startsAt)}</td>
              <td>{STATUS_LABELS[event.status]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
  </Layout>
);

type NewEventPageProps = {
  user: CurrentUser;
  values?: EventFormValues;
  errors?: EventErrors;
};

export const NewEventPage: FC<NewEventPageProps> = ({
  user,
  values = EMPTY_VALUES,
  errors = {},
}) => (
  <Layout title="Criar evento" user={user}>
    <h1>Criar evento</h1>
    <EventForm
      action="/organizador/eventos"
      submitLabel="Criar evento"
      values={values}
      errors={errors}
    />
    <p>
      <a href="/organizador">Voltar para a área do organizador</a>
    </p>
  </Layout>
);

type ManagementPageProps = {
  user: CurrentUser;
  event: EventRecord;
  db: Db;
  query: URLSearchParams;
  /** O que foi digitado em uma edição recusada; o padrão são os dados gravados. */
  values?: EventFormValues;
  errors?: EventErrors;
  /** Mensagem de uma ação recusada pelo estado do evento (ex.: cancelado). */
  alert?: string;
};

/**
 * Página de gestão do evento. Quatro seções, nesta ordem: dados do evento
 * (desta feature), check-in (F05), painel (F06) e cancelamento (F07). As três
 * últimas têm arquivo próprio em `sections/`.
 */
export const ManagementPage: FC<ManagementPageProps> = ({
  user,
  event,
  db,
  query,
  values,
  errors = {},
  alert,
}) => {
  const path = `/organizador/eventos/${event.id}`;
  return (
    <Layout title={event.name} user={user}>
      <h1>{event.name}</h1>
      <p>
        <a href="/organizador">Voltar para a área do organizador</a>
      </p>
      {alert && <p role="alert">{alert}</p>}
      <section>
        <h2>Dados do evento</h2>
        <dl>
          <dt>Nome</dt>
          <dd>{event.name}</dd>
          <dt>Data e hora de início</dt>
          <dd>{formatDateTime(event.startsAt)}</dd>
          <dt>Local</dt>
          <dd>{event.venue}</dd>
          <dt>Lotação</dt>
          <dd>{event.capacity}</dd>
          <dt>Preço</dt>
          <dd>{formatCents(event.priceCents)}</dd>
          <dt>Status</dt>
          <dd>{STATUS_LABELS[event.status]}</dd>
        </dl>
        {event.status !== "CANCELLED" && (
          <EventForm
            action={path}
            submitLabel="Salvar"
            values={values ?? formValuesOf(event)}
            errors={errors}
          />
        )}
        {event.status === "DRAFT" && (
          <form method="post" action={`${path}/publicar`}>
            <button type="submit">Publicar</button>
          </form>
        )}
        {event.status === "PUBLISHED" && (
          <p>
            <a href={`/eventos/${event.id}`}>Ver página pública</a>
          </p>
        )}
      </section>
      <CheckinSection event={event} db={db} query={query} />
      <DashboardSection event={event} db={db} query={query} />
      <CancelSection event={event} db={db} query={query} />
    </Layout>
  );
};
