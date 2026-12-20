# Research: desafio Catraca

Fase 0 (somente pesquisa). Fonte única: o enunciado `DESAFIO.md`, mantido só localmente e fora do controle de versão. Por isso o PRD precisa carregar o brief inteiro (regras R01 a R13, gateway e contrato da API): agentes em worktrees e clones não enxergam o enunciado.

As decisões já tomadas estão na seção 13; o restante das seções 6 a 9 vira decisão no PRD e nas specs.

Data: 2026-12-20.

---

## 1. O desafio em uma página

Construir do zero, **por agentes**, o MVP de venda de ingressos Catraca e entregar, além do produto, a trilha de artefatos que prova o processo.

O produto é a parte menor. A nota depende de três coisas que a primeira tentativa (descartada) não tinha:

1. **Features que funcionam juntas.** Os três bugs citados no enunciado são todos de encontro entre features: check-in em evento cancelado, estorno somado como receita, 112 ingressos em show de 100 lugares.
2. **Avaliação por quem não implementou.** Relatório por feature, imutável, com evidência.
3. **Processo rastreável.** PRD → spec/plano/contrato → relatório → arquivo de estado, com uma wave realmente paralela, provada por timestamps de commits em PRs.

A regra final do enunciado manda em tudo: se qualquer verificação dos passos 1 a 17 do Fluxo do avaliador falhar, a entrega está incompleta, independentemente dos relatórios.

---

## 2. O que é entregue

Repositório **público** no GitHub, tudo na `main`.

| # | Entregável | Exigências que não podem faltar |
|---|---|---|
| 1 | Produto | Sobe com um único comando em clone limpo, seed carregada, gateway simulado, sem chave real |
| 2 | PRD | ≥ 5 features com ID; provê/consome; grafo; waves (uma com ≥ 2 features); critérios por feature; **um critério cross-feature por aresta do grafo**; R01–R13 citadas em critérios; seção fora de escopo |
| 3 | Spec, plano e contrato por feature | Contrato com pré-requisitos de ambiente, itens verificáveis e **mapeamento critério → item**; todo critério cross-feature mapeado em pelo menos um contrato |
| 4 | Relatórios de avaliação | Por feature, feitos por agente de contexto separado; data, commit avaliado, ferramenta, modelo, veredito por item com evidência; **nunca alterados depois de commitados**; o mais recente aprova tudo |
| 5 | Arquivo de estado | Por feature: status e caminho do relatório mais recente; todos concluídos e caminhos existentes na entrega |
| 6 | Harness | Comandos de subir, derrubar e gates; seed idempotente (2 organizadores + 1 participante); `AGENTS.md` na raiz; `CLAUDE.md` apontando para ele |
| 7 | Wave paralela | ≥ 2 features em branches separadas ao mesmo tempo, integradas por PRs mergeados |
| 8 | README | Como rodar, Endereços, Credenciais, Mapa dos artefatos (com links dos PRs), Decisões |

A seção "Decisões" do README tem quatro itens obrigatórios: stack e porquê, como R07 foi garantida sob concorrência, como a resposta assíncrona do gateway foi implementada, como a avaliação foi isolada do implementador.

---

## 3. Ambiente verificado nesta máquina

| Ferramenta | Situação |
|---|---|
| Node.js | v24.16.0 |
| Docker / Compose | 29.9.3 / v5.7.0 |
| Git | 2.54.0 |
| GitHub CLI | 2.107.0, autenticado |
| tmux, Codex, Gemini CLI | não instalados |

Consequências: o agente de código é o Claude Code; o paralelismo sai de worktrees com subagentes em background, sem tmux. A pasta ainda não é um repositório git.

A máquina do avaliador tem só Linux ou macOS, Docker, Git e Node.js LTS. Não dá para assumir `make`, `pnpm`, `psql`, `jq` nem dependências instaladas.

---

## 4. Leitura fina do brief: onde a entrega pode falhar

Cada item abaixo vem de um passo do Fluxo do avaliador ou de uma regra e precisa aparecer em algum critério do PRD.

### 4.1 Tempos do gateway contra os limites do fluxo

