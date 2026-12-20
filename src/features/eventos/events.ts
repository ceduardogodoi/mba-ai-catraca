import { z } from "zod";
import type { Db, DbTx } from "../../db/prisma.js";
import type { Event } from "../../generated/prisma/client.js";
import { parseLocalDateTime } from "../../shared/datetime.js";
import { isSafeId, newId } from "../../shared/ids.js";
import { parseReaisToCents } from "../../shared/money.js";
import { lockEvent } from "./lock.js";
import { countOccupiedSeats } from "./occupancy.js";

/** O evento como vem do Prisma. */
export type EventRecord = Event;

export const MESSAGES = {
  nameRequired: "Informe o nome",
  venueRequired: "Informe o local",
  startsAtRequired: "Informe a data e a hora de início",
  startsAtNotFuture: "A data de início precisa estar no futuro",
  capacityInvalid: "A lotação precisa ser um número inteiro maior ou igual a 1",
  priceInvalid: "O preço precisa ser maior que zero",
  capacityBelowOccupied: "A lotação não pode ser menor que as vagas ocupadas",
  cancelledNotEditable: "Evento cancelado não pode ser editado",
  cancelledNotPublishable: "Evento cancelado não pode ser publicado",
} as const;

export const STATUS_LABELS: Record<EventRecord["status"], string> = {
  DRAFT: "Rascunho",
  PUBLISHED: "Publicado",
  CANCELLED: "Cancelado",
};

export type EventField = "name" | "startsAt" | "venue" | "capacity" | "price";
export type EventErrors = Partial<Record<EventField, string>>;

/**
 * Valores crus do formulário de evento. Não há organizador nem status: eles
 * nunca vêm de fora.
 */
export type EventInput = {
  name: unknown;
  startsAt: unknown;
  venue: unknown;
  capacity: unknown;
  price: unknown;
};

export type CreateEventResult =
  | { ok: true; event: EventRecord }
  | { ok: false; reason: "invalid"; errors: EventErrors };

export type UpdateEventResult =
  | CreateEventResult
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "cancelled"; message: string };

export type PublishEventResult =
  | { ok: true; event: EventRecord }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "cancelled"; message: string };

// Colunas `integer` do Postgres: inteiro de 32 bits com sinal.
const INT32_MAX = 2_147_483_647;

// Caracteres de controle (C0, DEL e C1) viram espaço antes de aparar: o
// Postgres recusa NUL em texto, e quebra de linha não cabe em nome de evento.
// biome-ignore lint/suspicious/noControlCharactersInRegex: a regra é sobre eles.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

function cleanText(value: string): string {
  return value.replace(CONTROL_CHARS, " ").trim();
}

function requiredText(message: string) {
  return z
    .string(message)
    .transform(cleanText)
    .pipe(z.string().min(1, message));
}

const eventSchema = z.object({
  name: requiredText(MESSAGES.nameRequired),
  venue: requiredText(MESSAGES.venueRequired),
  startsAt: z
    .string(MESSAGES.startsAtRequired)
    .transform((value) => parseLocalDateTime(value))
    .pipe(
      z
        .date(MESSAGES.startsAtRequired)
        // R01: no futuro, ao criar e em toda edição.
        .refine(
          (date) => date.getTime() > Date.now(),
          MESSAGES.startsAtNotFuture,
        ),
    ),
  capacity: z
    .string(MESSAGES.capacityInvalid)
    .trim()
    .regex(/^\d{1,10}$/, MESSAGES.capacityInvalid)
    .transform(Number)
    .pipe(
      z
        .number()
        .min(1, MESSAGES.capacityInvalid)
        .max(INT32_MAX, MESSAGES.capacityInvalid),
    ),
  price: z
    .string(MESSAGES.priceInvalid)
    .transform((value) => parseReaisToCents(value))
    .pipe(
      z
        .number(MESSAGES.priceInvalid)
        .min(1, MESSAGES.priceInvalid)
        .max(INT32_MAX, MESSAGES.priceInvalid),
    ),
});

type ValidEvent = {
  name: string;
  venue: string;
  startsAt: Date;
  capacity: number;
  priceCents: number;
};

