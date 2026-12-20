# Spec: F02 Eventos

| | |
|---|---|
| Feature | F02 |
| Wave | 2 |
| PRD | [docs/PRD.md](../../PRD.md), seção 4, critérios F02-C01 a F02-C08 e o critério cross-feature X-01 |

## Escopo

Entrega o evento e o seu ciclo de vida do lado do organizador (criar, editar, publicar), a lista de eventos do organizador, a página de gestão com URL própria, a guarda de dono, a vitrine pública e a página pública do evento.

Também entrega o que as próximas features precisam encontrar pronto: o status `CANCELLED` já tratado, a trava da linha do evento, o ponto onde F03 liga as vagas ocupadas e os espaços reservados da página de gestão e da página pública.

Fica de fora: ingressos, compra, vagas disponíveis, check-in, painel e a ação de cancelar. Não existe despublicar nem excluir evento.

## Consome

De F01:

| O quê | Onde |
|---|---|
| `AppEnv`, `CurrentUser` | `src/shared/http.ts` |
| `requireOrganizer` e a página de acesso negado | `src/features/contas/session.ts`, `src/features/contas/pages.tsx` |
| `Layout` com a prop `user` | `src/shared/layout.tsx` |
| `newId` | `src/shared/ids.ts` |
| Contas da seed e o apoio `createUser` e `loginAs` | `src/features/contas/seed.ts`, `src/test/accounts.ts` |

A rota `GET /organizador` e a página `OrganizerHomePage` nasceram em F01 só com o título. F02 **assume a rota**: ela sai de `src/features/contas/routes.tsx` e passa a ser servida por esta feature, com a lista de eventos. O título `Área do organizador` continua na página.

## Provê

Tudo abaixo é interface para as próximas features. Nomes e caminhos são parte do acordo. A pasta da feature é `src/features/eventos/`.

### Consultas e serviços (`src/features/eventos/events.ts`)

| Export | Comportamento |
|---|---|
| `type EventRecord` | O evento como vem do Prisma (`Event`) |
| `listEventsOnSale(db)` | Eventos `PUBLISHED`, ordenados por `startsAt` e depois por `id`. É a única definição de "evento à venda" |
| `findEventOnSale(db, id)` | O evento, se estiver `PUBLISHED`; senão `null`. Aceita `Db` ou `DbTx` |
| `listEventsByOrganizer(db, organizerId)` | Eventos do organizador, do mais recente para o mais antigo |
| `createEvent(db, organizerId, input)` | Valida e cria como `DRAFT` |
| `updateEvent(db, eventId, input)` | Valida e edita, dentro de transação com a linha travada |
| `publishEvent(db, eventId)` | `DRAFT` vira `PUBLISHED`, dentro de transação com a linha travada |

`createEvent`, `updateEvent` e `publishEvent` devolvem um resultado discriminado (`{ ok: true, event }` ou `{ ok: false, ... }`), nunca lançam erro por regra de negócio.

### Trava do evento (`src/features/eventos/lock.ts`)

```ts
// Trava a linha do evento até o fim da transação e devolve o evento atual,
// ou null se ele não existir. Toda escrita que mexe em vaga começa por aqui.
export async function lockEvent(tx: DbTx, eventId: string): Promise<EventRecord | null>;
```

Usa ``tx.$queryRaw`SELECT id FROM events WHERE id = ${eventId} FOR UPDATE` `` e depois lê o evento com `tx.event.findUnique`. Só funciona dentro de `db.$transaction`.

### Vagas ocupadas (`src/features/eventos/occupancy.ts`)

```ts
// Vagas ocupadas do evento (R05). F02 devolve 0, porque ainda não há
// ingressos. F03 troca o corpo desta função pela contagem de ingressos
// pendentes e confirmados; nenhum outro lugar do código faz essa conta.
export async function countOccupiedSeats(tx: DbTx, eventId: string): Promise<number>;
```

`updateEvent` chama esta função depois de `lockEvent` e rejeita a lotação menor que o resultado, com a mensagem da tabela de validação. Assim a regra de lotação mínima (R03) já está ligada; F03 só fornece a contagem.

### Guarda de dono (`src/features/eventos/ownership.ts`)

