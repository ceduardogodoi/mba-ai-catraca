# AGENTS.md

Porta de entrada dos agentes no projeto Catraca: venda de ingressos para eventos pequenos, construída por agentes a partir de um PRD.

Leia primeiro o [PRD](docs/PRD.md). Ele traz o brief completo (regras R01 a R13, gateway simulado e contrato da API de parceiros), as features, as dependências e os critérios de aceite.

O [DESAFIO.md](DESAFIO.md) é o enunciado de origem. Você trabalha pelo PRD; consulte o enunciado para o Fluxo do avaliador (os 18 passos da cobrança final) e para tirar dúvida de interpretação. Se o PRD divergir do enunciado, o erro é do PRD: aponte, não escolha um dos dois por conta própria.

## Comandos

A máquina só precisa de Docker, Git e Node.js LTS. Nenhum comando abaixo exige `npm install` antes.

| Comando | O que faz |
|---|---|
| `npm run up` | Sobe banco e aplicação, aplica migrações e seed, e só retorna com o produto respondendo |
| `npm run down` | Derruba tudo que a subida iniciou, inclusive o volume do banco |
| `npm run gates` | Roda tipos, lint, conferência do arquivo de estado e testes em containers descartáveis |
| `npm run flow` | Percorre os passos 1 a 17 do Fluxo do avaliador do enunciado: sobe, executa por HTTP, roda os gates, derruba e sobe de novo. Cerca de 5 minutos; comece com o produto derrubado |
| `npm run test:docker -- <filtro>` | Roda só os testes, listando cada um pelo nome; os argumentos vão para o Vitest (ex.: `src/features/eventos`) |
| `npm run migrate:new -- <nome>` | Cria a migração do Prisma para as mudanças em `prisma/models/` (ex.: `f02_eventos`) |
| `npm run logs` | Acompanha o log da aplicação |
| `npm run format` | Formata e aplica correções seguras do lint (exige `npm install`) |
| `npm run generate` | Gera o cliente Prisma para o editor e o `tsc` locais (exige `npm install`) |

O produto responde em `http://localhost:3210`. A API de parceiros fica na mesma origem, em `/api/partner`.

Em uma worktree, defina outra porta para não colidir com o produto de outra pasta: `CATRACA_PORT=3211 npm run up`. O Compose usa o nome da pasta como nome do projeto, então cada worktree tem os próprios containers, e os gates nunca abrem porta na máquina.

Um trabalho só está pronto quando `npm run gates` passa.

### Variáveis de ambiente do gateway

| Variável | Padrão | O que faz |
|---|---|---|
| `GATEWAY_DELAY_SCALE` | `1` | Multiplica o atraso sorteado do gateway simulado. `1` segue a tabela do brief; `0` deixa a resposta devida na hora |
| `GATEWAY_POLL_MS` | `250` | Intervalo, em milissegundos, do worker que entrega as respostas do gateway |

O `compose.yaml` não define nenhuma das duas, e não deve definir: o modo padrão segue a tabela do brief (regra 7 de domínio). Os testes não dependem delas: usam `instantGateway()` e `settleGateway()` (`src/test/tickets.ts`).

### Variável de ambiente da API de parceiros

| Variável | Padrão | O que faz |
|---|---|---|
| `PARTNER_API_KEY` | `pk_catraca_demo_2026` | Chave exigida no cabeçalho `X-Api-Key` de toda rota sob `/api/partner`. O `compose.yaml` não a define: o produto sobe com a chave padrão, documentada no README. Nos testes, `createApp({ db, gateway })` já usa a padrão (`DEFAULT_PARTNER_API_KEY`, em `src/features/parceiros/auth.ts`) |

## Stack

- TypeScript em Node.js 24, módulos ES. Imports relativos levam a extensão `.js`, mesmo apontando para arquivos `.ts` ou `.tsx`.
- Hono com páginas renderizadas no servidor em JSX (`hono/jsx`). Não há JavaScript no navegador: formulários HTML e recarregar a página.
- PostgreSQL 17 com Prisma 7: schema, migrações (Prisma Migrate) e consultas. A versão é fixada em 7.10.1; a tag `latest` do npm aponta para a 8, ainda em release candidate, com outra API.
- O cliente Prisma é gerado em `src/generated/prisma/`, fora do git. Importe de `../generated/prisma/client.js` e crie o cliente só por `createDb` (`src/db/prisma.ts`).
- Vitest para os testes; Biome para lint e formatação.
- Docker Compose: `compose.yaml` é o produto, `compose.gates.yaml` é o ambiente dos gates.