| Cartão | Faixa do brief | O que o fluxo cobra | Folga recomendada |
|---|---|---|---|
| `0001` / `0002` / outros | 2 a 5 s | confirmado "em até 5 segundos" (passos 5, 8) | sortear em 2 a 4 s, porque o processamento soma latência |
| `0003` / `0004` | 30 a 40 s | ainda pendente antes de 30 s (passos 7, 12); resolvido aos 45 s (passos 8, 14) | sortear em 31 a 38 s |

Sortear na ponta da faixa (5,0 s) reprova o passo 5 por milissegundos. O atraso pode ser configurável para testes, mas o padrão segue a tabela.

### 4.2 API de parceiros

- A checagem da chave vem **antes de tudo**, nas três rotas, inclusive para evento ou ingresso inexistente.
- Ordem dos erros da compra: `401` → `422` → `404` → `409`. Corpo inválido em evento inexistente responde `422`, não `404`.
- JSON malformado e campo com tipo errado também são corpo inválido (`422`).
- A compra responde `202` sem esperar o gateway.
- `startsAt` em ISO 8601 com offset; `priceCents` inteiro; `id` string.
- `GET /tickets/{id}` consulta ingresso de **qualquer canal**, inclusive os da vitrine.
- Ingresso de parceiro nunca se vincula a conta, mesmo que o `buyerEmail` coincida com o de um participante.
- Sob a rajada do passo 15 só podem sair `202` e `409`. Um `500`, timeout ou `429` reprova: nada de rate limit, e o pool de conexões precisa aguentar 30 requisições simultâneas.

### 4.3 Vagas, preço e painel

- Vaga ocupada = pendente + confirmado. Recusado, cancelado e estornado não ocupam.
- Em evento cancelado as vagas disponíveis são **zero**, não lotação menos ocupadas (passo 14 confere "Vagas disponíveis 0").
- O ingresso guarda o **valor pago no momento da compra**. Passo 9: 100 + 100 + 150 = R$ 350,00.
- Receita soma só confirmados. Após o cancelamento ela vai a R$ 0,00 e Estornados a 1 (passo 14).
- "Confirmados" inclui os que já fizeram check-in; "Check-ins" conta só confirmados com check-in.
- Reduzir lotação abaixo das ocupadas é rejeitado; essa validação concorre com compras e precisa do mesmo mecanismo de exclusão de R07.
- Valores aparecem em reais (`R$ 350,00`) na interface e em centavos na API.

### 4.4 Check-in

- A ordem da lista de R10 é o contrato. Código de outro evento é "inválido" mesmo se o evento estiver cancelado (regra 1 antes da 2).
- Passo 10: C2 está `declined` → `Ingresso não confirmado`. Passo 11: C3 é de outro evento → `Ingresso inválido para este evento`.
- Mensagens são comparadas literalmente, com acentos.
- Normalizar a entrada (espaços, caixa) evita reprovação por digitação.
- Dois check-ins simultâneos do mesmo código: só um pode resultar em `Entrada liberada`.

### 4.5 Cancelamento

- Irreversível. Evento cancelado: fora da vitrine e da API, compra pela API responde `404 event_not_available`, sem edição, sem republicação.
- A página de gestão **continua acessível** ao dono depois do cancelamento: o passo 14 confere painel e check-in nela.
- "Em até 10 segundos" permite processamento assíncrono, mas fazer a transição dos ingressos na mesma transação do cancelamento elimina a janela.
- Resposta tardia do gateway não pode mudar nada (passo 14: T5 continua `cancelled` aos 45 s). A transição do gateway precisa ser condicional a `status = pending`.
- Só evento publicado pode ser cancelado. Rascunho não tem cancelamento no brief.

### 4.6 Acesso

- Organizador B abrindo a URL de gestão de E1 não vê **nenhum dado** de E1. Resposta idêntica à de evento inexistente evita vazar até a existência.
- Participante e visitante não entram na área de organizador (redirecionar ao login ou negar).
- A checagem de dono vale também para as **ações** (editar, publicar, cancelar, check-in), não só para a leitura da página.
- Organizador não se cadastra pelo produto: o cadastro público só cria participante.

### 4.7 Harness

