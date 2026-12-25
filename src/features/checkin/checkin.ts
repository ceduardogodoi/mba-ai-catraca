import type { Db } from "../../db/prisma.js";
import { findTicketByCode } from "../compra/tickets.js";
import { lockEvent } from "../eventos/lock.js";

/** Resultado da avaliação de um código no check-in, na ordem de R10. */
export type CheckinOutcome =
  "invalid" | "event_cancelled" | "not_confirmed" | "already_used" | "admitted";

/** Mensagens de R10, literais do brief (PRD, seção 2.3). */
export const CHECKIN_MESSAGES: Record<CheckinOutcome, string> = {
  invalid: "Ingresso inválido para este evento",
  event_cancelled: "Evento cancelado",
  not_confirmed: "Ingresso não confirmado",
  already_used: "Ingresso já utilizado",
  admitted: "Entrada liberada",
};

/**
 * Avalia o código na ordem de R10 e, se a entrada for liberada, registra a
 * marca de check-in. A primeira situação verdadeira define o resultado.
 *
 * Roda em uma transação com o evento travado: dois check-ins do mesmo código
 * passam um por vez, e o cancelamento do evento, que usa a mesma trava, não
 * acontece no meio da avaliação. O evento é lido do banco depois da trava,
 * nunca recebido de quem chama.
 */
export async function checkIn(
  db: Db,
  eventId: string,
  codeText: string,
): Promise<CheckinOutcome> {
  return db.$transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!event) {
      return "invalid";
    }
    // 1. O código não existe ou é de outro evento. `findTicketByCode` apara,
    // passa para maiúsculas e não leva ao banco o que não tem forma de código.
    const ticket = await findTicketByCode(tx, codeText);
    if (!ticket || ticket.eventId !== event.id) {
      return "invalid";
    }
    // 2. O evento está cancelado.
    if (event.status === "CANCELLED") {
      return "event_cancelled";
    }
    // 3. O ingresso não está confirmado.
    if (ticket.status !== "CONFIRMED") {
      return "not_confirmed";
    }
    // 4. O ingresso já passou pelo check-in.
    if (ticket.checkedInAt !== null) {
      return "already_used";
    }
    // 5. Entrada liberada. A gravação é condicional: mesmo sem a trava, só uma
    // escrita encontraria o ingresso confirmado e sem marca. O check-in não é
    // status: só `checked_in_at` é escrito.
    const { count } = await tx.ticket.updateMany({
      where: { id: ticket.id, status: "CONFIRMED", checkedInAt: null },
      data: { checkedInAt: new Date() },
    });
    return count === 1 ? "admitted" : "already_used";
  });
}

/**
 * Chave de cada resultado na query string da página de gestão
 * (`?checkin=<chave>`). É uma lista fechada: a rota só escreve estas chaves, e
 * a seção só mostra mensagem para elas.
 */
export const CHECKIN_QUERY_KEYS: Record<CheckinOutcome, string> = {
  invalid: "invalido",
  event_cancelled: "evento-cancelado",
  not_confirmed: "nao-confirmado",
  already_used: "ja-utilizado",
  admitted: "liberada",
};

/** O resultado de uma chave da query string, ou `null` se ela não for da lista. */
export function outcomeFromQueryKey(key: unknown): CheckinOutcome | null {
  for (const [outcome, known] of Object.entries(CHECKIN_QUERY_KEYS)) {
    if (key === known) {
      return outcome as CheckinOutcome;
    }
  }
  return null;
}
