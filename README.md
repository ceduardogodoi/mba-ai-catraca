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

## Credenciais

As contas da seed chegam com a feature F01 e a chave de parceiro com a F04. Esta seção será preenchida na entrega de cada uma.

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

As demais decisões (lotação sob concorrência, resposta assíncrona do gateway e isolamento da avaliação) serão descritas aqui conforme as features forem entregues.
