# Spec: F04 API de parceiros

| | |
|---|---|
| Feature | F04 |
| Wave | 4 (paralela, com F05 e F06) |
| PRD | [docs/PRD.md](../../PRD.md), seção 2.5 (contrato fixo), critérios F04-C01 a F04-C08 e os critérios cross-feature X-05 e X-06 |

## Escopo

Entrega as três rotas do contrato fixo da API de parceiros e a autenticação por chave. Não cria regra de negócio nova: lista o que F02 define como evento à venda, compra pelo serviço único de F03 e lê o ingresso de F03.

Fica de fora: gestão de chaves (existe uma, por configuração), paginação, limite de requisições e qualquer rota além das três.

## Consome

| De | O quê | Onde |
|---|---|---|
| F02 | `listEventsOnSale` | `src/features/eventos/events.ts` |
| F02 | `toIsoWithOffset` | `src/shared/datetime.ts` |
| F03 | `purchaseTicket`, `isValidCardNumber` | `src/features/compra/purchase.ts` |
| F03 | `availableSeatsByEvent` | `src/features/compra/seats.ts` |
| F03 | `findTicketById`, `toApiStatus` | `src/features/compra/tickets.ts` |
| F03 | `c.var.gateway` | `src/shared/http.ts` |
| F03 | `createTestTicket`, `settleGateway`, `instantGateway` | `src/test/tickets.ts` |

Nos testes, `settleGateway` é sempre chamado com o `eventId` do próprio teste.

## Provê

A pasta da feature é `src/features/parceiros/`.

| Export | Arquivo | Comportamento |
|---|---|---|
| `parceirosRoutes({ apiKey })` | `routes.ts` | Fábrica de rotas `Hono<AppEnv>`, montada em `src/app.tsx` com uma linha |
| `DEFAULT_PARTNER_API_KEY` | `auth.ts` | `pk_catraca_demo_2026`, a chave do modo padrão |
| `requirePartnerKey(apiKey)` | `auth.ts` | Middleware da chave |

`createApp` passa a aceitar `partnerApiKey?` em `AppDeps`, com `DEFAULT_PARTNER_API_KEY` como padrão. `loadConfig` ganha `partnerApiKey`, lida de `PARTNER_API_KEY`, com o mesmo padrão; `src/server.ts` repassa. O `compose.yaml` não define a variável.

## Decisões técnicas

1. **A chave é verificada antes de tudo**, por um middleware aplicado a `/api/partner/*`. Sem o cabeçalho, com valor vazio ou diferente, a resposta é `401` com `{"error":"unauthorized"}`, inclusive para rota inexistente sob o prefixo, método não suportado, corpo inválido e id inexistente.
2. **Comparação da chave em tempo constante**, com `timingSafeEqual` sobre o SHA-256 dos dois valores (o que também resolve tamanhos diferentes).
3. **Chave padrão embutida.** O brief pede que o produto suba sem nenhuma configuração, com a chave documentada no README. A variável `PARTNER_API_KEY` permite trocar.
4. **O corpo da compra é lido como texto e interpretado com `JSON.parse`**, sem depender do `Content-Type`. JSON malformado, corpo vazio e qualquer valor que não seja um objeto são corpo inválido. A validação dos campos usa Zod.
5. **Validação estrita, sem aparar.** `buyerEmail` e `cardNumber` precisam ser texto. O cartão passa por `isValidCardNumber` como veio: espaço nas pontas é inválido. O e-mail é validado pelo formato e tem no máximo 254 caracteres. Campos extras são ignorados.
6. **A ordem dos erros do brief é a ordem do código:** chave; corpo; e só então `purchaseTicket`, que devolve evento indisponível antes de falta de vaga. O id do evento não é consultado enquanto o corpo for inválido.
7. **Toda resposta sob `/api/partner` é JSON.** Rota inexistente com chave válida responde `404` com `{"error":"not_found"}`. Um erro inesperado responde `500` com `{"error":"internal_error"}`, sem detalhe.
8. **A API não usa sessão.** Cookie de login não substitui a chave nem muda o resultado.
9. **Compra de parceiro nunca tem conta.** `buyerUserId` é sempre `null`, mesmo quando o e-mail é o de um participante.