- Clone limpo e um comando: nada de "copie o `.env`", `npm install` prévio ou migração manual.
- O comando de subida só deve retornar com o produto de fato acessível (healthcheck), senão o passo 2 começa com o serviço ainda subindo.
- Derrubar: nenhum container do projeto no `docker ps` e nenhuma porta respondendo. Se os gates sobem banco de teste, eles mesmos precisam derrubá-lo.
- Subir de novo: a seed roda outra vez sem erro e as credenciais continuam válidas, com ou sem volume persistido.
- Os gates precisam passar num clone limpo, então instalam as próprias dependências ou rodam em container.
- Portas pouco comuns reduzem o risco de colisão na máquina do avaliador.

### 4.8 Pontos que o brief deixa em aberto

Decidir no PRD e registrar:

| Ponto | Sugestão |
|---|---|
| Organizador pode comprar na vitrine? | Não; só participante compra |
| Visitante clica em comprar | Vai para o login |
| Evento com data já passada | Fora do fluxo; bloquear compra é opcional |
| Editar evento publicado | Permitido (o passo 9 exige) |
| `$WEB` e `$API` na mesma origem? | Sim, simplifica subida e derrubada |
| Dados sobrevivem ao derrubar? | Indiferente para o fluxo; a seed tem de ser idempotente nos dois casos |
| Fuso | America/Sao_Paulo fixo, offset `-03:00` na API |

---

## 5. Rastreabilidade: regra → passo do fluxo

| Regra | Assunto | Passos que cobram |
|---|---|---|
| R01 | Campos e data futura | 2, 3 |
| R02 | Rascunho e publicação | 2, 4 |
| R03 | Lotação mínima e preço não retroativo | 9 |
| R04 | Página de gestão com URL própria | 9, 10, 12 |
| R05 | Vagas ocupadas e disponíveis | 6, 7, 8, 14 |
| R06 | Compra de um ingresso, nasce pendente | 5, 6 |
| R07 | Esgotado e concorrência | 7, 15 |
| R08 | Resposta do gateway | 5, 8 |
| R09 | Código e "Meus ingressos" | 5 |
| R10 | Mensagens do check-in | 10, 11, 14 |
| R11 | Cancelamento | 12, 13, 14 |
| R12 | Painel | 9, 10, 14, 15 |
| R13 | Isolamento entre organizadores | 11 |

Os passos 1, 16, 17 e 18 cobram harness, contrato da API e artefatos.

---

## 6. R07: como garantir e como provar

O enunciado avisa que isso não é ensinado no módulo e faz parte do desafio.

### O problema

"Ler quantas vagas há, depois inserir o ingresso" é um check-then-act. Com 30 requisições simultâneas, várias leem "há vaga" antes de qualquer uma inserir, e todas inserem. Foi assim que 100 lugares viraram 112.

### Opções

| Abordagem | Como funciona | Avaliação |
|---|---|---|
| **Trava na linha do evento** (`SELECT ... FOR UPDATE`) | A transação trava o evento, conta pendentes + confirmados, insere ou recusa | Serializa compras por evento; a contagem continua vindo dos ingressos (fonte única); a mesma trava serve à edição de lotação e ao cancelamento |
| Contador com update condicional | `UPDATE ... SET ocupadas = ocupadas + 1 WHERE ocupadas < lotacao`, checando linhas afetadas | Um comando atômico, muito rápido; cria um contador duplicado que precisa ser decrementado em toda recusa, cancelamento e estorno, e pode divergir |
| Isolamento `SERIALIZABLE` com retry | O banco aborta transações conflitantes | Correto, mas exige laço de retry; sob rajada gera muitos abortos e risco de `500` |
| Trava em memória do processo | Mutex por evento na aplicação | Quebra com mais de uma instância; não protege outras rotas de escrita |
| Fila única de compras | Um consumidor processa em série | Contraria "respondida sem esperar": a resposta `202` ou `409` precisa sair na hora |

### Recomendação

Postgres com **trava na linha do evento** em toda escrita que mexe em vaga: compra, resolução do gateway, edição de lotação e cancelamento. Uma só regra de exclusão cobre R03, R07 e R11 juntas, que é justamente onde a primeira tentativa quebrou. A contagem derivada dos ingressos evita o painel divergir do estado real (R12).

Um detalhe que decide o passo 15: a verificação de vaga e a inserção ficam na **mesma transação**, e o pool de conexões tem de comportar a rajada sem estourar timeout.

### Como provar

