# Spec: F07 Cancelamento

| | |
|---|---|
| Feature | F07 |
| Wave | 5 |
| PRD | [docs/PRD.md](../../PRD.md), regra R11, critérios F07-C01 a F07-C07 e os critérios cross-feature X-11 a X-15 |

## Escopo

Entrega a ação de cancelar um evento publicado e o seu efeito sobre os ingressos. É a última feature: quase tudo o que o cancelamento precisa já existe, e o trabalho principal é juntar as peças em uma transação e provar que elas se encontram direito.

| O que já existe | Feature |
|---|---|
| Status `CANCELLED` tratado: fora da vitrine, sem edição, sem publicação | F02 |
| Trava do evento | F02 |
| Compra recusada em evento cancelado; vagas zero; transição dos ingressos; resposta tardia do gateway ignorada | F03 |
| Listagem e compra pela API sem o evento cancelado | F04 |
| `Evento cancelado` no check-in | F05 |
| Painel com vagas zero e estornados | F06 |

Fica de fora: cancelar rascunho, desfazer o cancelamento, estorno em gateway real, aviso aos compradores e cancelamento de ingresso individual.

## Consome

| De | O quê | Onde |
|---|---|---|
| F02 | `lockEvent` | `src/features/eventos/lock.ts` |
| F02 | `requireOwnedEvent`, `OwnedEventEnv` | `src/features/eventos/ownership.ts` |
| F02 | `sections/cancel-section.tsx` e `SectionProps` | F07 é a dona do arquivo e troca o conteúdo |
| F03 | `refundAndCancelTickets` | `src/features/compra/transitions.ts` |
| F03 | `purchaseTicket`, `settleGateway`, `instantGateway`, `createTestTicket` | Testes |
| F04, F05, F06 | Rotas da API, `checkIn` e `getDashboard` | Só nos testes de integração e no contrato |

## Provê

A pasta da feature é `src/features/cancelamento/`.

```ts
// src/features/cancelamento/cancel.ts
export type CancelResult =
  | { ok: true; alreadyCancelled: boolean; refunded: number; cancelled: number }
  | { ok: false; reason: "not_found" | "not_published" };

export async function cancelEvent(db: Db, eventId: string): Promise<CancelResult>;
```

`cancelamentoRoutes()` em `routes.ts` é a fábrica de rotas, montada em `src/app.tsx` com uma linha.

## Decisões técnicas

1. **O cancelamento é uma transação só.** `cancelEvent` chama `lockEvent`, confere o status, grava `CANCELLED` no evento e chama `refundAndCancelTickets`, tudo dentro de `db.$transaction`. Quando a requisição responde, o evento e todos os ingressos já estão no estado final. O brief dá 10 segundos; aqui não há janela.
2. **A trava do evento é o que impede o cruzamento.** Compra, resposta do gateway, edição de lotação e check-in usam a mesma trava. Uma compra que chegou antes entra e é cancelada junto; uma que chega depois encontra o evento cancelado e é recusada. Não existe ingresso que escape entre as duas.
3. **A resposta tardia do gateway já está resolvida em F03**: `applyGatewayResponse` só muda ingresso pendente. F07 não acrescenta nada; só prova, com teste e no contrato.
4. **F07 não muda status de ingresso por conta própria.** Usa `refundAndCancelTickets`. É a regra 2 de domínio do `AGENTS.md`.
5. **Cancelar um evento já cancelado é aceito e não faz nada** (`alreadyCancelled: true`). Um duplo clique ou um reenvio do formulário não vira erro, e os ingressos não são tocados de novo.
6. **Confirmação explícita.** A ação é irreversível, então o formulário tem uma caixa de confirmação obrigatória, e a rota só cancela com `confirm=sim`. Sem ela, nada acontece.
7. **Enviar, redirecionar, ler**, como as outras seções: o `POST` responde `303` para a página de gestão, com `?cancelamento=<chave>`.

## Modelo de dados

Nenhuma tabela ou coluna nova. Sem migração.

## Rotas e telas

| Método e caminho | Quem acessa | O que faz |
|---|---|---|
| `POST /organizador/eventos/:id/cancelar` | Dono | Cancela o evento e responde `303` para `/organizador/eventos/:id?cancelamento=<chave>` |
| `GET /organizador/eventos/:id/cancelar` | Dono | `302` para a página de gestão, para a volta do login não cair em `404` |

