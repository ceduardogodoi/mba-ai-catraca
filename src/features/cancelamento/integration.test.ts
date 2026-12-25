import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { newId } from "../../shared/ids.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { instantGateway, settleGateway } from "../../test/tickets.js";
import { checkIn } from "../checkin/checkin.js";
import {
  createSimulatedGateway,
  startGatewayWorker,
} from "../compra/gateway.js";
import { purchaseTicket } from "../compra/purchase.js";
import { availableSeats } from "../compra/seats.js";
import { getDashboard } from "../painel/dashboard.js";
import { DEFAULT_PARTNER_API_KEY } from "../parceiros/auth.js";

// Critérios cross-feature X-11 a X-15: o cancelamento de verdade, visto pelas
// outras features de verdade. Nenhum teste deste arquivo monta evento,
// ingresso ou status direto no banco: o evento nasce e é publicado pela
// interface, os ingressos vêm de compras (vitrine, API e `purchaseTicket`), a
// resposta do gateway chega por `settleGateway`, o check-in é o da página de
// gestão e o evento é cancelado pela ação. O banco só é lido, para conferir.
// A única conta criada por fora é a do organizador, que não tem cadastro.

const db = createTestDb();
// Com o gateway de atraso zero, a resposta de toda cobrança já é devida, mas
// só é entregue quando o teste chama `settleGateway`: até lá o ingresso está
// pendente, como o de um cartão lento.
const gateway = instantGateway();
const app = createApp({ db, gateway });

afterAll(async () => {
  await db.$disconnect();
});

const APPROVED = "4000000000000001";
const DECLINED = "4000000000000002";
const SLOW_APPROVED = "4000000000000003";

type Init = RequestInit & { cookie?: string };

function request(path: string, { cookie, ...init }: Init = {}) {
  return app.request(path, {
    ...init,
    headers: { ...init.headers, ...(cookie ? { Cookie: cookie } : {}) },
  });
}

function form(fields: Record<string, string>, cookie?: string): Init {
  return { method: "POST", body: new URLSearchParams(fields), cookie };
}