Antes de usar uma API de biblioteca que não esteja em uso no código, consulte a documentação atual: as versões instaladas são recentes.

## Estrutura do código

```
src/
  server.ts        entrada: migrações, seed e servidor HTTP
  app.tsx          monta a aplicação e as rotas de cada feature
  config.ts        variáveis de ambiente
  db/              cliente Prisma
  generated/       cliente Prisma gerado (não versionado)
  seed/            lista de seeders
  shared/          o que mais de uma feature usa (layout, formatação)
  features/<nome>/ código de uma feature: rotas, páginas, serviços e testes
  test/            apoio aos testes
prisma/
  schema.prisma    gerador e datasource, sem modelos
  models/          modelos, um arquivo por feature
  migrations/      migrações criadas pelo Prisma Migrate
prisma.config.ts   configuração da CLI do Prisma
scripts/           gates, criação de migração e conferência do arquivo de estado
```

## Regras do projeto

### Domínio

1. **Vagas têm dono único.** Só a feature F03 calcula vagas ocupadas e disponíveis. Nenhuma outra feature refaz essa conta: usa a função que F03 provê.
2. **Status do ingresso tem dono único.** Toda mudança de status passa pelas transições de F03, que são condicionais ao status atual. Nunca faça `UPDATE` de status por fora.
3. **Toda escrita que mexe em vaga trava o evento.** Compra, resposta do gateway, edição de lotação e cancelamento rodam em `db.$transaction(async (tx) => ...)`, com a linha do evento travada antes de ler ou escrever. O Prisma 7 não tem API de trava de linha: a trava é `lockEvent(tx, eventId)` (`src/features/eventos/lock.ts`), que faz ``tx.$queryRaw`SELECT ... FOR UPDATE` `` e devolve o evento atual. Chame-a primeiro e use só `tx` (nunca `db`) até o fim da transação.
4. **Toda rota da área de organizador passa pela guarda de dono do evento.** Evento de outro organizador responde igual a evento inexistente, na leitura e nas ações. A guarda é `requireOwnedEvent` (`src/features/eventos/ownership.ts`), que entrega o evento em `c.var.event`; nenhuma rota carrega o evento só pelo id.
5. **Textos do brief são literais.** Mensagens de check-in, `Ingressos esgotados`, códigos de erro e campos da API são copiados do PRD, com acentos e caixa.
6. **Dinheiro é inteiro em centavos** no banco e na API. A interface formata em reais (`R$ 0,00`).
7. **O modo padrão segue a tabela do gateway.** Atraso menor só por variável de ambiente, usada nos testes.

### Código

1. Cada feature fica em `src/features/<nome>/` e só importa de outra feature o que o PRD lista como provido por ela.
2. Em arquivos compartilhados (`src/app.tsx`, `src/seed/index.ts`), acrescente uma linha e não reorganize o resto: outras branches mexem no mesmo lugar.
3. Os modelos de cada feature ficam no arquivo dela, `prisma/models/fNN_nome.prisma`. Migrações são criadas com `npm run migrate:new -- fNN_descricao`, nunca escritas do zero, e revisadas antes do commit. Uma migração que já está na `main` nunca é editada: crie outra. A única edição manual permitida no SQL gerado é acrescentar, no fim e com um comentário, o que o Prisma não declara no schema, como as restrições `CHECK` de `events` (lotação mínima 1 e preço maior que zero).
4. SQL cru (`$queryRaw`, `$executeRaw`) só onde o Prisma não cobre, como a trava de linha, e sempre com parâmetros do template, nunca concatenando texto.
5. Seeders são idempotentes: rodar de novo não pode dar erro nem duplicar dados.
6. Testes de regra de negócio usam o Postgres de verdade, nunca mock de banco. Cada teste cria os próprios dados, com identificadores únicos, e não depende de tabela vazia.
7. Teste de concorrência repete o cenário várias vezes, cada vez em dados novos. Passar uma vez não prova nada.
8. Não adicione dependência sem necessidade clara e sem registrar o motivo na spec da feature.
9. Identificadores no código em inglês (tipos, funções, variáveis, modelos e campos do Prisma). URLs, pastas de feature e textos da interface em português: `src/features/contas/`, `/entrar`, `Acesso negado`.
10. Tabelas e colunas em `snake_case`, por `@@map` e `@map` no Prisma: o modelo `User` com o campo `passwordHash` vira a tabela `users` com a coluna `password_hash`.
11. A página de gestão do evento (`ManagementPage`, em `src/features/eventos/pages.tsx`) tem quatro seções. Check-in, painel e cancelamento têm arquivo próprio em `src/features/eventos/sections/` (`checkin-section.tsx`, `dashboard-section.tsx`, `cancel-section.tsx`), e a compra tem `purchase-section.tsx`, na página pública. A feature dona troca o conteúdo do próprio arquivo, mantendo o `<section>`, o `<h2>` e as props de `sections/props.ts`, e não toca nas outras seções nem em `pages.tsx`.
12. Ação de uma seção segue enviar, redirecionar, ler: a rota `POST` passa por `requireOwnedEvent`, faz a ação e responde `303` para `/organizador/eventos/:id` com o resultado na query string; a seção lê `query` e mostra a mensagem.
13. Id recebido de fora (rota, formulário, API) passa por `isSafeId` (`src/shared/ids.ts`) antes de ir a uma consulta. O que não passa é tratado como inexistente: nunca `500`.
14. Dinheiro e datas só são convertidos e formatados por `src/shared/money.ts` e `src/shared/datetime.ts` (fuso fixo `-03:00`, sem `Intl`).