### Resultado, chave e mensagem

| Situação | Efeito | Chave | Mensagem na seção |
|---|---|---|---|
| Sem `confirm=sim` | Nenhum | `confirme` | `Marque a confirmação para cancelar o evento.` |
| Evento em rascunho | Nenhum | `nao-publicado` | `Só evento publicado pode ser cancelado.` |
| Evento publicado, com confirmação | Evento cancelado, ingressos transicionados | `cancelado` | `Evento cancelado.` |
| Evento já cancelado, com confirmação | Nenhum | `cancelado` | `Evento cancelado.` |

A confirmação é verificada antes do status.

### Seção `Cancelamento`

Mantém o `<section>` e o `<h2>Cancelamento</h2>`. Quando a query traz uma chave válida em `cancelamento`, mostra a mensagem em `<p role="status">`. Depois, conforme o status do evento:

| Status | Conteúdo |
|---|---|
| Publicado | Aviso `O cancelamento é irreversível: o evento sai da vitrine, os ingressos confirmados são estornados e os pendentes são cancelados.`; formulário com a caixa `confirm` (valor `sim`, obrigatória, rótulo `Confirmo o cancelamento deste evento`) e o botão `Cancelar evento` |
| Rascunho | `Só evento publicado pode ser cancelado.` Sem formulário |
| Cancelado | `Este evento foi cancelado. Os ingressos confirmados foram estornados e os pendentes foram cancelados.` Sem formulário |

## Regras e casos de borda

- **Só publicado é cancelado (R11).** Rascunho devolve `not_published`, e o status é lido depois da trava.
- **Irreversível (R11).** Não existe rota que tire o evento de `CANCELLED`. A publicação e a edição de um evento cancelado já são rejeitadas por F02.
- **Ingressos (R11).** `CONFIRMED` vira `REFUNDED` e `PENDING` vira `CANCELLED`. `DECLINED` não muda. A marca de check-in não é apagada: o painel já deixa de contá-la, porque o ingresso não está mais confirmado.
- **Dono (R13).** A rota usa `requireOwnedEvent`. Outro organizador recebe a resposta de evento inexistente e nada muda. Visitante vai ao login; participante recebe `403`.
- **A página de gestão continua acessível ao dono** depois do cancelamento, com o rótulo `Cancelado`, o painel e o check-in, e sem edição, publicação nem novo cancelamento.
- **Entrada hostil:** id inseguro responde `404`; `confirm` com outro valor conta como ausente; nada responde `500`.

## Estratégia de testes

Todos contra o Postgres real. Os testes de integração usam as features de verdade, sem montar estado no banco: compram por `purchaseTicket` e pela rota da API, fazem check-in por `checkIn` e leem o painel por `getDashboard`.

| Alvo | O que cobre |
|---|---|
| `cancelEvent` | Publicado com ingressos de cada status; rascunho; inexistente; já cancelado sem tocar nos ingressos; contagens devolvidas |
| Resposta tardia | Compra com cobrança pendente, cancelamento, `settleGateway`: o ingresso continua `CANCELLED` e a cobrança é marcada como entregue |
| **Concorrência** (`cancel.concurrency.test.ts`) | 30 compras simultâneas a um cancelamento, seguidas de `settleGateway`: nenhum ingresso `PENDING` ou `CONFIRMED` no fim, e nenhuma compra aceita depois do cancelamento. **Repetido 20 vezes, cada uma em evento novo.** Um segundo cenário faz o mesmo com check-ins simultâneos |
| Rota | Cada chave; sem confirmação; dono, outro organizador (resposta idêntica à de inexistente, sem efeito), visitante e participante; `GET` |
| Seção | Conteúdo em publicado, rascunho e cancelado; cada chave; chave desconhecida não mostra nada |
| X-11 (F02) | Depois da ação: fora da vitrine, página pública `404`, edição e publicação `409` |
| X-12 (F03) | Compra pela vitrine recusada; vagas zero; `Meus ingressos` com `estornado` e `cancelado` |
| X-13 (F04) | Fora da listagem; compra `404 event_not_available`; consulta com `refunded` e `cancelled` |
| X-14 (F05) | Check-in de ingresso confirmado, já usado e pendente resulta em `Evento cancelado`; código de outro evento continua inválido |
| X-15 (F06) | Painel antes e depois: confirmados, pendentes, check-ins e receita zerados, vagas zero, estornados igual aos confirmados de antes |
