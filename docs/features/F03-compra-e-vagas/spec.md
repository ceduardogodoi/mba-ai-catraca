# Spec: F03 Compra e vagas

| | |
|---|---|
| Feature | F03 |
| Wave | 3 |
| PRD | [docs/PRD.md](../../PRD.md), seção 4, critérios F03-C01 a F03-C13 e os critérios cross-feature X-02, X-03 e X-04 |

## Escopo

Entrega o ingresso, o serviço único de compra, a garantia de lotação sob compras simultâneas, o cálculo de vagas, o gateway simulado com resposta assíncrona, as transições de status do ingresso, a compra pela página pública do evento e "Meus ingressos". Liga a regra de lotação mínima à edição de eventos.

Fica de fora: a API de parceiros (F04), o check-in (F05), o painel (F06) e a ação de cancelar o evento (F07). As quatro usam o que esta feature provê.

## Consome

De F01: `AppEnv`, `CurrentUser`, `requireParticipant`, `Layout`, `newId`, `isSafeId`, e os apoios `createUser` e `loginAs`.

De F02 (`src/features/eventos/`):

| O quê | Uso |
|---|---|
| `lockEvent(tx, eventId)` | Primeiro passo de toda transação que mexe em vaga |
| `countOccupiedSeats` em `occupancy.ts` | F03 **preenche o corpo** desta função. `updateEvent` já a chama, então a lotação mínima passa a valer sem mudar `events.ts` |
| `findEventOnSale`, `EventRecord`, `eventNotFound` | Página pública e rota de compra |
| `sections/purchase-section.tsx` | F03 é a dona do arquivo e troca o conteúdo |
| `VitrinePage` em `pages.tsx` | Única alteração em página de F02: marcar o evento sem vaga com `Ingressos esgotados` |
| `createTestEvent` | Testes |

## Provê

Tudo abaixo é interface para F04, F05, F06 e F07. Nomes e caminhos são parte do acordo. A pasta da feature é `src/features/compra/`.

### Serviço de compra (`src/features/compra/purchase.ts`)

```ts
export type PurchaseInput = {
  eventId: string;
  cardNumber: string;
  channel: "WEB" | "PARTNER";
  buyerUserId: string | null; // conta do participante; null na API de parceiros
  buyerEmail: string;
};

export type PurchaseResult =
  | { ok: true; ticket: TicketRecord }
  | { ok: false; reason: "invalid_card" | "event_not_available" | "sold_out" };

export async function purchaseTicket(
  db: Db,
  gateway: PaymentGateway,
  input: PurchaseInput,
): Promise<PurchaseResult>;

// true se o texto tem exatamente 16 dígitos ASCII.
export function isValidCardNumber(text: string): boolean;
```

É a **única** porta de criação de ingresso, para qualquer canal. As verificações seguem a ordem da API de parceiros: cartão inválido, depois evento indisponível, depois falta de vaga. A função não valida e-mail: quem chama valida a própria entrada.

### Vagas (`src/features/eventos/occupancy.ts` e `src/features/compra/seats.ts`)

| Export | Arquivo | Comportamento |
|---|---|---|
| `countOccupiedSeats(db, eventId)` | `occupancy.ts` | Ingressos `PENDING` mais `CONFIRMED` do evento. Aceita `Db` ou `DbTx` |
| `countOccupiedSeatsByEvent(db, eventIds)` | `occupancy.ts` | O mesmo para vários eventos, em uma consulta; devolve um `Map` com zero para quem não tem ingresso |
| `availableSeats(db, event)` | `seats.ts` | R05: zero se o evento está `CANCELLED`; senão lotação menos ocupadas, nunca negativo |
| `availableSeatsByEvent(db, events)` | `seats.ts` | O mesmo para vários eventos; devolve um `Map` por id |

Nenhuma outra parte do código conta ingressos para saber de vaga. É a regra 1 de domínio do `AGENTS.md`.

### Ingresso (`src/features/compra/tickets.ts`)

| Export | Comportamento |
|---|---|
| `type TicketRecord` | O ingresso como vem do Prisma (`Ticket`) |
| `TICKET_STATUS_LABELS` | Rótulos da interface: `pendente`, `confirmado`, `recusado`, `cancelado`, `estornado` |
| `toApiStatus(status)` | Valores da API: `pending`, `confirmed`, `declined`, `cancelled`, `refunded` |
| `findTicketById(db, id)` | Ingresso ou `null`; id inseguro devolve `null` |
| `findTicketByCode(db, code)` | Ingresso ou `null`. Normaliza o código: apara espaços e passa para maiúsculas |
| `listTicketsByBuyer(db, userId)` | Ingressos da conta, do mais recente para o mais antigo, com o evento |
| `normalizeTicketCode(text)` | A normalização usada em `findTicketByCode` |

