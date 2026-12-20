import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

const PREFIX = "scrypt";
const SALT_BYTES = 16;
const KEY_BYTES = 64;

/** Gera `scrypt$<salt em hex>$<hash em hex>`, com sal novo a cada chamada. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await scrypt(password, salt, KEY_BYTES);
  return `${PREFIX}$${salt.toString("hex")}$${key.toString("hex")}`;
}

/** Confere a senha contra um hash gravado. Hash em outro formato nunca confere. */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [prefix, saltHex, keyHex, ...rest] = stored.split("$");
  if (prefix !== PREFIX || !saltHex || !keyHex || rest.length > 0) {
    return false;
  }
  const expected = Buffer.from(keyHex, "hex");
  if (expected.length !== KEY_BYTES) {
    return false;
  }
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), KEY_BYTES);
  return timingSafeEqual(actual, expected);
}
