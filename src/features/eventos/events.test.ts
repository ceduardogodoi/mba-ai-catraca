import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toLocalInputValue } from "../../shared/datetime.js";
import { newId } from "../../shared/ids.js";
import { createUser } from "../../test/accounts.js";
import { createTestDb } from "../../test/db.js";
import { createTestEvent } from "../../test/events.js";
import {
  createEvent,
  type EventInput,
  findEventOnSale,
  listEventsByOrganizer,
  listEventsOnSale,
  MESSAGES,
  publishEvent,
  updateEvent,
} from "./events.js";
import { countOccupiedSeats } from "./occupancy.js";

// Só a contagem de vagas ocupadas é substituída: F03 é quem a preenche. O
// banco é o de verdade.
vi.mock(import("./occupancy.js"), () => ({
  countOccupiedSeats: vi.fn(async () => 0),
}));

const db = createTestDb();
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.mocked(countOccupiedSeats).mockReset().mockResolvedValue(0);
});

afterAll(async () => {
  await db.$disconnect();
});

async function organizer(): Promise<string> {
  return (await createUser(db, { role: "ORGANIZER" })).user.id;
}

function days(offset: number): string {
  return toLocalInputValue(new Date(Date.now() + offset * DAY));
}

function input(overrides: Partial<EventInput> = {}): EventInput {
  return {
    name: `Evento ${newId("nome")}`,
    startsAt: days(30),
    venue: "Bar do Porão",
    capacity: "2",
    price: "100,00",
    ...overrides,
  };
}

