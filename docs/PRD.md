# PRD: Catraca

Venda de ingressos para eventos pequenos: shows em bar, workshops, meetups.

Este documento é a fonte de verdade do produto para os agentes. Ele carrega o brief inteiro (seção 2), copiado do enunciado em [`DESAFIO.md`](../DESAFIO.md), que é a origem e não é editado. Se os dois divergirem, o erro é deste PRD. Specs, planos e contratos de cada feature derivam daqui e ficam em `docs/features/`.

| | |
|---|---|
| Versão | 1.0 |
| Data | 2026-12-20 |
| Pesquisa de apoio | [`docs/research/RESEARCH.md`](research/RESEARCH.md) |

---

## 1. Problema e objetivo

Uma primeira tentativa de construir o MVP em modo agente produziu features que funcionavam sozinhas e quebravam juntas: evento cancelado continuava aceitando check-in, o painel somava estorno como receita e um show de 100 lugares vendeu 112 ingressos.

O objetivo deste PRD é entregar o MVP com as regras valendo **quando as features se encontram**. Por isso cada dependência entre features tem critérios próprios (seção 7), e as regras que atravessam o produto (vagas, status do ingresso, dono do evento) têm um único dono declarado (seção 4).

---

## 2. Brief

### 2.1 Quem usa

| Persona | Como acessa | O que faz |
|---|---|---|
| Visitante | Sem login | Vê a vitrine de eventos |
| Participante | Cria a própria conta (nome, e-mail e senha) | Entra, sai, compra ingressos e vê os próprios ingressos |
| Organizador | Conta criada pela seed; não se cadastra pelo produto | Cria e opera os próprios eventos |
| Parceiro | Sistema externo, autenticado por chave | Vende ingressos pela API de parceiros |

### 2.2 Status do ingresso

Na interface aparece o rótulo; na API, o valor.

| Rótulo | Valor na API | Quando se aplica |
|---|---|---|
| pendente | `pending` | Compra criada, aguardando a resposta do gateway |
| confirmado | `confirmed` | O gateway aprovou |
| recusado | `declined` | O gateway recusou |
| cancelado | `cancelled` | Estava pendente quando o evento foi cancelado |
| estornado | `refunded` | Estava confirmado quando o evento foi cancelado |

Ter passado pelo check-in não é um status: é uma informação à parte (na API, o campo `checkedIn`).

### 2.3 Regras

**Eventos**

- **R01.** Um evento tem nome, data e hora de início, local, lotação (inteiro, mínimo 1) e preço (em reais, maior que zero). A data de início precisa estar no futuro, ao criar e ao editar.
- **R02.** Todo evento nasce como rascunho. Só evento publicado e não cancelado aparece na vitrine e na listagem da API de parceiros e aceita compras.
- **R03.** A lotação nunca pode ficar menor que as vagas ocupadas (R05). Mudança de preço vale só para as compras feitas depois dela.
- **R04.** Cada evento tem uma página de gestão com endereço (URL) próprio, onde o organizador edita, publica, cancela, faz o check-in e vê o painel.

**Vagas e compra**

- **R05.** Vagas ocupadas são os ingressos pendentes mais os confirmados. Vagas disponíveis são a lotação menos as vagas ocupadas; em evento cancelado, são zero.
- **R06.** Cada compra é de um ingresso, feita pelo participante na vitrine ou pelo parceiro na API. A compra nasce pendente, já ocupa vaga e é respondida sem esperar o gateway.
- **R07.** Sem vaga disponível, a compra é recusada: a vitrine exibe `Ingressos esgotados` (no lugar da compra ou como resposta à tentativa) e a API responde `sold_out`. As vagas ocupadas nunca passam da lotação, nem com compras simultâneas.
- **R08.** Quando o gateway aprova, o ingresso fica confirmado. Quando recusa, fica recusado e a vaga é liberada.
- **R09.** Cada ingresso tem um código único, usado no check-in. Em "Meus ingressos", o participante vê o evento, o status e o código de cada ingresso que comprou.

**Check-in**

- **R10.** Na página de gestão do evento, o organizador informa o código de um ingresso. A primeira situação verdadeira da lista abaixo, seguindo a ordem, define a mensagem exibida. Em evento cancelado, a mensagem `Evento cancelado` pode aparecer no lugar do campo de check-in; se o campo continuar disponível, vale a lista.
  1. O código não existe ou é de outro evento: `Ingresso inválido para este evento`
  2. O evento está cancelado: `Evento cancelado`
  3. O ingresso não está confirmado: `Ingresso não confirmado`
  4. O ingresso já passou pelo check-in: `Ingresso já utilizado`
  5. Nenhuma das anteriores: `Entrada liberada`

**Cancelamento**

