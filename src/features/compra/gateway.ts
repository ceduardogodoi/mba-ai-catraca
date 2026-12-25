import { randomInt } from "node:crypto";
import type { Db, DbTx } from "../../db/prisma.js";
import { isSafeId, newId } from "../../shared/ids.js";
import { lockEvent } from "../eventos/lock.js";
import { applyGatewayResponse } from "./transitions.js";

export type GatewayOutcome = "APPROVED" | "DECLINED";

export interface PaymentGateway {
  // Registra a cobrança na mesma transação que cria o ingresso. A resposta
  // chega depois, por applyGatewayResponse.
  charge(
    tx: DbTx,
    input: { ticketId: string; cardNumber: string },
  ): Promise<void>;
}

type SimulatedResponse = {
  outcome: GatewayOutcome;
  minDelayMs: number;
  maxDelayMs: number;
};

// O atraso é sorteado dentro da faixa do brief (2 a 5 s e 30 a 40 s), com
// folga para o intervalo do worker e para o processamento: medida a partir da
// compra, a resposta rápida chega antes de 5 s, e a lenta depois de 30 s e
// antes de 40 s.
const FAST = { minDelayMs: 2_000, maxDelayMs: 4_000 };
const SLOW = { minDelayMs: 31_000, maxDelayMs: 38_000 };

/**
 * Tabela do gateway simulado (PRD, seção 2.4): o desfecho e a faixa de atraso
 * saem do final do número do cartão. O número só é lido aqui, em memória.
 */
export function simulatedResponseFor(cardNumber: string): SimulatedResponse {
  switch (cardNumber.slice(-4)) {
    case "0001":
      return { outcome: "APPROVED", ...FAST };
    case "0002":
      return { outcome: "DECLINED", ...FAST };
    case "0003":
      return { outcome: "APPROVED", ...SLOW };
    case "0004":
      return { outcome: "DECLINED", ...SLOW };
    default:
      return { outcome: "DECLINED", ...FAST };
  }
}

/**
 * Gateway simulado. `charge` grava em `simulated_gateway_charges` o desfecho e
 * o horário em que a resposta é devida; quem entrega é `processDueCharges`.
 * `delayScale` multiplica o atraso sorteado: `1` segue a tabela do brief, `0`
 * deixa a resposta devida na hora (testes). Nenhum dado de cartão é gravado.
 */
export function createSimulatedGateway(
  options: { delayScale?: number } = {},
): PaymentGateway {
  const requested = options.delayScale ?? 1;
  const delayScale =
    Number.isFinite(requested) && requested >= 0 ? requested : 1;
  return {
    async charge(tx, { ticketId, cardNumber }) {
      const { outcome, minDelayMs, maxDelayMs } =
        simulatedResponseFor(cardNumber);
      const delayMs = Math.round(
        randomInt(minDelayMs, maxDelayMs + 1) * delayScale,
      );
      await tx.simulatedGatewayCharge.create({
        data: {
          id: newId("chg"),
          ticketId,
          outcome,
          dueAt: new Date(Date.now() + delayMs),
        },
      });
    },
  };
}

// Entrega uma cobrança em transação própria. Ordem das travas: cobrança,
// depois evento. Devolve `false` se a cobrança já foi entregue ou está sendo
// entregue por outra execução.
async function deliverCharge(db: Db, chargeId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    // O Prisma 7 não tem API de trava de linha. `SKIP LOCKED` faz duas
    // execuções simultâneas não entregarem a mesma cobrança.
    const reserved = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM simulated_gateway_charges
      WHERE id = ${chargeId} AND delivered_at IS NULL
      FOR UPDATE SKIP LOCKED`;
    if (reserved.length === 0) {
      return false;
    }
    const charge = await tx.simulatedGatewayCharge.findUniqueOrThrow({
      where: { id: chargeId },
      include: { ticket: { select: { eventId: true } } },
    });
    await lockEvent(tx, charge.ticket.eventId);
    // Só muda ingresso pendente. Para um ingresso que já saiu de pendente
    // (evento cancelado, R11), a cobrança é marcada como entregue do mesmo
    // jeito, para não voltar à fila.
    await applyGatewayResponse(tx, charge.ticketId, charge.outcome);
    await tx.simulatedGatewayCharge.update({
      where: { id: chargeId },
      data: { deliveredAt: new Date() },
    });
    return true;
  });
}

export type ProcessOptions = {
  /** Instante de referência; o padrão é agora. */
  now?: Date;
  /**
   * Restringe a entrega às cobranças de um evento. Existe para os testes, que
   * dividem o mesmo banco: sem isto, um teste entrega cobranças de outro.
   */
  eventId?: string;
};

/**
 * Entrega as respostas das cobranças vencidas (`due_at` até `now`) e devolve
 * quantas entregou. A falha em uma cobrança é registrada no log e não impede
 * as outras: ela continua pendente e entra na próxima execução.
 */
export async function processDueCharges(
  db: Db,
  options: ProcessOptions = {},
): Promise<number> {
  const now = options.now ?? new Date();
  if (options.eventId !== undefined && !isSafeId(options.eventId)) {
    return 0;
  }
  const due = await db.simulatedGatewayCharge.findMany({
    where: {
      deliveredAt: null,
      dueAt: { lte: now },
      ...(options.eventId === undefined
        ? {}
        : { ticket: { eventId: options.eventId } }),
    },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  let delivered = 0;
  for (const { id } of due) {
    try {
      if (await deliverCharge(db, id)) {
        delivered++;
      }
    } catch (error) {
      console.error(`Falha ao entregar a cobrança ${id} do gateway`, error);
    }
  }
  return delivered;
}

export type WorkerOptions = {
  /** Intervalo entre os ciclos, em milissegundos; o padrão é 250. */
  intervalMs?: number;
  /** Como em `processDueCharges`: só para os testes. */
  eventId?: string;
};

/**
 * Inicia o worker que entrega as respostas do gateway: chama
 * `processDueCharges` a cada `intervalMs`. Um ciclo só começa depois que o
 * anterior termina. Devolve a função que para o worker e espera o ciclo em
 * andamento. Só `src/server.ts` inicia o worker do produto.
 */
export function startGatewayWorker(
  db: Db,
  options: WorkerOptions = {},
): () => Promise<void> {
  const requested = options.intervalMs ?? 250;
  const intervalMs =
    Number.isFinite(requested) && requested >= 1 ? requested : 250;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();

  async function cycle(): Promise<void> {
    try {
      await processDueCharges(db, { eventId: options.eventId });
    } catch (error) {
      console.error("Falha no ciclo do worker do gateway", error);
    }
  }

  function schedule(): void {
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      running = cycle().then(schedule);
    }, intervalMs);
  }

  schedule();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