### Transições de status (`src/features/compra/transitions.ts`)

| Export | Transição | Devolve |
|---|---|---|
| `applyGatewayResponse(tx, ticketId, outcome)` | `PENDING` para `CONFIRMED` ou `DECLINED` | `true` se mudou |
| `refundAndCancelTickets(tx, eventId)` | `CONFIRMED` para `REFUNDED` e `PENDING` para `CANCELLED`, em todos os ingressos do evento | `{ refunded, cancelled }` |

Toda transição é um `updateMany` com o status atual no `where`. Um ingresso que já saiu do status de origem não é tocado. `refundAndCancelTickets` existe e é testada aqui para que a resposta tardia do gateway (F03-C10) seja verificável de verdade; F07 só a chama, dentro da transação do cancelamento, depois de `lockEvent`.

Nenhuma outra parte do código altera `status` de ingresso. É a regra 2 de domínio do `AGENTS.md`.

### Gateway (`src/features/compra/gateway.ts`)

```ts
export type GatewayOutcome = "APPROVED" | "DECLINED";

export interface PaymentGateway {
  // Registra a cobrança na mesma transação que cria o ingresso. A resposta
  // chega depois, por applyGatewayResponse.
  charge(tx: DbTx, input: { ticketId: string; cardNumber: string }): Promise<void>;
}

export function createSimulatedGateway(options?: { delayScale?: number }): PaymentGateway;
export async function processDueCharges(db: Db, options?: { now?: Date }): Promise<number>;
export function startGatewayWorker(db: Db, options?: { intervalMs?: number }): () => Promise<void>;
```

`AppEnv.Variables` ganha `gateway: PaymentGateway`, e `createApp` passa a aceitar `{ db, gateway? }`, com o gateway simulado como padrão. F04 lê `c.var.gateway`.

### Apoio aos testes (`src/test/tickets.ts`)

| Export | Para quê |
|---|---|
| `createTestTicket(db, { eventId, status?, channel?, buyerUserId?, pricePaidCents?, checkedIn? })` | Cria um ingresso direto no banco, sem cobrança. Padrão: `CONFIRMED`, canal `WEB`, valor igual ao preço do evento |
| `settleGateway(db)` | Entrega na hora todas as cobranças pendentes, vencidas ou não |
| `instantGateway()` | Gateway simulado com atraso zero, para `createApp` nos testes |

## Decisões técnicas

