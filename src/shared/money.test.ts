import { describe, expect, it } from "vitest";
import { formatCents, parseReaisToCents } from "./money.js";

describe("parseReaisToCents", () => {
  it.each([
    ["100", 10000],
    ["100,00", 10000],
    ["100.00", 10000],
    ["1.234,56", 123456],
    ["1234,56", 123456],
    ["1.234.567,89", 123456789],
    ["0,01", 1],
    ["0.01", 1],
    ["10,5", 1050],
    ["10.5", 1050],
    ["  80,00  ", 8000],
    ["0", 0],
    ["0,00", 0],
    ["007", 700],
    // Sem ponto flutuante: 0,29 * 100 em float daria 28,999...
    ["0,29", 29],
    ["1,15", 115],
    ["999999999999,99", 99999999999999],
  ])("aceita %j como %i centavos", (text, cents) => {
    expect(parseReaisToCents(text)).toBe(cents);
  });

  it.each([
    "",
    "   ",
    "abc",
    "-5",
    "+5",
    "10,999",
    "10.999",
    "1.234",
    "12.34,56",
    "1,234.56",
    "1.2345,00",
    ",50",
    "10,",
    "10.",
    "1e3",
    "0x10",
    "R$ 10,00",
    "10 00",
    "10,00,00",
    "１０",
    "NaN",
    "Infinity",
    "1000000000000",
    "9".repeat(400),
  ])("recusa %j", (text) => {
    expect(parseReaisToCents(text)).toBeNull();
  });
});

describe("formatCents", () => {
  it.each([
    [10000, "R$ 100,00"],
    [123456, "R$ 1.234,56"],
    [1, "R$ 0,01"],
    [0, "R$ 0,00"],
    [8000, "R$ 80,00"],
    [99999, "R$ 999,99"],
    [100000, "R$ 1.000,00"],
    [123456789012, "R$ 1.234.567.890,12"],
    [-1050, "-R$ 10,50"],
  ])("formata %i como %j", (cents, text) => {
    expect(formatCents(cents)).toBe(text);
  });

  it("usa espaço comum (U+0020) depois de R$", () => {
    expect(formatCents(10000).charCodeAt(2)).toBe(0x20);
    expect(formatCents(10000)).not.toMatch(/[\u00a0\u202f]/);
  });

  it("o texto formatado, sem o R$, volta aos mesmos centavos", () => {
    for (const cents of [1, 99, 100, 123456, 2147483647]) {
      expect(parseReaisToCents(formatCents(cents).slice(3))).toBe(cents);
    }
  });
});