### O que F03 provê

Tudo em `src/features/compra/`, salvo indicação. A referência completa é a [spec da F03](docs/features/F03-compra-e-vagas/spec.md).

| Precisa de | Use | Arquivo |
|---|---|---|
| Criar um ingresso, em qualquer canal | `purchaseTicket(db, gateway, input)`. É a única porta: devolve o ingresso ou `invalid_card`, `event_not_available`, `sold_out`, nessa ordem de verificação | `purchase.ts` |
| Validar o cartão | `isValidCardNumber(text)` | `purchase.ts` |
| Vagas disponíveis (R05) | `availableSeats(db, event)` e `availableSeatsByEvent(db, events)` | `seats.ts` |
| Vagas ocupadas | `countOccupiedSeats(db, eventId)` e `countOccupiedSeatsByEvent(db, eventIds)` | `src/features/eventos/occupancy.ts` |
| Ler ingressos | `findTicketById`, `findTicketByCode` (normaliza o código), `listTicketsByBuyer`, `normalizeTicketCode` | `tickets.ts` |
| Rótulo e valor de status | `TICKET_STATUS_LABELS` (interface) e `toApiStatus(status)` (API) | `tickets.ts` |
| Mudar status de ingresso | `applyGatewayResponse(tx, ticketId, outcome)` e `refundAndCancelTickets(tx, eventId)`, sempre depois de `lockEvent` na mesma transação | `transitions.ts` |
| O gateway em uma rota | `c.var.gateway` (`PaymentGateway`) | `gateway.ts` |
| Entregar respostas do gateway | `processDueCharges(db)`; o worker (`startGatewayWorker`) só é iniciado em `src/server.ts`, nunca por `createApp` | `gateway.ts` |

Apoio aos testes, em `src/test/tickets.ts`:

- `createTestTicket(db, { eventId, status?, channel?, buyerUserId?, pricePaidCents?, checkedIn? })` cria um ingresso direto no banco, sem cobrança. O padrão é `CONFIRMED`, canal `WEB` e o preço do evento.
- `instantGateway()` é o gateway simulado com atraso zero, para `createApp({ db, gateway })`.
- `settleGateway(db, { eventId })` entrega na hora as cobranças pendentes do evento, vencidas ou não. Passe sempre o `eventId` do seu teste: os arquivos de teste rodam em paralelo no mesmo banco, e a chamada sem `eventId` resolve também os ingressos que outro teste espera encontrar pendentes. Pelo mesmo motivo, nenhum teste inicia o worker sem restringi-lo a um evento (`startGatewayWorker(db, { eventId })`).

Nenhum dado de cartão vai para o banco nem para o log: o número só é lido em memória, para validar e para decidir o desfecho.

### O que F05 provê

Tudo em `src/features/checkin/`. A referência completa é a [spec da F05](docs/features/F05-check-in/spec.md).

| Precisa de | Use | Arquivo |
|---|---|---|
| Fazer o check-in de um código | `checkIn(db, eventId, codeText)`. É a única escrita de `checked_in_at`: avalia na ordem de R10, com o evento travado, e devolve `invalid`, `event_cancelled`, `not_confirmed`, `already_used` ou `admitted` | `checkin.ts` |
| Mensagens de R10 | `CHECKIN_MESSAGES`, literais do brief, uma por resultado | `checkin.ts` |
| Chave do resultado na URL | `CHECKIN_QUERY_KEYS` e `outcomeFromQueryKey(key)` (`?checkin=<chave>`, lista fechada) | `checkin.ts` |

O check-in não é status: `checkIn` nunca muda o `status` do ingresso. Quem só precisa saber se houve check-in lê `checkedInAt` do ingresso.