const INVALID: [string, Partial<EventInput>, string, string][] = [
  ["nome vazio", { name: "" }, "name", MESSAGES.nameRequired],
  ["nome só com espaços", { name: "   " }, "name", MESSAGES.nameRequired],
  ["nome ausente", { name: undefined }, "name", MESSAGES.nameRequired],
  ["nome que não é texto", { name: 42 }, "name", MESSAGES.nameRequired],
  [
    "nome só com caracteres de controle",
    { name: "\u0000\t\n" },
    "name",
    MESSAGES.nameRequired,
  ],
  ["local vazio", { venue: "" }, "venue", MESSAGES.venueRequired],
  ["local só com espaços", { venue: " \t " }, "venue", MESSAGES.venueRequired],
  ["data vazia", { startsAt: "" }, "startsAt", MESSAGES.startsAtRequired],
  [
    "data ausente",
    { startsAt: undefined },
    "startsAt",
    MESSAGES.startsAtRequired,
  ],
  [
    "data mal formada",
    { startsAt: "amanha" },
    "startsAt",
    MESSAGES.startsAtRequired,
  ],
  [
    "data que não existe",
    { startsAt: "2099-02-30T10:00" },
    "startsAt",
    MESSAGES.startsAtRequired,
  ],
  [
    "data de ontem",
    { startsAt: days(-1) },
    "startsAt",
    MESSAGES.startsAtNotFuture,
  ],
  [
    "data de um minuto atrás",
    { startsAt: toLocalInputValue(new Date(Date.now() - 60_000)) },
    "startsAt",
    MESSAGES.startsAtNotFuture,
  ],
  ["lotação zero", { capacity: "0" }, "capacity", MESSAGES.capacityInvalid],
  [
    "lotação negativa",
    { capacity: "-1" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação fracionária",
    { capacity: "1.5" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação com vírgula",
    { capacity: "1,5" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação em texto",
    { capacity: "abc" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  ["lotação vazia", { capacity: "" }, "capacity", MESSAGES.capacityInvalid],
  [
    "lotação ausente",
    { capacity: undefined },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação maior que um inteiro de 32 bits",
    { capacity: "2147483648" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação enorme",
    { capacity: "99999999999" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação exponencial",
    { capacity: "1e3" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação hexadecimal",
    { capacity: "0x10" },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação numérica fracionária",
    { capacity: 1.5 },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  [
    "lotação infinita",
    { capacity: Infinity },
    "capacity",
    MESSAGES.capacityInvalid,
  ],
  ["preço zero", { price: "0" }, "price", MESSAGES.priceInvalid],
  [
    "preço zero com centavos",
    { price: "0,00" },
    "price",
    MESSAGES.priceInvalid,
  ],
  ["preço negativo", { price: "-5" }, "price", MESSAGES.priceInvalid],
  ["preço em texto", { price: "abc" }, "price", MESSAGES.priceInvalid],
  ["preço com três casas", { price: "10,999" }, "price", MESSAGES.priceInvalid],
  ["preço vazio", { price: "" }, "price", MESSAGES.priceInvalid],
  ["preço ausente", { price: undefined }, "price", MESSAGES.priceInvalid],
  [
    "preço maior que um inteiro de 32 bits em centavos",
    { price: "21474836,48" },
    "price",
    MESSAGES.priceInvalid,
  ],
  ["preço enorme", { price: "9".repeat(300) }, "price", MESSAGES.priceInvalid],
];

describe("createEvent", () => {
  it("cria o evento como rascunho do organizador", async () => {
    const organizerId = await organizer();
    const result = await createEvent(
      db,
      organizerId,
      input({ name: "  Jazz no Porão  ", startsAt: "2099-12-05T21:00" }),
    );

    if (!result.ok) {
      throw new Error("deveria criar");
    }
    expect(result.event.id).toMatch(/^evt_[a-z2-7]{12}$/);
    expect(result.event).toMatchObject({
      organizerId,
      name: "Jazz no Porão",
      venue: "Bar do Porão",
      capacity: 2,
      priceCents: 10000,
      status: "DRAFT",
    });
    // 21:00 em -03:00.
    expect(result.event.startsAt.toISOString()).toBe(
      "2099-12-06T00:00:00.000Z",
    );
    expect(
      await db.event.findUnique({ where: { id: result.event.id } }),
    ).toEqual(result.event);
  });

  it.each([
    ["100", 10000],
    ["100,00", 10000],
    ["100.00", 10000],
    ["1.234,56", 123456],
    ["0,01", 1],
    ["21474836,47", 2147483647],
  ])("aceita o preço %j como %i centavos", async (price, cents) => {
    const result = await createEvent(db, await organizer(), input({ price }));
    expect(result).toMatchObject({ ok: true, event: { priceCents: cents } });
  });

  it("aceita a lotação máxima de um inteiro de 32 bits e a lotação numérica", async () => {
    const organizerId = await organizer();
    expect(
      await createEvent(db, organizerId, input({ capacity: "2147483647" })),
    ).toMatchObject({ ok: true, event: { capacity: 2147483647 } });
    expect(
      await createEvent(db, organizerId, input({ capacity: 7 })),
    ).toMatchObject({ ok: true, event: { capacity: 7 } });
  });

  it("troca caracteres de controle por espaço em nome e local", async () => {
    const result = await createEvent(
      db,
      await organizer(),
      input({
        name: "Jazz\u0000no\nPorão\u0007",
        venue: "\u0000Bar\tdo Porão",
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      event: { name: "Jazz no Porão", venue: "Bar do Porão" },
    });
  });

  it("guarda marcação HTML como texto", async () => {
    const name = `<script>alert(1)</script> ${newId("nome")}`;
    const result = await createEvent(db, await organizer(), input({ name }));
    expect(result).toMatchObject({ ok: true, event: { name } });
  });

  it("ignora organizador, status e id que venham junto com o formulário", async () => {
    const organizerId = await organizer();
    const other = await organizer();
    const hostile = {
      ...input(),
      organizerId: other,
      organizer_id: other,
      status: "PUBLISHED",
      id: "evt_escolhido",
    };
    const result = await createEvent(db, organizerId, hostile);

    if (!result.ok) {
      throw new Error("deveria criar");
    }
    expect(result.event.organizerId).toBe(organizerId);
    expect(result.event.status).toBe("DRAFT");
    expect(result.event.id).not.toBe("evt_escolhido");
  });

  it.each(INVALID)("recusa %s", async (_case, overrides, field, message) => {
    const organizerId = await organizer();
    const result = await createEvent(db, organizerId, input(overrides));

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: { [field]: message },
    });
    expect(await db.event.count({ where: { organizerId } })).toBe(0);
  });

  it("devolve uma mensagem por campo quando tudo está errado", async () => {
    const result = await createEvent(db, await organizer(), {
      name: "",
      startsAt: "",
      venue: "",
      capacity: "",
      price: "",
    });
    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: {
        name: MESSAGES.nameRequired,
        venue: MESSAGES.venueRequired,
        startsAt: MESSAGES.startsAtRequired,
        capacity: MESSAGES.capacityInvalid,
        price: MESSAGES.priceInvalid,
      },
    });
  });
});

describe("updateEvent", () => {
  it.each(["DRAFT", "PUBLISHED"] as const)(
    "edita um evento %s sem mudar status nem dono",
    async (status) => {
      const organizerId = await organizer();
      const event = await createTestEvent(db, { organizerId, status });
      const result = await updateEvent(
        db,
        event.id,
        input({
          name: " Nome novo ",
          venue: "Outro bar",
          startsAt: "2099-01-02T10:30",
          capacity: "3",
          price: "150,00",
        }),
      );

      expect(result).toMatchObject({
        ok: true,
        event: {
          id: event.id,
          organizerId,
          status,
          name: "Nome novo",
          venue: "Outro bar",
          capacity: 3,
          priceCents: 15000,
        },
      });
      const saved = await db.event.findUniqueOrThrow({
        where: { id: event.id },
      });
      expect(saved.startsAt.toISOString()).toBe("2099-01-02T13:30:00.000Z");
      expect(saved).toMatchObject({ capacity: 3, priceCents: 15000, status });
    },
  );

  it.each(INVALID)(
    "recusa %s e não altera o evento",
    async (_case, overrides, field, message) => {
      const event = await createTestEvent(db, {
        organizerId: await organizer(),
      });
      const result = await updateEvent(db, event.id, input(overrides));

      expect(result).toEqual({
        ok: false,
        reason: "invalid",
        errors: { [field]: message },
      });
      expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
        event,
      );
    },
  );

  it("recusa a edição que mantém uma data que já passou", async () => {
    const past = new Date(Date.now() - DAY);
    const event = await createTestEvent(db, {
      organizerId: await organizer(),
      startsAt: past,
    });
    const result = await updateEvent(
      db,
      event.id,
      input({ startsAt: toLocalInputValue(past), capacity: "50" }),
    );

    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      errors: { startsAt: MESSAGES.startsAtNotFuture },
    });
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it("recusa a lotação menor que as vagas ocupadas, dentro da transação travada", async () => {
    const event = await createTestEvent(db, {
      organizerId: await organizer(),
      capacity: 10,
    });
    vi.mocked(countOccupiedSeats).mockResolvedValue(3);

    const below = await updateEvent(db, event.id, input({ capacity: "2" }));
    expect(below).toEqual({
      ok: false,
      reason: "invalid",
      errors: { capacity: MESSAGES.capacityBelowOccupied },
    });
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
    // A contagem recebe o cliente da transação e o id do evento.
    const [tx, eventId] = vi.mocked(countOccupiedSeats).mock.calls[0] ?? [];
    expect(eventId).toBe(event.id);
    expect(tx).not.toBe(db);

    // Igual às ocupadas pode; acima também.
    expect(
      await updateEvent(db, event.id, input({ capacity: "3" })),
    ).toMatchObject({ ok: true, event: { capacity: 3 } });
    expect(
      await updateEvent(db, event.id, input({ capacity: "4" })),
    ).toMatchObject({ ok: true, event: { capacity: 4 } });
  });

  it("recusa editar evento cancelado, mesmo com dados inválidos", async () => {
    const event = await createTestEvent(db, {
      organizerId: await organizer(),
      status: "CANCELLED",
    });
    const cancelled = {
      ok: false,
      reason: "cancelled",
      message: "Evento cancelado não pode ser editado",
    };

    expect(await updateEvent(db, event.id, input())).toEqual(cancelled);
    expect(await updateEvent(db, event.id, input({ capacity: "0" }))).toEqual(
      cancelled,
    );
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
    expect(countOccupiedSeats).not.toHaveBeenCalled();
  });

  it.each(["evt_naoexiste000", "", "'", "evt_\u0000", "x".repeat(5000)])(
    "devolve not_found para o id %j",
    async (id) => {
      expect(await updateEvent(db, id, input())).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
  );

  it("edições simultâneas do mesmo evento terminam sem erro e em estado válido", async () => {
    for (let round = 0; round < 5; round++) {
      const event = await createTestEvent(db, {
        organizerId: await organizer(),
      });
      const capacities = Array.from({ length: 20 }, (_, i) => i + 1);

      const results = await Promise.all(
        capacities.map((capacity) =>
          updateEvent(
            db,
            event.id,
            input({
              name: `Simultâneo ${capacity}`,
              capacity: String(capacity),
              price: `${capacity},00`,
            }),
          ),
        ),
      );

      expect(results.every((result) => result.ok)).toBe(true);
      const saved = await db.event.findUniqueOrThrow({
        where: { id: event.id },
      });
      // O estado final é o de uma das edições, inteiro: nunca uma mistura.
      expect(capacities).toContain(saved.capacity);
      expect(saved.name).toBe(`Simultâneo ${saved.capacity}`);
      expect(saved.priceCents).toBe(saved.capacity * 100);
      expect(saved.status).toBe("PUBLISHED");
    }
  });
});

describe("publishEvent", () => {
  it("publica o rascunho", async () => {
    const event = await createTestEvent(db, {
      organizerId: await organizer(),
      status: "DRAFT",
    });
    const result = await publishEvent(db, event.id);

    expect(result).toMatchObject({
      ok: true,
      event: { id: event.id, status: "PUBLISHED" },
    });
    expect(
      await db.event.findUnique({ where: { id: event.id } }),
    ).toMatchObject({ status: "PUBLISHED", name: event.name });
  });

  it("deixa o evento já publicado como está", async () => {
    const event = await createTestEvent(db, {
      organizerId: await organizer(),
      status: "PUBLISHED",
    });
    expect(await publishEvent(db, event.id)).toEqual({ ok: true, event });
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it("recusa publicar evento cancelado", async () => {
    const event = await createTestEvent(db, {
      organizerId: await organizer(),
      status: "CANCELLED",
    });
    expect(await publishEvent(db, event.id)).toEqual({
      ok: false,
      reason: "cancelled",
      message: "Evento cancelado não pode ser publicado",
    });
    expect(await db.event.findUnique({ where: { id: event.id } })).toEqual(
      event,
    );
  });

  it.each(["evt_naoexiste000", "", "evt_\u0000"])(
    "devolve not_found para o id %j",
    async (id) => {
      expect(await publishEvent(db, id)).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
  );

  it("publicações simultâneas do mesmo rascunho terminam todas publicadas", async () => {
    for (let round = 0; round < 5; round++) {
      const event = await createTestEvent(db, {
        organizerId: await organizer(),
        status: "DRAFT",
      });
      const results = await Promise.all(
        Array.from({ length: 10 }, () => publishEvent(db, event.id)),
      );
      expect(results.every((r) => r.ok && r.event.status === "PUBLISHED")).toBe(
        true,
      );
    }
  });
});

describe("consultas", () => {
  it("listEventsOnSale só traz publicados, por data e depois por id", async () => {
    const organizerId = await organizer();
    const same = new Date(Date.now() + 5 * DAY);
    const late = await createTestEvent(db, {
      organizerId,
      startsAt: new Date(Date.now() + 9 * DAY),
    });
    const a = await createTestEvent(db, { organizerId, startsAt: same });
    const b = await createTestEvent(db, { organizerId, startsAt: same });
    const draft = await createTestEvent(db, { organizerId, status: "DRAFT" });
    const cancelled = await createTestEvent(db, {
      organizerId,
      status: "CANCELLED",
    });

    const all = await listEventsOnSale(db);
    expect(all.every((event) => event.status === "PUBLISHED")).toBe(true);
    const ids = all.map((event) => event.id);
    expect(ids).not.toContain(draft.id);
    expect(ids).not.toContain(cancelled.id);

    const mine = ids.filter((id) => [late.id, a.id, b.id].includes(id));
    expect(mine).toEqual([...[a.id, b.id].sort(), late.id]);
    // A lista inteira respeita a ordem.
    const sorted = [...all].sort(
      (x, y) =>
        x.startsAt.getTime() - y.startsAt.getTime() ||
        (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
    );
    expect(ids).toEqual(sorted.map((event) => event.id));
  });

  it("findEventOnSale só devolve evento publicado", async () => {
    const organizerId = await organizer();
    const published = await createTestEvent(db, { organizerId });
    const draft = await createTestEvent(db, { organizerId, status: "DRAFT" });
    const cancelled = await createTestEvent(db, {
      organizerId,
      status: "CANCELLED",
    });

    expect(await findEventOnSale(db, published.id)).toEqual(published);
    expect(await findEventOnSale(db, draft.id)).toBeNull();
    expect(await findEventOnSale(db, cancelled.id)).toBeNull();
    expect(await findEventOnSale(db, "evt_naoexiste000")).toBeNull();
    expect(await findEventOnSale(db, "evt_\u0000")).toBeNull();
    expect(await findEventOnSale(db, "' OR 1=1 --")).toBeNull();
  });

  it("findEventOnSale aceita o cliente de uma transação", async () => {
    const published = await createTestEvent(db, {
      organizerId: await organizer(),
    });
    const found = await db.$transaction((tx) =>
      findEventOnSale(tx, published.id),
    );
    expect(found).toEqual(published);
  });

  it("listEventsByOrganizer traz só os eventos do organizador, do mais recente para o mais antigo", async () => {
    const organizerId = await organizer();
    const other = await organizer();
    const first = await createTestEvent(db, { organizerId, status: "DRAFT" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await createTestEvent(db, {
      organizerId,
      status: "CANCELLED",
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const third = await createTestEvent(db, { organizerId });
    await createTestEvent(db, { organizerId: other });

    const list = await listEventsByOrganizer(db, organizerId);
    expect(list.map((event) => event.id)).toEqual([
      third.id,
      second.id,
      first.id,
    ]);
    expect(await listEventsByOrganizer(db, await organizer())).toEqual([]);
  });
});
