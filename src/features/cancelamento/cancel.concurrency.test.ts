import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { instantGateway, settleGateway } from "../../test/tickets.js";
import { type CheckinOutcome, checkIn } from "../checkin/checkin.js";
import {
  createSimulatedGateway,
  processDueCharges,
} from "../compra/gateway.js";
import { purchaseTicket } from "../compra/purchase.js";
import { availableSeats } from "../compra/seats.js";
import { getDashboard } from "../painel/dashboard.js";
import { DEFAULT_PARTNER_API_KEY } from "../parceiros/auth.js";
import { type CancelResult, cancelEvent } from "./cancel.js";

// F07-C05 contra o Postgres de verdade. Cada cenário repete 20 vezes, cada vez
// em um evento novo: passar uma vez não prova nada. Os ingressos vêm de
// compras de verdade (`purchaseTicket` e a rota da API de parceiros), nunca de
// estado montado no banco.

const ROUNDS = 20;
const PURCHASES = 30;
const db = createTestDb();
// O gateway padrão segue a tabela do brief: a resposta só é devida segundos
// depois, então toda compra da rajada ainda está pendente quando o
// cancelamento passa. Quem entrega as respostas é `settleGateway`.
const slowGateway = createSimulatedGateway();
const app = createApp({ db, gateway: slowGateway });

afterAll(async () => {
  await db.$disconnect();
});

async function newOwner() {
  const { user, password } = await createUser(db, { role: "ORGANIZER" });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

type Attempt = "accepted" | "event_not_available" | "sold_out";

// Metade das compras entra pelo serviço e metade pela rota da API.
async function buyDirect(eventId: string, cardNumber: string) {
  const result = await purchaseTicket(db, slowGateway, {
    eventId,
    cardNumber,
    channel: "WEB",
    buyerUserId: null,
    buyerEmail: "rajada@teste.example",
  });
  if (result.ok) {
    return "accepted" as const;
  }
  if (result.reason === "invalid_card") {
    throw new Error("Cartão inválido na rajada");
  }
  return result.reason;
}

const API_STATUS: Record<number, Attempt> = {
  202: "accepted",
  404: "event_not_available",
  409: "sold_out",
};

async function buyByApi(eventId: string, cardNumber: string) {
  const res = await app.request(`/api/partner/events/${eventId}/purchases`, {
    method: "POST",
    headers: {
      "X-Api-Key": DEFAULT_PARTNER_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ buyerEmail: "rajada@teste.example", cardNumber }),
  });
  const attempt = API_STATUS[res.status];
  if (!attempt) {
    throw new Error(`Resposta inesperada da API: ${res.status}`);
  }
  return attempt;
}

// Exige que nenhuma chamada tenha terminado em erro e devolve os resultados.
function fulfilled<T>(settled: PromiseSettledResult<T>[]): T[] {
  const errors = settled.filter((result) => result.status === "rejected");
  expect(errors).toEqual([]);
  return settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
}

function count<T>(values: T[], wanted: T) {
  return values.filter((value) => value === wanted).length;
}

async function statusCounts(eventId: string) {
  const groups = await db.ticket.groupBy({
    by: ["status"],
    where: { eventId },
    _count: { _all: true },
  });
  const counts: Record<string, number> = {};
  for (const group of groups) {
    counts[group.status] = group._count._all;
  }
  // Status sem ingresso aparece como zero, para comparar com as contagens
  // devolvidas pelo cancelamento.
  return {
    PENDING: counts.PENDING ?? 0,
    CONFIRMED: counts.CONFIRMED ?? 0,
    DECLINED: counts.DECLINED ?? 0,
    CANCELLED: counts.CANCELLED ?? 0,
    REFUNDED: counts.REFUNDED ?? 0,
  };
}

function expectCancelled(result: CancelResult) {
  if (!result.ok || result.alreadyCancelled) {
    throw new Error(`Cancelamento inesperado: ${JSON.stringify(result)}`);
  }
  return result;
}