- **R11.** O organizador pode cancelar um evento publicado, e o cancelamento é irreversível: o evento sai da vitrine e da API, não vende mais e não pode ser editado nem republicado. Em até 10 segundos, os ingressos confirmados passam a estornados e os pendentes a cancelados. Resposta do gateway que chegue depois não muda o status de nenhum deles.

**Painel**

- **R12.** A página de gestão mostra o painel do evento, contando as vendas da vitrine e da API com as definições abaixo.

  | Número | Definição |
  |---|---|
  | Confirmados | Ingressos confirmados, inclusive os que já passaram pelo check-in |
  | Pendentes | Ingressos pendentes |
  | Check-ins | Ingressos confirmados que já passaram pelo check-in |
  | Vagas disponíveis | Conforme R05 |
  | Receita | Soma do valor pago pelos ingressos confirmados, com o preço vigente no momento de cada compra |
  | Estornados | Ingressos estornados |

**Acesso**

- **R13.** Na área de organizador, cada organizador só vê e opera os próprios eventos, inclusive quando acessa diretamente o endereço da página de gestão de um evento de outro organizador. Participante e visitante não acessam a área de organizador.

### 2.4 Gateway de pagamento simulado

O pagamento passa por um gateway externo. No modo padrão do produto o gateway é simulado, não usa nenhuma chave real e responde conforme o final do número do cartão.

| Final do cartão | Resultado | Tempo de resposta |
|---|---|---|
| `0001` | Aprovado | Entre 2 e 5 segundos |
| `0002` | Recusado | Entre 2 e 5 segundos |
| `0003` | Aprovado | Entre 30 e 40 segundos |
| `0004` | Recusado | Entre 30 e 40 segundos |
| Qualquer outro | Recusado | Entre 2 e 5 segundos |

O número do cartão tem 16 dígitos (ex.: `4000000000000001`); fora disso, a compra é rejeitada antes de criar o ingresso.

### 2.5 API de parceiros (contrato fixo)

Toda rota exige o cabeçalho `X-Api-Key` com a chave de parceiro documentada no README. Sem ele, ou com chave inválida, a resposta é `401` com `{"error":"unauthorized"}`. Os IDs são strings.

**Eventos à venda** (publicados e não cancelados), com `availableSeats` igual às vagas disponíveis de R05:

```
GET /api/partner/events

200
[
  {
    "id": "evt_8f2k",
    "name": "Jazz no Porão",
    "startsAt": "2026-12-05T21:00:00-03:00",
    "priceCents": 10000,
    "availableSeats": 2
  }
]
```

**Compra de um ingresso:**

```
POST /api/partner/events/{eventId}/purchases
Content-Type: application/json

{ "buyerEmail": "ana@example.com", "cardNumber": "4000000000000001" }

202
{ "ticketId": "tkt_51xq", "code": "K7Q2M9XA", "status": "pending" }
```

Depois da chave, os erros da compra são verificados nesta ordem:

| Ordem | Situação | Resposta |
|---|---|---|
| 1 | Corpo inválido: campo faltando, e-mail mal formado ou cartão sem 16 dígitos | `422` com `{"error":"invalid_request"}` |
| 2 | Evento inexistente, em rascunho ou cancelado | `404` com `{"error":"event_not_available"}` |
| 3 | Falta de vaga | `409` com `{"error":"sold_out"}` |

**Consulta de um ingresso**, de qualquer canal de venda:

```
GET /api/partner/tickets/{ticketId}

200
{ "ticketId": "tkt_51xq", "code": "K7Q2M9XA", "eventId": "evt_8f2k", "status": "confirmed", "checkedIn": false }
```

Ingresso inexistente responde `404` com `{"error":"ticket_not_found"}`.

Compras pela API não ficam vinculadas a contas de participante, mas valem para lotação, painel, check-in e cancelamento exatamente como as da vitrine.

---

## 3. Decisões de produto

Pontos que o brief deixa em aberto, decididos aqui.

| Tema | Decisão |
|---|---|
| Quem compra na vitrine | Só participante logado. Visitante que tenta comprar é levado ao login; organizador não compra |
| Edição de evento publicado | Permitida, com as mesmas validações da criação |
| Despublicar ou excluir evento | Não existe |
| Cancelar rascunho | Não existe; só evento publicado é cancelado |
| Página de gestão de evento cancelado | Continua acessível ao dono, com painel, sem edição nem publicação |
| Check-in em evento cancelado | O campo continua disponível e vale a lista de R10 |
| Acesso a evento de outro organizador | Mesma resposta de evento inexistente, sem nenhum dado do evento |
| Código do ingresso | 8 caracteres alfanuméricos maiúsculos; a entrada no check-in ignora espaços nas pontas e diferença de caixa |
| Ingresso de parceiro | Nunca se vincula a conta, mesmo que o `buyerEmail` seja o de um participante |
| Corpo inválido na API | Inclui JSON malformado e campo com tipo errado |
| Endereços | `$WEB` e `$API` na mesma origem |
| Fuso | America/Sao_Paulo; `startsAt` na API com offset `-03:00` |
| Valores | Centavos inteiros no banco e na API; `R$ 0,00` na interface |
| Idioma | Interface e artefatos em português do Brasil |
| Folga do gateway | O atraso sorteado fica dentro da faixa do brief com margem para o processamento, de modo que o limite observado de ponta a ponta seja respeitado (ver F03-C05) |