## Modelo de dados

Nenhuma tabela ou coluna nova. Sem migração.

## Rotas

Todas exigem `X-Api-Key`. Os formatos são os da seção 2.5 do PRD.

| Método e caminho | Sucesso | Erros, na ordem |
|---|---|---|
| `GET /api/partner/events` | `200` com a lista | `401` |
| `POST /api/partner/events/:eventId/purchases` | `202` com `ticketId`, `code` e `status` igual a `pending` | `401`; `422 invalid_request`; `404 event_not_available`; `409 sold_out` |
| `GET /api/partner/tickets/:ticketId` | `200` com `ticketId`, `code`, `eventId`, `status` e `checkedIn` | `401`; `404 ticket_not_found` |

- **Lista:** um objeto por evento de `listEventsOnSale`, na mesma ordem, com exatamente as chaves `id`, `name`, `startsAt`, `priceCents` e `availableSeats`. `startsAt` vem de `toIsoWithOffset`; `availableSeats`, de `availableSeatsByEvent`, em uma consulta para a lista inteira.
- **Ingresso:** `status` vem de `toApiStatus`; `checkedIn` é verdadeiro quando `checkedInAt` não é nulo. Vale para ingresso de qualquer canal.
- **Corpo dos erros:** exatamente `{"error":"<código>"}`, sem outras chaves.

## Regras e casos de borda

- **Corpo inválido (422):** campo faltando; `buyerEmail` mal formado ou que não é texto; `cardNumber` que não é texto de 16 dígitos ASCII (inclui número JSON, cartão com espaços e cartão de 15 ou 17 dígitos); JSON malformado; corpo vazio; corpo que é lista, texto, número ou `null`.
- **Evento indisponível (404):** inexistente, rascunho, cancelado ou id inseguro. A resposta é a mesma nos quatro casos.
- **Sem vaga (409):** devolvido por `purchaseTicket`, que conta dentro da trava do evento.
- **Rajada (R07):** a rota não acrescenta nada à garantia de F03. Sob 30 compras simultâneas só saem `202` e `409`.
- **Id de ingresso inseguro ou inexistente:** `404 ticket_not_found`.
- **Entrada hostil:** corpo enorme, chaves como `__proto__`, ids com caracteres de controle e cabeçalho da chave repetido não causam `500`.

## Estratégia de testes

Todos contra o Postgres real, pela aplicação montada com `instantGateway()`.

| Alvo | O que cobre |
|---|---|
| Chave | Ausente, vazia, errada, com outra caixa, com espaço a mais; nas três rotas, em rota inexistente sob o prefixo, e combinada com corpo inválido e id inexistente |
| Lista | Só publicados; chaves exatas; `startsAt` com `-03:00`; `availableSeats` caindo com ingresso pendente e confirmado e voltando com recusa; evento cancelado fora |
| Compra | `202` com as três chaves; ingresso `PARTNER`, sem conta, com o preço do evento; cada caso de corpo inválido; os três casos de evento indisponível; sem vaga |
| Ordem dos erros | Corpo inválido com evento inexistente dá `422`; corpo inválido em evento esgotado dá `422`; corpo válido em evento cancelado e esgotado dá `404` |
| Ingresso | Chaves exatas; cada status traduzido; `checkedIn` verdadeiro com a marca; ingresso da vitrine; inexistente e id hostil |
| **Concorrência** (`routes.concurrency.test.ts`) | 30 compras simultâneas pela rota em evento de lotação 5: exatamente 5 `202` e 25 `409`, nenhum outro status. **Repetido 20 vezes, cada uma em evento novo** |
