import type { Db } from "../../../db/prisma.js";
import type { CurrentUser } from "../../../shared/http.js";
import type { EventRecord } from "../events.js";

/** Props das seções da página de gestão: check-in, painel e cancelamento. */
export type SectionProps = {
  event: EventRecord;
  db: Db;
  // Parâmetros da query string da página, para mostrar o resultado de uma
  // ação depois do redirecionamento (ex.: ?checkin=...).
  query: URLSearchParams;
};

/** Props do espaço da compra na página pública do evento. */
export type PurchaseSectionProps = SectionProps & {
  /** Quem está vendo a página: participante, organizador ou visitante (`null`). */
  user: CurrentUser | null;
};