Decisões técnicas já fechadas, detalhadas nas specs:

- TypeScript em Node.js, PostgreSQL com Prisma, páginas renderizadas no servidor, Docker Compose.
- R07 por trava na linha do evento em toda escrita que mexe em vaga.
- Gateway com agendamento persistido no banco e um worker, com transição condicional ao status pendente.

---

## 4. Features

Sete features. O harness (wave 0) não é feature do produto e tem critérios próprios na seção 8.

| ID | Feature | Wave | Regras | Consome |
|---|---|---|---|---|
| F01 | Contas e acesso | 1 | R13 | — |
| F02 | Eventos | 2 | R01, R02, R03, R04, R11, R13 | F01 |
| F03 | Compra e vagas | 3 | R02, R03, R05, R06, R07, R08, R09, R11 | F01, F02 |
| F04 | API de parceiros | 4 | R02, R05, R06, R07, R08 | F02, F03 |
| F05 | Check-in | 4 | R04, R08, R10, R13 | F02, F03 |
| F06 | Painel | 4 | R03, R04, R05, R12, R13 | F02, F03 |
| F07 | Cancelamento | 5 | R02, R05, R09, R10, R11, R12, R13 | F02, F03, F04, F05, F06 |

### Princípio de divisão

O **estado** que as features compartilham nasce cedo, e cada feature posterior só **lê** ou **escreve** nele:

- O status `cancelado` do evento existe desde F02, que já trata o evento nesse estado. F07 entrega apenas a ação que leva o evento até lá.
- O cálculo de vagas e as transições de status do ingresso têm dono único, F03. Nenhuma outra feature recalcula vaga nem muda status por conta própria: usa o que F03 provê.
- A marca de check-in é um campo do ingresso desde F03. F05 escreve; F04 e F06 leem.

É isso que permite F04, F05 e F06 rodarem em paralelo sem dependerem umas das outras.

### F01: Contas e acesso

Cadastro de participante, login, logout, papéis e as contas da seed.

**Provê**

- Contas com papel `participante` ou `organizador`, com senha armazenada em hash.
- Cadastro público de participante, login e logout com sessão.
- Identificação do usuário logado e do seu papel para as demais features.
- Guardas de acesso: exige participante; exige organizador.
- A raiz da área de organizador, protegida pela guarda.
- Seed idempotente com organizador A, organizador B e um participante.

**Consome:** nada.

### F02: Eventos

Ciclo de vida do evento do lado do organizador e a vitrine pública.

**Provê**

- Evento com nome, início, local, lotação, preço em centavos, organizador dono e status `rascunho`, `publicado` ou `cancelado`.
- Criação, edição e publicação pelo organizador.
- Lista dos eventos do organizador logado.
- Página de gestão com URL própria, dividida em seções: dados e edição, check-in, painel e cancelamento. As três últimas nascem vazias, cada uma em arquivo próprio, para serem preenchidas por F05, F06 e F07.
- Guarda de dono do evento, aplicada à página de gestão e a toda ação sobre o evento.
- Vitrine com os eventos à venda e página pública do evento, com um espaço reservado para a compra (F03).
- Consulta única de "eventos à venda" (publicados e não cancelados).
- Tratamento do evento cancelado: fora da vitrine, sem edição e sem publicação.
- Trava da linha do evento, para qualquer escrita em transação que mexa em vaga.
- Ponto de validação de lotação mínima na edição: uma função de vagas ocupadas que devolve zero e que F03 preenche.

**Consome**

- F01: sessão, papel do usuário, guarda de organizador e contas da seed.

### F03: Compra e vagas

Núcleo de venda: ingresso, vagas, gateway e a compra pela vitrine.

**Provê**

- Ingresso com id, código único, evento, canal de venda (vitrine ou API), comprador (conta, quando houver, e e-mail), status, valor pago em centavos e marca de check-in.
- Serviço único de compra, usado por qualquer canal: valida o cartão, verifica se o evento está à venda, garante a vaga de forma atômica e cria o ingresso pendente. Devolve o ingresso ou um dos erros `cartão inválido`, `evento indisponível`, `esgotado`.
- Cálculo único de vagas ocupadas e disponíveis (R05), zero em evento cancelado. A contagem de ocupadas preenche a função que F02 deixou pronta.
- Gateway simulado atrás de uma interface, com resposta assíncrona e atraso configurável para testes.
- Transições de status do ingresso, todas condicionais ao status atual, inclusive a do cancelamento do evento (confirmados para estornados, pendentes para cancelados), que F07 dispara.
- Compra na página pública do evento, com `Ingressos esgotados` quando não há vaga.
- "Meus ingressos" do participante.
- Regra de lotação mínima ligada à edição de F02.

