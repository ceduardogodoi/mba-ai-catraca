import type { Db } from "../db/prisma.js";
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
