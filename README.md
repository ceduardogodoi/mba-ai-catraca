# Catraca

Venda de ingressos para eventos pequenos: shows em bar, workshops, meetups. MVP construído por agentes de código a partir de um PRD, com cada feature avaliada por um agente que não a implementou.

> Em construção. O estado de cada feature está em [`docs/state.json`](docs/state.json).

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

## Endereços

| | Endereço |
|---|---|
| Produto (`$WEB`) | `http://localhost:3210` |
| API de parceiros (`$API`) | `http://localhost:3210` |

| Página | Caminho | Quem acessa |
|---|---|---|
| Vitrine | `/` | Todos |
| Página pública do evento | `/eventos/<id>` | Todos, se o evento estiver publicado |
| Área do organizador | `/organizador` | Organizador |
| Página de gestão do evento | `/organizador/eventos/<id>` | O organizador dono do evento |

O organizador cria o evento em `Criar evento`, na área dele. O evento nasce rascunho e só aparece na vitrine depois de `Publicar`, na página de gestão. Datas são lidas e mostradas no horário de Brasília (`-03:00`); o preço é digitado em reais (`100`, `100,00` ou `1.234,56`).

## Credenciais

Contas criadas pela seed a cada `npm run up`:

| Conta | E-mail | Senha | Papel |
|---|---|---|---|
| Organizador A | `org-a@catraca.test` | `catraca-org-a` | Organizador |
| Organizador B | `org-b@catraca.test` | `catraca-org-b` | Organizador |
| Participante | `participante@catraca.test` | `catraca-participante` | Participante |

Entre em `http://localhost:3210/entrar`. Novas contas de participante são criadas em `/cadastro`; organizador só existe pela seed.

A chave de parceiro chega com a feature F04 e será documentada aqui na entrega dela.

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| Enunciado do desafio | [`DESAFIO.md`](DESAFIO.md) |
| PRD | [`docs/PRD.md`](docs/PRD.md) |
| Arquivo de estado | [`docs/state.json`](docs/state.json) |
| Porta de entrada dos agentes | [`AGENTS.md`](AGENTS.md) |
| Pasta de cada feature | `docs/features/FNN-nome/`, com `spec.md`, `plano.md`, `contrato.md` e `avaliacoes/` |
| Modelos de artefato | [`docs/modelos/`](docs/modelos/) |
| Pesquisa inicial | [`docs/research/RESEARCH.md`](docs/research/RESEARCH.md) |

Os links dos PRs da wave paralela entram aqui quando a wave 4 for entregue.

## Decisões

### Stack

TypeScript em Node.js, porque Node é o único runtime garantido na máquina de quem avalia. PostgreSQL em container, porque travas de linha e transações resolvem a lotação sob concorrência de forma demonstrável. Prisma para schema, migrações e consultas, em vez de infraestrutura de banco escrita à mão. Hono com páginas renderizadas no servidor, sem JavaScript no navegador: o produto não precisa de atualização em tempo real, e um projeto só reduz os conflitos entre agentes trabalhando em paralelo. Docker Compose sobe e derruba tudo com um comando.

### Eventos

O status do evento é uma coluna só (`DRAFT`, `PUBLISHED` ou `CANCELLED`), de modo que "à venda" é simplesmente `PUBLISHED` e não existe evento publicado e cancelado ao mesmo tempo. Evento de outro organizador responde `404`, igual a evento inexistente: um `403` confirmaria que o id existe. Edição e publicação rodam em transação com a linha do evento travada, a mesma trava que a compra e o cancelamento vão usar. O banco recusa lotação menor que 1 e preço menor ou igual a zero por `CHECK`, mesmo que a validação da aplicação falhe.

As demais decisões (lotação sob concorrência, resposta assíncrona do gateway e isolamento da avaliação) serão descritas aqui conforme as features forem entregues.
