import {
  CHECKIN_MESSAGES,
  outcomeFromQueryKey,
} from "../../checkin/checkin.js";
import type { SectionProps } from "./props.js";

// Seção `Check-in` da página de gestão. A feature F05 é a dona deste arquivo.
// O check-in segue enviar, redirecionar, ler: `POST
// /organizador/eventos/:id/check-in` responde `303` para esta página com o
// resultado em `?checkin=`, e a seção lê `query` para mostrar a mensagem.
// O formulário aparece em qualquer status do evento, inclusive cancelado: a
// lista de R10 decide a mensagem.
export async function CheckinSection({ event, query }: SectionProps) {
  // Só as chaves da lista fechada viram mensagem; o resto não mostra nada.
  const outcome = outcomeFromQueryKey(query.get("checkin"));

  return (
    <section>
      <h2>Check-in</h2>
      {outcome && <p role="status">{CHECKIN_MESSAGES[outcome]}</p>}
      <form method="post" action={`/organizador/eventos/${event.id}/check-in`}>
        <p>
          <label for="code">Código do ingresso</label>
          <input
            id="code"
            name="code"
            type="text"
            autocomplete="off"
            required
          />
        </p>
        <button type="submit">Fazer check-in</button>
      </form>
    </section>
  );
}
