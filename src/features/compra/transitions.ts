import type { DbTx } from "../../db/prisma.js";
import type { GatewayOutcome } from "../../generated/prisma/client.js";
import { isSafeId } from "../../shared/ids.js";

// Todas as mudanças de status de ingresso do produto estão neste arquivo.
// Cada uma é um `updateMany` com o status de origem no `where`: um ingresso
// que já saiu desse status não é tocado, não importa a ordem de chegada.
// Quem chama já travou o evento (`lockEvent`) na mesma transação.

/**
 * Resposta do gateway: `PENDING` para `CONFIRMED` (aprovado) ou `DECLINED`
 * (recusado). Devolve `true` se o ingresso mudou; `false` se ele não existe ou
 * já não estava pendente (por exemplo, cancelado ou estornado, R11).
 */
export async function applyGatewayResponse(
  tx: DbTx,
  ticketId: string,
  outcome: GatewayOutcome,
): Promise<boolean> {
  if (!isSafeId(ticketId)) {
    return false;
  }
  if (outcome !== "APPROVED" && outcome !== "DECLINED") {
    return false;
  }
  const { count } = await tx.ticket.updateMany({
    where: { id: ticketId, status: "PENDING" },
    data: { status: outcome === "APPROVED" ? "CONFIRMED" : "DECLINED" },
  });
  return count === 1;
}

/**
 * Cancelamento do evento (R11): em todos os ingressos do evento, `CONFIRMED`
 * vira `REFUNDED` e `PENDING` vira `CANCELLED`. Os demais ficam como estão.
 * Devolve quantos mudaram em cada transição.
 */
export async function refundAndCancelTickets(
  tx: DbTx,
  eventId: string,
): Promise<{ refunded: number; cancelled: number }> {
  if (!isSafeId(eventId)) {
    return { refunded: 0, cancelled: 0 };
  }
  const refunded = await tx.ticket.updateMany({
    where: { eventId, status: "CONFIRMED" },
    data: { status: "REFUNDED" },
  });
  const cancelled = await tx.ticket.updateMany({
    where: { eventId, status: "PENDING" },
    data: { status: "CANCELLED" },
  });
  return { refunded: refunded.count, cancelled: cancelled.count };
}
