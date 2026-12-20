// Dinheiro é inteiro em centavos no banco e na API; a interface mostra reais.
// Nada aqui usa ponto flutuante nem `Intl`.

// Com vírgula: a vírgula é o separador decimal e os pontos são de milhar.
const WITH_COMMA = /^(\d+|\d{1,3}(?:\.\d{3})+),(\d{1,2})$/;
// Sem vírgula: o ponto, se houver, é o separador decimal.
const WITHOUT_COMMA = /^(\d+)(?:\.(\d{1,2}))?$/;

// Bem além de qualquer preço real, e ainda um inteiro exato em `number`.
const MAX_INTEGER_DIGITS = 12;

/**
 * Converte o texto do formulário em centavos inteiros: `100`, `100,00`,
 * `100.00` e `1.234,56` valem; no máximo duas casas decimais. Devolve `null`
 * para qualquer outro texto, inclusive valores negativos.
 */
export function parseReaisToCents(text: string): number | null {
  const value = text.trim();
  const match = WITH_COMMA.exec(value) ?? WITHOUT_COMMA.exec(value);
  if (!match) {
    return null;
  }
  const integer = (match[1] ?? "").replaceAll(".", "").replace(/^0+(?=\d)/, "");
  if (integer.length > MAX_INTEGER_DIGITS) {
    return null;
  }
  const decimals = (match[2] ?? "").padEnd(2, "0");
  return Number(integer) * 100 + Number(decimals);
}

/**
 * Formata centavos como `R$ 1.234,56`: espaço comum (U+0020) depois de `R$`,
 * ponto de milhar e vírgula decimal.
 */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(Math.trunc(cents));
  const integer = Math.floor(absolute / 100)
    .toString()
    .replace(/\B(?=(\d{3})+$)/g, ".");
  const decimals = (absolute % 100).toString().padStart(2, "0");
  return `${sign}R$ ${integer},${decimals}`;
}
