# Plano: F06 Painel

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit. **Faça o commit da etapa 1 assim que ela passar**: esta wave é paralela e os commits das três branches precisam se sobrepor no tempo.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Tipo e contagens por status | `src/features/painel/dashboard.ts` | Confirmados, Pendentes e Estornados testados com um ingresso de cada status |
| 2 | Check-ins, receita e vagas | `src/features/painel/dashboard.ts` | Os seis números testados, inclusive preços diferentes, estornado com check-in e evento cancelado |
| 3 | Leitura consistente | `src/features/painel/dashboard.ts`, `dashboard.consistency.test.ts` | O teste de leitura durante rajada de compras passa |
| 4 | Seção da página de gestão | `src/features/eventos/sections/dashboard-section.tsx` | Painel na página de gestão, com os rótulos e os `data-metric`, com teste |
| 5 | Documentação | `README.md`, `AGENTS.md` | Painel descrito no README |

Ao final, suba o produto e percorra os itens do contrato uma vez, antes de entregar para a avaliação.

Em `README.md` e `AGENTS.md`, acrescente só as suas linhas e não reorganize o resto: F04 e F05 editam os mesmos arquivos ao mesmo tempo. Não toque em `checkin-section.tsx`, em `pages.tsx` nem em `src/app.tsx`.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| Somar estornado ou pendente na receita | Teste com um ingresso de cada status e valores diferentes |
| Receita por preço atual do evento | Teste com dois ingressos confirmados de preços diferentes |
| Contar check-in de ingresso estornado | Teste com ingresso `REFUNDED` e marca de check-in |
| Refazer a conta de vagas no painel | Vagas vêm só de `availableSeats`; teste de evento cancelado espera zero |
| Números de instantes diferentes | Teste de consistência durante rajada |
| Espaço não separável na receita | Teste compara com o texto literal `R$ 350,00` |