**Consome**

- F01: participante logado e guarda de participante.
- F02: evento, consulta de eventos à venda, trava do evento, página pública do evento e ponto de validação da edição.

### F04: API de parceiros

As três rotas do contrato fixo da seção 2.5.

**Provê**

- Autenticação por `X-Api-Key`, com uma chave padrão que funciona sem configuração.
- `GET /api/partner/events`, `POST /api/partner/events/{eventId}/purchases` e `GET /api/partner/tickets/{ticketId}`.

**Consome**

- F02: consulta de eventos à venda.
- F03: serviço de compra, cálculo de vagas e leitura do ingresso.

### F05: Check-in

Validação de entrada na página de gestão.

**Provê**

- Campo de check-in na seção reservada da página de gestão.
- Avaliação do código na ordem de R10, com as mensagens exatas.
- Registro da marca de check-in no ingresso, uma única vez.

**Consome**

- F02: página de gestão, guarda de dono e status do evento.
- F03: ingresso (código, evento, status e marca de check-in).

### F06: Painel

Números do evento na página de gestão.

**Provê**

- Painel na seção reservada da página de gestão, com os seis números de R12.

**Consome**

- F02: página de gestão, guarda de dono, lotação e status do evento.
- F03: cálculo de vagas, status, valor pago e marca de check-in dos ingressos.

### F07: Cancelamento

A ação de cancelar e o seu efeito sobre os ingressos.

**Provê**

- Ação de cancelar na seção reservada da página de gestão de um evento publicado.
- O cancelamento em uma transação só: o evento passa a cancelado e a transição dos ingressos provida por F03 é aplicada.

**Consome**

- F02: status do evento, trava do evento, guarda de dono, página de gestão e o tratamento do evento cancelado.
- F03: transições de status, cálculo de vagas e "Meus ingressos".
- F04: listagem, compra e consulta de ingresso pela API.
- F05: check-in.
- F06: painel.

---

## 5. Grafo de dependências e waves

```mermaid
graph TD
  F01[F01 Contas e acesso]
  F02[F02 Eventos]
  F03[F03 Compra e vagas]
  F04[F04 API de parceiros]
  F05[F05 Check-in]
  F06[F06 Painel]
  F07[F07 Cancelamento]

  F01 --> F02
  F01 --> F03
  F02 --> F03
  F02 --> F04
  F03 --> F04
  F02 --> F05
  F03 --> F05
  F02 --> F06
  F03 --> F06
  F02 --> F07
  F03 --> F07
  F04 --> F07
  F05 --> F07
  F06 --> F07
```

A seta vai de quem provê para quem consome. São 14 dependências, cada uma com pelo menos um critério na seção 7.

| Wave | Features | Modo | Pode começar quando |
|---|---|---|---|
| 0 | Harness (seção 8) | Sequencial | — |
| 1 | F01 | Sequencial | Wave 0 na `main` |
| 2 | F02 | Sequencial | F01 aprovada e na `main` |
| 3 | F03 | Sequencial | F02 aprovada e na `main` |
| 4 | F04, F05, F06 | **Paralela** | F03 aprovada e na `main` |
| 5 | F07 | Sequencial | F04, F05 e F06 aprovadas e na `main` |

Na wave 4, cada feature é implementada na própria branch, em worktree própria, ao mesmo tempo que as outras, e entra na `main` por um PR com merge commit. As três specs e os três contratos são commitados na `main` antes de as branches serem abertas.

---

## 6. Critérios de aceite por feature

Cada critério é verificado no contrato da própria feature. Onde aparece "evento cancelado" antes de F07, o estado é montado direto no banco.

### F01: Contas e acesso

| ID | Critério | Regras |
|---|---|---|
| F01-C01 | Um visitante cria uma conta de participante com nome, e-mail e senha e consegue entrar com ela. Campo vazio, e-mail mal formado e e-mail já cadastrado são rejeitados com mensagem, sem criar conta | — |
| F01-C02 | Login com credenciais válidas abre a sessão e o logout a encerra. Credenciais inválidas são rejeitadas com a mesma mensagem, seja o e-mail desconhecido ou a senha errada | — |
| F01-C03 | O cadastro público só cria participante: nenhum campo ou parâmetro enviado na requisição produz uma conta de organizador | R13 |
| F01-C04 | A seed cria o organizador A, o organizador B e um participante. Rodar a seed de novo não gera erro nem duplica contas, e as credenciais continuam funcionando | — |
| F01-C05 | Visitante que acessa a área de organizador é levado ao login. Participante logado recebe uma negativa, sem conteúdo da área. Organizador logado entra | R13 |
| F01-C06 | Nenhuma senha fica armazenada em texto puro | — |

