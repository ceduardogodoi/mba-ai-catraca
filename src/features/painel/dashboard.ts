import type { Db, DbTx } from "../../db/prisma.js";

/** Os seis números do painel do evento (R12). */
export type Dashboard = {
  /** Confirmados: ingressos confirmados, com ou sem check-in. */
  confirmed: number;
  /** Pendentes. */
  pending: number;
  /** Check-ins: confirmados com a marca de check-in. */
  checkIns: number;
  /** Vagas disponíveis (R05), de `availableSeats` (F03). */
  availableSeats: number;
  /** Receita: soma do valor pago pelos confirmados, em centavos. */
  revenueCents: number;
  /** Estornados. */
  refunded: number;
};

/** Contagens do painel que saem direto do status do ingresso. */
export type StatusCounts = Pick<
  Dashboard,
  "confirmed" | "pending" | "refunded"
>;

/**
 * Confirmados, pendentes e estornados do evento, contados na leitura a partir
 * dos ingressos, sem filtro de canal. Recusados e cancelados não entram em
 * nenhum número.
 */
export async function countByStatus(
  db: Db | DbTx,
  eventId: string,
): Promise<StatusCounts> {
  const groups = await db.ticket.groupBy({
    by: ["status"],
    where: { eventId },
    _count: { _all: true },
  });
  const counts: StatusCounts = { confirmed: 0, pending: 0, refunded: 0 };
  for (const group of groups) {
    if (group.status === "CONFIRMED") {
      counts.confirmed = group._count._all;
    } else if (group.status === "PENDING") {
      counts.pending = group._count._all;
    } else if (group.status === "REFUNDED") {
      counts.refunded = group._count._all;
    }
  }
  return counts;
}