function validate(
  input: EventInput,
): { ok: true; data: ValidEvent } | { ok: false; errors: EventErrors } {
  // Só os cinco campos entram; o resto do formulário é ignorado.
  const parsed = eventSchema.safeParse({
    name: input.name,
    venue: input.venue,
    startsAt: input.startsAt,
    capacity:
      typeof input.capacity === "number"
        ? String(input.capacity)
        : input.capacity,
    price: input.price,
  });
  if (!parsed.success) {
    const errors: EventErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as EventField;
      errors[field] ??= issue.message;
    }
    return { ok: false, errors };
  }
  const { name, venue, startsAt, capacity, price } = parsed.data;
  return {
    ok: true,
    data: { name, venue, startsAt, capacity, priceCents: price },
  };
}

/**
 * Eventos à venda: publicados (o que exclui rascunho e cancelado), por data de
 * início e depois por id. É a única definição de "evento à venda".
 */
export async function listEventsOnSale(db: Db | DbTx): Promise<EventRecord[]> {
  return db.event.findMany({
    where: { status: "PUBLISHED" },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
}

/** O evento, se estiver à venda; senão `null`. */
export async function findEventOnSale(
  db: Db | DbTx,
  id: string,
): Promise<EventRecord | null> {
  if (!isSafeId(id)) {
    return null;
  }
  return db.event.findFirst({ where: { id, status: "PUBLISHED" } });
}

/** Eventos do organizador, do mais recente para o mais antigo. */
export async function listEventsByOrganizer(
  db: Db | DbTx,
  organizerId: string,
): Promise<EventRecord[]> {
  return db.event.findMany({
    where: { organizerId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

/** Valida e cria o evento como rascunho, do organizador informado. */
export async function createEvent(
  db: Db,
  organizerId: string,
  input: EventInput,
): Promise<CreateEventResult> {
  const valid = validate(input);
  if (!valid.ok) {
    return { ok: false, reason: "invalid", errors: valid.errors };
  }
  const event = await db.event.create({
    data: { id: newId("evt"), organizerId, status: "DRAFT", ...valid.data },
  });
  return { ok: true, event };
}

/**
 * Valida e edita o evento, em transação com a linha travada. Evento cancelado
 * não é editado; a lotação não fica abaixo das vagas ocupadas (R03).
 */
export async function updateEvent(
  db: Db,
  eventId: string,
  input: EventInput,
): Promise<UpdateEventResult> {
  return db.$transaction(async (tx): Promise<UpdateEventResult> => {
    const current = await lockEvent(tx, eventId);
    if (!current) {
      return { ok: false, reason: "not_found" };
    }
    // O status é avaliado depois da trava: um cancelamento concorrente ou
    // já terminou, ou espera esta transação.
    if (current.status === "CANCELLED") {
      return {
        ok: false,
        reason: "cancelled",
        message: MESSAGES.cancelledNotEditable,
      };
    }
    const valid = validate(input);
    if (!valid.ok) {
      return { ok: false, reason: "invalid", errors: valid.errors };
    }
    const occupied = await countOccupiedSeats(tx, eventId);
    if (valid.data.capacity < occupied) {
      return {
        ok: false,
        reason: "invalid",
        errors: { capacity: MESSAGES.capacityBelowOccupied },
      };
    }
    const event = await tx.event.update({
      where: { id: eventId },
      data: valid.data,
    });
    return { ok: true, event };
  });
}

/**
 * Publica o rascunho, em transação com a linha travada. Evento já publicado
 * fica como está; evento cancelado não é publicado.
 */
export async function publishEvent(
  db: Db,
  eventId: string,
): Promise<PublishEventResult> {
  return db.$transaction(async (tx): Promise<PublishEventResult> => {
    const current = await lockEvent(tx, eventId);
    if (!current) {
      return { ok: false, reason: "not_found" };
    }
    if (current.status === "CANCELLED") {
      return {
        ok: false,
        reason: "cancelled",
        message: MESSAGES.cancelledNotPublishable,
      };
    }
    if (current.status === "PUBLISHED") {
      return { ok: true, event: current };
    }
    const event = await tx.event.update({
      where: { id: eventId },
      data: { status: "PUBLISHED" },
    });
    return { ok: true, event };
  });
}