describe("concorrência do cancelamento (F07-C05)", () => {
  it(`${PURCHASES} compras simultâneas ao cancelamento: nenhum ingresso fica pendente ou confirmado, e nenhuma compra é aceita depois (${ROUNDS} vezes)`, async () => {
    let mixedRounds = 0;

    for (let round = 0; round < ROUNDS; round++) {
      const owner = await newOwner();
      // Lotação menor que as tentativas: `sold_out` também cruza a rajada.
      const event = await createTestEvent(db, {
        organizerId: owner.user.id,
        capacity: 28,
      });
      // Dois confirmados antes da rajada, e um pendente cuja resposta do
      // gateway é entregue durante ela.
      const instant = instantGateway();
      for (const cardNumber of ["4000000000000001", "4000000000000001"]) {
        const bought = await purchaseTicket(db, instant, {
          eventId: event.id,
          cardNumber,
          channel: "WEB",
          buyerUserId: null,
          buyerEmail: "antes@teste.example",
        });
        expect(bought.ok).toBe(true);
      }
      expect(await settleGateway(db, { eventId: event.id })).toBe(2);
      const racing = await purchaseTicket(db, instant, {
        eventId: event.id,
        cardNumber: "4000000000000001",
        channel: "PARTNER",
        buyerUserId: null,
        buyerEmail: "antes@teste.example",
      });
      expect(racing.ok).toBe(true);
      const before = 3;

      // O cancelamento parte no meio da rajada, em um ponto diferente a cada
      // rodada: parte das compras chega à trava antes dele e parte depois.
      const cancelAt = (round * 7) % PURCHASES;
      const purchases: Promise<Attempt>[] = [];
      let cancelling: Promise<CancelResult> | undefined;
      let racingDelivery: Promise<number> | undefined;
      for (let index = 0; index < PURCHASES; index++) {
        if (index === cancelAt) {
          racingDelivery = settleGateway(db, { eventId: event.id });
          cancelling = cancelEvent(db, event.id);
        }
        const cardNumber =
          index % 3 === 0 ? "4000000000000004" : "4000000000000003";
        purchases.push(
          index % 2 === 0
            ? buyDirect(event.id, cardNumber)
            : buyByApi(event.id, cardNumber),
        );
      }
      const [settled, cancelSettled, racingSettle] = await Promise.all([
        Promise.allSettled(purchases),
        Promise.allSettled([cancelling]),
        Promise.allSettled([racingDelivery]),
      ]);
      fulfilled(racingSettle);
      const [cancelResult] = fulfilled(cancelSettled);
      if (!cancelResult) {
        throw new Error("O cancelamento não terminou");
      }
      const cancel = expectCancelled(cancelResult);
      const attempts = fulfilled(settled);
      const accepted = count(attempts, "accepted");
      expect(attempts).toHaveLength(PURCHASES);
      expect(accepted).toBeLessThanOrEqual(event.capacity - before);

      // Toda compra aceita entrou antes do cancelamento e foi alcançada pela
      // transição dele: cada ingresso do evento foi estornado ou cancelado na
      // transação do cancelamento. Uma compra aceita depois sobraria aqui.
      expect(await db.ticket.count({ where: { eventId: event.id } })).toBe(
        before + accepted,
      );
      expect(cancel.refunded + cancel.cancelled).toBe(before + accepted);
      expect(cancel.refunded).toBeGreaterThanOrEqual(2);
      expect(await statusCounts(event.id)).toEqual({
        PENDING: 0,
        CONFIRMED: 0,
        DECLINED: 0,
        CANCELLED: cancel.cancelled,
        REFUNDED: cancel.refunded,
      });

      // As respostas do gateway chegam todas: nada muda.
      await settleGateway(db, { eventId: event.id });
      expect(await statusCounts(event.id)).toEqual({
        PENDING: 0,
        CONFIRMED: 0,
        DECLINED: 0,
        CANCELLED: cancel.cancelled,
        REFUNDED: cancel.refunded,
      });
      expect(
        await db.simulatedGatewayCharge.count({
          where: { ticket: { eventId: event.id }, deliveredAt: null },
        }),
      ).toBe(0);

      // Depois do cancelamento nenhuma compra entra, por nenhum dos caminhos.
      expect(await buyDirect(event.id, "4000000000000001")).toBe(
        "event_not_available",
      );
      expect(await buyByApi(event.id, "4000000000000001")).toBe(
        "event_not_available",
      );
      expect(await db.ticket.count({ where: { eventId: event.id } })).toBe(
        before + accepted,
      );
      const now = await db.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(now.status).toBe("CANCELLED");
      expect(await availableSeats(db, now)).toBe(0);

      if (accepted > 0 && count(attempts, "event_not_available") > 0) {
        mixedRounds++;
      }
    }

    // O cenário só prova alguma coisa se o cancelamento cruzou com as compras:
    // na mesma rodada, houve compra que entrou antes dele e compra recusada
    // por chegar depois.
    expect(mixedRounds).toBeGreaterThan(0);
  }, 180_000);

  it(`check-ins simultâneos ao cancelamento: nenhuma entrada depois dele, e nenhum ingresso fica confirmado (${ROUNDS} vezes)`, async () => {
    const TICKETS = 6;
    const TRIES = 4;
    let admittedInAll = 0;
    let refusedByCancelInAll = 0;

    for (let round = 0; round < ROUNDS; round++) {
      const owner = await newOwner();
      const event = await createTestEvent(db, { organizerId: owner.user.id });
      const instant = instantGateway();
      const codes: string[] = [];
      for (let index = 0; index < TICKETS; index++) {
        const bought = await purchaseTicket(db, instant, {
          eventId: event.id,
          cardNumber: "4000000000000001",
          channel: index % 2 === 0 ? "WEB" : "PARTNER",
          buyerUserId: null,
          buyerEmail: "entrada@teste.example",
        });
        if (!bought.ok) {
          throw new Error(`Compra recusada: ${bought.reason}`);
        }
        codes.push(bought.ticket.code);
      }
      // Um pendente, de cartão lento, que nunca libera entrada.
      const slow = await purchaseTicket(db, slowGateway, {
        eventId: event.id,
        cardNumber: "4000000000000003",
        channel: "WEB",
        buyerUserId: null,
        buyerEmail: "entrada@teste.example",
      });
      if (!slow.ok) {
        throw new Error(`Compra recusada: ${slow.reason}`);
      }
      // Entrega só as cobranças já vencidas: as dos cartões rápidos.
      expect(await processDueCharges(db, { eventId: event.id })).toBe(TICKETS);

      // Metade dos check-ins entra pelo serviço e metade pela rota.
      const byRoute = async (code: string): Promise<string> => {
        const res = await app.request(
          `/organizador/eventos/${event.id}/check-in`,
          {
            method: "POST",
            headers: { Cookie: owner.cookie },
            body: new URLSearchParams({ code }),
          },
        );
        if (res.status !== 303) {
          throw new Error(`Resposta inesperada do check-in: ${res.status}`);
        }
        return res.headers.get("location") ?? "";
      };
      // O cancelamento parte no meio da rajada, em um ponto diferente a cada
      // rodada.
      const burst = [...codes, slow.ticket.code];
      const cancelAt = (round * 3) % (burst.length * TRIES);
      const direct: Promise<CheckinOutcome>[] = [];
      const routed: Promise<string>[] = [];
      let cancelling: Promise<CancelResult> | undefined;
      let sent = 0;
      for (let attempt = 0; attempt < TRIES; attempt++) {
        for (const code of burst) {
          if (sent++ === cancelAt) {
            cancelling = cancelEvent(db, event.id);
          }
          if (attempt % 2 === 0) {
            direct.push(checkIn(db, event.id, code));
          } else {
            routed.push(byRoute(code));
          }
        }
      }
      const [directSettled, routedSettled, cancelSettled] = await Promise.all([
        Promise.allSettled(direct),
        Promise.allSettled(routed),
        Promise.allSettled([cancelling]),
      ]);
      const [cancelResult] = fulfilled(cancelSettled);
      if (!cancelResult) {
        throw new Error("O cancelamento não terminou");
      }
      const cancel = expectCancelled(cancelResult);
      const outcomes = fulfilled(directSettled);
      const locations = fulfilled(routedSettled);

      // Todos os confirmados foram estornados e o pendente foi cancelado.
      expect(cancel).toMatchObject({ refunded: TICKETS, cancelled: 1 });
      expect(await statusCounts(event.id)).toEqual({
        PENDING: 0,
        CONFIRMED: 0,
        DECLINED: 0,
        CANCELLED: 1,
        REFUNDED: TICKETS,
      });

      // Cada resposta é uma das de R10, e cada marca corresponde a uma
      // entrada liberada: nenhum ingresso entrou duas vezes.
      const prefix = `/organizador/eventos/${event.id}?checkin=`;
      const keys = locations.map((location) => {
        expect(location.startsWith(prefix)).toBe(true);
        return location.slice(prefix.length);
      });
      const admitted = count(outcomes, "admitted") + count(keys, "liberada");
      const answered =
        admitted +
        count(outcomes, "already_used") +
        count(keys, "ja-utilizado") +
        count(outcomes, "not_confirmed") +
        count(keys, "nao-confirmado") +
        count(outcomes, "event_cancelled") +
        count(keys, "evento-cancelado");
      expect(answered).toBe((TICKETS + 1) * TRIES);
      expect(admitted).toBeLessThanOrEqual(TICKETS);
      admittedInAll += admitted;
      refusedByCancelInAll +=
        count(outcomes, "event_cancelled") + count(keys, "evento-cancelado");
      const marks = () =>
        db.ticket.count({
          where: { eventId: event.id, checkedInAt: { not: null } },
        });
      expect(await marks()).toBe(admitted);
      expect(
        (
          await db.ticket.findUniqueOrThrow({
            where: { id: slow.ticket.id },
          })
        ).checkedInAt,
      ).toBeNull();

      // Depois do cancelamento, nenhum código libera entrada nem ganha marca.
      for (const code of [...codes, slow.ticket.code]) {
        expect(await checkIn(db, event.id, code)).toBe("event_cancelled");
      }
      expect(await marks()).toBe(admitted);

      // A resposta tardia do cartão lento não muda nada, e o painel zera.
      await settleGateway(db, { eventId: event.id });
      expect(await statusCounts(event.id)).toEqual({
        PENDING: 0,
        CONFIRMED: 0,
        DECLINED: 0,
        CANCELLED: 1,
        REFUNDED: TICKETS,
      });
      const now = await db.event.findUniqueOrThrow({ where: { id: event.id } });
      expect(await getDashboard(db, now)).toEqual({
        confirmed: 0,
        pending: 0,
        checkIns: 0,
        availableSeats: 0,
        revenueCents: 0,
        refunded: TICKETS,
      });
    }

    // O cancelamento cruzou com os check-ins: houve entrada liberada antes
    // dele e check-in recusado por chegar depois.
    expect(admittedInAll).toBeGreaterThan(0);
    expect(refusedByCancelInAll).toBeGreaterThan(0);
  }, 180_000);
});