- Teste automatizado nos gates: N compras simultâneas contra a API real com banco real, em evento novo, **repetido várias vezes**, afirmando exatamente `lotação` sucessos e o restante `sold_out`, e conferindo a contagem no banco.
- Variação com compras concorrendo com redução de lotação e com cancelamento.
- Script que reproduz o comando `xargs -P 30` do passo 15, rodado em laço antes de cada entrega.
- Mock de banco não prova nada aqui: o teste precisa do Postgres de verdade.

---

## 7. Resposta assíncrona do gateway

Requisitos derivados: a compra responde na hora (R06); o resultado chega segundos depois (R08); resposta tardia após cancelamento é ignorada (R11).

| Abordagem | Avaliação |
|---|---|
| `setTimeout` em memória | Simples; se o processo reinicia, os pendentes ficam presos ocupando vaga para sempre |
| **Agendamento persistido + worker** | O ingresso grava o desfecho e o horário devidos; um worker busca os vencidos em intervalos curtos e aplica a transição. Sobrevive a reinício e é testável |
| Fila externa (Redis etc.) | Mais um serviço para subir e derrubar, sem ganho para este escopo |

Recomendação: agendamento persistido no próprio Postgres, com o gateway atrás de uma interface (simulado por padrão, atraso configurável por variável de ambiente para os testes).

Cuidados:

- A transição é condicional: só muda quem ainda está `pending`. É o que protege o passo 14.
- O intervalo do worker soma ao atraso: com sorteio de 2 a 4 s e varredura a cada meio segundo, o limite de 5 s fica respeitado.
- Mais de um worker não pode processar o mesmo ingresso duas vezes.

---

## 8. Stack: proposta

Critérios: sobe só com Docker; um único comando; pouca superfície para agentes em paralelo colidirem; nenhum critério avalia design.

| Camada | Proposta | Motivo |
|---|---|---|
| Linguagem | TypeScript em Node.js LTS | É o único runtime garantido na máquina do avaliador |
| Banco | PostgreSQL em container | Travas de linha e transações resolvem R07 de forma demonstrável |
| Web | Um servidor Node com páginas renderizadas no servidor | "Recarregar a página basta"; evita um segundo projeto de front-end e metade dos conflitos de merge |
| Orquestração | Docker Compose: app + banco | Subir e derrubar ficam triviais e verificáveis no `docker ps` |
| Comandos | Scripts `npm run` que só chamam o Compose | `npm` vem com o Node; não exige `make` nem instalação prévia |
| Testes | Integração contra Postgres real | Exigência da prova de R07 |

`$WEB` e `$API` na mesma origem. Migrações e seed rodam na subida do container.

Framework web, ORM ou query builder e runner de testes ficam para a spec da fundação, com a documentação atual consultada antes de escolher. Nenhuma versão ou API de biblioteca foi verificada nesta fase.

---

## 9. Divisão em features e waves: proposta

| ID | Feature | Regras | Consome |
|---|---|---|---|
| F01 | Contas e acesso (cadastro, login, papéis, seed) | R13 | — |
| F02 | Eventos (criar, editar, publicar, vitrine, página de gestão) | R01, R02, R03, R04, R13 | F01 |
| F03 | Compra e vagas (núcleo de compra, gateway, vitrine, "Meus ingressos") | R05, R06, R07, R08, R09 | F01, F02 |
| F04 | API de parceiros | R02, R05, R06, R07 | F02, F03 |
| F05 | Check-in | R10 | F02, F03 |
| F06 | Painel | R12, R03 | F02, F03 |
| F07 | Cancelamento | R11, R05 | F02, F03, F04, F05, F06 |

| Wave | Features | Modo |
|---|---|---|
| 0 | Fundação: scaffold, Compose, banco, gates, `AGENTS.md` | Sequencial (harness, não é feature do produto) |
| 1 | F01 | Sequencial |
| 2 | F02 | Sequencial |
| 3 | F03 | Sequencial |
| 4 | F04, F05, F06 | **Paralela**, uma branch e um PR por feature |
| 5 | F07 | Sequencial |

Com o cancelamento na wave 5, F07 passa a consumir também F04, F05 e F06, e os critérios cross-feature dessas arestas são verificados com o cancelamento real: compra pela API em evento cancelado, check-in em evento cancelado (R10 item 2) e painel após o cancelamento (R12 com R11).

### O que precisa existir antes da wave paralela

