import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../../app.js";
import { toLocalInputValue } from "../../shared/datetime.js";
import { newId } from "../../shared/ids.js";
import { createUser, loginAs } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";

const db = createTestDb();
const app = createApp({ db });
const DAY = 24 * 60 * 60 * 1000;

afterAll(async () => {
  await db.$disconnect();
});

async function account(role: "ORGANIZER" | "PARTICIPANT") {
  const { user, password } = await createUser(db, { role });
  const cookie = await loginAs(app, { email: user.email, password });
  return { user, cookie };
}

function days(offset: number): string {
  return toLocalInputValue(new Date(Date.now() + offset * DAY));
}

function fields(overrides: Record<string, string> = {}) {
  return {
    name: `Evento ${newId("nome")}`,
    startsAt: days(30),
    venue: "Bar do Porão",
    capacity: "2",
    price: "100,00",
    ...overrides,
  };
}

function get(path: string, cookie?: string) {
  return app.request(path, { headers: cookie ? { Cookie: cookie } : {} });
}

function post(path: string, form: Record<string, string>, cookie?: string) {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(form),
    headers: cookie ? { Cookie: cookie } : {},
  });
}

function eventIdOf(res: Response): string {
  const location = res.headers.get("location") ?? "";
  const match = /^\/organizador\/eventos\/(evt_[a-z2-7]{12})$/.exec(location);
  if (res.status !== 303 || !match?.[1]) {
    throw new Error(`Criação falhou: ${res.status} ${location}`);
  }
  return match[1];
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const M = {
  name: "Informe o nome",
  venue: "Informe o local",
  startsAt: "Informe a data e a hora de início",
  past: "A data de início precisa estar no futuro",
  capacity: "A lotação precisa ser um número inteiro maior ou igual a 1",
  price: "O preço precisa ser maior que zero",
};

const INVALID: [string, Record<string, string>, string][] = [
  ["name vazio", { name: "" }, M.name],
  ["name com três espaços", { name: "   " }, M.name],
  ["name só com NUL", { name: "\u0000" }, M.name],
  ["venue vazio", { venue: "" }, M.venue],
  ["startsAt vazio", { startsAt: "" }, M.startsAt],
  ["startsAt=amanha", { startsAt: "amanha" }, M.startsAt],
  [
    "startsAt com dia que não existe",
    { startsAt: "2099-02-30T10:00" },
    M.startsAt,
  ],
  ["startsAt de ontem", { startsAt: days(-1) }, M.past],
  ["capacity=0", { capacity: "0" }, M.capacity],
  ["capacity=-3", { capacity: "-3" }, M.capacity],
  ["capacity=1.5", { capacity: "1.5" }, M.capacity],
  ["capacity=abc", { capacity: "abc" }, M.capacity],
  ["capacity=99999999999", { capacity: "99999999999" }, M.capacity],
  ["capacity=2147483648", { capacity: "2147483648" }, M.capacity],
  ["capacity=1e2", { capacity: "1e2" }, M.capacity],
  ["capacity com NUL", { capacity: "2\u0000" }, M.capacity],
  ["price=0", { price: "0" }, M.price],
  ["price=-5", { price: "-5" }, M.price],
  ["price=abc", { price: "abc" }, M.price],
  ["price=10,999", { price: "10,999" }, M.price],
  ["price enorme", { price: "99999999999999999999" }, M.price],
  ["price=21474836,48", { price: "21474836,48" }, M.price],
  ["price=NaN", { price: "NaN" }, M.price],
];

describe("GET /organizador", () => {
  it("mostra o título, o link Criar evento e o aviso de lista vazia", async () => {
    const organizer = await account("ORGANIZER");
    const res = await get("/organizador", organizer.cookie);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain("<h1>Área do organizador</h1>");
    expect(body).toContain(
      '<a href="/organizador/eventos/novo">Criar evento</a>',
    );
    expect(body).toContain("Você ainda não criou nenhum evento.");
  });

  it("lista só os eventos do organizador logado, com link, data e rótulo", async () => {
    const a = await account("ORGANIZER");
    const b = await account("ORGANIZER");
    const draft = await createTestEvent(db, {
      organizerId: a.user.id,
      status: "DRAFT",
      startsAt: new Date("2099-12-06T00:00:00.000Z"),
    });
    const published = await createTestEvent(db, { organizerId: a.user.id });
    const cancelled = await createTestEvent(db, {
      organizerId: a.user.id,
      status: "CANCELLED",
    });
    const foreign = await createTestEvent(db, { organizerId: b.user.id });

    const bodyA = await (await get("/organizador", a.cookie)).text();
    for (const event of [draft, published, cancelled]) {
      expect(bodyA).toContain(
        `<a href="/organizador/eventos/${event.id}">${event.name}</a>`,
      );
    }
    expect(bodyA).toContain("05/12/2099 21:00");
    expect(bodyA).toContain("<td>Rascunho</td>");
    expect(bodyA).toContain("<td>Publicado</td>");
    expect(bodyA).toContain("<td>Cancelado</td>");
    expect(bodyA).not.toContain(foreign.name);
    expect(bodyA).not.toContain(foreign.id);
    expect(bodyA).not.toContain("Você ainda não criou nenhum evento.");

    const bodyB = await (await get("/organizador", b.cookie)).text();
    expect(bodyB).toContain(
      `<a href="/organizador/eventos/${foreign.id}">${foreign.name}</a>`,
    );
    for (const event of [draft, published, cancelled]) {
      expect(bodyB).not.toContain(event.name);
      expect(bodyB).not.toContain(event.id);
    }
  });
});

describe("criação de evento", () => {
  it("mostra o formulário com os cinco campos e o botão Criar evento", async () => {
    const organizer = await account("ORGANIZER");
    const res = await get("/organizador/eventos/novo", organizer.cookie);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain(
      '<form method="post" action="/organizador/eventos">',
    );
    for (const field of ["name", "startsAt", "venue", "capacity", "price"]) {
      expect(body).toContain(`name="${field}"`);
    }
    expect(body).toContain('type="datetime-local"');
    expect(body).toContain('<button type="submit">Criar evento</button>');
  });

  it("cria o rascunho do organizador logado e redireciona para a gestão", async () => {
    const organizer = await account("ORGANIZER");
    const form = fields({ startsAt: "2099-12-05T21:00" });
    const res = await post("/organizador/eventos", form, organizer.cookie);
    const id = eventIdOf(res);

    const event = await db.event.findUniqueOrThrow({ where: { id } });
    expect(event).toMatchObject({
      organizerId: organizer.user.id,
      name: form.name,
      venue: "Bar do Porão",
      capacity: 2,
      priceCents: 10000,
      status: "DRAFT",
    });
    expect(event.startsAt.toISOString()).toBe("2099-12-06T00:00:00.000Z");
  });

  it("ignora organizerId, status e id enviados no formulário", async () => {
    const a = await account("ORGANIZER");
    const b = await account("ORGANIZER");
    const res = await post(
      "/organizador/eventos",
      fields({
        organizerId: b.user.id,
        organizer_id: b.user.id,
        status: "PUBLISHED",
        id: "evt_escolhido000",
      }),
      a.cookie,
    );

    const event = await db.event.findUniqueOrThrow({
      where: { id: eventIdOf(res) },
    });
    expect(event.organizerId).toBe(a.user.id);
    expect(event.status).toBe("DRAFT");
    expect(await db.event.count({ where: { organizerId: b.user.id } })).toBe(0);
  });

  it.each([
    ["100", 10000],
    ["100,00", 10000],
    ["100.00", 10000],
    ["1.234,56", 123456],
    ["0,01", 1],
  ])("aceita o preço %j", async (price, cents) => {
    const organizer = await account("ORGANIZER");
    const res = await post(
      "/organizador/eventos",
      fields({ price }),
      organizer.cookie,
    );
    const event = await db.event.findUniqueOrThrow({
      where: { id: eventIdOf(res) },
    });
    expect(event.priceCents).toBe(cents);
  });

  it.each(INVALID)(
    "responde 422 para %s",
    async (_case, overrides, message) => {
      const organizer = await account("ORGANIZER");
      const form = fields(overrides);
      const res = await post("/organizador/eventos", form, organizer.cookie);
      const body = await res.text();

      expect(res.status).toBe(422);
      expect(body).toContain(`<p role="alert">${message}</p>`);
      expect(body.match(/role="alert"/g)).toHaveLength(1);
      // O formulário volta com o que foi digitado nos campos válidos.
      expect(body).toContain('<button type="submit">Criar evento</button>');
      if (!("venue" in overrides)) {
        expect(body).toContain('value="Bar do Porão"');
      }
      expect(
        await db.event.count({ where: { organizerId: organizer.user.id } }),
      ).toBe(0);
    },
  );

  it("responde 422, com todas as mensagens, para corpo vazio ou que não é formulário", async () => {
    const organizer = await account("ORGANIZER");
    const headers = { Cookie: organizer.cookie };
    const bodies: RequestInit[] = [
      { method: "POST", headers },
      {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(fields()),
      },
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "multipart/form-data; boundary=x",
        },
        body: "isto não é multipart",
      },
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "name=%E0%A4%A&capacity=%&price=%zz&=&&&",
      },
    ];
    for (const init of bodies) {
      const res = await app.request("/organizador/eventos", init);
      const body = await res.text();
      expect(res.status).toBe(422);
      expect(body).toContain(M.startsAt);
      expect(body).toContain(M.capacity);
      expect(body).toContain(M.price);
    }
    expect(
      await db.event.count({ where: { organizerId: organizer.user.id } }),
    ).toBe(0);
  });

  it("responde 422 quando um campo chega como arquivo ou como lista", async () => {
    const organizer = await account("ORGANIZER");
    const upload = new FormData();
    for (const [key, value] of Object.entries(fields())) {
      upload.set(key, value);
    }
    upload.set("name", new File(["conteúdo"], "nome.txt"));
    const asFile = await app.request("/organizador/eventos", {
      method: "POST",
      headers: { Cookie: organizer.cookie },
      body: upload,
    });
    expect(asFile.status).toBe(422);
    expect(await asFile.text()).toContain(M.name);

    const list = new URLSearchParams(fields());
    list.delete("capacity");
    list.append("capacity[]", "2");
    list.append("capacity[]", "3");
    const asList = await app.request("/organizador/eventos", {
      method: "POST",
      headers: { Cookie: organizer.cookie },
      body: list,
    });
    expect(asList.status).toBe(422);
    expect(await asList.text()).toContain(M.capacity);
    expect(
      await db.event.count({ where: { organizerId: organizer.user.id } }),
    ).toBe(0);
  });

  it("com o campo repetido, vale um valor só e nada quebra", async () => {
    const organizer = await account("ORGANIZER");
    const form = new URLSearchParams(fields());
    form.append("capacity", "7");
    const res = await app.request("/organizador/eventos", {
      method: "POST",
      headers: { Cookie: organizer.cookie },
      body: form,
    });
    const event = await db.event.findUniqueOrThrow({
      where: { id: eventIdOf(res) },
    });
    expect([2, 7]).toContain(event.capacity);
  });

  it("guarda sem caracteres de controle e exibe escapado o nome hostil", async () => {
    const organizer = await account("ORGANIZER");
    const tag = newId("xss");
    const name = `<script>alert("${tag}")</script>\u0000\r\n<b>&amp;`;
    const venue = `"><img src=x onerror=alert('${tag}')>`;
    const res = await post(
      "/organizador/eventos",
      fields({ name, venue }),
      organizer.cookie,
    );
    const id = eventIdOf(res);

    const event = await db.event.findUniqueOrThrow({ where: { id } });
    expect(event.name).toBe(`<script>alert("${tag}")</script>   <b>&amp;`);
    expect(event.venue).toBe(venue);

    for (const path of ["/organizador", `/organizador/eventos/${id}`]) {
      const body = await (await get(path, organizer.cookie)).text();
      expect(body).toContain(escapeHtml(event.name));
      expect(body).not.toContain("<script>alert");
      expect(body).not.toContain("<img src=x");
      expect(body).not.toContain("<b>&amp;");
    }
  });

  it("reexibe escapado o que foi digitado em um formulário recusado", async () => {
    const organizer = await account("ORGANIZER");
    const res = await post(
      "/organizador/eventos",
      fields({ name: '"><script>alert(1)</script>', capacity: "0" }),
      organizer.cookie,
    );
    const body = await res.text();
    expect(res.status).toBe(422);
    expect(body).toContain("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(body).not.toContain("<script>alert(1)");
  });
});

