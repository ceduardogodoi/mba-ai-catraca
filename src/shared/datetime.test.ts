import { describe, expect, it } from "vitest";
import {
  formatDateTime,
  parseLocalDateTime,
  toIsoWithOffset,
  toLocalInputValue,
} from "./datetime.js";

describe("parseLocalDateTime", () => {
  it("lê o horário em -03:00", () => {
    // 21:00 em -03:00 é 00:00 UTC do dia seguinte.
    expect(parseLocalDateTime("2026-12-05T21:00")?.toISOString()).toBe(
      "2026-12-06T00:00:00.000Z",
    );
    expect(parseLocalDateTime("2027-01-01T00:00")?.toISOString()).toBe(
      "2027-01-01T03:00:00.000Z",
    );
    expect(parseLocalDateTime("2028-02-29T23:59")?.toISOString()).toBe(
      "2028-03-01T02:59:00.000Z",
    );
  });

  it("apara espaços nas pontas", () => {
    expect(parseLocalDateTime(" 2026-12-05T21:00 ")?.toISOString()).toBe(
      "2026-12-06T00:00:00.000Z",
    );
  });

  it("não reinterpreta anos de dois dígitos", () => {
    expect(parseLocalDateTime("0099-01-01T00:00")?.toISOString()).toBe(
      "0099-01-01T03:00:00.000Z",
    );
  });

  it.each([
    "",
    "amanha",
    "2026-12-05",
    "2026-12-05 21:00",
    "2026-12-05T21:00:00",
    "2026-12-05T21:00Z",
    "2026-12-05T21:00-03:00",
    "2026-13-01T10:00",
    "2026-00-10T10:00",
    "2026-02-30T10:00",
    "2027-02-29T10:00",
    "2026-12-05T24:00",
    "2026-12-05T10:60",
    "26-12-05T21:00",
    "12026-12-05T21:00",
    "2026-12-05T21:00\u0000",
    "2026-1２-05T21:00",
  ])("recusa %j", (text) => {
    expect(parseLocalDateTime(text)).toBeNull();
  });
});

describe("formatação no fuso -03:00", () => {
  const instant = new Date("2026-12-06T00:00:00.000Z");

  it("formatDateTime", () => {
    expect(formatDateTime(instant)).toBe("05/12/2026 21:00");
    expect(formatDateTime(new Date("2027-01-01T02:59:59.000Z"))).toBe(
      "31/12/2026 23:59",
    );
  });

  it("toIsoWithOffset", () => {
    expect(toIsoWithOffset(instant)).toBe("2026-12-05T21:00:00-03:00");
    expect(toIsoWithOffset(new Date("2027-01-01T02:59:59.000Z"))).toBe(
      "2026-12-31T23:59:59-03:00",
    );
  });

  it("toLocalInputValue", () => {
    expect(toLocalInputValue(instant)).toBe("2026-12-05T21:00");
  });

  it("vai e volta sem perder o instante", () => {
    for (const text of [
      "2026-12-05T21:00",
      "2027-01-01T00:00",
      "2028-02-29T23:59",
      "9999-12-31T23:59",
    ]) {
      const date = parseLocalDateTime(text);
      expect(date).not.toBeNull();
      expect(toLocalInputValue(date as Date)).toBe(text);
    }
    expect(new Date(toIsoWithOffset(instant)).getTime()).toBe(
      instant.getTime(),
    );
  });
});
