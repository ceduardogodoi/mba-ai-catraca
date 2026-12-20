# Plano: F03 Compra e vagas

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Modelo de dados | `prisma/models/f03_ingressos.prisma`, relações em `f01_contas.prisma` e `f02_eventos.prisma`, migração `f03_ingressos` com o `CHECK` | A migração cria `tickets` e `simulated_gateway_charges` |
| 2 | Ingresso, vagas e apoio aos testes | `tickets.ts`, `seats.ts` em `src/features/compra/`, `src/features/eventos/occupancy.ts`, `src/test/tickets.ts` | Contagem por status e vagas disponíveis testadas; lotação mínima de `updateEvent` testada com ingressos reais |
| 3 | Transições de status | `src/features/compra/transitions.ts` | As duas transições testadas em todos os status de origem |
| 4 | Gateway simulado e worker | `src/features/compra/gateway.ts`, `src/config.ts`, `src/server.ts` | Tabela de desfechos e atrasos testada; `processDueCharges` e o worker testados, inclusive entrega dupla e recriação |
| 5 | Serviço de compra e concorrência | `src/features/compra/purchase.ts`, `purchase.concurrency.test.ts` | Ordem das verificações testada; as duas rajadas repetidas 20 vezes passam |
| 6 | Rotas e telas | `routes.tsx`, `pages.tsx` em `src/features/compra/`, `sections/purchase-section.tsx`, `VitrinePage`, `src/shared/layout.tsx`, `src/shared/http.ts`, `src/app.tsx` | Compra pela página do evento, `Meus ingressos` e `Ingressos esgotados` funcionando, com teste de rota |
| 7 | Documentação | `AGENTS.md`, `README.md` | Decisões de R07 e do gateway no README; variáveis do gateway e interfaces providas no `AGENTS.md` |

Ao final, suba o produto com `npm run up` e percorra os itens do contrato uma vez, antes de entregar para a avaliação. Os itens com cartão lento levam mais de 40 segundos cada.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| Contar as vagas antes de travar o evento | O teste de rajada falha com mais de 5 ingressos; rode-o 20 vezes desde a etapa 5 |
| Usar `db` em vez de `tx` dentro da transação | A leitura sai por outra conexão, fora da trava; o teste de rajada falha de forma intermitente |
| Rajada estourar o tempo de espera por conexão | Respostas de erro em vez de `sold_out`; o teste exige zero erros |
| Violação de unicidade do código abortar a transação | Teste que força a colisão e espera a compra concluída na nova tentativa |
| Worker entregar a mesma cobrança duas vezes | Teste com duas chamadas simultâneas de `processDueCharges` |
| Worker rodando dentro dos testes e mudando ingressos de outros testes | `createApp` não inicia worker; só `server.ts` inicia. Os testes chamam `settleGateway` |
| Atraso padrão fora da faixa do brief | Teste das faixas com a escala padrão, sem esperar o tempo real |
| Ciclo de importação entre `eventos` e `compra` | `occupancy.ts` consulta o Prisma direto, sem importar de `compra` |
