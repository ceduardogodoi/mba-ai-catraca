import type { SectionProps } from "./props.js";

// Seção `Painel` da página de gestão. A feature F06 é a dona deste arquivo: troca o
// conteúdo abaixo e não mexe nas outras seções nem em `pages.tsx`. A ação da
// seção responde `303` para a página de gestão, com o resultado na query
// string, e a seção lê `query` para mostrar a mensagem.
export async function DashboardSection(_props: SectionProps) {
  return (
    <section>
      <h2>Painel</h2>
      <p>Disponível em breve.</p>
    </section>
  );
}