### F02: Eventos

| ID | Critério | Regras |
|---|---|---|
| F02-C01 | O organizador cria um evento com nome, data e hora de início, local, lotação e preço em reais. São rejeitados com mensagem: campo vazio, lotação menor que 1 ou não inteira, preço menor ou igual a zero | R01 |
| F02-C02 | Data de início que não esteja no futuro é rejeitada, na criação e na edição | R01 |
| F02-C03 | Todo evento nasce rascunho e não aparece na vitrine. Depois de publicado, aparece na vitrine com nome, data, local e preço | R02 |
| F02-C04 | Cada evento tem uma página de gestão com URL própria, que mostra os dados do evento, permite editar e publicar e traz as seções de check-in, painel e cancelamento | R04 |
| F02-C05 | O organizador edita um evento em rascunho ou publicado, com as mesmas validações da criação. O novo preço e a nova lotação passam a valer na vitrine | R01, R03 |
| F02-C06 | Um evento com status cancelado não aparece na vitrine e não pode ser editado nem publicado, pela interface ou por requisição direta | R02, R11 |
| F02-C07 | A lista de eventos da área de organizador mostra só os eventos do organizador logado | R13 |
| F02-C08 | Abrir a página de gestão de um evento de outro organizador, ou enviar uma edição ou publicação para ele, tem a mesma resposta de um evento inexistente: nenhum dado do evento é exibido e nada é alterado | R13 |

### F03: Compra e vagas

| ID | Critério | Regras |
|---|---|---|
| F03-C01 | O participante logado compra um ingresso de um evento publicado informando o número do cartão. A resposta chega sem esperar o gateway e o ingresso nasce pendente | R06 |
| F03-C02 | Cartão que não tenha exatamente 16 dígitos é rejeitado com mensagem e nenhum ingresso é criado | — |
| F03-C03 | Vagas ocupadas são os ingressos pendentes mais os confirmados; disponíveis são a lotação menos as ocupadas; em evento cancelado, são zero. Recusados, cancelados e estornados não ocupam vaga | R05 |
| F03-C04 | Um ingresso pendente já reduz as vagas disponíveis | R05, R06 |
| F03-C05 | O gateway simulado segue a tabela da seção 2.4. Medido a partir da compra: final `0001` está confirmado em até 5 s; final `0002` e qualquer outro final estão recusados em até 5 s; finais `0003` e `0004` continuam pendentes aos 30 s e estão resolvidos aos 40 s. A recusa libera a vaga | R08 |
| F03-C06 | Sem vaga disponível, a vitrine exibe `Ingressos esgotados` e nenhum ingresso é criado | R07 |
| F03-C07 | Em um evento de lotação L, N compras simultâneas pelo serviço de compra (N maior que L) resultam em exatamente L ingressos ocupando vaga e N menos L recusas por esgotamento, sem nenhum erro. O teste automatizado roda contra o banco real e repete a rajada pelo menos 20 vezes, cada uma em um evento novo | R07 |
| F03-C08 | Cada ingresso tem um código único. "Meus ingressos" mostra o evento, o rótulo do status e o código de cada ingresso do participante logado, e de mais ninguém | R09 |
| F03-C09 | O ingresso guarda o valor pago no momento da compra. Mudar o preço do evento não altera o valor de ingressos já comprados | R03 |
| F03-C10 | A resposta do gateway só muda um ingresso que ainda esteja pendente. Um ingresso que já esteja cancelado ou estornado quando a resposta chega continua como está | R11 |
| F03-C11 | Evento em rascunho ou cancelado não aceita compra, nem por requisição direta | R02 |
| F03-C12 | Visitante que tenta comprar é levado ao login; organizador não consegue comprar | — |
| F03-C13 | Um ingresso pendente no momento em que a aplicação reinicia recebe o desfecho do gateway depois que ela volta | R08 |

### F04: API de parceiros

