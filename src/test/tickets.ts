import type { Db } from "../db/prisma.js";
import {
  createSimulatedGateway,
  type PaymentGateway,
  processDueCharges,
} from "../features/compra/gateway.js";
import {
  newTicketCode,
  type TicketRecord,
} from "../features/compra/tickets.js";
import { newId } from "../shared/ids.js";

export type TestTicketOptions = {
  eventId: string;
  status?: TicketRecord["status"];
  channel?: TicketRecord["channel"];
  buyerUserId?: string | null;
  pricePaidCents?: number;
  checkedIn?: boolean;
};

/**
 * Cria um ingresso direto no banco, sem cobrança no gateway. O padrão é
 * `CONFIRMED`, canal `WEB`, sem conta, valor igual ao preço atual do evento e
 * sem check-in. Com `buyerUserId`, o e-mail é o da conta.
 */
export async function createTestTicket(
  db: Db,
  {
    eventId,
    status = "CONFIRMED",
    channel = "WEB",
    buyerUserId = null,
    pricePaidCents,
    checkedIn = false,
  }: TestTicketOptions,
): Promise<TicketRecord> {
  const event = await db.event.findUniqueOrThrow({ where: { id: eventId } });
  const buyer = buyerUserId
    ? await db.user.findUniqueOrThrow({ where: { id: buyerUserId } })
    : null;
  return db.ticket.create({
    data: {
      id: newId("tkt"),
      code: newTicketCode(),
      eventId,
      channel,
      buyerUserId,
      buyerEmail: buyer?.email ?? `${newId("comprador")}@teste.example`,
      status,
      pricePaidCents: pricePaidCents ?? event.priceCents,
      checkedInAt: checkedIn ? new Date() : null,
    },
  });
}

// Bem depois de qualquer `due_at`: 40 s é o maior atraso do gateway.
const FAR_FUTURE_MS = 24 * 60 * 60 * 1000;

/**
 * Entrega na hora todas as cobranças pendentes do gateway, vencidas ou não, e
 * devolve quantas entregou. Os testes dividem o mesmo banco: passe `eventId`
 * para entregar só as cobranças do evento do teste e não resolver ingressos de
 * outro teste que ainda os espera pendentes.
 */
export async function settleGateway(
  db: Db,
  options: { eventId?: string } = {},
): Promise<number> {
  return processDueCharges(db, {
    now: new Date(Date.now() + FAR_FUTURE_MS),
    eventId: options.eventId,
  });
}

/** Gateway simulado com atraso zero, para `createApp` nos testes. */
export function instantGateway(): PaymentGateway {
  return createSimulatedGateway({ delayScale: 0 });
}