describe("página de gestão", () => {
  it("cada evento tem a própria página, com os dados, o formulário e as quatro seções", async () => {
    const organizer = await account("ORGANIZER");
    const one = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "DRAFT",
      capacity: 2,
      priceCents: 123456,
      startsAt: new Date("2099-12-06T00:00:00.000Z"),
    });
    const two = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "DRAFT",
    });

    const res = await get(`/organizador/eventos/${one.id}`, organizer.cookie);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain(`<h1>${one.name}</h1>`);
    expect(body).not.toContain(two.name);
    expect(body).toContain("<dd>Rascunho</dd>");
    expect(body).toContain("<dd>05/12/2099 21:00</dd>");
    expect(body).toContain("<dd>R$ 1.234,56</dd>");
    expect(body).toContain(`<dd>${one.venue}</dd>`);

    expect(body).toContain(
      `<form method="post" action="/organizador/eventos/${one.id}">`,
    );
    expect(body).toContain(`name="name" type="text" value="${one.name}"`);
    expect(body).toContain(
      'name="startsAt" type="datetime-local" value="2099-12-05T21:00"',
    );
    expect(body).toContain(`name="venue" type="text" value="${one.venue}"`);
    expect(body).toMatch(/name="capacity"[^>]* value="2"/);
    expect(body).toMatch(/name="price"[^>]* value="1\.234,56"/);
    expect(body).toContain('<button type="submit">Salvar</button>');
    expect(body).toContain(
      `<form method="post" action="/organizador/eventos/${one.id}/publicar">`,
    );
    expect(body).toContain('<button type="submit">Publicar</button>');

    const titles = [...body.matchAll(/<section><h2>([^<]+)<\/h2>/g)].map(
      (match) => match[1],
    );
    expect(titles).toEqual([
      "Dados do evento",
      "Check-in",
      "Painel",
      "Cancelamento",
    ]);
    expect(body.match(/Disponível em breve\./g)).toHaveLength(3);

    const other = await get(`/organizador/eventos/${two.id}`, organizer.cookie);
    const otherBody = await other.text();
    expect(other.status).toBe(200);
    expect(otherBody).toContain(`<h1>${two.name}</h1>`);
    expect(otherBody).not.toContain(one.name);
  });

  it("o preço que a página preenche é aceito de volta sem mudar o valor", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      priceCents: 123456,
    });
    const body = await (
      await get(`/organizador/eventos/${event.id}`, organizer.cookie)
    ).text();
    const value = (name: string) =>
      new RegExp(`name="${name}"[^>]* value="([^"]*)"`).exec(body)?.[1] ?? "";

    const res = await post(
      `/organizador/eventos/${event.id}`,
      {
        name: value("name"),
        startsAt: value("startsAt"),
        venue: value("venue"),
        capacity: value("capacity"),
        price: value("price"),
      },
      organizer.cookie,
    );
    expect(res.status).toBe(303);
    const saved = await db.event.findUniqueOrThrow({ where: { id: event.id } });
    expect(saved).toMatchObject({
      name: event.name,
      venue: event.venue,
      capacity: event.capacity,
      priceCents: 123456,
    });
    // O campo datetime-local não leva segundos.
    expect(saved.startsAt.getTime()).toBe(
      Math.floor(event.startsAt.getTime() / 60_000) * 60_000,
    );
  });

  it("evento publicado: formulário e link para a página pública, sem Publicar", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: organizer.user.id });
    const body = await (
      await get(`/organizador/eventos/${event.id}`, organizer.cookie)
    ).text();

    expect(body).toContain("<dd>Publicado</dd>");
    expect(body).toContain('<button type="submit">Salvar</button>');
    expect(body).toContain(`<a href="/eventos/${event.id}">`);
    expect(body).not.toContain("Publicar");
    expect(body).not.toContain("/publicar");
  });

  it("evento cancelado: dados e rótulo, sem formulário, Salvar nem Publicar", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "CANCELLED",
    });
    const res = await get(`/organizador/eventos/${event.id}`, organizer.cookie);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toContain(`<h1>${event.name}</h1>`);
    expect(body).toContain("<dd>Cancelado</dd>");
    expect(body).not.toContain("Salvar");
    expect(body).not.toContain("Publicar");
    expect(body).not.toContain("/publicar");
    expect(body).not.toContain('name="capacity"');
    expect(body).not.toContain(`action="/organizador/eventos/${event.id}"`);
    expect(body).toContain("<h2>Cancelamento</h2>");
  });
});