| ID | Critério | Regras |
|---|---|---|
| F04-C01 | Sem o cabeçalho `X-Api-Key`, ou com chave inválida, as três rotas respondem `401` com `{"error":"unauthorized"}`. Essa verificação vem antes de todas as outras, inclusive com corpo inválido ou id inexistente | — |
| F04-C02 | `GET /api/partner/events` responde `200` com a lista dos eventos publicados e não cancelados, cada um com `id`, `name`, `startsAt` (ISO 8601 com offset), `priceCents` e `availableSeats` | R02, R05 |
| F04-C03 | Uma compra válida responde `202` com `ticketId`, `code` e `status` igual a `pending`, sem esperar o gateway | R06 |
| F04-C04 | Os erros da compra seguem a ordem da seção 2.5: `422 invalid_request`, depois `404 event_not_available`, depois `409 sold_out`. Um corpo inválido para um evento inexistente responde `422`; uma compra válida para um evento esgotado responde `409` | R02, R07 |
| F04-C05 | `GET /api/partner/tickets/{ticketId}` responde `200` com `ticketId`, `code`, `eventId`, `status` e `checkedIn`. Ingresso inexistente responde `404` com `{"error":"ticket_not_found"}` | — |
| F04-C06 | Um ingresso comprado pela API não aparece em "Meus ingressos" de nenhuma conta, mesmo quando o `buyerEmail` é o e-mail de um participante | R06 |
| F04-C07 | Em um evento novo de lotação 5, 30 compras simultâneas pela API resultam em exatamente 5 respostas `202` e 25 respostas `409`, sem nenhum outro status. O teste automatizado repete a rajada pelo menos 20 vezes, cada uma em um evento novo | R07 |
| F04-C08 | A API funciona logo após a subida com a chave padrão documentada, sem nenhuma configuração | — |

### F05: Check-in

| ID | Critério | Regras |
|---|---|---|
| F05-C01 | Na página de gestão, o organizador informa um código e vê exatamente uma das cinco mensagens de R10, com o texto idêntico ao do brief | R10 |
| F05-C02 | A ordem da lista de R10 é respeitada quando mais de uma situação é verdadeira: em evento cancelado, um código de outro evento resulta em `Ingresso inválido para este evento` e um ingresso do próprio evento resulta em `Evento cancelado` | R10 |
| F05-C03 | Ingresso pendente, recusado ou cancelado em evento não cancelado resulta em `Ingresso não confirmado` | R10 |
| F05-C04 | O primeiro check-in de um ingresso confirmado resulta em `Entrada liberada` e registra a marca; o segundo resulta em `Ingresso já utilizado`. Com dois check-ins simultâneos do mesmo código, só um resulta em `Entrada liberada` | R10 |
| F05-C05 | O código é aceito com espaços nas pontas e em minúsculas | R10 |
| F05-C06 | Um organizador que envie um check-in para o evento de outro recebe a mesma resposta de um evento inexistente, e nenhuma marca é registrada | R13 |

### F06: Painel

| ID | Critério | Regras |
|---|---|---|
| F06-C01 | A página de gestão mostra o painel com Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados | R12 |
| F06-C02 | Confirmados conta os ingressos confirmados, com ou sem check-in. Check-ins conta só os confirmados que têm a marca de check-in | R12 |
| F06-C03 | Receita é a soma do valor pago pelos ingressos confirmados, exibida em reais (`R$ 0,00`). Ingressos pendentes, recusados, cancelados e estornados não entram na receita | R12 |
| F06-C04 | Vagas disponíveis segue R05 e é zero em evento cancelado | R05, R12 |
| F06-C05 | Estornados conta os ingressos estornados, e Pendentes conta os pendentes | R12 |
| F06-C06 | O painel conta ingressos dos dois canais de venda, vitrine e API | R12 |
| F06-C07 | O painel de um evento não é exibido a outro organizador | R13 |

### F07: Cancelamento

| ID | Critério | Regras |
|---|---|---|
| F07-C01 | O organizador cancela um evento publicado pela página de gestão. Um evento em rascunho não oferece cancelamento e rejeita a requisição direta | R11 |
| F07-C02 | O cancelamento é irreversível: não existe ação que devolva o evento a publicado, e a requisição direta de publicação é rejeitada | R11 |
| F07-C03 | Em até 10 segundos após o cancelamento, todos os ingressos confirmados do evento estão estornados e todos os pendentes estão cancelados. Ingressos recusados continuam recusados | R11 |
| F07-C04 | Um ingresso comprado com cartão de resposta lenta e cancelado antes da resposta do gateway continua cancelado depois que a resposta chega | R11 |
| F07-C05 | Com compras simultâneas ao cancelamento, depois que o cancelamento termina nenhum ingresso do evento fica pendente ou confirmado. O teste automatizado repete o cenário pelo menos 20 vezes | R07, R11 |
| F07-C06 | Um organizador que envie o cancelamento do evento de outro recebe a mesma resposta de um evento inexistente, e o evento continua publicado | R13 |
| F07-C07 | A página de gestão do evento cancelado continua acessível ao dono, mostra que o evento está cancelado e não oferece edição, publicação nem novo cancelamento | R04, R11 |

---

## 7. Critérios cross-feature

Um bloco por dependência do grafo. Cada critério comprova que o que uma feature provê chega e funciona na que consome, usando as duas de verdade: nada de estado montado direto no banco.