Features da mesma wave não dependem umas das outras, e F05 e F06 são entregues antes de existir a ação de cancelar. Então o que as liga ao cancelamento nasce antes:

- o status `cancelado` do evento e a função única de vagas disponíveis (zero em cancelado) nascem em F02 e F03;
- a transição condicional do gateway nasce em F03;
- F07 só fornece a ação de cancelar e a transição dos ingressos.

Na wave 4, F05 e F06 já tratam o evento cancelado, testado com um evento nesse estado inserido direto no banco. A avaliação de F07 confirma o comportamento com o cancelamento de verdade.

A página de gestão é o ponto quente de conflito (check-in, cancelamento e painel escrevem nela). Vale F02 deixá-la dividida em seções, uma por feature futura, em arquivos separados.

---

## 10. Processo: regras de prova

### Wave paralela

- A prova é a lista de commits de cada PR: o primeiro commit de cada um é anterior ao último commit dos outros. Na prática, **todas as branches recebem um commit logo no início** e seguem recebendo commits até o fim.
- Agentes rodando um após o outro, mesmo em branches separadas, não satisfazem o critério.
- PRs entram por **merge commit**, sem squash: preserva na `main` os hashes que os relatórios citam.
- Depois do primeiro merge, os demais PRs precisam ser atualizados e ter os conflitos resolvidos.

### Relatórios imutáveis

- Um arquivo novo por avaliação, nunca edição. Sugestão: `docs/features/F0X-nome/avaliacoes/AAAA-MM-DD-NN.md`.
- `git log -- caminho` precisa mostrar **um único commit**. Armadilhas: formatador automático reescrevendo Markdown, renomear ou mover a pasta, corrigir erro de digitação depois.
- Excluir a pasta de relatórios de qualquer formatador e não reorganizar diretórios depois do primeiro relatório.
- O relatório cita o commit avaliado, logo é commitado **depois** dele, em commit próprio.

### Isolamento do avaliador

- Subagente novo, de contexto vazio, que recebe só o caminho do contrato e do `AGENTS.md`. Nunca um fork da sessão do implementador.
- O avaliador não corrige código: reprova, e a correção volta ao implementador, seguida de nova avaliação e novo relatório.
- Evidência real por item: saída de comando, resposta HTTP ou screenshot.

### Arquivo de estado

- Sugestão: `docs/state.json`, atualizado a cada mudança de status e conferido contra o sistema de arquivos pelos gates (todo caminho de relatório existe).

---

## 11. Estrutura de artefatos sugerida

```
AGENTS.md
CLAUDE.md                  aponta para AGENTS.md
README.md
DESAFIO.md                 só local, ignorado pelo git
docs/
  PRD.md
  state.json
  research/RESEARCH.md
  features/
    F01-contas/
      spec.md
      plano.md
      contrato.md
      avaliacoes/
    F02-eventos/
    ...
scripts/                   fluxo do avaliador e rajada do passo 15
```

---

## 12. Sequência de commits prevista

Commits pequenos e lógicos, para revisão a cada passo:

1. Research (o enunciado fica fora do repositório).
2. PRD.
3. Fundação: scaffold, Compose, comandos, gates, `AGENTS.md`, `CLAUDE.md`, arquivo de estado.
4. Por feature das waves 1 a 3: spec + plano + contrato; implementação em etapas; relatório de avaliação; atualização do estado.
5. Wave 4: specs e contratos na `main` antes de abrir as branches; um PR por feature; relatórios; estado.
6. Wave 5: cancelamento, no mesmo ciclo das waves 1 a 3.
7. Script do Fluxo do avaliador e correções de regressão encontradas na `main`.
8. README final.

---

## 13. Decisões tomadas

Confirmadas em 2026-12-20:

| Tema | Decisão |
|---|---|
| Stack | A da seção 8: TypeScript em Node.js, PostgreSQL, páginas renderizadas no servidor, Docker Compose, comandos `npm run` |
| Wave paralela | Três features (F04, F05, F06); o cancelamento (F07) vai sozinho na wave 5 |
| Repositório | `mba-ai-catraca`, público no GitHub |
| Merge dos PRs | Merge commit, sem squash |
| Idioma dos artefatos | Português do Brasil |
| Enunciado | `DESAFIO.md` fica só local, fora do controle de versão |

Em aberto para a spec da fundação: framework web, acesso ao banco e runner de testes.
