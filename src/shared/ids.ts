import { randomInt } from "node:crypto";

// Base32 em minúsculas (RFC 4648): letras de a a z e dígitos de 2 a 7.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const RANDOM_LENGTH = 12;

/**
 * Gera um identificador `<prefix>_<12 caracteres aleatórios>`.
 * Prefixos em uso: `usr` (conta), `ses` (sessão), `evt` (evento), `tkt` (ingresso),
 * `chg` (cobrança do gateway simulado).
 */
export function newId(prefix: string): string {
  let random = "";
  for (let i = 0; i < RANDOM_LENGTH; i++) {
    random += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `${prefix}_${random}`;
}

const SAFE_ID = /^[A-Za-z0-9_]{1,64}$/;

/**
 * Diz se um id recebido de fora (rota, formulário, API) pode ir a uma consulta.
 * Todo id do produto sai de `newId` e passa aqui; o que não passa não existe,
 * e nem chega ao banco (o Postgres recusa, por exemplo, texto com NUL).
 */
export function isSafeId(value: unknown): value is string {
  return typeof value === "string" && SAFE_ID.test(value);
}
