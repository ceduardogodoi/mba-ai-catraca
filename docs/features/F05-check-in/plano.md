# Plano: F05 Check-in

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit. **Faça o commit da etapa 1 assim que ela passar**: esta wave é paralela e os commits das três branches precisam se sobrepor no tempo.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Resultados e mensagens | `src/features/checkin/checkin.ts` | `CheckinOutcome` e `CHECKIN_MESSAGES` com as mensagens literais, com teste |
| 2 | Serviço de check-in | `src/features/checkin/checkin.ts` | Os cinco resultados, a precedência e a normalização testados |
| 3 | Concorrência | `src/features/checkin/checkin.concurrency.test.ts` | A rajada repetida 20 vezes passa |
| 4 | Rota | `src/features/checkin/routes.ts`, `src/app.tsx` | Redirecionamento com cada chave e os quatro tipos de visitante testados |
| 5 | Seção da página de gestão | `src/features/eventos/sections/checkin-section.tsx` | Formulário e mensagens na página de gestão, com teste |
| 6 | Documentação | `README.md`, `AGENTS.md` | Check-in descrito no README |

Ao final, suba o produto e percorra os itens do contrato uma vez, antes de entregar para a avaliação.

Em `src/app.tsx`, `README.md` e `AGENTS.md`, acrescente só as suas linhas e não reorganize o resto: F04 e F06 editam os mesmos arquivos ao mesmo tempo. Não toque em `dashboard-section.tsx` nem em `pages.tsx`.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| Avaliar a regra 2 antes da 1 | Teste de código de outro evento em evento cancelado esperando `invalid` |
| Dois check-ins simultâneos liberarem a entrada | O teste de concorrência exige exatamente um `admitted` |
| Mensagem com diferença de acento ou caixa | Os testes comparam com o texto literal do PRD |
| Ler o evento fora da transação | O serviço recebe o id e lê o evento depois de `lockEvent` |
