# Catraca

Venda de ingressos para eventos pequenos: shows em bar, workshops, meetups. MVP construído por agentes de código a partir de um PRD, com cada feature avaliada por um agente que não a implementou.

As sete features estão concluídas e aprovadas. O estado de cada uma está em [`docs/state.json`](docs/state.json).

## Como rodar

Pré-requisitos: Linux ou macOS, Docker, Git e Node.js LTS. Nada mais precisa ser instalado, e nenhum comando exige `npm install` antes.

| Ação | Comando |
|---|---|
| Subir | `npm run up` |
| Derrubar | `npm run down` |
| Gates | `npm run gates` |

- **Subir** constrói a imagem, sobe o banco e a aplicação, aplica migrações e seed, e só retorna com o produto respondendo.
- **Derrubar** remove os containers, a rede e o volume do banco. Subir de novo recria tudo, inclusive a seed.
- **Gates** roda verificação de tipos, lint, conferência do arquivo de estado e testes automatizados contra um Postgres real, em containers descartáveis.

Se a porta 3210 estiver ocupada, use outra: `CATRACA_PORT=3999 npm run up`.

Há também `npm run flow`, que percorre de ponta a ponta os passos 1 a 17 do Fluxo do avaliador do [enunciado](DESAFIO.md): sobe o produto, executa cada passo por HTTP, roda os gates, derruba e sobe de novo. Leva cerca de 5 minutos, porque espera de verdade os cartões lentos, e precisa começar com o produto derrubado.

## Endereços

| | Endereço |
|---|---|
| Produto (`$WEB`) | `http://localhost:3210` |
| API de parceiros (`$API`) | `http://localhost:3210` |

| Página | Caminho | Quem acessa |
|---|---|---|
| Vitrine | `/` | Todos |
| Página pública do evento | `/eventos/<id>` | Todos, se o evento estiver publicado |
| Meus ingressos | `/meus-ingressos` | Participante |
| Área do organizador | `/organizador` | Organizador |
| Página de gestão do evento | `/organizador/eventos/<id>` | O organizador dono do evento |

O organizador cria o evento em `Criar evento`, na área dele. O evento nasce rascunho e só aparece na vitrine depois de `Publicar`, na página de gestão. Datas são lidas e mostradas no horário de Brasília (`-03:00`); o preço é digitado em reais (`100`, `100,00` ou `1.234,56`).

O participante compra na página pública do evento, informando o número do cartão (16 dígitos), e acompanha o ingresso em `Meus ingressos`. O ingresso nasce `pendente` e muda quando o gateway responde. O pagamento é simulado, sem nenhuma chave real, e o final do cartão decide o desfecho:

| Final do cartão | Exemplo | Resultado | Tempo de resposta |
|---|---|---|---|
| `0001` | `4000000000000001` | Aprovado | Entre 2 e 5 segundos |
| `0002` | `4000000000000002` | Recusado | Entre 2 e 5 segundos |
| `0003` | `4000000000000003` | Aprovado | Entre 30 e 40 segundos |
| `0004` | `4000000000000004` | Recusado | Entre 30 e 40 segundos |
| Qualquer outro | `4000000000001234` | Recusado | Entre 2 e 5 segundos |

O organizador faz o check-in na página de gestão do evento, na seção `Check-in`: informa o código do ingresso (8 caracteres, mostrado em `Meus ingressos`; espaços nas pontas e diferença de caixa são ignorados) e envia em `Fazer check-in`. A página responde com uma de cinco mensagens, e a primeira situação verdadeira, nesta ordem, decide qual:

| # | Situação | Mensagem |
|---|---|---|
| 1 | O código não existe ou é de outro evento | `Ingresso inválido para este evento` |
| 2 | O evento está cancelado | `Evento cancelado` |
| 3 | O ingresso não está confirmado | `Ingresso não confirmado` |
| 4 | O ingresso já passou pelo check-in | `Ingresso já utilizado` |
| 5 | Nenhuma das anteriores | `Entrada liberada` |

