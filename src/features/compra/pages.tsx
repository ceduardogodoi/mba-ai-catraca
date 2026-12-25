import type { FC } from "hono/jsx";
import { formatDateTime } from "../../shared/datetime.js";
import type { CurrentUser } from "../../shared/http.js";
import { Layout } from "../../shared/layout.js";
import { TICKET_STATUS_LABELS, type TicketWithEvent } from "./tickets.js";

type MyTicketsPageProps = {
  user: CurrentUser;
  /** Os ingressos da conta logada, e de mais ninguém. */
  tickets: TicketWithEvent[];
};

/** "Meus ingressos": evento, data, status e código de cada ingresso (R09). */
export const MyTicketsPage: FC<MyTicketsPageProps> = ({ user, tickets }) => (
  <Layout title="Meus ingressos" user={user}>
    <h1>Meus ingressos</h1>
    {tickets.length === 0 ? (
      <p>Você ainda não comprou nenhum ingresso.</p>
    ) : (
      <table>
        <thead>
          <tr>
            <th>Evento</th>
            <th>Data</th>
            <th>Status</th>
            <th>Código</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((ticket) => (
            <tr>
              <td>{ticket.event.name}</td>
              <td>{formatDateTime(ticket.event.startsAt)}</td>
              <td>{TICKET_STATUS_LABELS[ticket.status]}</td>
              <td>
                <code>{ticket.code}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )}
    <p>
      <a href="/">Ver eventos</a>
    </p>
  </Layout>
);
