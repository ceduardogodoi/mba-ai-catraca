import type { DbTx } from "../../db/prisma.js";
import { isSafeId } from "../../shared/ids.js";
import type { EventRecord } from "./events.js";

// Trava a linha do evento até o fim da transação e devolve o evento atual,
// ou null se ele não existir. Toda escrita que mexe em vaga começa por aqui.
export async function lockEvent(
  tx: DbTx,
  eventId: string,
): Promise<EventRecord | null> {
  if (!isSafeId(eventId)) {
    return null;
  }
  // O Prisma 7 não tem API de trava de linha.
  const locked = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE`;
  if (locked.length === 0) {
    return null;
  }
  // Lido depois da trava: é o estado que vale até o fim da transação.
  return tx.event.findUnique({ where: { id: eventId } });
}
