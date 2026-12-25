import { formatCents } from "../../../shared/money.js";
import { getDashboard } from "../../painel/dashboard.js";
import type { SectionProps } from "./props.js";

// Seção `Painel` da página de gestão. A feature F06 é a dona deste arquivo e
// não mexe nas outras seções nem em `pages.tsx`. É só leitura: os seis números
// de R12, calculados por `getDashboard` a cada carga da página. Os rótulos são
// literais do brief, e cada valor fica em um `<dd data-metric="...">`.
export async function DashboardSection({ event, db }: SectionProps) {
  const dashboard = await getDashboard(db, event);
  return (
    <section>
      <h2>Painel</h2>
      <dl>
        <dt>Confirmados</dt>
        <dd data-metric="confirmed">{dashboard.confirmed}</dd>
        <dt>Pendentes</dt>
        <dd data-metric="pending">{dashboard.pending}</dd>
        <dt>Check-ins</dt>
        <dd data-metric="check-ins">{dashboard.checkIns}</dd>
        <dt>Vagas disponíveis</dt>
        <dd data-metric="available-seats">{dashboard.availableSeats}</dd>
        <dt>Receita</dt>
        <dd data-metric="revenue">{formatCents(dashboard.revenueCents)}</dd>
        <dt>Estornados</dt>
        <dd data-metric="refunded">{dashboard.refunded}</dd>
      </dl>
    </section>
  );
}
