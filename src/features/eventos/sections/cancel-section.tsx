import type { SectionProps } from "./props.js";

// Seção `Cancelamento` da página de gestão. A feature F07 é a dona deste arquivo: troca o
// conteúdo abaixo e não mexe nas outras seções nem em `pages.tsx`. A ação da
// seção responde `303` para a página de gestão, com o resultado na query
// string, e a seção lê `query` para mostrar a mensagem.
export async function CancelSection(_props: SectionProps) {
  return (
    <section>
      <h2>Cancelamento</h2>
      <p>Disponível em breve.</p>
    </section>
  );
}
