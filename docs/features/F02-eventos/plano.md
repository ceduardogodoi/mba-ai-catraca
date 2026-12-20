# Plano: F02 Eventos

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Dinheiro e datas | `src/shared/money.ts`, `src/shared/datetime.ts` | As seis funções da spec têm teste, inclusive os formatos recusados |
| 2 | Modelo de dados | `prisma/models/f02_eventos.prisma`, relação em `f01_contas.prisma`, migração `f02_eventos` com os `CHECK` | A migração cria `events`; os `CHECK` recusam lotação 0 e preço 0 em teste |
| 3 | Trava, vagas ocupadas e serviços | `lock.ts`, `occupancy.ts`, `events.ts` em `src/features/eventos/`, `src/test/events.ts` | Criar, editar e publicar testados com todas as validações, o caso cancelado, a lotação mínima e a trava |
| 4 | Guarda de dono | `src/features/eventos/ownership.ts` | Os quatro tipos de visitante testados; `404` idêntico para inexistente e alheio |
| 5 | Área do organizador | `src/features/eventos/routes.tsx`, `pages.tsx`, `sections/`, `src/features/contas/routes.tsx`, `src/app.tsx` | Lista, criação, página de gestão com as quatro seções, edição e publicação funcionando, com teste de rota; `/organizador` servido por esta feature |
| 6 | Vitrine e página pública | `src/features/eventos/routes.tsx`, `pages.tsx`, `sections/purchase-section.tsx`, `src/app.tsx` | Vitrine só com publicados; página pública `404` para rascunho e cancelado |
| 7 | Documentação | `AGENTS.md`, `README.md` | Regra dos `CHECK` na migração e das seções da página de gestão no `AGENTS.md` |

Ao final, suba o produto com `npm run up` e percorra os itens do contrato uma vez, antes de entregar para a avaliação.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| Mover `/organizador` quebrar os testes de F01 | Os testes de rota de `src/features/contas/` falham nos gates; ajuste-os para a nova página, mantendo o título `Área do organizador` |
| `Intl` inserir espaço não separável no preço | Teste de `formatCents` compara com o texto literal `R$ 100,00` |
| Conversão de data depender do fuso do container | Teste de ida e volta com o instante em UTC esperado, escrito à mão |
| `FOR UPDATE` fora de transação não travar nada | Teste de `lockEvent` com duas transações concorrentes |
| Tipagem de `c.var.event` não chegar às rotas | Erro de tipo ao ler `c.var.event`; resolver na etapa 4, antes das páginas |
| Número enorme em `capacity` causar `500` | Teste de rota com `capacity=99999999999` esperando `422` |