describe("edição", () => {
  it.each(["DRAFT", "PUBLISHED"] as const)(
    "edita um evento %s e redireciona para a gestão",
    async (status) => {
      const organizer = await account("ORGANIZER");
      const event = await createTestEvent(db, {
        organizerId: organizer.user.id,
        status,
        capacity: 2,
        priceCents: 10000,
      });
      const res = await post(
        `/organizador/eventos/${event.id}`,
        fields({ name: "Nome novo", capacity: "3", price: "150,00" }),
        organizer.cookie,
      );

      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(
        `/organizador/eventos/${event.id}`,
      );
      expect(
        await db.event.findUnique({ where: { id: event.id } }),
      ).toMatchObject({
        name: "Nome novo",
        capacity: 3,
        priceCents: 15000,
        status,
        organizerId: organizer.user.id,
      });
    },
  );

  it("ignora organizerId e status enviados na edição", async () => {
    const a = await account("ORGANIZER");
    const b = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: a.user.id,
      status: "DRAFT",
    });
    const res = await post(
      `/organizador/eventos/${event.id}`,
      fields({ organizerId: b.user.id, status: "PUBLISHED" }),
      a.cookie,
    );

    expect(res.status).toBe(303);
    expect(
      await db.event.findUnique({ where: { id: event.id } }),
    ).toMatchObject({ organizerId: a.user.id, status: "DRAFT" });
  });

  it.each(INVALID)(
    "responde 422 para %s e não altera o evento",
    async (_case, overrides, message) => {
      const organizer = await account("ORGANIZER");
      const event = await createTestEvent(db, {
        organizerId: organizer.user.id,
        status: "DRAFT",
      });
      const res = await post(
        `/organizador/eventos/${event.id}`,
        fields(overrides),
        organizer.cookie,
      );
      const body = await res.text();

      expect(res.status).toBe(422);
      expect(body).toContain(`<p role="alert">${message}</p>`);
      expect(body).toContain("<h2>Dados do evento</h2>");
      expect(body).toContain('<button type="submit">Salvar</button>');
      expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
        event,
      );
    },
  );

  it("recusa a data no passado também em evento publicado", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: organizer.user.id });
    const res = await post(
      `/organizador/eventos/${event.id}`,
      fields({ startsAt: days(-1) }),
      organizer.cookie,
    );

    expect(res.status).toBe(422);
    expect(await res.text()).toContain(M.past);
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it("na edição recusada, o formulário volta com o digitado e os dados continuam os gravados", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      capacity: 5,
    });
    const res = await post(
      `/organizador/eventos/${event.id}`,
      fields({ name: "Nome digitado", capacity: "0" }),
      organizer.cookie,
    );
    const body = await res.text();

    expect(res.status).toBe(422);
    expect(body).toContain('value="Nome digitado"');
    expect(body).toMatch(/name="capacity"[^>]* value="0"/);
    expect(body).toContain(`<h1>${event.name}</h1>`);
    expect(body).toContain("<dd>5</dd>");
  });

  it("responde 409 para evento cancelado e não altera nada", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "CANCELLED",
    });
    for (const form of [fields(), fields({ capacity: "0" }), {}]) {
      const res = await post(
        `/organizador/eventos/${event.id}`,
        form,
        organizer.cookie,
      );
      const body = await res.text();
      expect(res.status).toBe(409);
      expect(body).toContain("Evento cancelado não pode ser editado");
      expect(body).not.toContain("Salvar");
    }
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it("edições simultâneas pela rota respondem todas 303 e deixam um estado válido", async () => {
    for (let round = 0; round < 3; round++) {
      const organizer = await account("ORGANIZER");
      const event = await createTestEvent(db, {
        organizerId: organizer.user.id,
      });
      const capacities = Array.from({ length: 20 }, (_, i) => i + 1);

      const responses = await Promise.all(
        capacities.map((capacity) =>
          post(
            `/organizador/eventos/${event.id}`,
            fields({
              name: `Simultâneo ${capacity}`,
              capacity: String(capacity),
            }),
            organizer.cookie,
          ),
        ),
      );

      expect(responses.map((res) => res.status)).toEqual(
        capacities.map(() => 303),
      );
      const saved = await db.event.findUniqueOrThrow({
        where: { id: event.id },
      });
      expect(capacities).toContain(saved.capacity);
      expect(saved.name).toBe(`Simultâneo ${saved.capacity}`);
    }
  });
});

