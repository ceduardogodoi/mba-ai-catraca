import type { DbTx } from "../../db/prisma.js";

// Vagas ocupadas do evento (R05). F02 devolve 0, porque ainda não há
// ingressos. F03 troca o corpo desta função pela contagem de ingressos
// pendentes e confirmados; nenhum outro lugar do código faz essa conta.
export async function countOccupiedSeats(
  _tx: DbTx,
  _eventId: string,
): Promise<number> {
  return 0;
}
