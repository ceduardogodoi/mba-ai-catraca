import type { SectionProps } from "./props.js";

// Seção `Check-in` da página de gestão. A feature F05 é a dona deste arquivo: troca o
// conteúdo abaixo e não mexe nas outras seções nem em `pages.tsx`. A ação da
// seção responde `303` para a página de gestão, com o resultado na query
// string, e a seção lê `query` para mostrar a mensagem.
export async function CheckinSection(_props: SectionProps) {
  return (
    <section>
      <h2>Check-in</h2>
      <p>Disponível em breve.</p>
    </section>
  );
}