describe("publicação", () => {
  it("publica o rascunho e redireciona para a gestão", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "DRAFT",
    });
    const res = await post(
      `/organizador/eventos/${event.id}/publicar`,
      {},
      organizer.cookie,
    );

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(
      `/organizador/eventos/${event.id}`,
    );
    expect(
      await db.event.findUnique({ where: { id: event.id } }),
    ).toMatchObject({ status: "PUBLISHED", name: event.name });
  });

  it("responde 303 sem mudança para evento já publicado", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: organizer.user.id });
    const res = await post(
      `/organizador/eventos/${event.id}/publicar`,
      { status: "DRAFT" },
      organizer.cookie,
    );

    expect(res.status).toBe(303);
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it("responde 409 para evento cancelado e não altera nada", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "CANCELLED",
    });
    const res = await post(
      `/organizador/eventos/${event.id}/publicar`,
      {},
      organizer.cookie,
    );
    const body = await res.text();

    expect(res.status).toBe(409);
    expect(body).toContain("Evento cancelado não pode ser publicado");
    expect(body).not.toContain('<button type="submit">Publicar</button>');
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it("não existe despublicar nem excluir", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: organizer.user.id });
    const path = `/organizador/eventos/${event.id}`;
    const attempts: [string, string][] = [
      ["POST", `${path}/despublicar`],
      ["POST", `${path}/excluir`],
      ["DELETE", path],
      ["PUT", path],
      ["PATCH", path],
      ["GET", `${path}/publicar`],
    ];
    for (const [method, url] of attempts) {
      const res = await app.request(url, {
        method,
        headers: { Cookie: organizer.cookie },
      });
      expect(res.status).toBe(404);
    }
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });
});

