import { describe, expect, it } from "vitest";
import { CHECKIN_MESSAGES } from "./checkin.js";

describe("CHECKIN_MESSAGES", () => {
  it("traz as cinco mensagens de R10, literais e na ordem da lista", () => {
    expect(Object.entries(CHECKIN_MESSAGES)).toEqual([
      ["invalid", "Ingresso inválido para este evento"],
      ["event_cancelled", "Evento cancelado"],
      ["not_confirmed", "Ingresso não confirmado"],
      ["already_used", "Ingresso já utilizado"],
      ["admitted", "Entrada liberada"],
    ]);
  });
});
