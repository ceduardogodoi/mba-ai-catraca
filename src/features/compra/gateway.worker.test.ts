import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import { createTestTicket, instantGateway } from "../../test/tickets.js";
import {
  createSimulatedGateway,
  type PaymentGateway,
  startGatewayWorker,
} from "./gateway.js";

// Ingressos cuja entrega falha de propósito. O resto do módulo é o de verdade.
const failing = vi.hoisted(() => new Set<string>());
vi.mock(import("./transitions.js"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    applyGatewayResponse: async (tx, ticketId, outcome) => {
      if (failing.has(ticketId)) {
        throw new Error("falha de propósito");
      }
      return original.applyGatewayResponse(tx, ticketId, outcome);
    },
  };
});

const db = createTestDb();
const stops: (() => Promise<void>)[] = [];

// Cada teste restringe o worker ao próprio evento: o banco é dividido com os
// outros testes, que esperam os próprios ingressos pendentes.
function startWorker(eventId: string, intervalMs = 20) {
  const stop = startGatewayWorker(db, { intervalMs, eventId });
  stops.push(stop);
  return stop;
}

afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  failing.clear();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db.$disconnect();
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function newEvent() {
  const { user } = await createUser(db, { role: "ORGANIZER" });
  return createTestEvent(db, { organizerId: user.id });
}

async function charged(
  eventId: string,
  gateway: PaymentGateway,
  cardNumber: string,
) {
  const ticket = await createTestTicket(db, { eventId, status: "PENDING" });
  await db.$transaction((tx) =>
    gateway.charge(tx, { ticketId: ticket.id, cardNumber }),
  );
  return ticket;
}

async function statusOf(ticketId: string) {
  const ticket = await db.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    include: { gatewayCharge: true },
  });
  return {
    status: ticket.status,
    delivered: ticket.gatewayCharge?.deliveredAt != null,
  };
}

async function waitForStatus(ticketId: string, status: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await statusOf(ticketId)).status === status) {
      return;
    }
    await sleep(20);
  }
  throw new Error(`O ingresso ${ticketId} não chegou a ${status}`);
}

describe("startGatewayWorker", () => {
  it("entrega as respostas vencidas sem ninguém chamar", async () => {
    const event = await newEvent();
    startWorker(event.id);
    const approved = await charged(
      event.id,
      instantGateway(),
      "4000000000000001",
    );
    const declined = await charged(
      event.id,
      instantGateway(),
      "4000000000000002",
    );

    await waitForStatus(approved.id, "CONFIRMED");
    await waitForStatus(declined.id, "DECLINED");
    expect((await statusOf(approved.id)).delivered).toBe(true);
  });

  it("espera o vencimento da cobrança", async () => {
    const event = await newEvent();
    startWorker(event.id);
    // 31 a 38 s com escala 0,02: entre 620 e 760 ms.
    const gateway = createSimulatedGateway({ delayScale: 0.02 });
    const started = Date.now();
    const ticket = await charged(event.id, gateway, "4000000000000003");

    await sleep(300);
    expect(await statusOf(ticket.id)).toEqual({
      status: "PENDING",
      delivered: false,
    });
    await waitForStatus(ticket.id, "CONFIRMED");
    expect(Date.now() - started).toBeGreaterThanOrEqual(620);
  });

  it("depois de parado não entrega mais; recriado, entrega o que ficou pendente", async () => {
    const event = await newEvent();
    const stop = startWorker(event.id);
    // Entre 620 e 760 ms: vence com o worker parado.
    const gateway = createSimulatedGateway({ delayScale: 0.02 });
    const slow = await charged(event.id, gateway, "4000000000000003");
    await stop();

    // A aplicação "caiu": mais uma compra entra na fila e as duas vencem.
    const fast = await charged(event.id, instantGateway(), "4000000000000002");
    await sleep(900);
    expect(await statusOf(slow.id)).toEqual({
      status: "PENDING",
      delivered: false,
    });
    expect(await statusOf(fast.id)).toEqual({
      status: "PENDING",
      delivered: false,
    });

    // A aplicação "voltou": um worker novo, sem memória do anterior.
    startWorker(event.id);
    await waitForStatus(slow.id, "CONFIRMED");
    await waitForStatus(fast.id, "DECLINED");
  });

  it("erro em uma cobrança não impede as outras, e ela é tentada de novo", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const event = await newEvent();
    const broken = await charged(
      event.id,
      instantGateway(),
      "4000000000000001",
    );
    const fine = await charged(event.id, instantGateway(), "4000000000000001");
    failing.add(broken.id);

    startWorker(event.id);
    await waitForStatus(fine.id, "CONFIRMED");
    // Alguns ciclos depois, a que falha continua pendente, e o erro foi ao log.
    await sleep(100);
    expect(await statusOf(broken.id)).toEqual({
      status: "PENDING",
      delivered: false,
    });
    expect(log).toHaveBeenCalled();
    expect(String(log.mock.calls[0]?.[0])).toContain("Falha ao entregar");

    // Uma cobrança nova passa, mesmo com a anterior ainda falhando.
    const later = await charged(event.id, instantGateway(), "4000000000000002");
    await waitForStatus(later.id, "DECLINED");

    // Quando a causa some, o próximo ciclo entrega.
    failing.delete(broken.id);
    await waitForStatus(broken.id, "CONFIRMED");
    expect((await statusOf(broken.id)).delivered).toBe(true);
  });

  it("parar espera o ciclo em andamento e pode ser chamado de novo", async () => {
    const event = await newEvent();
    const stop = startWorker(event.id, 5);
    for (let i = 0; i < 5; i++) {
      await charged(event.id, instantGateway(), "4000000000000001");
    }
    await sleep(10);
    await stop();
    // Depois de parado, nenhuma entrega está pela metade nem acontece mais.
    const snapshot = await db.ticket.findMany({
      where: { eventId: event.id },
      include: { gatewayCharge: true },
      orderBy: { id: "asc" },
    });
    for (const ticket of snapshot) {
      const delivered = ticket.gatewayCharge?.deliveredAt != null;
      expect(ticket.status === "CONFIRMED").toBe(delivered);
    }
    await sleep(60);
    const later = await db.ticket.findMany({
      where: { eventId: event.id },
      include: { gatewayCharge: true },
      orderBy: { id: "asc" },
    });
    expect(later).toEqual(snapshot);
    await stop();
  });

  it("um ciclo não começa antes de o anterior terminar", async () => {
    const original = db.simulatedGatewayCharge.findMany;
    let running = 0;
    let overlapped = false;
    let cycles = 0;
    const event = await newEvent();
    const slowDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== "simulatedGatewayCharge") {
          return Reflect.get(target, property, receiver);
        }
        return new Proxy(target.simulatedGatewayCharge, {
          get(model, name, modelReceiver) {
            if (name !== "findMany") {
              return Reflect.get(model, name, modelReceiver);
            }
            return async (...args: Parameters<typeof original>) => {
              running++;
              cycles++;
              overlapped ||= running > 1;
              // Mais lento que o intervalo do worker.
              await sleep(40);
              try {
                return await original.apply(model, args);
              } finally {
                running--;
              }
            };
          },
        });
      },
    });
    const stop = startGatewayWorker(slowDb, {
      intervalMs: 5,
      eventId: event.id,
    });
    stops.push(stop);
    await sleep(300);
    await stop();
    expect(cycles).toBeGreaterThan(1);
    expect(overlapped).toBe(false);
  });
});