describe("acesso à área de organizador", () => {
  const routes = (id: string): [string, string][] => [
    ["GET", "/organizador"],
    ["GET", "/organizador/eventos/novo"],
    ["POST", "/organizador/eventos"],
    ["GET", `/organizador/eventos/${id}`],
    ["POST", `/organizador/eventos/${id}`],
    ["POST", `/organizador/eventos/${id}/publicar`],
  ];

  function send(method: string, path: string, cookie?: string) {
    return method === "GET"
      ? get(path, cookie)
      : post(path, fields({ name: "Nome trocado" }), cookie);
  }

  it("visitante vai para o login em todas as rotas, e nada muda", async () => {
    const owner = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: owner.user.id,
      status: "DRAFT",
    });
    const before = await db.event.count({ where: { name: "Nome trocado" } });

    for (const [method, path] of routes(event.id)) {
      const res = await send(method, path);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(
        `/entrar?next=${encodeURIComponent(path)}`,
      );
      expect(await res.text()).not.toContain(event.name);
    }
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
    expect(await db.event.count({ where: { name: "Nome trocado" } })).toBe(
      before,
    );
  });

  it("participante recebe 403 em todas as rotas, e nada muda", async () => {
    const owner = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const event = await createTestEvent(db, {
      organizerId: owner.user.id,
      status: "DRAFT",
    });

    for (const [method, path] of routes(event.id)) {
      const res = await send(method, path, participant.cookie);
      const body = await res.text();
      expect(res.status).toBe(403);
      expect(body).toContain("Acesso negado");
      expect(body).not.toContain(event.name);
      expect(body).not.toContain("Área do organizador");
    }
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
    expect(
      await db.event.count({ where: { organizerId: participant.user.id } }),
    ).toBe(0);
  });

  it("outro organizador recebe o mesmo 404 de um evento inexistente, na leitura e nas ações", async () => {
    const owner = await account("ORGANIZER");
    const other = await account("ORGANIZER");
    const event = await createTestEvent(db, {
      organizerId: owner.user.id,
      status: "DRAFT",
    });

    for (const [method, path] of routes(event.id).slice(3)) {
      const foreign = await send(method, path, other.cookie);
      const missing = await send(
        method,
        path.replace(event.id, "evt_naoexiste000"),
        other.cookie,
      );
      const body = await foreign.text();

      expect(foreign.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(body).toBe(await missing.text());
      expect(body).toContain("<h1>Evento não encontrado</h1>");
      expect(body).not.toContain(event.name);
      expect(body).not.toContain(event.venue);
      expect(body).not.toContain(event.id);
    }
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it.each(["%27", "..%2F..%2Fetc", "evt_%00", "x".repeat(5000), "novo"])(
    "id %j não causa 500 em nenhuma rota com :id",
    async (id) => {
      const organizer = await account("ORGANIZER");
      for (const [method, path] of routes(id).slice(3)) {
        if (id === "novo" && method === "GET" && !path.endsWith("/publicar")) {
          continue; // É o formulário de criação.
        }
        const res = await send(method, path, organizer.cookie);
        expect(res.status).toBe(404);
      }
    },
  );
});

describe("vitrine", () => {
  it("mostra o título e é aberta a visitante, participante e organizador", async () => {
    const participant = await account("PARTICIPANT");
    const organizer = await account("ORGANIZER");
    for (const cookie of [undefined, participant.cookie, organizer.cookie]) {
      const res = await get("/", cookie);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("<h1>Eventos</h1>");
    }
  });

  it("mostra só eventos publicados, com nome, link, data, local e preço", async () => {
    const organizer = await account("ORGANIZER");
    const published = await createTestEvent(db, {
      organizerId: organizer.user.id,
      priceCents: 10000,
      startsAt: new Date("2099-12-06T00:00:00.000Z"),
    });
    const draft = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "DRAFT",
    });
    const cancelled = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "CANCELLED",
    });

    const body = await (await get("/")).text();

    expect(body).toContain(
      `<a href="/eventos/${published.id}">${published.name}</a>`,
    );
    const item = body.slice(body.indexOf(published.name));
    const end = item.indexOf("</li>");
    expect(item.slice(0, end)).toContain("05/12/2099 21:00");
    expect(item.slice(0, end)).toContain(published.venue);
    expect(item.slice(0, end)).toContain("R$ 100,00");
    for (const hidden of [draft, cancelled]) {
      expect(body).not.toContain(hidden.name);
      expect(body).not.toContain(hidden.id);
    }
    expect(body).not.toContain("Nenhum evento disponível no momento.");
  });

  it("ordena por data de início", async () => {
    const organizer = await account("ORGANIZER");
    const late = await createTestEvent(db, {
      organizerId: organizer.user.id,
      startsAt: new Date(Date.now() + 20 * DAY),
    });
    const soon = await createTestEvent(db, {
      organizerId: organizer.user.id,
      startsAt: new Date(Date.now() + 10 * DAY),
    });
    const body = await (await get("/")).text();
    expect(body.indexOf(soon.id)).toBeGreaterThan(-1);
    expect(body.indexOf(soon.id)).toBeLessThan(body.indexOf(late.id));
  });

  it("acompanha publicação, edição e cancelamento", async () => {
    const organizer = await account("ORGANIZER");
    const form = fields();
    const id = eventIdOf(
      await post("/organizador/eventos", form, organizer.cookie),
    );
    expect(await (await get("/")).text()).not.toContain(form.name);

    await post(`/organizador/eventos/${id}/publicar`, {}, organizer.cookie);
    const published = await (await get("/")).text();
    expect(published).toContain(`<a href="/eventos/${id}">${form.name}</a>`);
    expect(published).toContain("R$ 100,00");

    const renamed = `Renomeado ${newId("nome")}`;
    const edit = await post(
      `/organizador/eventos/${id}`,
      fields({ name: renamed, capacity: "5", price: "80,00" }),
      organizer.cookie,
    );
    expect(edit.status).toBe(303);
    const edited = await (await get("/")).text();
    expect(edited).toContain(`<a href="/eventos/${id}">${renamed}</a>`);
    expect(edited).not.toContain(form.name);
    const item = edited.slice(edited.indexOf(renamed));
    expect(item.slice(0, item.indexOf("</li>"))).toContain("R$ 80,00");

    await db.event.update({ where: { id }, data: { status: "CANCELLED" } });
    const after = await (await get("/")).text();
    expect(after).not.toContain(renamed);
    expect(after).not.toContain(id);
  });

  it("exibe escapado o nome hostil de um evento publicado", async () => {
    const organizer = await account("ORGANIZER");
    const tag = newId("xss");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      name: `<script>alert("${tag}")</script>`,
    });
    for (const path of ["/", `/eventos/${event.id}`]) {
      const body = await (await get(path)).text();
      expect(body).toContain(escapeHtml(event.name));
      expect(body).not.toContain(`<script>alert("${tag}")`);
    }
  });
});

