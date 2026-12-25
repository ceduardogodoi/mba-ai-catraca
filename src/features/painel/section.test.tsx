import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { toLocalInputValue } from "../../shared/datetime.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent, type TestEventOptions } from "../../test/events.js";
import {
  createTestTicket,
  instantGateway,
  settleGateway,
} from "../../test/tickets.js";

// A seção `Painel` na página de gestão, pela aplicação inteira e contra o
// Postgres de verdade.

const db = createTestDb();
const app = createApp({ db, gateway: instantGateway() });

afterAll(async () => {
  await db.$disconnect();
});

async function account(role: "ORGANIZER" | "PARTICIPANT") {
  const { user, password } = await createUser(db, { role });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

function get(path: string, cookie?: string) {
  return app.request(path, { headers: cookie ? { Cookie: cookie } : {} });
}

function post(path: string, form: Record<string, string>, cookie: string) {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(form),
    headers: { Cookie: cookie },
  });
}

async function ownedEvent(options: Omit<TestEventOptions, "organizerId"> = {}) {
  const organizer = await account("ORGANIZER");
  const event = await createTestEvent(db, {
    organizerId: organizer.user.id,
    ...options,
  });
  return { organizer, event };
}

/** O conteúdo da seção `Painel`, do `<section>` ao `</section>`. */
function sectionOf(body: string): string {
  const match = /<section><h2>Painel<\/h2>.*?<\/section>/s.exec(body);
  if (!match) {
    throw new Error("A página não tem a seção Painel");
  }
  return match[0];
}

/** Os pares da seção, na ordem da página: [rótulo, data-metric, valor]. */
function metricsOf(body: string): [string, string, string][] {
  const pairs = sectionOf(body).matchAll(
    /<dt>([^<]*)<\/dt><dd data-metric="([^"]*)">([^<]*)<\/dd>/g,
  );
  return [...pairs].map((pair) => [
    pair[1] ?? "",
    pair[2] ?? "",
    pair[3] ?? "",
  ]);
}

async function panel(eventId: string, cookie: string) {
  const res = await get(`/organizador/eventos/${eventId}`, cookie);
  expect(res.status).toBe(200);
  return metricsOf(await res.text());
}

function metrics(
  values: [string, string, string, string, string, string],
): [string, string, string][] {
  return [
    ["Confirmados", "confirmed", values[0]],
    ["Pendentes", "pending", values[1]],
    ["Check-ins", "check-ins", values[2]],
    ["Vagas disponíveis", "available-seats", values[3]],
    ["Receita", "revenue", values[4]],
    ["Estornados", "refunded", values[5]],
  ];
}

