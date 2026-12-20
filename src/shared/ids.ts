import { randomInt } from "node:crypto";

// Base32 em minúsculas (RFC 4648): letras de a a z e dígitos de 2 a 7.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const RANDOM_LENGTH = 12;

/**
 * Gera um identificador `<prefix>_<12 caracteres aleatórios>`.
 * Prefixos em uso: `usr` (conta), `ses` (sessão), `evt` (evento), `tkt` (ingresso).
 */
export function newId(prefix: string): string {
  let random = "";
  for (let i = 0; i < RANDOM_LENGTH; i++) {
    random += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `${prefix}_${random}`;
}