O painel do evento fica na seção `Painel` da página de gestão e é calculado a cada carga da página, a partir dos ingressos da vitrine e da API de parceiros:

| Número | O que conta |
|---|---|
| `Confirmados` | Ingressos confirmados, com ou sem check-in |
| `Pendentes` | Ingressos pendentes |
| `Check-ins` | Ingressos confirmados que já passaram pelo check-in |
| `Vagas disponíveis` | Lotação menos pendentes e confirmados; zero em evento cancelado |
| `Receita` | Soma do valor pago pelos confirmados, com o preço da hora de cada compra |
| `Estornados` | Ingressos estornados |

O organizador cancela um evento publicado na seção `Cancelamento` da página de gestão: marca `Confirmo o cancelamento deste evento` e envia em `Cancelar evento`. O cancelamento é irreversível. Quando a página responde `Evento cancelado.`, tudo já aconteceu:

- o evento saiu da vitrine e da API de parceiros, não vende mais e não pode ser editado nem republicado;
- os ingressos confirmados passaram a `estornado` e os pendentes a `cancelado`; os recusados continuam recusados;
- a resposta do gateway que chegar depois não muda nenhum deles;
- o check-in de qualquer ingresso do evento responde `Evento cancelado`, e o painel mostra vagas zero e os estornados.

A página de gestão do evento cancelado continua acessível ao dono, com o painel e o check-in, sem `Salvar`, `Publicar` nem `Cancelar evento`. Um evento em rascunho não oferece cancelamento.

## Credenciais

Contas criadas pela seed a cada `npm run up`:

| Conta | E-mail | Senha | Papel |
|---|---|---|---|
| Organizador A | `org-a@catraca.test` | `catraca-org-a` | Organizador |
| Organizador B | `org-b@catraca.test` | `catraca-org-b` | Organizador |
| Participante | `participante@catraca.test` | `catraca-participante` | Participante |

Entre em `http://localhost:3210/entrar`. Novas contas de participante são criadas em `/cadastro`; organizador só existe pela seed.

Chave da API de parceiros, enviada no cabeçalho `X-Api-Key` em toda requisição a `/api/partner`:

| Chave de parceiro | Cabeçalho |
|---|---|
| `pk_catraca_demo_2026` | `X-Api-Key: pk_catraca_demo_2026` |

A chave funciona logo após a subida, sem configuração. Exemplo: `curl -H "X-Api-Key: pk_catraca_demo_2026" http://localhost:3210/api/partner/events`. Para trocar a chave, defina `PARTNER_API_KEY` no ambiente da aplicação.

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| Enunciado do desafio | [`DESAFIO.md`](DESAFIO.md) |
| PRD | [`docs/PRD.md`](docs/PRD.md) |
| Arquivo de estado | [`docs/state.json`](docs/state.json) |
| Porta de entrada dos agentes | [`AGENTS.md`](AGENTS.md) |
| Modelos de artefato | [`docs/modelos/`](docs/modelos/) |
| Apoio aos contratos | [`scripts/contract-helpers.sh`](scripts/contract-helpers.sh) |
| Fluxo do avaliador automatizado | [`scripts/evaluator-flow.sh`](scripts/evaluator-flow.sh) |
| Pesquisa inicial | [`docs/research/RESEARCH.md`](docs/research/RESEARCH.md) |

### Features

Cada pasta tem `spec.md`, `plano.md`, `contrato.md` e `avaliacoes/`, com um arquivo por avaliação. O relatório mais recente é o que vale e é o que o arquivo de estado aponta.