### O que F06 provê

`getDashboard(db, event)` (`src/features/painel/dashboard.ts`) devolve os seis números do painel (R12), lidos dos ingressos em uma transação `REPEATABLE READ`: não há contador nem tabela de resumo para manter. Quem muda status de ingresso ou de evento não atualiza nada do painel. Na página, cada número está em `<dd data-metric="...">` (`confirmed`, `pending`, `check-ins`, `available-seats`, `revenue`, `refunded`), na seção `Painel`.

### O que F07 provê

`cancelEvent(db, eventId)` (`src/features/cancelamento/cancel.ts`) é a única porta que leva um evento a `CANCELLED`. Roda em uma transação: `lockEvent`, confere o status, grava o evento e chama `refundAndCancelTickets` (F03). Devolve `{ ok: true, alreadyCancelled, refunded, cancelled }`, ou `not_found`, ou `not_published` para rascunho; evento já cancelado é aceito sem tocar nos ingressos. Não existe caminho de volta: nenhuma rota tira um evento de `CANCELLED`.

A rota é `POST /organizador/eventos/:id/cancelar`, com `confirm=sim`, e o resultado volta em `?cancelamento=<chave>` (`CANCEL_QUERY_KEYS`, `CANCEL_MESSAGES` e `noticeFromQueryKey`, no mesmo arquivo). Quem precisa de um evento cancelado em um teste de integração cancela pela ação ou por `cancelEvent`, em vez de gravar o status no banco.

### Git

1. Commits pequenos e lógicos, em português, no formato `tipo: descrição` (`feat`, `fix`, `test`, `docs`, `chore`, `refactor`).
2. Cada feature é desenvolvida em uma branch `feat/FNN-nome` e entra na `main` por PR, com merge commit. Sem squash e sem rebase depois de aberto o PR.
3. O arquivo `DESAFIO.md` é o enunciado original e nunca é editado.

## Ciclo de uma feature

1. **Especificar.** `spec.md`, `plano.md` e `contrato.md` na pasta da feature, a partir dos modelos em `docs/modelos/`.
2. **Implementar.** Um agente implementador segue o plano na branch da feature, até os gates passarem.
3. **Avaliar.** Um agente avaliador, de contexto vazio, exercita o contrato e escreve um relatório.
4. **Corrigir.** Item reprovado volta ao implementador e passa por nova avaliação, com relatório novo.
5. **Registrar.** `docs/state.json` recebe o status e o caminho do relatório mais recente.

### Regras da avaliação

- Quem implementou não avalia. O avaliador é uma sessão nova ou um subagente novo, sem o contexto do implementador, e recebe apenas este arquivo, o PRD e o contrato da feature.
- O avaliador sobe o ambiente e exercita cada item do contrato de verdade. Ler o código não é evidência.
- O avaliador não altera código, testes, spec nem contrato. Ele só escreve o relatório.
- Cada avaliação gera um arquivo novo em `docs/features/FNN-nome/avaliacoes/AAAA-MM-DD-NN.md`, a partir de `docs/modelos/relatorio.md`.
- O relatório é commitado sozinho, depois do commit avaliado, e **nunca mais é alterado**: nem para corrigir erro de digitação. Corrigiu algo? Nova avaliação, novo arquivo.

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| Enunciado do desafio | `DESAFIO.md` |
| PRD | `docs/PRD.md` |
| Arquivo de estado | `docs/state.json` |
| Pasta de cada feature | `docs/features/FNN-nome/` |
| Spec, plano e contrato | `spec.md`, `plano.md` e `contrato.md` na pasta da feature |
| Relatórios de avaliação | `avaliacoes/` na pasta da feature |
| Modelos de artefato | `docs/modelos/` |
| Pesquisa inicial | `docs/research/RESEARCH.md` |

| ID | Feature | Wave | Pasta |
|---|---|---|---|
| F01 | Contas e acesso | 1 | `docs/features/F01-contas-e-acesso/` |
| F02 | Eventos | 2 | `docs/features/F02-eventos/` |
| F03 | Compra e vagas | 3 | `docs/features/F03-compra-e-vagas/` |
| F04 | API de parceiros | 4 | `docs/features/F04-api-de-parceiros/` |
| F05 | Check-in | 4 | `docs/features/F05-check-in/` |
| F06 | Painel | 4 | `docs/features/F06-painel/` |
| F07 | Cancelamento | 5 | `docs/features/F07-cancelamento/` |

O status atual de cada feature está em `docs/state.json`. Os valores possíveis são `pendente`, `especificada`, `em_implementacao`, `em_avaliacao`, `em_correcao` e `concluida`.
