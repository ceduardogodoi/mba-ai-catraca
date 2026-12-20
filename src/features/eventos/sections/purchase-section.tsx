import { availableSeats } from "../../compra/seats.js";
import type { PurchaseSectionProps } from "./props.js";

// Espaço da compra na página pública do evento. A feature F03 é a dona deste
// arquivo. A compra segue enviar, redirecionar, ler: `POST
// /eventos/:id/comprar` responde `303` para esta página com o resultado em
// `?compra=`, e a seção lê `query` para mostrar a mensagem.
export async function PurchaseSection({
  event,
  db,
  user,
  query,
}: PurchaseSectionProps) {
  const seats = await availableSeats(db, event);
  const result = query.get("compra");
  const soldOut = seats === 0 || result === "esgotado";

  return (
    <section>
      <h2>Ingressos</h2>
      <p>Vagas disponíveis: {seats}</p>
      {result === "cartao-invalido" && (
        <p role="alert">Número de cartão inválido: informe 16 dígitos</p>
      )}
      {soldOut ? (
        <p>
          <strong>Ingressos esgotados</strong>
        </p>
      ) : user === null ? (
        <p>
          <a href={`/entrar?next=/eventos/${event.id}`}>Entre para comprar</a>
        </p>
      ) : user.role === "ORGANIZER" ? (
        <p>Organizadores não compram ingressos.</p>
      ) : (
        <form method="post" action={`/eventos/${event.id}/comprar`}>
          <p>
            <label for="cardNumber">Número do cartão</label>
            <input
              id="cardNumber"
              name="cardNumber"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              required
            />
          </p>
          <button type="submit">Comprar</button>
        </form>
      )}
    </section>
  );
}