describe("página pública do evento", () => {
  it("mostra nome, data, local e preço do evento publicado, a qualquer um", async () => {
    const organizer = await account("ORGANIZER");
    const participant = await account("PARTICIPANT");
    const event = await createTestEvent(db, {
      organizerId: organizer.user.id,
      priceCents: 123456,
      startsAt: new Date("2099-12-06T00:00:00.000Z"),
    });

    for (const cookie of [undefined, participant.cookie, organizer.cookie]) {
      const res = await get(`/eventos/${event.id}`, cookie);
      const body = await res.text();
      expect(res.status).toBe(200);
      expect(body).toContain(`<h1>${event.name}</h1>`);
      expect(body).toContain("<dd>05/12/2099 21:00</dd>");
      expect(body).toContain(`<dd>${event.venue}</dd>`);
      expect(body).toContain("<dd>R$ 1.234,56</dd>");
    }
  });

  it("responde o mesmo 404 para rascunho, cancelado e inexistente, até para o dono", async () => {
    const organizer = await account("ORGANIZER");
    const draft = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "DRAFT",
    });
    const cancelled = await createTestEvent(db, {
      organizerId: organizer.user.id,
      status: "CANCELLED",
    });

    for (const cookie of [undefined, organizer.cookie]) {
      const missing = await get("/eventos/evt_naoexiste000", cookie);
      const missingBody = await missing.text();
      expect(missing.status).toBe(404);
      expect(missingBody).toContain("<h1>Evento não encontrado</h1>");

      for (const event of [draft, cancelled]) {
        const res = await get(`/eventos/${event.id}`, cookie);
        const body = await res.text();
        expect(res.status).toBe(404);
        expect(body).toBe(missingBody);
        expect(body).not.toContain(event.name);
        expect(body).not.toContain(event.venue);
      }
    }
  });

  it.each([
    "%27",
    "..%2F..%2Fetc",
    "evt_%00",
    "%E0%A4%A",
    "x".repeat(5000),
    "1%20OR%201=1",
    "<script>alert(1)</script>",
  ])("responde 404, e nunca 500, para o id %j", async (id) => {
    const res = await get(`/eventos/${id}`);
    const body = await res.text();
    expect(res.status).toBe(404);
    expect(body).not.toContain("<script>alert(1)");
  });

  it("não aceita escrita", async () => {
    const organizer = await account("ORGANIZER");
    const event = await createTestEvent(db, { organizerId: organizer.user.id });
    const res = await post(
      `/eventos/${event.id}`,
      fields({ name: "Trocado" }),
      organizer.cookie,
    );
    expect(res.status).toBe(404);
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });
});