| Export | Comportamento |
|---|---|
| `requireOwnedEvent` | Middleware para rotas com `:id`. Aplica a regra de `requireOrganizer` (visitante: `302` para o login; participante: `403`). Para organizador, carrega o evento cujo `id` é o da rota **e** cujo dono é o usuário; se não achar, responde com `eventNotFound(c)`. Achando, grava `c.var.event` e segue |
| `eventNotFound(c)` | Resposta `404` com a página `Evento não encontrado`. É a mesma para evento inexistente e para evento de outro organizador: mesmo status, mesmo corpo, sem ecoar o id |
| `type OwnedEventEnv` | `AppEnv` com `Variables.event: EventRecord`, para tipar as rotas que usam a guarda |

Toda rota da área de organizador que recebe um `:id` de evento usa `requireOwnedEvent`, nas leituras e nas ações. É a regra 4 do `AGENTS.md`.

### Página de gestão e espaços reservados

A página de gestão (`GET /organizador/eventos/:id`) é montada por `ManagementPage` e tem quatro seções, nesta ordem, cada uma com um `<section>` e um `<h2>`:

| Seção | Título | Arquivo | Dono |
|---|---|---|---|
| Dados do evento | `Dados do evento` | `src/features/eventos/pages.tsx` | F02 |
| Check-in | `Check-in` | `src/features/eventos/sections/checkin-section.tsx` | F05 |
| Painel | `Painel` | `src/features/eventos/sections/dashboard-section.tsx` | F06 |
| Cancelamento | `Cancelamento` | `src/features/eventos/sections/cancel-section.tsx` | F07 |

Os três arquivos de seção exportam um componente assíncrono com a mesma assinatura:

```ts
export type SectionProps = {
  event: EventRecord;
  db: Db;
  // Parâmetros da query string da página, para mostrar o resultado de uma
  // ação depois do redirecionamento (ex.: ?checkin=...).
  query: URLSearchParams;
};
```

Em F02 cada um renderiza só o `<h2>` e o texto `Disponível em breve.`. A feature dona troca o conteúdo do próprio arquivo e não toca nos outros nem em `pages.tsx`.

As ações dessas seções seguem o padrão enviar, redirecionar, ler: a rota `POST` faz a ação e responde `303` para a página de gestão, com o resultado na query string; a seção lê `query` e mostra a mensagem.

A página pública do evento (`GET /eventos/:id`) tem um espaço equivalente para a compra, em `src/features/eventos/sections/purchase-section.tsx`, com a assinatura `{ event, db, user, query }`. Em F02 ele não renderiza nada. F03 é a dona.

### Dinheiro e datas (`src/shared/money.ts`, `src/shared/datetime.ts`)

| Export | Comportamento |
|---|---|
| `parseReaisToCents(text)` | Converte o texto do formulário em centavos inteiros, ou `null` se inválido. Sem ponto flutuante |
| `formatCents(cents)` | `R$ 1.234,56`: espaço comum (U+0020) depois de `R$`, ponto de milhar, vírgula decimal. Não usa `Intl`, que insere espaço não separável |
| `parseLocalDateTime(text)` | Converte `AAAA-MM-DDTHH:MM` (campo `datetime-local`) em `Date`, lendo o horário em `-03:00`; `null` se inválido |
| `formatDateTime(date)` | `05/12/2026 21:00`, no fuso `-03:00` |
| `toIsoWithOffset(date)` | `2026-12-05T21:00:00-03:00`, para a API de parceiros |
| `toLocalInputValue(date)` | `2026-12-05T21:00`, para preencher o campo na edição |

O fuso é fixo em `-03:00` (America/Sao_Paulo não tem horário de verão). A conversão é feita por aritmética sobre o instante, sem depender do fuso do processo.

### Apoio aos testes (`src/test/events.ts`)

`createTestEvent(db, { organizerId, status?, capacity?, priceCents?, startsAt?, name? })` cria um evento direto no banco, com nome único, e devolve o `EventRecord`. O padrão é `PUBLISHED`, lotação 10, R$ 50,00 e início daqui a 30 dias.

## Decisões técnicas

