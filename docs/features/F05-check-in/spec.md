# Spec: F05 Check-in

| | |
|---|---|
| Feature | F05 |
| Wave | 4 (paralela, com F04 e F06) |
| PRD | [docs/PRD.md](../../PRD.md), regra R10, critérios F05-C01 a F05-C06 e os critérios cross-feature X-07 e X-08 |

## Escopo

Entrega o check-in na página de gestão: o campo, a avaliação do código na ordem de R10, as cinco mensagens e o registro da marca no ingresso.

Fica de fora: desfazer check-in, lista de presentes e leitura de QR code.

## Consome

| De | O quê | Onde |
|---|---|---|
| F02 | `requireOwnedEvent`, `OwnedEventEnv` | `src/features/eventos/ownership.ts` |
| F02 | `lockEvent` | `src/features/eventos/lock.ts` |
| F02 | `sections/checkin-section.tsx` e `SectionProps` | F05 é a dona do arquivo e troca o conteúdo |
| F03 | `findTicketByCode`, `normalizeTicketCode`, `TicketRecord` | `src/features/compra/tickets.ts` |
| F03 | Coluna `checked_in_at` do ingresso | F05 é quem escreve |
| F03 | `createTestTicket` | `src/test/tickets.ts` |

## Provê

A pasta da feature é `src/features/checkin/`.

```ts
// src/features/checkin/checkin.ts
export type CheckinOutcome =
  | "invalid" | "event_cancelled" | "not_confirmed" | "already_used" | "admitted";

export const CHECKIN_MESSAGES: Record<CheckinOutcome, string>;

// Avalia o código na ordem de R10 e, se a entrada for liberada, registra a marca.
export async function checkIn(db: Db, eventId: string, codeText: string): Promise<CheckinOutcome>;
```

`checkinRoutes()` em `routes.ts` é a fábrica de rotas, montada em `src/app.tsx` com uma linha.

## Decisões técnicas

1. **A avaliação roda em uma transação com o evento travado.** `checkIn` chama `lockEvent` e lê o evento e o ingresso depois da trava. Assim dois check-ins do mesmo código não se cruzam, e o cancelamento do evento (F07), que usa a mesma trava, não acontece no meio de uma avaliação.
2. **A marca é gravada por `updateMany` condicional**: `where` com o id, `status: CONFIRMED` e `checkedInAt: null`. Se nenhuma linha mudar, o resultado é `already_used`. É uma segunda garantia, além da trava.
3. **O evento vem do banco, dentro da transação**, não de `c.var.event`: o que a guarda carregou pode estar desatualizado quando a avaliação começa.
4. **O campo de check-in continua disponível em evento cancelado** (decisão do PRD), e vale a lista de R10. A seção não esconde o formulário.
5. **Enviar, redirecionar, ler.** O `POST` responde `303` para a página de gestão com `?checkin=<chave>`, e a seção traduz a chave na mensagem. A chave vem de uma lista fechada; valor desconhecido na query não mostra nada.
6. **O check-in não é status.** A feature só escreve `checked_in_at` e nunca toca em `status`.

## Modelo de dados

Nenhuma tabela ou coluna nova. Sem migração.

## Rotas e telas

| Método e caminho | Quem acessa | O que faz |
|---|---|---|
| `POST /organizador/eventos/:id/check-in` | Dono | Avalia o campo `code` e responde `303` para `/organizador/eventos/:id?checkin=<chave>` |

### Resultado, chave e mensagem

A primeira situação verdadeira, nesta ordem, define o resultado.

| # | Situação | Resultado | Chave na query | Mensagem |
|---|---|---|---|---|
| 1 | O código não existe ou é de outro evento | `invalid` | `invalido` | `Ingresso inválido para este evento` |
| 2 | O evento está cancelado | `event_cancelled` | `evento-cancelado` | `Evento cancelado` |
| 3 | O ingresso não está confirmado | `not_confirmed` | `nao-confirmado` | `Ingresso não confirmado` |
| 4 | O ingresso já passou pelo check-in | `already_used` | `ja-utilizado` | `Ingresso já utilizado` |
| 5 | Nenhuma das anteriores | `admitted` | `liberada` | `Entrada liberada` |

As mensagens são literais do brief, com acentos.

### Seção `Check-in`

Mantém o `<section>` e o `<h2>Check-in</h2>`. Mostra um formulário com o campo `code` (rótulo `Código do ingresso`) e o botão `Fazer check-in`, que envia para a rota acima. Quando a query traz uma chave válida em `checkin`, mostra a mensagem em `<p role="status">`, antes do formulário.

## Regras e casos de borda

- **Normalização:** o código passa por `normalizeTicketCode` (apara espaços e passa para maiúsculas) antes da busca.
- **Código vazio, ausente, enorme ou com caracteres fora do alfabeto:** resultado `invalid`, sem erro.
- **Ingresso de outro evento:** `invalid`, mesmo que o evento esteja cancelado e mesmo que o ingresso seja de um evento do mesmo organizador.
- **Não confirmado:** `PENDING`, `DECLINED`, `CANCELLED` e `REFUNDED`. Em evento cancelado a regra 2 vem antes.
- **Dono (R13):** a rota usa `requireOwnedEvent`. Outro organizador recebe a resposta de evento inexistente, e nenhuma marca é gravada. Visitante vai ao login; participante recebe `403`.
- **Evento em rascunho:** não tem ingressos, então todo código é `invalid`.
- **Entrada hostil:** nada responde `500`.

## Estratégia de testes

Todos contra o Postgres real, com `createTestEvent` e `createTestTicket`.

| Alvo | O que cobre |
|---|---|
| `checkIn` | Os cinco resultados; cada status não confirmado; a precedência em evento cancelado (código de outro evento, ingresso confirmado, ingresso já usado); a marca gravada só no resultado `admitted`; o `status` nunca alterado |
| Normalização | Minúsculas, espaços nas pontas, vazio, texto enorme, caracteres de controle |
| **Concorrência** (`checkin.concurrency.test.ts`) | 20 check-ins simultâneos do mesmo código: exatamente um `admitted` e 19 `already_used`. **Repetido 20 vezes, cada uma com um ingresso novo** |
| Rota | Cada chave no redirecionamento; dono, outro organizador (resposta idêntica à de evento inexistente, sem marca), visitante e participante |
| Seção | Formulário presente em publicado, rascunho e cancelado; cada chave mostra a mensagem literal; chave desconhecida não mostra nada |
