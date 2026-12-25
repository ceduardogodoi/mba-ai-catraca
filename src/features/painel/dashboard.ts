import type { Db, DbTx } from "../../db/prisma.js";
import { availableSeats } from "../compra/seats.js";
import type { EventRecord } from "../eventos/events.js";

/** Os seis números do painel do evento (R12). */
export type Dashboard = {
  /** Confirmados: ingressos confirmados, com ou sem check-in. */
  confirmed: number;
  /** Pendentes. */
  pending: number;
  /** Check-ins: confirmados com a marca de check-in. */
  checkIns: number;
  /** Vagas disponíveis (R05), de `availableSeats` (F03). */
  availableSeats: number;
  /** Receita: soma do valor pago pelos confirmados, em centavos. */
  revenueCents: number;
  /** Estornados. */
  refunded: number;
};

// Os números são calculados na leitura, a partir dos ingressos do evento, sem
// filtro de canal: não há contador nem tabela de resumo. Recusados e
// cancelados não entram em nenhum número.
async function readDashboard(
  db: Db | DbTx,
  event: EventRecord,
): Promise<Dashboard> {
  const groups = await db.ticket.groupBy({
    by: ["status"],
    where: { eventId: event.id },
    _count: { _all: true },
    _sum: { pricePaidCents: true },
  });
  let confirmed = 0;
  let pending = 0;
  let refunded = 0;
  // Receita: o valor pago em cada compra, só dos confirmados. Nunca o preço
  // atual do evento vezes a quantidade (R03).
  let revenueCents = 0;
  for (const group of groups) {
    if (group.status === "CONFIRMED") {
      confirmed = group._count._all;
      revenueCents = group._sum.pricePaidCents ?? 0;
    } else if (group.status === "PENDING") {
      pending = group._count._all;
    } else if (group.status === "REFUNDED") {
      refunded = group._count._all;
    }
  }

  // A marca de check-in só conta em ingresso confirmado: um estornado que
  // passou pelo check-in conta em Estornados.
  const checkIns = await db.ticket.count({
    where: {
      eventId: event.id,
      status: "CONFIRMED",
      checkedInAt: { not: null },
    },
  });

  return {
    confirmed,
    pending,
    checkIns,
    // Regra 1 de domínio: o painel não refaz a conta de vagas.
    availableSeats: await availableSeats(db, event),
    revenueCents,
    refunded,
  };
}

/**
 * O painel do evento (R12). As consultas rodam em uma transação `REPEATABLE
 * READ`: os seis números saem do mesmo instante do banco, e uma compra, uma
 * resposta do gateway ou um cancelamento no meio da leitura não mistura dois
 * estados. É só leitura: a transação não trava nada nem falha por conflito.
 */
export async function getDashboard(
  db: Db,
  event: EventRecord,
): Promise<Dashboard> {
  return db.$transaction(
    async (tx) => {
      // Lotação e status do mesmo instante dos ingressos: o registro recebido
      // foi lido antes, fora desta transação.
      const current = await tx.event.findUnique({ where: { id: event.id } });
      return readDashboard(tx, current ?? event);
    },
    { isolationLevel: "RepeatableRead" },
  );
}