1. **Status do evento em uma coluna só**, `DRAFT`, `PUBLISHED` ou `CANCELLED`. "Publicado e não cancelado" é simplesmente `PUBLISHED`, o que elimina a combinação inválida de publicado e cancelado ao mesmo tempo. Alternativa descartada: dois campos de data (`published_at`, `cancelled_at`), que obrigam toda consulta a lembrar das duas condições.
2. **`CANCELLED` existe desde já.** F02 trata o evento nesse estado (fora da vitrine, sem edição, sem publicação), e os testes montam o estado direto no banco. F07 entrega só a ação que leva o evento até lá.
3. **A trava da linha do evento nasce aqui**, e não em F03 como o PRD listava: a edição de lotação já precisa dela, e ela trata da tabela `events`. O PRD foi ajustado no mesmo commit desta spec.
4. **A contagem de vagas ocupadas é uma função desta feature que F03 preenche**, em vez de um registro de callbacks. F02 não pode importar de F03, que ainda não existe; uma função com corpo provisório mantém a chamada no lugar certo, dentro da transação travada, e a troca em F03 é de poucas linhas em um arquivo só.
5. **Restrições `CHECK` no banco** para lotação mínima 1 e preço maior que zero. O Prisma não declara `CHECK` no schema, então elas são acrescentadas à mão no fim do SQL da migração gerada. É a única edição manual permitida na migração, e fica comentada no arquivo.
6. **Página de gestão em seções com arquivo próprio.** Check-in, painel e cancelamento são feitos em paralelo ou em sequência por agentes diferentes; cada um edita só o próprio arquivo, o que evita conflito de merge na página.
7. **Edição na própria página de gestão.** O formulário de edição fica na seção `Dados do evento`. Não há página de edição separada.
8. **Evento de outro organizador responde `404`**, igual a evento inexistente, e não `403`: um `403` confirmaria que o id existe.
9. **Preço digitado em reais, guardado em centavos.** Regra de leitura: com vírgula, a vírgula é o separador decimal e os pontos são de milhar (`1.234,56`); sem vírgula, o ponto é o separador decimal (`100.00`). No máximo duas casas decimais.
10. **Validação com Zod**, como em F01.

## Modelo de dados

Arquivo `prisma/models/f02_eventos.prisma`, migração `f02_eventos`. O modelo `User` (arquivo de F01) ganha só a relação inversa `events Event[]`.

| Tabela | Coluna | Tipo | Observação |
|---|---|---|---|
| `events` | `id` | texto | PK, `evt_...` |
| | `organizer_id` | texto | FK para `users` |
| | `name` | texto | |
| | `venue` | texto | local |
| | `starts_at` | timestamptz | |
| | `capacity` | inteiro | `CHECK (capacity >= 1)` |
| | `price_cents` | inteiro | `CHECK (price_cents > 0)` |
| | `status` | enum `EventStatus` | `DRAFT`, `PUBLISHED`, `CANCELLED`; padrão `DRAFT` |
| | `created_at` | timestamptz | padrão `now()` |
| | `updated_at` | timestamptz | atualizado a cada escrita |

Índices: `organizer_id`; `(status, starts_at)`.

## Rotas e telas

| Método e caminho | Quem acessa | O que faz |
|---|---|---|
| `GET /` | Todos | Vitrine: título `Eventos` e, para cada evento à venda, nome (link para a página pública), data, local e preço. Sem eventos: `Nenhum evento disponível no momento.` |
| `GET /eventos/:id` | Todos | Página pública do evento à venda: nome, data, local, preço e o espaço da compra. Evento inexistente, rascunho ou cancelado: `404` com `Evento não encontrado` |
| `GET /organizador` | Organizador | Título `Área do organizador`, link `Criar evento` e a lista dos próprios eventos: nome (link para a gestão), data e rótulo do status. Sem eventos: `Você ainda não criou nenhum evento.` |
| `GET /organizador/eventos/novo` | Organizador | Formulário de criação |
| `POST /organizador/eventos` | Organizador | Cria o rascunho e responde `303` para a página de gestão. Inválido: `422` com o formulário e as mensagens |
| `GET /organizador/eventos/:id` | Dono | Página de gestão |
| `POST /organizador/eventos/:id` | Dono | Edita e responde `303` para a página de gestão. Inválido: `422` com a página e as mensagens. Evento cancelado: `409` |
| `POST /organizador/eventos/:id/publicar` | Dono | Publica e responde `303` para a página de gestão. Já publicado: `303`, sem mudança. Cancelado: `409` |

A vitrine substitui a página inicial provisória de `src/app.tsx`.

### Formulário de evento

| Campo | Nome | Entrada |
|---|---|---|
| Nome | `name` | texto |
| Data e hora de início | `startsAt` | `datetime-local`, `AAAA-MM-DDTHH:MM` |
| Local | `venue` | texto |
| Lotação | `capacity` | número inteiro |
| Preço (R$) | `price` | texto, em reais |

