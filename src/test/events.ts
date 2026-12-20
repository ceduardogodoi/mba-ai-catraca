import type { Db } from "../db/prisma.js";
import type { EventRecord } from "../features/eventos/events.js";
import { newId } from "../shared/ids.js";

export type TestEventOptions = {
  organizerId: string;
  status?: EventRecord["status"];
  capacity?: number;
  priceCents?: number;
  startsAt?: Date;
  name?: string;
};

/**
 * Cria um evento direto no banco, com nome único. O padrão é `PUBLISHED`,
 * lotação 10, R$ 50,00 e início daqui a 30 dias.
 */
export async function createTestEvent(
  db: Db,
  {
    organizerId,
    status = "PUBLISHED",
    capacity = 10,
    priceCents = 5000,
    startsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    name = `Evento ${newId("nome")}`,
  }: TestEventOptions,
): Promise<EventRecord> {
  return db.event.create({
    data: {
      id: newId("evt"),
      organizerId,
      name,
      venue: `Local ${newId("local")}`,
      startsAt,
      capacity,
      priceCents,
      status,
    },
  });
}