| ID | Feature | Wave | Pasta | Relatórios de avaliação | PR |
|---|---|---|---|---|---|
| F01 | Contas e acesso | 1 | [`F01-contas-e-acesso`](docs/features/F01-contas-e-acesso/) | [01](docs/features/F01-contas-e-acesso/avaliacoes/2026-12-20-01.md) reprovado, [02](docs/features/F01-contas-e-acesso/avaliacoes/2026-12-20-02.md) aprovado | [#1](https://github.com/ceduardogodoi/mba-ai-catraca/pull/1) |
| F02 | Eventos | 2 | [`F02-eventos`](docs/features/F02-eventos/) | [01](docs/features/F02-eventos/avaliacoes/2026-12-20-01.md) aprovado | [#2](https://github.com/ceduardogodoi/mba-ai-catraca/pull/2) |
| F03 | Compra e vagas | 3 | [`F03-compra-e-vagas`](docs/features/F03-compra-e-vagas/) | [01](docs/features/F03-compra-e-vagas/avaliacoes/2026-12-20-01.md) aprovado | [#3](https://github.com/ceduardogodoi/mba-ai-catraca/pull/3) |
| F04 | API de parceiros | 4 | [`F04-api-de-parceiros`](docs/features/F04-api-de-parceiros/) | [01](docs/features/F04-api-de-parceiros/avaliacoes/2026-12-25-01.md) aprovado | [#6](https://github.com/ceduardogodoi/mba-ai-catraca/pull/6) |
| F05 | Check-in | 4 | [`F05-check-in`](docs/features/F05-check-in/) | [01](docs/features/F05-check-in/avaliacoes/2026-12-25-01.md) aprovado | [#5](https://github.com/ceduardogodoi/mba-ai-catraca/pull/5) |
| F06 | Painel | 4 | [`F06-painel`](docs/features/F06-painel/) | [01](docs/features/F06-painel/avaliacoes/2026-12-25-01.md) aprovado | [#4](https://github.com/ceduardogodoi/mba-ai-catraca/pull/4) |
| F07 | Cancelamento | 5 | [`F07-cancelamento`](docs/features/F07-cancelamento/) | [01](docs/features/F07-cancelamento/avaliacoes/2026-12-25-01.md) aprovado com ressalva, [02](docs/features/F07-cancelamento/avaliacoes/2026-12-25-02.md) aprovado | [#7](https://github.com/ceduardogodoi/mba-ai-catraca/pull/7) |

O harness (wave 0) não é feature: seus critérios estão na seção 8 do PRD e são verificados pelos gates e pelo fluxo do avaliador.

### PRs da wave paralela

A wave 4 foi implementada por três agentes ao mesmo tempo, cada um na própria branch e worktree, a partir do mesmo commit da `main`:

| PR | Feature | Branch | Primeiro commit | Último commit |
|---|---|---|---|---|
| [#6](https://github.com/ceduardogodoi/mba-ai-catraca/pull/6) | F04 API de parceiros | `feat/F04-api-de-parceiros` | 2026-12-25 10:53:36 | 2026-12-25 11:19:42 |
| [#5](https://github.com/ceduardogodoi/mba-ai-catraca/pull/5) | F05 Check-in | `feat/F05-check-in` | 2026-12-25 10:52:50 | 2026-12-25 11:15:47 |
| [#4](https://github.com/ceduardogodoi/mba-ai-catraca/pull/4) | F06 Painel | `feat/F06-painel` | 2026-12-25 10:53:15 | 2026-12-25 11:13:35 |

Horários em `-03:00`. O primeiro commit de cada PR é anterior ao último commit dos outros dois. A lista completa está na aba de commits de cada PR.

Os PRs entraram por merge commit, sem squash, para a `main` conservar os commits que os relatórios citam. A integração teve conflitos no README, no `AGENTS.md` e em `src/app.tsx`, resolvidos nos commits de merge das branches da F05 e da F04. Ela também revelou dois problemas que nenhuma branch mostrava sozinha: um teste da página de gestão que F05 e F06 tinham ajustado para o mesmo valor, errado com as duas juntas; e o limite de conexões do banco de teste, esgotado quando os testes das três features passaram a rodar em paralelo.

## Decisões

### Stack

TypeScript em Node.js, porque Node é o único runtime garantido na máquina de quem avalia. PostgreSQL em container, porque travas de linha e transações resolvem a lotação sob concorrência de forma demonstrável. Prisma para schema, migrações e consultas, em vez de infraestrutura de banco escrita à mão. Hono com páginas renderizadas no servidor, sem JavaScript no navegador: o produto não precisa de atualização em tempo real, e um projeto só reduz os conflitos entre agentes trabalhando em paralelo. Docker Compose sobe e derruba tudo com um comando.

### Eventos

O status do evento é uma coluna só (`DRAFT`, `PUBLISHED` ou `CANCELLED`), de modo que "à venda" é simplesmente `PUBLISHED` e não existe evento publicado e cancelado ao mesmo tempo. Evento de outro organizador responde `404`, igual a evento inexistente: um `403` confirmaria que o id existe. Edição e publicação rodam em transação com a linha do evento travada, a mesma trava que a compra e o cancelamento usam. O banco recusa lotação menor que 1 e preço menor ou igual a zero por `CHECK`, mesmo que a validação da aplicação falhe.

### Lotação sob compras simultâneas (R07)

Toda compra, de qualquer canal, passa por uma função só (`purchaseTicket`), que roda em uma transação: trava a linha do evento com `SELECT ... FOR UPDATE`, confere se o evento está publicado, conta as vagas ocupadas e só então insere o ingresso, já pendente. A trava faz as compras do mesmo evento passarem uma por vez, então a contagem lida continua verdadeira até o `COMMIT`; compras de eventos diferentes não se esperam. A edição de lotação e a entrega da resposta do gateway usam a mesma trava, e o cancelamento também: há uma única regra de exclusão para tudo que mexe em vaga.

As vagas ocupadas são sempre contadas dos ingressos (pendentes mais confirmados), em um único lugar do código. Não existe contador guardado no evento, que poderia divergir dos ingressos.

Alternativas descartadas: contador desnormalizado com `UPDATE ... WHERE vendidos < lotacao` (rápido, mas é um segundo número para manter igual aos ingressos em toda transição de status); isolamento `SERIALIZABLE` (exige repetir transações abortadas e transforma rajada em erro); mutex em memória (não protege as outras escritas nem mais de um processo).

Sob rajada a resposta é só compra aceita ou `Ingressos esgotados`: o pool tem 20 conexões e uma transação espera até 15 segundos por uma, muito mais que a fila de uma rajada. O teste automatizado dispara 30 compras simultâneas em um evento de lotação 5 contra o Postgres real e exige exatamente 5 ingressos e 25 recusas, sem nenhum erro, 20 vezes seguidas, cada uma em um evento novo; outro teste mistura compras e edições de lotação.

### Resposta assíncrona do gateway

A compra responde sem esperar o gateway: na mesma transação que cria o ingresso, o gateway simulado grava uma cobrança em uma tabela própria (`simulated_gateway_charges`), com o desfecho e o horário em que a resposta é devida. Um worker no processo da aplicação consulta as cobranças vencidas a cada 250 ms e entrega cada uma em transação própria: reserva a cobrança com `FOR UPDATE SKIP LOCKED`, trava o evento, muda o ingresso e marca a cobrança como entregue.

Como a cobrança está no banco, e não em um `setTimeout`, um ingresso pendente sobrevive ao reinício da aplicação: ao voltar, o worker entrega o que venceu enquanto ela esteve fora. Sem isso, o ingresso ficaria pendente, ocupando vaga, para sempre.

A resposta só muda um ingresso que ainda esteja pendente (`UPDATE ... WHERE status = 'PENDING'`). Se o evento foi cancelado antes, o ingresso continua cancelado ou estornado, e a cobrança é marcada como entregue do mesmo jeito. Toda mudança de status de ingresso está em um arquivo (`src/features/compra/transitions.ts`) e é condicional ao status de origem.

O atraso é sorteado com folga dentro da faixa do brief (2 a 4 segundos para as respostas rápidas, 31 a 38 para as lentas), para que o tempo medido de ponta a ponta, somados o intervalo do worker e o processamento, fique dentro de 2 a 5 e de 30 a 40 segundos. O modo padrão segue essa tabela; `GATEWAY_DELAY_SCALE` e `GATEWAY_POLL_MS` existem para encurtar a espera em testes e não são definidas no `compose.yaml`.

O ingresso não tem coluna de gateway, e o número do cartão não é gravado em lugar nenhum, nem no log: ele só é lido em memória, para validar os 16 dígitos e decidir o desfecho. Trocar o simulado por um gateway real é implementar a interface `PaymentGateway`.

O código do ingresso tem 8 caracteres de um alfabeto sem `I`, `O`, `0` e `1`, com restrição única no banco; em caso de colisão, a compra inteira é repetida com outro código.

### API de parceiros

A API não tem regra de negócio própria: lista o que a vitrine chama de evento à venda, compra pela mesma função `purchaseTicket` e lê o mesmo ingresso, então vagas, gateway e lotação sob rajada valem igual nos dois canais. A chave é conferida antes de qualquer outra coisa em tudo sob `/api/partner` (inclusive rota inexistente e método não suportado), comparada em tempo constante sobre o SHA-256 dos dois valores. Depois dela, a ordem dos erros da compra é a ordem do código: o corpo é validado sem consultar o evento (`422`), e só então a compra verifica evento (`404`) e vaga (`409`), com o evento travado.

O corpo da compra é lido como texto e interpretado sem depender do `Content-Type`; a validação é estrita e não apara nada (cartão com espaço é inválido). Um corpo acima de 16 KiB é descartado como inválido. Toda resposta sob o prefixo é JSON: caminho ou método fora das três rotas responde `404` com `{"error":"not_found"}`, e um erro inesperado, `500` com `{"error":"internal_error"}`, sem detalhe. A compra de parceiro nunca é vinculada a uma conta, mesmo quando o e-mail é o de um participante, e a sessão de login não substitui a chave.

### Check-in

O check-in avalia o código em uma função só (`checkIn`, em `src/features/checkin/checkin.ts`), na ordem da lista do brief, dentro de uma transação com a linha do evento travada, a mesma trava da compra e do cancelamento. Dois check-ins do mesmo código passam um por vez, e um cancelamento não acontece no meio da avaliação. A marca é gravada por um `UPDATE` condicional (`status = 'CONFIRMED' AND checked_in_at IS NULL`): mesmo sem a trava, só uma escrita liberaria a entrada. O teste automatizado dispara 20 check-ins simultâneos do mesmo código contra o Postgres real e exige exatamente uma `Entrada liberada` e 19 `Ingresso já utilizado`, 20 vezes seguidas, cada uma com um ingresso novo.

O check-in não é um status: a feature só escreve `checked_in_at` e nunca muda o status do ingresso. O campo continua disponível em evento cancelado, e a lista decide a mensagem. O envio responde com redirecionamento para a página de gestão, com o resultado em `?checkin=<chave>`; a chave vem de uma lista fechada, e um valor desconhecido na URL não mostra nada. A mensagem na URL é só leitura: nenhuma marca é gravada sem passar pelo `POST`, que exige o organizador dono do evento.

### Cancelamento

O cancelamento é uma transação só (`cancelEvent`, em `src/features/cancelamento/cancel.ts`): trava a linha do evento, confere que ele está publicado, grava `CANCELLED` e aplica a transição dos ingressos (`refundAndCancelTickets`, a mesma de `transitions.ts`). O brief dá 10 segundos para os ingressos mudarem; aqui não há janela, porque quando a requisição responde o evento e os ingressos já estão no estado final. A feature não escreve em ingresso por conta própria.

A trava do evento é o que impede o cruzamento com compra, resposta do gateway, edição de lotação e check-in, que usam a mesma. Uma compra que chegou antes entra e é cancelada junto; uma que chega depois encontra o evento cancelado e é recusada (`404`). Não existe ingresso que escape entre as duas. A resposta tardia do gateway já era inofensiva, porque só muda ingresso pendente.

Cancelar um evento já cancelado é aceito e não faz nada: um duplo clique ou o reenvio do formulário não vira erro, e os ingressos não são tocados de novo. Como a ação é irreversível, a rota só cancela com `confirm=sim`, a caixa obrigatória do formulário; sem ela, nada acontece. Não existe rota que tire um evento de `CANCELLED`. O envio segue o padrão das outras seções: redireciona para a página de gestão com o resultado em `?cancelamento=<chave>`, de uma lista fechada, e a seção não mostra uma mensagem que o estado atual do evento desminta (`Evento cancelado.` só aparece em evento cancelado).

Dois testes automatizados cruzam o cancelamento com uma rajada contra o Postgres real, 20 vezes cada, sempre em um evento novo: 30 compras (pelo serviço e pela rota da API) mais a entrega de uma resposta do gateway, e 28 check-ins (pelo serviço e pela rota). No fim, nenhum ingresso está pendente ou confirmado, toda compra aceita foi alcançada pela transição do cancelamento, e nenhuma entrada é liberada depois dele. Os critérios cross-feature (X-11 a X-15) são testados com as features de verdade: evento criado pela interface, ingressos de compras reais, check-in e painel da página de gestão, sem estado montado no banco.

### Painel

Os seis números são calculados a cada leitura, a partir dos ingressos, dentro de uma transação com isolamento `REPEATABLE READ`, para virem todos do mesmo instante do banco. Não há contador nem tabela de resumo: foi um número guardado à parte que fez a primeira tentativa do produto somar estorno como receita. As vagas disponíveis vêm da mesma função que a compra e a API usam; a receita é a soma do valor pago gravado em cada ingresso confirmado, nunca preço atual vezes quantidade.

### Avaliação isolada do implementador

Cada feature foi implementada por um agente e avaliada por outro, em sessões sem contexto compartilhado. As duas são subagentes do Claude Code (modelo `claude-fable-5-2`) iniciados do zero: nenhum herda a conversa do outro nem a da sessão que os coordena.

O isolamento é feito pelo que cada um recebe:

- **O implementador** recebe o `AGENTS.md`, o PRD e a spec, o plano e o contrato da feature. Faz os commits da feature e não escreve relatório.
- **O avaliador** recebe só o `AGENTS.md`, o PRD, o contrato da feature e o modelo de relatório. Não recebe a spec nem o plano, é instruído a não ler o código-fonte da feature para decidir um veredito, e não vê o relato do implementador. Ele sobe o ambiente, executa cada item do contrato e cola a saída real como evidência.
- **O contrato** é o único ponto de contato entre os dois. É escrito antes da implementação e mapeia cada critério do PRD a itens verificáveis por comando.

O avaliador não corrige nada: não altera código, teste, spec nem contrato. Um item reprovado volta ao implementador, e a nova avaliação é feita por outro avaliador de contexto vazio, que refaz todos os itens e escreve um relatório novo. Relatório commitado nunca é editado; cada um aparece em um único commit (`git log -- <caminho>`).

Além dos passos do contrato, cada avaliador é instruído a tentar variações adversariais por critério. Foi assim que a primeira avaliação da F01 reprovou um redirecionamento aberto no login, com caracteres de controle no parâmetro `next`, que o implementador tinha dado como aprovado na própria conferência. Na F07, a primeira avaliação aprovou com ressalva um passo impreciso do contrato; o contrato foi corrigido e uma segunda avaliação completa aprovou sem ressalva.

Quando as features se encontram, a cobrança final é o fluxo do avaliador do enunciado, rodado contra a `main` a partir de um clone limpo (`npm run flow`).
