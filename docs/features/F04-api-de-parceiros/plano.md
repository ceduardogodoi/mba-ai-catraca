# Plano: F04 API de parceiros

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit. **Faça o commit da etapa 1 assim que ela passar**: esta wave é paralela e os commits das três branches precisam se sobrepor no tempo.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Chave de parceiro | `src/features/parceiros/auth.ts`, `src/config.ts` | Middleware e comparação em tempo constante testados; `partnerApiKey` na configuração |
| 2 | Listagem de eventos | `src/features/parceiros/routes.ts`, `src/app.tsx`, `src/server.ts` | `GET /api/partner/events` com as chaves exatas e `401` sem chave, com teste de rota |
| 3 | Compra | `src/features/parceiros/routes.ts` | `202`, cada corpo inválido, evento indisponível, sem vaga e a ordem dos erros testados |
| 4 | Consulta de ingresso | `src/features/parceiros/routes.ts` | Chaves exatas, cada status, `checkedIn` e `404` testados |
| 5 | Concorrência | `src/features/parceiros/routes.concurrency.test.ts` | A rajada repetida 20 vezes passa |
| 6 | Documentação | `README.md`, `AGENTS.md` | Chave de parceiro na seção Credenciais do README; variável `PARTNER_API_KEY` no `AGENTS.md` |

Ao final, suba o produto e percorra os itens do contrato uma vez, antes de entregar para a avaliação.

Em `src/app.tsx`, `README.md` e `AGENTS.md`, acrescente só as suas linhas e não reorganize o resto: F05 e F06 editam os mesmos arquivos ao mesmo tempo.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| Middleware da chave não cobrir rota inexistente | Teste de `GET /api/partner/qualquer` sem chave esperando `401` |
| Validar o evento antes do corpo | Teste de corpo inválido com evento inexistente esperando `422` |
| Chaves a mais ou a menos no JSON | Testes comparam `Object.keys` ordenado, não só os valores |
| `startsAt` em UTC (`Z`) em vez de `-03:00` | Teste com o texto literal esperado |
| Rajada devolver `500` por espera de conexão | O teste de concorrência exige só `202` e `409` |