Botões: `Criar evento` na criação; `Salvar` na edição; `Publicar` na página de gestão de um rascunho.

### Mensagens de validação

| Situação | Mensagem |
|---|---|
| Nome vazio | `Informe o nome` |
| Local vazio | `Informe o local` |
| Data ausente ou mal formada | `Informe a data e a hora de início` |
| Data que não está no futuro | `A data de início precisa estar no futuro` |
| Lotação que não é inteiro maior ou igual a 1 | `A lotação precisa ser um número inteiro maior ou igual a 1` |
| Preço ausente, mal formado ou menor ou igual a zero | `O preço precisa ser maior que zero` |
| Lotação menor que as vagas ocupadas | `A lotação não pode ser menor que as vagas ocupadas` |
| Edição de evento cancelado | `Evento cancelado não pode ser editado` |
| Publicação de evento cancelado | `Evento cancelado não pode ser publicado` |

### Rótulos de status do evento

`DRAFT`: `Rascunho`. `PUBLISHED`: `Publicado`. `CANCELLED`: `Cancelado`.

### Página de gestão por status

| Status | Seção `Dados do evento` |
|---|---|
| Rascunho | Dados, rótulo, formulário de edição com `Salvar`, botão `Publicar` |
| Publicado | Dados, rótulo, formulário de edição com `Salvar`, link para a página pública. Sem `Publicar` |
| Cancelado | Dados e rótulo. Sem formulário, sem `Salvar`, sem `Publicar` |

## Regras e casos de borda

- **Data no futuro (R01):** `startsAt` precisa ser maior que o instante atual, na criação e em toda edição, mesmo que a edição não mexa na data.
- **Edição e publicação travam a linha:** rodam em `db.$transaction`, começam por `lockEvent` e reavaliam o status depois da trava. Duas edições simultâneas não se atropelam, e a futura ação de cancelar (F07) não cruza com uma edição no meio.
- **Lotação mínima (R03):** dentro da mesma transação, depois da trava, `capacity` é comparada com `countOccupiedSeats`.
- **Mudança de preço (R03):** só altera `price_cents` do evento. F03 grava o valor pago em cada ingresso.
- **Evento cancelado (R02, R11):** `listEventsOnSale` e `findEventOnSale` só devolvem `PUBLISHED`. `updateEvent` e `publishEvent` rejeitam `CANCELLED`, e as rotas respondem `409` sem alterar nada.
- **Dono (R13):** a consulta da guarda filtra por `id` e `organizer_id` na mesma query. Nenhuma rota carrega o evento só pelo id para depois comparar o dono na página.
- **O organizador nunca vem da requisição:** `createEvent` recebe o id do usuário logado; campos como `organizerId` no formulário são ignorados. O mesmo vale para `status`.
- **Entrada hostil:** nomes e locais são exibidos escapados (padrão do JSX). Números fora do intervalo de um inteiro de 32 bits são inválidos, não erro `500`. Um `:id` com qualquer conteúdo responde `404`, nunca `500`.
- **Texto com espaços nas pontas** é aparado; um nome só com espaços é vazio.

## Estratégia de testes

Todos contra o Postgres real, com dados únicos por teste.

| Alvo | O que cobre |
|---|---|
| `money.ts`, `datetime.ts` | Formatos aceitos e recusados, arredondamento, espaço comum em `formatCents`, ida e volta de data com o fuso `-03:00` |
| Serviços | Criação válida e cada validação; edição em rascunho e publicado; data no passado na criação e na edição; publicação; cancelado rejeita edição e publicação; lotação abaixo das ocupadas rejeitada, com `countOccupiedSeats` substituída no teste |
| `lockEvent` | Duas transações no mesmo evento: a segunda só prossegue depois que a primeira termina |
| Guarda de dono | Visitante, participante, organizador dono e organizador não dono, em cada rota com `:id`, nas leituras e nas ações |
| Rotas | Vitrine só com publicados; página pública `404` para rascunho e cancelado; lista só com os eventos do organizador; `404` idêntico para inexistente e para evento alheio; campos `organizerId` e `status` no formulário ignorados |
| Concorrência | Edições simultâneas do mesmo evento, repetidas, sem erro e com estado final válido |
