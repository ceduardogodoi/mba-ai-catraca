import { randomInt } from "node:crypto";
import type { Db, DbTx } from "../../db/prisma.js";
import type { Ticket } from "../../generated/prisma/client.js";
import { isSafeId } from "../../shared/ids.js";
import type { EventRecord } from "../eventos/events.js";

/** O ingresso como vem do Prisma. */
export type TicketRecord = Ticket;

export type TicketStatus = TicketRecord["status"];

/** O ingresso com o evento, como aparece em "Meus ingressos". */
export type TicketWithEvent = TicketRecord & { event: EventRecord };

/** Rótulos da interface (PRD, seção 2.2). */
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  PENDING: "pendente",
  CONFIRMED: "confirmado",
  DECLINED: "recusado",
  CANCELLED: "cancelado",
  REFUNDED: "estornado",
};

const API_STATUS = {
  PENDING: "pending",
  CONFIRMED: "confirmed",
  DECLINED: "declined",
  CANCELLED: "cancelled",
  REFUNDED: "refunded",
} as const satisfies Record<TicketStatus, string>;

export type ApiTicketStatus = (typeof API_STATUS)[TicketStatus];

/** Valor do status na API de parceiros (PRD, seção 2.2). */
export function toApiStatus(status: TicketStatus): ApiTicketStatus {
  return API_STATUS[status];
}

// Sem `I`, `O`, `0` e `1`, que se confundem na leitura.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
const CODE_FORMAT = /^[A-HJ-NP-Z2-9]{8}$/;

/** Sorteia um código de ingresso: 8 caracteres do alfabeto acima. */
export function newTicketCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/** Apara espaços nas pontas e passa para maiúsculas. */
export function normalizeTicketCode(text: string): string {
  return text.trim().toUpperCase();
}

/** Ingresso pelo id, ou `null`. Id inseguro não chega ao banco. */
export async function findTicketById(
  db: Db | DbTx,
  id: string,
): Promise<TicketRecord | null> {
  if (!isSafeId(id)) {
    return null;
  }
  return db.ticket.findUnique({ where: { id } });
}

/**
 * Ingresso pelo código, ou `null`. O código é normalizado antes da busca; o
 * que não tem o formato de um código não chega ao banco.
 */
export async function findTicketByCode(
  db: Db | DbTx,
  code: string,
): Promise<TicketRecord | null> {
  if (typeof code !== "string") {
    return null;
  }
  const normalized = normalizeTicketCode(code);
  if (!CODE_FORMAT.test(normalized)) {
    return null;
  }
  return db.ticket.findUnique({ where: { code: normalized } });
}

/** Ingressos da conta, do mais recente para o mais antigo, com o evento. */
export async function listTicketsByBuyer(
  db: Db | DbTx,
  userId: string,
): Promise<TicketWithEvent[]> {
  if (!isSafeId(userId)) {
    return [];
  }
  return db.ticket.findMany({
    where: { buyerUserId: userId },
    include: { event: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}
