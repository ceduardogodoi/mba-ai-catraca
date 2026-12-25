import type { Db } from "../../db/prisma.js";
import { newId } from "../../shared/ids.js";
import { lockEvent } from "../eventos/lock.js";
import type { PaymentGateway } from "./gateway.js";
import { availableSeats } from "./seats.js";
import { newTicketCode, type TicketRecord } from "./tickets.js";

export type PurchaseInput = {
  eventId: string;
  cardNumber: string;
  channel: "WEB" | "PARTNER";
  buyerUserId: string | null; // conta do participante; null na API de parceiros
  buyerEmail: string;
};

export type PurchaseResult =
  | { ok: true; ticket: TicketRecord }
  | { ok: false; reason: "invalid_card" | "event_not_available" | "sold_out" };

const CARD_NUMBER = /^[0-9]{16}$/;

/** `true` se o texto tem exatamente 16 dígitos ASCII. */
export function isValidCardNumber(text: string): boolean {
  return typeof text === "string" && CARD_NUMBER.test(text);
}

// Depois de uma violação de unicidade o Postgres aborta a transação: para
// sortear outro código, a compra inteira é repetida.
const MAX_ATTEMPTS = 3;

// P2002 é a violação de restrição única do Prisma. Nesta transação só o que é
// sorteado (código e ids) pode colidir.
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/**
 * Compra de um ingresso: a única porta de criação de ingresso, para qualquer
 * canal. Verifica, nesta ordem: cartão (sem tocar no banco), evento à venda e
 * vaga disponível. O ingresso nasce `PENDING`, já ocupando vaga, e a cobrança
 * é registrada no gateway na mesma transação; a resposta chega depois.
 *
 * R07: tudo roda com a linha do evento travada, então as compras do mesmo
 * evento passam uma por vez e a contagem de vagas lida é a verdadeira até o
 * `COMMIT`. Dentro da transação só `tx` é usado: uma leitura por `db` sairia
 * por outra conexão, fora da trava.
 *
 * Não valida o e-mail: quem chama valida a própria entrada.
 */
export async function purchaseTicket(
  db: Db,
  gateway: PaymentGateway,
  input: PurchaseInput,
): Promise<PurchaseResult> {
  const { cardNumber } = input;
  if (!isValidCardNumber(cardNumber)) {
    return { ok: false, reason: "invalid_card" };
  }

  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(async (tx): Promise<PurchaseResult> => {
        const event = await lockEvent(tx, input.eventId);
        // R02: só evento publicado (o que exclui rascunho e cancelado) vende.
        if (event?.status !== "PUBLISHED") {
          return { ok: false, reason: "event_not_available" };
        }
        if ((await availableSeats(tx, event)) < 1) {
          return { ok: false, reason: "sold_out" };
        }
        const ticket = await tx.ticket.create({
          data: {
            id: newId("tkt"),
            code: newTicketCode(),
            eventId: event.id,
            channel: input.channel === "PARTNER" ? "PARTNER" : "WEB",
            buyerUserId: input.buyerUserId,
            buyerEmail: input.buyerEmail,
            status: "PENDING",
            // O preço lido com o evento travado: é o da hora da compra.
            pricePaidCents: event.priceCents,
          },
        });
        await gateway.charge(tx, { ticketId: ticket.id, cardNumber });
        return { ok: true, ticket };
      });
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isUniqueViolation(error)) {
        throw error;
      }
    }
  }
}
