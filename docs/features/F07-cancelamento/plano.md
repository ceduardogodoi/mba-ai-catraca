# Plano: F07 Cancelamento

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Serviço de cancelamento | `src/features/cancelamento/cancel.ts` | Os casos de `cancelEvent` e a resposta tardia do gateway testados |
| 2 | Concorrência | `src/features/cancelamento/cancel.concurrency.test.ts` | Os dois cenários repetidos 20 vezes passam |
| 3 | Rota | `src/features/cancelamento/routes.ts`, `src/app.tsx` | Cada chave e os quatro tipos de visitante testados |
| 4 | Seção da página de gestão | `src/features/eventos/sections/cancel-section.tsx` | Conteúdo por status e mensagens testados; o teste da página de gestão de F02 deixa de esperar `Disponível em breve.` |
| 5 | Integração com as outras features | `src/features/cancelamento/integration.test.ts` | X-11 a X-15 testados com as features de verdade, sem estado montado no banco |
| 6 | Documentação | `README.md`, `AGENTS.md` | Cancelamento descrito no README |

Ao final, suba o produto e percorra os itens do contrato uma vez, antes de entregar para a avaliação. Vários itens esperam o cartão lento, de 30 a 40 segundos.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| Ler o status antes da trava | Teste de concorrência com compras: sobra ingresso ocupando vaga em evento cancelado |
| Transicionar ingressos fora da transação do evento | O mesmo teste; a transição usa o `tx` recebido de `$transaction` |
| Alterar status de ingresso direto, sem `refundAndCancelTickets` | Revisão: a feature não tem `ticket.update` |
| Uma feature anterior não tratar o evento cancelado pela ação real | Os testes de integração da etapa 5 usam a ação, não o banco |
| Cancelar duas vezes tocar de novo nos ingressos | Teste de evento já cancelado com um ingresso confirmado inserido depois |
