/** Resultado da avaliação de um código no check-in, na ordem de R10. */
export type CheckinOutcome =
  "invalid" | "event_cancelled" | "not_confirmed" | "already_used" | "admitted";

/** Mensagens de R10, literais do brief (PRD, seção 2.3). */
export const CHECKIN_MESSAGES: Record<CheckinOutcome, string> = {
  invalid: "Ingresso inválido para este evento",
  event_cancelled: "Evento cancelado",
  not_confirmed: "Ingresso não confirmado",
  already_used: "Ingresso já utilizado",
  admitted: "Entrada liberada",
};