O critério é coberto no contrato da feature **consumidora**, que é a última das duas a ser entregue.

| ID | Dependência | Critério | Regras | Contrato |
|---|---|---|---|---|
| X-01 | F01 → F02 | Logado com a conta do organizador A da seed, um evento criado pertence a A e aparece na lista dele. Logado como organizador B, o evento não aparece na lista e a URL de gestão não exibe nenhum dado dele. Com o participante da seed, e depois deslogado, a mesma URL também não exibe nenhum dado do evento | R13 | F02 |
| X-02 | F01 → F03 | Um participante criado pelo cadastro compra um ingresso e o vê em "Meus ingressos". Outro participante, logado na própria conta, não vê esse ingresso | R06, R09 | F03 |
| X-03 | F02 → F03 | Um evento criado na interface não aceita compra enquanto é rascunho e passa a aceitar depois de publicado. O ingresso comprado guarda o preço que o evento tinha na hora, e o número de compras aceitas é a lotação definida no evento | R02, R06 | F03 |
| X-04 | F02 → F03 | Com ingressos pendentes ou confirmados no evento, a edição que reduz a lotação para menos que as vagas ocupadas é rejeitada com mensagem; a que mantém ou aumenta é aceita. Com edições de lotação e compras simultâneas, as vagas ocupadas nunca passam da lotação final | R03, R05, R07 | F03 |
| X-05 | F02 → F04 | Um evento criado na interface não aparece na listagem da API enquanto é rascunho. Publicado, aparece com o `priceCents` e o `startsAt` correspondentes ao que foi cadastrado. Depois de uma edição de preço, a listagem mostra o novo `priceCents` | R02 | F04 |
| X-06 | F03 → F04 | Vitrine e API dividem as mesmas vagas: uma compra na vitrine reduz o `availableSeats` da listagem; com a última vaga tomada por uma compra pendente da API, a vitrine exibe `Ingressos esgotados` e a API responde `409 sold_out`. O gateway resolve o ingresso da API (`confirmed` com final `0001`, `declined` com final `0002`), a recusa devolve a vaga ao `availableSeats`, e `GET /tickets` consulta também um ingresso comprado na vitrine | R05, R06, R07, R08 | F04 |
| X-07 | F02 → F05 | O check-in aparece na página de gestão de um evento criado e publicado na interface. O código de um ingresso de um evento de outro organizador resulta em `Ingresso inválido para este evento` | R04, R10, R13 | F05 |
| X-08 | F03 → F05 | Um ingresso comprado na vitrine com final `0001` resulta, depois de confirmado, em `Entrada liberada`. Um ingresso recusado pelo gateway (final `0002`) e um ingresso ainda pendente (final `0003`) resultam em `Ingresso não confirmado` | R08, R10 | F05 |
| X-09 | F02 → F06 | O painel aparece na página de gestão de cada evento com os números só daquele evento. Aumentar a lotação na edição aumenta as Vagas disponíveis na mesma quantidade | R04, R12 | F06 |
| X-10 | F03 → F06 | Com compras reais na vitrine: uma compra com cartão lento conta em Pendentes e reduz as Vagas disponíveis; uma compra aprovada conta em Confirmados e na Receita; uma compra recusada não conta em nada e devolve a vaga. Com uma mudança de preço entre duas compras aprovadas, a Receita é a soma dos dois preços diferentes | R03, R05, R08, R12 | F06 |
| X-11 | F02 → F07 | Um evento cancelado pela ação da página de gestão sai da vitrine, e as requisições de edição e de publicação passam a ser rejeitadas | R02, R11 | F07 |
| X-12 | F03 → F07 | Depois do cancelamento, a compra na vitrine fica indisponível e as vagas disponíveis são zero. Em "Meus ingressos", o ingresso que estava confirmado aparece como estornado e o que estava pendente aparece como cancelado | R05, R09, R11 | F07 |
| X-13 | F04 → F07 | Depois do cancelamento, o evento sai de `GET /api/partner/events` e uma compra responde `404 event_not_available`. Em até 10 segundos, `GET /tickets` mostra `refunded` para o ingresso da API que estava confirmado e `cancelled` para o que estava pendente; o segundo, comprado com final `0003`, continua `cancelled` 45 segundos depois da compra | R11 | F07 |
| X-14 | F05 → F07 | Depois do cancelamento, o código de um ingresso do evento resulta em `Evento cancelado` no check-in, inclusive o de um ingresso que tinha sido confirmado e o de um que já tinha passado pelo check-in | R10, R11 | F07 |
| X-15 | F06 → F07 | Em um evento com dois ingressos confirmados (um deles com check-in feito pela interface) e um pendente, o painel mostra Check-ins 1 antes do cancelamento. Depois dele, mostra Confirmados 0, Pendentes 0, Check-ins 0, Vagas disponíveis 0, Receita R$ 0,00 e Estornados 2 | R05, R12 | F07 |

