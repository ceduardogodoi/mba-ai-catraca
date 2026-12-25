import { createHash, timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../../shared/http.js";

/** A chave de parceiro do modo padrão, documentada no README. */
export const DEFAULT_PARTNER_API_KEY = "pk_catraca_demo_2026";

function sha256(text: string): Buffer {
  return createHash("sha256").update(text, "utf8").digest();
}

/**
 * Compara a chave recebida com a esperada em tempo constante. Os dois valores
 * passam por SHA-256 antes, então o tempo não depende do tamanho de nenhum
 * deles. Nada é aparado nem normalizado: a chave vale exatamente como é.
 */
export function isPartnerKey(received: unknown, expected: string): boolean {
  if (typeof received !== "string" || received === "" || expected === "") {
    return false;
  }
  return timingSafeEqual(sha256(received), sha256(expected));
}

/**
 * Exige o cabeçalho `X-Api-Key` com a chave de parceiro. Sem o cabeçalho, com
 * valor vazio ou diferente, responde `401` com `{"error":"unauthorized"}` e
 * nada mais roda: nem leitura de corpo, nem consulta ao banco. Um cabeçalho
 * repetido chega como `a, b` e por isso nunca é igual à chave.
 */
export function requirePartnerKey(apiKey: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!isPartnerKey(c.req.header("X-Api-Key"), apiKey)) {
      return c.json({ error: "unauthorized" }, 401);
    }
    await next();
  });
}
