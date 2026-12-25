import type { Db, DbTx } from "../../db/prisma.js";
import type { EventRecord } from "../eventos/events.js";
import {
  countOccupiedSeats,
  countOccupiedSeatsByEvent,
} from "../eventos/occupancy.js";

/** O que o cálculo de vagas lê do evento. Um `EventRecord` serve. */
export type SeatsEvent = Pick<EventRecord, "id" | "capacity" | "status">;

// R05: lotação menos ocupadas, nunca negativo; zero em evento cancelado.
function available(event: SeatsEvent, occupied: number): number {
  if (event.status === "CANCELLED") {
    return 0;
  }
  return Math.max(0, event.capacity - occupied);
}

/** Vagas disponíveis do evento (R05). */
export async function availableSeats(
  db: Db | DbTx,
  event: SeatsEvent,
): Promise<number> {
  if (event.status === "CANCELLED") {
    return 0;
  }
  return available(event, await countOccupiedSeats(db, event.id));
}

/** Vagas disponíveis de vários eventos, em uma consulta; `Map` por id. */
export async function availableSeatsByEvent(
  db: Db | DbTx,
  events: SeatsEvent[],
): Promise<Map<string, number>> {
  const occupied = await countOccupiedSeatsByEvent(
    db,
    events.map((event) => event.id),
  );
  const seats = new Map<string, number>();
  for (const event of events) {
    seats.set(event.id, available(event, occupied.get(event.id) ?? 0));
  }
  return seats;
}