describe("seção Painel", () => {
  it("evento sem ingresso: a seção inteira, com os seis rótulos literais, na ordem", async () => {
    const { organizer, event } = await ownedEvent({ capacity: 7 });
    const res = await get(`/organizador/eventos/${event.id}`, organizer.cookie);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(sectionOf(body)).toBe(
      "<section><h2>Painel</h2><dl>" +
        '<dt>Confirmados</dt><dd data-metric="confirmed">0</dd>' +
        '<dt>Pendentes</dt><dd data-metric="pending">0</dd>' +
        '<dt>Check-ins</dt><dd data-metric="check-ins">0</dd>' +
        '<dt>Vagas disponíveis</dt><dd data-metric="available-seats">7</dd>' +
        '<dt>Receita</dt><dd data-metric="revenue">R$ 0,00</dd>' +
        '<dt>Estornados</dt><dd data-metric="refunded">0</dd>' +
        "</dl></section>",
    );
    expect(sectionOf(body)).not.toContain("Disponível em breve.");
    expect(body.match(/data-metric=/g)).toHaveLength(6);
  });

  it("mostra os números do estado dos ingressos, com a receita em reais e espaço comum", async () => {
    const { organizer, event } = await ownedEvent({ priceCents: 99900 });
    await createTestTicket(db, {
      eventId: event.id,
      pricePaidCents: 10000,
      checkedIn: true,
    });
    await createTestTicket(db, { eventId: event.id, pricePaidCents: 10000 });
    await createTestTicket(db, {
      eventId: event.id,
      pricePaidCents: 15000,
      channel: "PARTNER",
    });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, {
      eventId: event.id,
      status: "REFUNDED",
      checkedIn: true,
    });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    await createTestTicket(db, { eventId: event.id, status: "DECLINED" });
    await createTestTicket(db, { eventId: event.id, status: "CANCELLED" });

    const res = await get(`/organizador/eventos/${event.id}`, organizer.cookie);
    const body = await res.text();
    expect(metricsOf(body)).toEqual(
      metrics(["3", "1", "1", "6", "R$ 350,00", "2"]),
    );
    // Texto literal, com U+0020 entre `R$` e o valor.
    expect(body).toContain('<dd data-metric="revenue">R$ 350,00</dd>');
    expect(sectionOf(body)).not.toContain("\u00a0");
    expect(sectionOf(body)).not.toContain("&nbsp;");
  });

  it("receita com milhar: R$ 1.234,56", async () => {
    const { organizer, event } = await ownedEvent();
    await createTestTicket(db, { eventId: event.id, pricePaidCents: 123456 });
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["1", "0", "0", "9", "R$ 1.234,56", "0"]),
    );
  });

  it.each([
    ["DRAFT", "4"],
    ["PUBLISHED", "4"],
    ["CANCELLED", "0"],
  ] as const)(
    "aparece em evento %s, com Vagas disponíveis %s",
    async (status, seats) => {
      const { organizer, event } = await ownedEvent({ status, capacity: 4 });
      expect(await panel(event.id, organizer.cookie)).toEqual(
        metrics(["0", "0", "0", seats, "R$ 0,00", "0"]),
      );
    },
  );

  it("evento cancelado com ingressos: vagas zero e os demais números inalterados", async () => {
    const { organizer, event } = await ownedEvent({ capacity: 5 });
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    await createTestTicket(db, { eventId: event.id, status: "PENDING" });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["1", "1", "1", "3", "R$ 50,00", "1"]),
    );

    await db.event.update({
      where: { id: event.id },
      data: { status: "CANCELLED" },
    });
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["1", "1", "1", "0", "R$ 50,00", "1"]),
    );
  });

  it("cada evento tem o próprio painel, e aumentar a lotação aumenta as vagas na mesma quantidade (X-09)", async () => {
    const organizer = await account("ORGANIZER");
    const one = await createTestEvent(db, {
      organizerId: organizer.user.id,
      capacity: 5,
      priceCents: 10000,
    });
    const two = await createTestEvent(db, {
      organizerId: organizer.user.id,
      capacity: 8,
      priceCents: 5000,
    });
    await createTestTicket(db, { eventId: one.id });
    await createTestTicket(db, { eventId: one.id });
    await createTestTicket(db, { eventId: two.id });

    expect(await panel(one.id, organizer.cookie)).toEqual(
      metrics(["2", "0", "0", "3", "R$ 200,00", "0"]),
    );
    expect(await panel(two.id, organizer.cookie)).toEqual(
      metrics(["1", "0", "0", "7", "R$ 50,00", "0"]),
    );

    const edit = await post(
      `/organizador/eventos/${one.id}`,
      {
        name: one.name,
        startsAt: toLocalInputValue(one.startsAt),
        venue: one.venue,
        capacity: "9",
        price: "100,00",
      },
      organizer.cookie,
    );
    expect(edit.status).toBe(303);
    expect(await panel(one.id, organizer.cookie)).toEqual(
      metrics(["2", "0", "0", "7", "R$ 200,00", "0"]),
    );
    expect(await panel(two.id, organizer.cookie)).toEqual(
      metrics(["1", "0", "0", "7", "R$ 50,00", "0"]),
    );
  });

  it("acompanha compras reais e o preço de cada compra (X-10)", async () => {
    const { organizer, event } = await ownedEvent({
      capacity: 5,
      priceCents: 10000,
    });
    const buyer = await account("PARTICIPANT");
    const buy = async (cardNumber: string) => {
      const res = await post(
        `/eventos/${event.id}/comprar`,
        { cardNumber },
        buyer.cookie,
      );
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).not.toContain("compra=");
    };

    await buy("4000000000000001");
    await buy("4000000000000002");
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["0", "2", "0", "3", "R$ 0,00", "0"]),
    );

    await settleGateway(db, { eventId: event.id });
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["1", "0", "0", "4", "R$ 100,00", "0"]),
    );

    const edit = await post(
      `/organizador/eventos/${event.id}`,
      {
        name: event.name,
        startsAt: toLocalInputValue(event.startsAt),
        venue: event.venue,
        capacity: "5",
        price: "150,00",
      },
      organizer.cookie,
    );
    expect(edit.status).toBe(303);
    await buy("4000000000000001");
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["1", "1", "0", "3", "R$ 100,00", "0"]),
    );

    await settleGateway(db, { eventId: event.id });
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["2", "0", "0", "3", "R$ 250,00", "0"]),
    );
  });

  it("a edição recusada mostra a página de gestão com o painel", async () => {
    const { organizer, event } = await ownedEvent({ capacity: 3 });
    await createTestTicket(db, { eventId: event.id });
    await createTestTicket(db, { eventId: event.id });
    const res = await post(
      `/organizador/eventos/${event.id}`,
      {
        name: event.name,
        startsAt: toLocalInputValue(event.startsAt),
        venue: event.venue,
        capacity: "1",
        price: "50,00",
      },
      organizer.cookie,
    );
    expect(res.status).not.toBe(303);
    expect(metricsOf(await res.text())).toEqual(
      metrics(["2", "0", "0", "1", "R$ 100,00", "0"]),
    );
  });
});

