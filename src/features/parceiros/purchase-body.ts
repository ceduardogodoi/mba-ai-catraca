import { z } from "zod";
import { isValidCardNumber } from "../compra/purchase.js";

/** O corpo válido de uma compra pela API. */
export type PurchaseBody = { buyerEmail: string; cardNumber: string };

// Um corpo válido tem menos de 400 bytes (o e-mail vai até 254 caracteres).
// O que passa disto é inválido e não é guardado em memória.
export const MAX_BODY_BYTES = 16 * 1024;

// Validação estrita, sem aparar: os dois campos precisam ser texto, e o cartão
// vale como veio (espaço nas pontas é inválido). Campos extras são ignorados.
const purchaseBodySchema = z.object({
  buyerEmail: z.email().max(254),
  cardNumber: z.string().refine(isValidCardNumber),
});

/**
 * Interpreta o texto do corpo. Devolve `null` para JSON malformado, corpo
 * vazio, valor que não é objeto (lista, texto, número, `null`) e campo
 * faltando ou inválido.
 */
export function parsePurchaseBody(text: string): PurchaseBody | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Inclui o estouro de pilha de um JSON aninhado demais.
    return null;
  }
  const parsed = purchaseBodySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Lê o corpo da requisição como texto, sem depender do `Content-Type`, e o
 * interpreta. Um corpo maior que `MAX_BODY_BYTES` é lido até o fim, para o
 * cliente receber a resposta, mas descartado: é corpo inválido.
 */
export async function readPurchaseBody(
  request: Request,
): Promise<PurchaseBody | null> {
  if (!request.body) {
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = request.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size <= MAX_BODY_BYTES) {
        chunks.push(value);
      }
    }
  } catch {
    // Corpo que não dá para ler até o fim (conexão interrompida) é inválido.
    return null;
  }
  if (size > MAX_BODY_BYTES) {
    return null;
  }
  // Bytes que não são UTF-8 viram U+FFFD, e o texto falha adiante.
  return parsePurchaseBody(Buffer.concat(chunks).toString("utf8"));
}
