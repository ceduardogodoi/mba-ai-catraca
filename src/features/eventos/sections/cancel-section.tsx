import {
  CANCEL_MESSAGES,
  type CancelNotice,
  noticeFromQueryKey,
} from "../../cancelamento/cancel.js";
import type { EventRecord } from "../events.js";
import type { SectionProps } from "./props.js";

// Uma mensagem que o estado atual do evento desmente não é mostrada: um
// endereço antigo ou montado à mão não anuncia `Evento cancelado.` em um
// evento que continua publicado, nem `Só evento publicado...` em um publicado.
function noticeFor(
  event: EventRecord,
  query: URLSearchParams,
): CancelNotice | null {
  const notice = noticeFromQueryKey(query.get("cancelamento"));
  if (notice === "cancelled" && event.status !== "CANCELLED") {
    return null;
  }
  if (notice === "not_published" && event.status === "PUBLISHED") {
    return null;
  }
  return notice;
}

// Seção `Cancelamento` da página de gestão. A feature F07 é a dona deste
// arquivo. O cancelamento segue enviar, redirecionar, ler: `POST
// /organizador/eventos/:id/cancelar` responde `303` para esta página com o
// resultado em `?cancelamento=`, e a seção lê `query` para mostrar a mensagem.
// O formulário só aparece em evento publicado (R11): rascunho não é cancelado,
// e o cancelamento não se repete nem se desfaz.
export async function CancelSection({ event, query }: SectionProps) {
  // Só as chaves da lista fechada viram mensagem; o resto não mostra nada.
  const notice = noticeFor(event, query);

  return (
    <section>
      <h2>Cancelamento</h2>
      {notice && <p role="status">{CANCEL_MESSAGES[notice]}</p>}
      {event.status === "PUBLISHED" && (
        <>
          <p>
            O cancelamento é irreversível: o evento sai da vitrine, os ingressos
            confirmados são estornados e os pendentes são cancelados.
          </p>
          <form
            method="post"
            action={`/organizador/eventos/${event.id}/cancelar`}
          >
            <p>
              <input
                id="confirm"
                name="confirm"
                type="checkbox"
                value="sim"
                required
              />{" "}
              <label for="confirm">Confirmo o cancelamento deste evento</label>
            </p>
            <button type="submit">Cancelar evento</button>
          </form>
        </>
      )}
      {event.status === "DRAFT" && (
        <p>Só evento publicado pode ser cancelado.</p>
      )}
      {event.status === "CANCELLED" && (
        <p>
          Este evento foi cancelado. Os ingressos confirmados foram estornados e
          os pendentes foram cancelados.
        </p>
      )}
    </section>
  );
}
