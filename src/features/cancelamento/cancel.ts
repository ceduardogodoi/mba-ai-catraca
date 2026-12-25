import type { Db } from "../../db/prisma.js";
import { refundAndCancelTickets } from "../compra/transitions.js";
import { lockEvent } from "../eventos/lock.js";

export type CancelResult =
  | { ok: true; alreadyCancelled: boolean; refunded: number; cancelled: number }
  | { ok: false; reason: "not_found" | "not_published" };

/**
 * Cancela um evento publicado (R11), em uma transação só: trava o evento,
 * confere o status, grava `CANCELLED` e aplica a transição dos ingressos de
 * F03 (`CONFIRMED` para `REFUNDED`, `PENDING` para `CANCELLED`). Quando a
 * função devolve, o evento e todos os ingressos já estão no estado final.
 *
 * A trava é a mesma da compra, da resposta do gateway, da edição de lotação e
 * do check-in: o que chegou antes termina antes e é alcançado pela transição;
 * o que chega depois já encontra o evento cancelado. Dentro da transação só
 * `tx` é usado: uma leitura por `db` sairia por outra conexão, fora da trava.
 *
 * Evento já cancelado é aceito e não faz nada (`alreadyCancelled: true`): os
 * ingressos não são tocados de novo. Rascunho devolve `not_published`.
 */
export async function cancelEvent(
  db: Db,
  eventId: string,
): Promise<CancelResult> {
  return db.$transaction(async (tx): Promise<CancelResult> => {
    // O status é lido depois da trava: é o que vale até o fim da transação.
    const event = await lockEvent(tx, eventId);
    if (!event) {
      return { ok: false, reason: "not_found" };
    }
    if (event.status === "CANCELLED") {
      return { ok: true, alreadyCancelled: true, refunded: 0, cancelled: 0 };
    }
    if (event.status !== "PUBLISHED") {
      return { ok: false, reason: "not_published" };
    }
    await tx.event.update({
      where: { id: event.id },
      data: { status: "CANCELLED" },
    });
    // Regra 2 de domínio: o status dos ingressos só muda pelas transições de
    // F03. Esta feature não escreve em ingresso.
    const { refunded, cancelled } = await refundAndCancelTickets(tx, event.id);
    return { ok: true, alreadyCancelled: false, refunded, cancelled };
  });
}

/** Resultado da ação de cancelar, como a página de gestão o mostra. */
export type CancelNotice = "confirm_required" | "not_published" | "cancelled";

/** Mensagem de cada resultado, exibida na seção `Cancelamento`. */
export const CANCEL_MESSAGES: Record<CancelNotice, string> = {
  confirm_required: "Marque a confirmação para cancelar o evento.",
  not_published: "Só evento publicado pode ser cancelado.",
  cancelled: "Evento cancelado.",
};

/**
 * Chave de cada resultado na query string da página de gestão
 * (`?cancelamento=<chave>`). É uma lista fechada: a rota só escreve estas
 * chaves, e a seção só mostra mensagem para elas.
 */
export const CANCEL_QUERY_KEYS: Record<CancelNotice, string> = {
  confirm_required: "confirme",
  not_published: "nao-publicado",
  cancelled: "cancelado",
};

/** O resultado de uma chave da query string, ou `null` se ela não for da lista. */
export function noticeFromQueryKey(key: unknown): CancelNotice | null {
  for (const [notice, known] of Object.entries(CANCEL_QUERY_KEYS)) {
    if (key === known) {
      return notice as CancelNotice;
    }
  }
  return null;
}