async function organizer() {
  const { user, password } = await createUser(db, { role: "ORGANIZER" });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

// Participante criado pelo cadastro do produto.
async function participant() {
  const email = `${newId("part")}@teste.example`;
  const res = await request(
    "/cadastro",
    form({ name: "Participante Teste", email, password: "senha-de-teste" }),
  );
  expect(res.status).toBe(303);
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  expect(cookie).toContain("=");
  return { email, cookie };
}

function eventFields(name: string, capacity: number, price: string) {
  return {
    name,
    startsAt: "2099-12-05T21:00",
    venue: "Bar do Porão",
    capacity: String(capacity),
    price,
  };
}

// Evento criado e publicado pela interface do organizador.
async function publishedEvent(cookie: string, capacity = 5, price = "100,00") {
  const name = `Show ${newId("nome")}`;
  const created = await request(
    "/organizador/eventos",
    form(eventFields(name, capacity, price), cookie),
  );
  expect(created.status).toBe(303);
  const id = (created.headers.get("location") ?? "").split("/").pop() ?? "";
  const published = await request(
    `/organizador/eventos/${id}/publicar`,
    form({}, cookie),
  );
  expect(published.status).toBe(303);
  return { id, name, capacity };
}

function management(eventId: string, cookie: string, search = "") {
  return request(`/organizador/eventos/${eventId}${search}`, { cookie });
}

// A ação da página de gestão, com a confirmação marcada.
async function cancel(eventId: string, cookie: string) {
  const res = await request(
    `/organizador/eventos/${eventId}/cancelar`,
    form({ confirm: "sim" }, cookie),
  );
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(
    `/organizador/eventos/${eventId}?cancelamento=cancelado`,
  );
}

function buyOnShowcase(eventId: string, cookie: string, cardNumber: string) {
  return request(`/eventos/${eventId}/comprar`, form({ cardNumber }, cookie));
}

const API_HEADERS = {
  "X-Api-Key": DEFAULT_PARTNER_API_KEY,
  "Content-Type": "application/json",
};

function buyOnApi(eventId: string, cardNumber: string) {
  return request(`/api/partner/events/${eventId}/purchases`, {
    method: "POST",
    headers: API_HEADERS,
    body: JSON.stringify({ buyerEmail: "parceiro@example.com", cardNumber }),
  });
}

type ApiPurchase = { ticketId: string; code: string; status: string };
type ApiTicket = ApiPurchase & { eventId: string; checkedIn: boolean };

async function boughtOnApi(eventId: string, cardNumber: string) {
  const res = await buyOnApi(eventId, cardNumber);
  expect(res.status).toBe(202);
  return (await res.json()) as ApiPurchase;
}

async function apiTicket(ticketId: string) {
  const res = await request(`/api/partner/tickets/${ticketId}`, {
    headers: API_HEADERS,
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ApiTicket;
}

async function apiEvents() {
  const res = await request("/api/partner/events", { headers: API_HEADERS });
  expect(res.status).toBe(200);
  return (await res.json()) as { id: string; availableSeats: number }[];
}

// Check-in pela página de gestão: envia o código, segue o redirecionamento e
// devolve a mensagem exibida.
async function checkInOnPage(eventId: string, cookie: string, code: string) {
  const res = await request(
    `/organizador/eventos/${eventId}/check-in`,
    form({ code }, cookie),
  );
  expect(res.status).toBe(303);
  const page = await request(res.headers.get("location") ?? "", { cookie });
  expect(page.status).toBe(200);
  const messages = [
    ...(await page.text()).matchAll(/<p role="status">([^<]*)<\/p>/g),
  ].map((match) => match[1]);
  expect(messages).toHaveLength(1);
  return messages[0];
}

// Os seis números do painel, como a página de gestão os mostra.
async function dashboardOnPage(eventId: string, cookie: string) {
  const page = await management(eventId, cookie);
  expect(page.status).toBe(200);
  const metrics: Record<string, string> = {};
  for (const match of (await page.text()).matchAll(
    /<dt>([^<]*)<\/dt><dd data-metric="[^"]*">([^<]*)<\/dd>/g,
  )) {
    metrics[match[1] ?? ""] = match[2] ?? "";
  }
  return metrics;
}

// "Meus ingressos" da conta: o status exibido de cada código.
async function myTickets(cookie: string) {
  const page = await request("/meus-ingressos", { cookie });
  expect(page.status).toBe(200);
  const labels: Record<string, string> = {};
  for (const match of (await page.text()).matchAll(
    /<td>([^<]*)<\/td><td><code>([^<]*)<\/code><\/td>/g,
  )) {
    labels[match[2] ?? ""] = match[1] ?? "";
  }
  return labels;
}

// Só leitura, para conferir: código e status dos ingressos do evento, na
// ordem da compra.
async function ticketsOf(eventId: string) {
  const tickets = await db.ticket.findMany({
    where: { eventId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return tickets.map((ticket) => ({
    code: ticket.code,
    status: ticket.status,
    checkedIn: ticket.checkedInAt !== null,
  }));
}

function currentEvent(eventId: string) {
  return db.event.findUniqueOrThrow({ where: { id: eventId } });
}

describe("X-11: eventos (F02) depois do cancelamento pela ação", () => {
  it("o evento sai da vitrine, a página pública some, e edição e publicação são rejeitadas", async () => {
    const owner = await organizer();
    const event = await publishedEvent(owner.cookie);

    // Antes: à venda.
    expect(await (await request("/")).text()).toContain(event.name);
    expect((await request(`/eventos/${event.id}`)).status).toBe(200);
    const before = await (await management(event.id, owner.cookie)).text();
    expect(before).toContain("<dd>Publicado</dd>");
    expect(before).toContain('<button type="submit">Cancelar evento</button>');

    await cancel(event.id, owner.cookie);

    expect(await (await request("/")).text()).not.toContain(event.name);
    const publicPage = await request(`/eventos/${event.id}`);
    expect(publicPage.status).toBe(404);
    expect(await publicPage.text()).not.toContain(event.name);
    expect((await request(`/eventos/${event.id}/comprar`)).status).toBe(404);

    const edit = await request(
      `/organizador/eventos/${event.id}`,
      form(eventFields("Outro nome", 9, "1,00"), owner.cookie),
    );
    expect(edit.status).toBe(409);
    expect(await edit.text()).toContain(
      "Evento cancelado não pode ser editado",
    );
    const publish = await request(
      `/organizador/eventos/${event.id}/publicar`,
      form({}, owner.cookie),
    );
    expect(publish.status).toBe(409);
    expect(await publish.text()).toContain(
      "Evento cancelado não pode ser publicado",
    );
    // Cancelar de novo é aceito e não desfaz nada.
    await cancel(event.id, owner.cookie);

    expect(await currentEvent(event.id)).toMatchObject({
      status: "CANCELLED",
      name: event.name,
      capacity: event.capacity,
      priceCents: 10000,
    });
    expect(await (await request("/")).text()).not.toContain(event.name);

    // A página de gestão continua com o dono, sem nenhuma das três ações.
    const page = await management(event.id, owner.cookie);
    const body = await page.text();
    expect(page.status).toBe(200);
    expect(body).toContain(`<h1>${event.name}</h1>`);
    expect(body).toContain("<dd>Cancelado</dd>");
    expect(body).toContain("Este evento foi cancelado.");
    for (const label of [">Salvar<", ">Publicar<", ">Cancelar evento<"]) {
      expect(body).not.toContain(label);
    }
    const list = await (await request("/organizador", owner)).text();
    expect(list).toContain(event.name);
    expect(list).toContain("<td>Cancelado</td>");
  });

  it("outro organizador não cancela: a vitrine e a gestão do dono ficam como estavam", async () => {
    const owner = await organizer();
    const intruder = await organizer();
    const event = await publishedEvent(owner.cookie);

    const res = await request(
      `/organizador/eventos/${event.id}/cancelar`,
      form({ confirm: "sim" }, intruder.cookie),
    );

    expect(res.status).toBe(404);
    expect(await (await request("/")).text()).toContain(event.name);
    expect((await currentEvent(event.id)).status).toBe("PUBLISHED");
    expect((await management(event.id, intruder.cookie)).status).toBe(404);
  });
});

describe("X-12: compra e vagas (F03) depois do cancelamento", () => {
  it("a vitrine não vende mais, as vagas são zero e Meus ingressos mostra estornado e cancelado", async () => {
    const owner = await organizer();
    const buyer = await participant();
    const stranger = await participant();
    const event = await publishedEvent(owner.cookie);

    const first = await buyOnShowcase(event.id, buyer.cookie, APPROVED);
    expect(first.status).toBe(303);
    expect(first.headers.get("location")).toBe("/meus-ingressos");
    await buyOnShowcase(event.id, buyer.cookie, DECLINED);
    expect(await settleGateway(db, { eventId: event.id })).toBe(2);
    // A cobrança do cartão lento ainda não foi respondida.
    await buyOnShowcase(event.id, buyer.cookie, SLOW_APPROVED);
    const [confirmed, declined, pending] = await ticketsOf(event.id);
    if (!confirmed || !declined || !pending) {
      throw new Error("Faltou ingresso");
    }
    expect([confirmed.status, declined.status, pending.status]).toEqual([
      "CONFIRMED",
      "DECLINED",
      "PENDING",
    ]);
    expect(await myTickets(buyer.cookie)).toEqual({
      [confirmed.code]: "confirmado",
      [declined.code]: "recusado",
      [pending.code]: "pendente",
    });
    expect(
      await (await request(`/eventos/${event.id}`, buyer)).text(),
    ).toContain("Vagas disponíveis: 3");

    await cancel(event.id, owner.cookie);

    // Estado final já na resposta do cancelamento.
    expect((await ticketsOf(event.id)).map((ticket) => ticket.status)).toEqual([
      "REFUNDED",
      "DECLINED",
      "CANCELLED",
    ]);
    // A compra pela vitrine fica indisponível, e pelo serviço também.
    const late = await buyOnShowcase(event.id, buyer.cookie, APPROVED);
    expect(late.status).toBe(404);
    expect((await request(`/eventos/${event.id}`, buyer)).status).toBe(404);
    expect(
      await purchaseTicket(db, gateway, {
        eventId: event.id,
        cardNumber: APPROVED,
        channel: "WEB",
        buyerUserId: null,
        buyerEmail: buyer.email,
      }),
    ).toEqual({ ok: false, reason: "event_not_available" });
    expect(await ticketsOf(event.id)).toHaveLength(3);
    // Vagas disponíveis zero, mesmo com a lotação livre.
    expect(await availableSeats(db, await currentEvent(event.id))).toBe(0);
    expect(
      (await dashboardOnPage(event.id, owner.cookie))["Vagas disponíveis"],
    ).toBe("0");

    const expected = {
      [confirmed.code]: "estornado",
      [declined.code]: "recusado",
      [pending.code]: "cancelado",
    };
    expect(await myTickets(buyer.cookie)).toEqual(expected);
    expect(await myTickets(stranger.cookie)).toEqual({});

    // A resposta do gateway do cartão lento chega: nada muda.
    expect(await settleGateway(db, { eventId: event.id })).toBe(1);
    expect(await myTickets(buyer.cookie)).toEqual(expected);
    expect((await ticketsOf(event.id)).map((ticket) => ticket.status)).toEqual([
      "REFUNDED",
      "DECLINED",
      "CANCELLED",
    ]);
  });

  it("evento lotado e cancelado responde como cancelado, não como esgotado", async () => {
    const owner = await organizer();
    const buyer = await participant();
    const event = await publishedEvent(owner.cookie, 1);
    await buyOnShowcase(event.id, buyer.cookie, APPROVED);
    const soldOut = await buyOnShowcase(event.id, buyer.cookie, APPROVED);
    expect(soldOut.headers.get("location")).toBe(
      `/eventos/${event.id}?compra=esgotado`,
    );

    await cancel(event.id, owner.cookie);

    expect((await buyOnShowcase(event.id, buyer.cookie, APPROVED)).status).toBe(
      404,
    );
    const api = await buyOnApi(event.id, APPROVED);
    expect(api.status).toBe(404);
    expect(await api.json()).toEqual({ error: "event_not_available" });
    expect((await ticketsOf(event.id)).map((ticket) => ticket.status)).toEqual([
      "CANCELLED",
    ]);
  });
});

describe("X-13: API de parceiros (F04) depois do cancelamento", () => {
  it("o evento sai da listagem, a compra responde 404 e a consulta mostra refunded e cancelled", async () => {
    const owner = await organizer();
    const buyer = await participant();
    const event = await publishedEvent(owner.cookie, 5, "50,00");

    const t6 = await boughtOnApi(event.id, APPROVED);
    await buyOnShowcase(event.id, buyer.cookie, APPROVED);
    expect(await settleGateway(db, { eventId: event.id })).toBe(2);
    const t5 = await boughtOnApi(event.id, SLOW_APPROVED);
    expect(t5.status).toBe("pending");
    expect((await apiTicket(t6.ticketId)).status).toBe("confirmed");
    expect((await apiTicket(t5.ticketId)).status).toBe("pending");
    expect(
      (await apiEvents()).find((listed) => listed.id === event.id),
    ).toMatchObject({ availableSeats: 2 });

    await cancel(event.id, owner.cookie);

    expect((await apiEvents()).map((listed) => listed.id)).not.toContain(
      event.id,
    );
    const refused = await buyOnApi(event.id, APPROVED);
    expect(refused.status).toBe(404);
    expect(await refused.json()).toEqual({ error: "event_not_available" });
    expect(await apiTicket(t6.ticketId)).toEqual({
      ticketId: t6.ticketId,
      code: t6.code,
      eventId: event.id,
      status: "refunded",
      checkedIn: false,
    });
    expect((await apiTicket(t5.ticketId)).status).toBe("cancelled");
    // O ingresso da vitrine também aparece estornado na consulta da API.
    const [, web] = await db.ticket.findMany({
      where: { eventId: event.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect((await apiTicket(web?.id ?? "")).status).toBe("refunded");

    // A resposta do gateway da compra lenta chega depois: continua cancelled.
    expect(await settleGateway(db, { eventId: event.id })).toBe(1);
    expect((await apiTicket(t5.ticketId)).status).toBe("cancelled");
    expect((await apiTicket(t6.ticketId)).status).toBe("refunded");
    expect(await ticketsOf(event.id)).toHaveLength(3);
  });

  it("com o worker do gateway rodando, a aprovação que chega depois do cancelamento não confirma o ingresso", async () => {
    const owner = await organizer();
    const event = await publishedEvent(owner.cookie);
    // A tabela do brief em escala de 1 para 50: o cartão rápido responde em
    // 40 a 80 ms, e o lento em 620 a 760 ms.
    const scaled = createSimulatedGateway({ delayScale: 0.02 });
    const scaledApp = createApp({ db, gateway: scaled });
    const buy = async (cardNumber: string) => {
      const res = await scaledApp.request(
        `/api/partner/events/${event.id}/purchases`,
        {
          method: "POST",
          headers: API_HEADERS,
          body: JSON.stringify({ buyerEmail: "p@example.com", cardNumber }),
        },
      );
      expect(res.status).toBe(202);
      return (await res.json()) as ApiPurchase;
    };
    const stop = startGatewayWorker(db, { eventId: event.id, intervalMs: 10 });
    try {
      const slow = await buy(SLOW_APPROVED);
      const fast = await buy(APPROVED);
      await expect
        .poll(async () => (await apiTicket(fast.ticketId)).status, {
          timeout: 450,
          interval: 10,
        })
        .toBe("confirmed");

      await cancel(event.id, owner.cookie);
      expect((await apiTicket(fast.ticketId)).status).toBe("refunded");
      expect((await apiTicket(slow.ticketId)).status).toBe("cancelled");

      // O worker entrega a aprovação tardia, e ela não muda nada.
      await expect
        .poll(
          () =>
            db.simulatedGatewayCharge.count({
              where: { ticket: { eventId: event.id }, deliveredAt: null },
            }),
          { timeout: 3000, interval: 20 },
        )
        .toBe(0);
      await sleep(50);
      expect((await apiTicket(slow.ticketId)).status).toBe("cancelled");
      expect((await apiTicket(fast.ticketId)).status).toBe("refunded");
    } finally {
      await stop();
    }
  });
});

describe("X-14: check-in (F05) depois do cancelamento", () => {
  it("ingresso confirmado, já usado e pendente resultam em Evento cancelado; código de outro evento continua inválido", async () => {
    const owner = await organizer();
    const event = await publishedEvent(owner.cookie);
    const other = await publishedEvent(owner.cookie);
    const c1 = await boughtOnApi(event.id, APPROVED);
    const c2 = await boughtOnApi(event.id, APPROVED);
    const cf = await boughtOnApi(other.id, APPROVED);
    expect(await settleGateway(db, { eventId: event.id })).toBe(2);
    expect(await settleGateway(db, { eventId: other.id })).toBe(1);
    const c3 = await boughtOnApi(event.id, SLOW_APPROVED);

    expect(await checkInOnPage(event.id, owner.cookie, c1.code)).toBe(
      "Entrada liberada",
    );
    expect(await checkInOnPage(event.id, owner.cookie, c1.code)).toBe(
      "Ingresso já utilizado",
    );
    expect(await checkInOnPage(event.id, owner.cookie, c3.code)).toBe(
      "Ingresso não confirmado",
    );

    await cancel(event.id, owner.cookie);

    // O campo de check-in continua na página, e vale a lista de R10.
    const page = await (await management(event.id, owner.cookie)).text();
    expect(page).toContain('<button type="submit">Fazer check-in</button>');
    for (const code of [c1.code, c2.code, c3.code]) {
      expect(await checkInOnPage(event.id, owner.cookie, code)).toBe(
        "Evento cancelado",
      );
      expect(await checkIn(db, event.id, code.toLowerCase())).toBe(
        "event_cancelled",
      );
    }
    for (const code of [cf.code, "ZZZZZZZZ"]) {
      expect(await checkInOnPage(event.id, owner.cookie, code)).toBe(
        "Ingresso inválido para este evento",
      );
    }

    // Nenhuma marca nova depois do cancelamento, e a antiga não é apagada.
    expect(await ticketsOf(event.id)).toEqual([
      { code: c1.code, status: "REFUNDED", checkedIn: true },
      { code: c2.code, status: "REFUNDED", checkedIn: false },
      { code: c3.code, status: "CANCELLED", checkedIn: false },
    ]);
    expect(await apiTicket(c1.ticketId)).toMatchObject({
      status: "refunded",
      checkedIn: true,
    });
    expect(await apiTicket(c2.ticketId)).toMatchObject({
      status: "refunded",
      checkedIn: false,
    });

    // A resposta tardia do gateway não devolve o ingresso ao check-in.
    await settleGateway(db, { eventId: event.id });
    expect(await checkInOnPage(event.id, owner.cookie, c3.code)).toBe(
      "Evento cancelado",
    );
    // O outro evento do mesmo organizador segue normal.
    expect(await checkInOnPage(other.id, owner.cookie, cf.code)).toBe(
      "Entrada liberada",
    );
    expect(await checkInOnPage(other.id, owner.cookie, c1.code)).toBe(
      "Ingresso inválido para este evento",
    );
  });
});

describe("X-15: painel (F06) antes e depois do cancelamento", () => {
  it("confirmados, pendentes, check-ins e receita zeram, vagas vão a zero e estornados são os confirmados de antes", async () => {
    const owner = await organizer();
    const buyer = await participant();
    const event = await publishedEvent(owner.cookie);
    const first = await boughtOnApi(event.id, APPROVED);
    await buyOnShowcase(event.id, buyer.cookie, APPROVED);
    await boughtOnApi(event.id, DECLINED);
    expect(await settleGateway(db, { eventId: event.id })).toBe(3);
    await boughtOnApi(event.id, SLOW_APPROVED);
    expect(await checkInOnPage(event.id, owner.cookie, first.code)).toBe(
      "Entrada liberada",
    );

    expect(await dashboardOnPage(event.id, owner.cookie)).toEqual({
      Confirmados: "2",
      Pendentes: "1",
      "Check-ins": "1",
      "Vagas disponíveis": "2",
      Receita: "R$ 200,00",
      Estornados: "0",
    });
    expect(await getDashboard(db, await currentEvent(event.id))).toEqual({
      confirmed: 2,
      pending: 1,
      checkIns: 1,
      availableSeats: 2,
      revenueCents: 20000,
      refunded: 0,
    });

    await cancel(event.id, owner.cookie);

    const after = {
      Confirmados: "0",
      Pendentes: "0",
      "Check-ins": "0",
      "Vagas disponíveis": "0",
      Receita: "R$ 0,00",
      Estornados: "2",
    };
    const afterNumbers = {
      confirmed: 0,
      pending: 0,
      checkIns: 0,
      availableSeats: 0,
      revenueCents: 0,
      refunded: 2,
    };
    expect(await dashboardOnPage(event.id, owner.cookie)).toEqual(after);
    expect(await getDashboard(db, await currentEvent(event.id))).toEqual(
      afterNumbers,
    );

    // A resposta tardia do gateway chega: o painel não muda.
    expect(await settleGateway(db, { eventId: event.id })).toBe(1);
    expect(await dashboardOnPage(event.id, owner.cookie)).toEqual(after);
    expect(await getDashboard(db, await currentEvent(event.id))).toEqual(
      afterNumbers,
    );
  });

  it("o cancelamento de um evento não mexe no painel de outro do mesmo organizador", async () => {
    const owner = await organizer();
    const event = await publishedEvent(owner.cookie);
    const other = await publishedEvent(owner.cookie);
    await boughtOnApi(event.id, APPROVED);
    await boughtOnApi(other.id, APPROVED);
    await settleGateway(db, { eventId: event.id });
    await settleGateway(db, { eventId: other.id });
    await boughtOnApi(other.id, SLOW_APPROVED);

    await cancel(event.id, owner.cookie);

    expect(await dashboardOnPage(other.id, owner.cookie)).toEqual({
      Confirmados: "1",
      Pendentes: "1",
      "Check-ins": "0",
      "Vagas disponíveis": "3",
      Receita: "R$ 100,00",
      Estornados: "0",
    });
    expect((await apiEvents()).map((listed) => listed.id)).toContain(other.id);
  });
});
