import type { Db, DbTx } from "../../db/prisma.js";
import { isSafeId } from "../../shared/ids.js";

// Ingressos que ocupam vaga (R05): pendentes e confirmados. Recusados,
// cancelados e estornados não contam.
const OCCUPYING = ["PENDING", "CONFIRMED"] as const;

/**
 * Vagas ocupadas do evento (R05). Nenhum outro lugar do código faz essa conta.
 * Dentro de uma transação que travou o evento, passe o `tx`: a contagem lida
 * por `db` sai por outra conexão, fora da trava.
 */
export async function countOccupiedSeats(
  db: Db | DbTx,
  eventId: string,
): Promise<number> {
  if (!isSafeId(eventId)) {
    return 0;
  }
  return db.ticket.count({
    where: { eventId, status: { in: [...OCCUPYING] } },
  });
}

/**
 * Vagas ocupadas de vários eventos, em uma consulta. O `Map` tem uma entrada
 * para cada id recebido, com zero para o evento sem ingresso ocupando vaga.
 */
export async function countOccupiedSeatsByEvent(
  db: Db | DbTx,
  eventIds: string[],
): Promise<Map<string, number>> {
  const occupied = new Map<string, number>();
  for (const id of eventIds) {
    occupied.set(id, 0);
  }
  const ids = [...occupied.keys()].filter(isSafeId);
  if (ids.length === 0) {
    return occupied;
  }
  const groups = await db.ticket.groupBy({
    by: ["eventId"],
    where: { eventId: { in: ids }, status: { in: [...OCCUPYING] } },
    _count: { _all: true },
  });
  for (const group of groups) {
    occupied.set(group.eventId, group._count._all);
  }
  return occupied;
}