1. **R07 por trava na linha do evento.** `purchaseTicket` roda em `db.$transaction`: `lockEvent`, confere o status, conta as vagas ocupadas, e só então insere o ingresso. A trava serializa as compras do mesmo evento, então a contagem lida é a verdadeira até o `COMMIT`. Compras de eventos diferentes não se bloqueiam. Alternativas descartadas: contador desnormalizado (pode divergir dos ingressos, que é o bug do painel da primeira tentativa); isolamento `SERIALIZABLE` (exige repetir transações abortadas e gera erro sob rajada); mutex em memória (não protege outras rotas de escrita).
2. **A mesma trava protege a edição de lotação, a resposta do gateway e, em F07, o cancelamento.** Uma regra de exclusão só para tudo que mexe em vaga.
3. **Sob rajada, a resposta é só `ok` ou `sold_out`.** O pool tem 20 conexões e as transações esperam até 15 s por uma (configurado em `createDb`), tempo muito maior que o de 30 compras em fila. Nenhuma compra legítima vira erro por espera.
4. **Gateway como serviço externo, com tabela própria.** O ingresso não tem coluna de gateway. O gateway simulado grava a cobrança em `simulated_gateway_charges`, com o desfecho e o horário em que a resposta é devida, na mesma transação da compra. Trocar por um gateway real é implementar a interface `PaymentGateway`.
5. **Resposta assíncrona por agendamento persistido e worker.** Um worker no processo da aplicação consulta as cobranças vencidas a cada 250 ms e entrega cada resposta. Como a cobrança está no banco, um ingresso pendente sobrevive ao reinício da aplicação (F03-C13). Alternativa descartada: `setTimeout`, que perde as respostas no reinício e deixa o ingresso ocupando vaga para sempre.
6. **Cada cobrança é entregue em transação própria**, que reserva a cobrança com `FOR UPDATE SKIP LOCKED`, trava o evento, aplica `applyGatewayResponse` e marca a cobrança como entregue. Duas instâncias do worker não entregam a mesma cobrança, e a entrega é marcada mesmo quando o ingresso já não está pendente.
7. **Ordem das travas: cobrança, depois evento.** A compra e o cancelamento travam só o evento e nunca esperam por uma cobrança, então não há ciclo de espera.
8. **Atraso sorteado com folga.** Respostas rápidas entre 2.000 e 4.000 ms; lentas entre 31.000 e 38.000 ms. Somado o intervalo do worker, a rápida chega antes de 5 s, e a lenta depois de 30 s e antes de 40 s, dentro das faixas do brief.
9. **Atraso configurável só por variável de ambiente.** `GATEWAY_DELAY_SCALE` multiplica o atraso (padrão `1`) e `GATEWAY_POLL_MS` define o intervalo do worker (padrão `250`). O `compose.yaml` não define nenhuma das duas: o modo padrão segue a tabela do brief. Os testes usam escala zero.
10. **Nenhum dado de cartão é gravado.** O número é usado em memória para validar e para decidir o desfecho, e não vai para o banco nem para o log.
11. **Valor pago gravado no ingresso** (`price_paid_cents`), copiado do evento dentro da transação travada.
12. **Código do ingresso:** 8 caracteres do alfabeto `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (sem `I`, `O`, `0` e `1`), gerados com `node:crypto`, com restrição única no banco. Em colisão, a transação inteira da compra é repetida, até 3 vezes: depois de uma violação de unicidade o Postgres aborta a transação, então não dá para tentar outro código dentro dela.
13. **Compra pela vitrine segue enviar, redirecionar, ler**, como as demais ações: o resultado vai na query string da página do evento.

## Modelo de dados

Arquivo `prisma/models/f03_ingressos.prisma`, migração `f03_ingressos`. `User` e `Event` ganham só as relações inversas.

| Tabela | Coluna | Tipo | Observação |
|---|---|---|---|
| `tickets` | `id` | texto | PK, `tkt_...` |
| | `code` | texto | único |
| | `event_id` | texto | FK para `events` |
| | `channel` | enum `TicketChannel` | `WEB` ou `PARTNER` |
| | `buyer_user_id` | texto, nulo | FK para `users`; nulo na API de parceiros |
| | `buyer_email` | texto | |
| | `status` | enum `TicketStatus` | `PENDING`, `CONFIRMED`, `DECLINED`, `CANCELLED`, `REFUNDED`; padrão `PENDING` |
| | `price_paid_cents` | inteiro | `CHECK (price_paid_cents > 0)` |
| | `checked_in_at` | timestamptz, nulo | marca de check-in; F05 escreve |
| | `created_at`, `updated_at` | timestamptz | |
| `simulated_gateway_charges` | `id` | texto | PK, `chg_...` |
| | `ticket_id` | texto | único, FK para `tickets` |
| | `outcome` | enum `GatewayOutcome` | `APPROVED` ou `DECLINED` |
| | `due_at` | timestamptz | quando a resposta é devida |
| | `delivered_at` | timestamptz, nulo | quando foi entregue |
| | `created_at` | timestamptz | |

Índices: `tickets (event_id, status)`, `tickets (buyer_user_id)`, `simulated_gateway_charges (delivered_at, due_at)`.

## Rotas e telas

| Método e caminho | Quem acessa | O que faz |
|---|---|---|
| `POST /eventos/:id/comprar` | Participante | Compra um ingresso com o campo `cardNumber` e responde `303`. Destino na tabela abaixo. Evento indisponível: `404` com `Evento não encontrado` |
| `GET /meus-ingressos` | Participante | Título `Meus ingressos` e, para cada ingresso, nome do evento, data, rótulo do status e código. Sem ingressos: `Você ainda não comprou nenhum ingresso.` |

| Resultado da compra | Destino do `303` |
|---|---|
| Ingresso criado | `/meus-ingressos` |
| Cartão inválido | `/eventos/:id?compra=cartao-invalido` |
| Sem vaga | `/eventos/:id?compra=esgotado` |

A rota apara espaços nas pontas do `cardNumber` antes de validar. O `Layout` ganha o link `Meus ingressos` para o participante.

### Espaço da compra na página pública (`PurchaseSection`)

Sempre mostra `Vagas disponíveis: N`. Depois, a primeira situação verdadeira:

| Situação | O que aparece |
|---|---|
| `N` é zero, ou a query traz `compra=esgotado` | `Ingressos esgotados`, sem formulário |
| Visitante | Link `Entre para comprar`, para `/entrar?next=/eventos/:id` |
| Organizador | `Organizadores não compram ingressos.` |
| Participante | Formulário com o campo `cardNumber` (rótulo `Número do cartão`) e o botão `Comprar` |

Com `compra=cartao-invalido` na query, aparece também `Número de cartão inválido: informe 16 dígitos`.

### Vitrine

Na lista de `GET /`, o evento sem vaga disponível mostra `Ingressos esgotados` ao lado do preço. A contagem vem de `availableSeatsByEvent`, em uma consulta para a lista inteira.

## Regras e casos de borda

- **Ordem das verificações da compra:** cartão (sem tocar no banco); dentro da transação, depois de `lockEvent`: evento existe e está `PUBLISHED`; vagas ocupadas menores que a lotação.
- **Compra nasce pendente e ocupa vaga (R05, R06):** o ingresso é inserido como `PENDING` antes do `COMMIT` que libera a trava.
- **Resposta sem esperar o gateway (R06):** a rota responde logo depois do `COMMIT`; o gateway só registrou a cobrança.
- **Recusa libera a vaga (R08):** `DECLINED` não entra na contagem de ocupadas.
- **Resposta tardia (R11):** `applyGatewayResponse` só muda ingresso `PENDING`. Para um ingresso já `CANCELLED` ou `REFUNDED`, devolve `false`, e a cobrança é marcada como entregue do mesmo jeito.
- **Lotação mínima (R03):** com `countOccupiedSeats` preenchida, `updateEvent` rejeita a lotação menor que as ocupadas. A edição e a compra travam o mesmo evento, então não se cruzam.
- **Quem compra:** só participante. `requireParticipant` leva o visitante ao login e nega o organizador. `buyerUserId` e `buyerEmail` vêm da sessão, nunca do formulário.
- **Cartão:** exatamente 16 dígitos ASCII. Dígitos de outros alfabetos, espaços no meio, sinais e texto vazio são inválidos.
- **Falha do worker:** um erro ao entregar uma cobrança é registrado no log e não interrompe o worker; a cobrança continua pendente e é tentada de novo no próximo ciclo. Um ciclo não começa enquanto o anterior não termina.
- **Encerramento:** ao receber `SIGTERM`, o servidor para o worker e espera o ciclo em andamento antes de fechar o banco.
- **Entrada hostil:** id de evento inseguro responde `404`; nada responde `500`.

## Estratégia de testes

Todos contra o Postgres real, com dados únicos por teste.

| Alvo | O que cobre |
|---|---|
| `isValidCardNumber` | 16 dígitos aceitos; 15, 17, letras, espaços, vazio e dígitos não ASCII recusados |
| `purchaseTicket` | Ordem das verificações; rascunho, cancelado e inexistente; valor pago; canal e comprador; nenhuma cobrança ou ingresso criado nos casos de recusa |
| **Concorrência de compra** | 30 compras simultâneas em evento de lotação 5: exatamente 5 `ok` e 25 `sold_out`, nenhum erro, e 5 ingressos ocupando vaga no banco. **Repetido 20 vezes, cada uma em evento novo** |
| **Concorrência com edição de lotação** | Compras e edições de lotação simultâneas: ao final, ocupadas menores ou iguais à lotação. Repetido 20 vezes |
| Vagas | Cada status de ingresso na contagem; evento cancelado com zero; versões em lote |
| Gateway simulado | Desfecho e faixa de atraso de cada final de cartão, com a escala padrão; `processDueCharges` só entrega as vencidas; duas execuções simultâneas entregam cada cobrança uma vez |
| Transições | `applyGatewayResponse` em cada status de origem; `refundAndCancelTickets`; resposta que chega depois do cancelamento não muda o ingresso |
| Worker | Entrega depois de recriado (simula o reinício); erro em uma cobrança não impede as outras |
| Rotas | Compra por participante, visitante e organizador; os três destinos do `303`; `Meus ingressos` só com os ingressos da conta; página do evento em cada situação da tabela; vitrine com `Ingressos esgotados` |
| Lotação mínima | `updateEvent` com ingressos reais, sem mock: abaixo das ocupadas rejeitado, igual e acima aceitos |