---

## 8. Harness (wave 0)

Não é feature do produto. Os critérios abaixo são verificados pelo comando de gates e pela verificação final na `main` (seção 10).

| ID | Critério |
|---|---|
| H-01 | Em um clone limpo, um único comando sobe o produto com banco, migrações e seed, e só retorna com o produto respondendo. Não há passo manual: nada de copiar arquivo de ambiente, instalar dependências ou rodar migração à parte |
| H-02 | Um único comando derruba tudo que a subida iniciou: nenhum container do projeto aparece no `docker ps` e nenhuma porta do produto responde |
| H-03 | Depois de derrubar, subir de novo funciona sem erro, inclusive na seed, e as credenciais da seed continuam valendo |
| H-04 | Um único comando roda os gates (verificação de tipos, lint e testes automatizados, incluindo os de concorrência contra banco real), funciona em um clone limpo, passa na `main` e não deixa container rodando ao terminar |
| H-05 | O modo padrão usa o gateway simulado e não exige nenhuma chave de pagamento |
| H-06 | A máquina só precisa de Linux ou macOS, Docker, Git e Node.js LTS |
| H-07 | O `AGENTS.md` da raiz traz os comandos de subir, derrubar e gates, as regras do projeto e o mapa dos artefatos. O `CLAUDE.md` aponta para ele |
| H-08 | O arquivo de estado lista cada feature com o status e o caminho do relatório de avaliação mais recente, e os gates falham se algum caminho listado não existir |

---

## 9. Rastreabilidade das regras

| Regra | Critérios que a citam |
|---|---|
| R01 | F02-C01, F02-C02, F02-C05 |
| R02 | F02-C03, F02-C06, F03-C11, F04-C02, F04-C04, X-03, X-05, X-11 |
| R03 | F02-C05, F03-C09, X-04, X-10 |
| R04 | F02-C04, F07-C07, X-07, X-09 |
| R05 | F03-C03, F03-C04, F04-C02, F06-C04, X-04, X-06, X-10, X-12, X-15 |
| R06 | F03-C01, F03-C04, F04-C03, F04-C06, X-02, X-03, X-06 |
| R07 | F03-C06, F03-C07, F04-C04, F04-C07, F07-C05, X-04, X-06 |
| R08 | F03-C05, F03-C13, X-06, X-08, X-10 |
| R09 | F03-C08, X-02, X-12 |
| R10 | F05-C01 a F05-C05, X-07, X-08, X-14 |
| R11 | F02-C06, F03-C10, F07-C01 a F07-C05, F07-C07, X-11, X-12, X-13, X-14 |
| R12 | F06-C01 a F06-C06, X-09, X-10, X-15 |
| R13 | F01-C03, F01-C05, F02-C07, F02-C08, F05-C06, F06-C07, F07-C06, X-01, X-07 |

---

## 10. Processo de entrega

O ciclo de cada feature:

1. **Especificar.** Spec, plano e contrato em `docs/features/FNN-nome/`. O contrato lista os pré-requisitos de ambiente, os itens verificáveis e o mapeamento de cada critério da feature (seção 6) e de cada critério cross-feature atribuído a ela (seção 7) a pelo menos um item.
2. **Implementar.** Um agente implementador segue o plano, em branch própria.
3. **Avaliar.** Um agente de contexto vazio, que não implementou, exercita o contrato e escreve um relatório novo em `docs/features/FNN-nome/avaliacoes/`, com data, commit avaliado, ferramenta, modelo e o veredito de cada item com evidência.
4. **Corrigir.** Item reprovado volta ao implementador e passa por uma nova avaliação, com um relatório novo. Relatório commitado nunca é alterado.
5. **Registrar.** O arquivo de estado é atualizado com o status da feature e o caminho do relatório mais recente.

Depois do último merge, o fluxo completo do avaliador roda contra a `main` a partir de um clone limpo. Regressão encontrada ali volta para o ciclo da feature responsável.

---

## 11. Fora de escopo

Do brief:

- Deploy e qualquer ambiente além do local.
- Gateway de pagamento real, e-mail e notificações.
- App mobile e qualidade visual.
- Cadastro de organizador pelo produto.
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso pelo participante.
- Atualização em tempo real: recarregar a página para ver o status novo basta.
- Tratamento de fuso horário além do fuso fixo adotado.

Decididos neste PRD:

- Despublicar ou excluir evento, e cancelar rascunho.
- Recuperação de senha, edição de perfil e confirmação de e-mail.
- Busca, filtro e paginação na vitrine e nas listas.
- Gestão de chaves de parceiro: existe uma chave, definida por configuração.
- Histórico ou auditoria de mudanças do evento.
- Execução com mais de uma instância da aplicação.