describe("painel só para o dono (R13)", () => {
  // Valores que só aparecem na página se o painel ou os dados do evento
  // vazarem: preço R$ 123,45 e receita R$ 246,90.
  async function eventWithSales() {
    const { organizer, event } = await ownedEvent({ priceCents: 12345 });
    await createTestTicket(db, { eventId: event.id, checkedIn: true });
    await createTestTicket(db, { eventId: event.id });
    await createTestTicket(db, { eventId: event.id, status: "REFUNDED" });
    return { organizer, event };
  }

  function expectNoPanel(body: string, eventName: string) {
    expect(body).not.toContain("data-metric");
    expect(body).not.toContain("Confirmados");
    expect(body).not.toContain("Estornados");
    expect(body).not.toContain("Receita");
    expect(body).not.toContain("123,45");
    expect(body).not.toContain("246,90");
    expect(body).not.toContain(eventName);
  }

  it("o dono vê o painel", async () => {
    const { organizer, event } = await eventWithSales();
    expect(await panel(event.id, organizer.cookie)).toEqual(
      metrics(["2", "0", "1", "8", "R$ 246,90", "1"]),
    );
  });

  it("outro organizador: 404 igual a evento inexistente, sem nenhum número", async () => {
    const { event } = await eventWithSales();
    const intruder = await account("ORGANIZER");
    const res = await get(`/organizador/eventos/${event.id}`, intruder.cookie);
    const body = await res.text();
    expect(res.status).toBe(404);
    expectNoPanel(body, event.name);

    const missing = await get(
      "/organizador/eventos/evt_aaaaaaaaaaaa",
      intruder.cookie,
    );
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe(body);
  });

  it("participante: 403, sem nenhum número", async () => {
    const { event } = await eventWithSales();
    const participant = await account("PARTICIPANT");
    const res = await get(
      `/organizador/eventos/${event.id}`,
      participant.cookie,
    );
    expect(res.status).toBe(403);
    expectNoPanel(await res.text(), event.name);
  });

  it("visitante: 302 para /entrar, sem nenhum número", async () => {
    const { event } = await eventWithSales();
    const res = await get(`/organizador/eventos/${event.id}`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toMatch(/^\/entrar/);
    expectNoPanel(await res.text(), event.name);
  });

  it("a página pública do evento não mostra o painel", async () => {
    const { event } = await eventWithSales();
    const res = await get(`/eventos/${event.id}`);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(body).not.toContain("data-metric");
    expect(body).not.toContain("Confirmados");
    expect(body).not.toContain("246,90");
  });
});
