# Spec: F01 Contas e acesso

| | |
|---|---|
| Feature | F01 |
| Wave | 1 |
| PRD | [docs/PRD.md](../../PRD.md), seção 4 e critérios F01-C01 a F01-C06 |

## Escopo

Entrega contas com papel, cadastro público de participante, login, logout, sessão, as guardas de acesso que as outras features usam, a raiz da área de organizador e as três contas da seed.

Fica de fora: recuperação de senha, edição de perfil, confirmação de e-mail e qualquer tela de evento. A raiz da área de organizador nasce só com o título; a lista de eventos chega com F02.

## Consome

Nada de outra feature. Do harness: `createDb` (`src/db/prisma.ts`), a lista de seeders (`src/seed/index.ts`), o `Layout` (`src/shared/layout.tsx`) e a montagem de rotas em `src/app.tsx`.

## Provê

Tudo abaixo é interface para as próximas features. Os nomes e os caminhos são parte do acordo.

### Tipos e ambiente do Hono (`src/shared/http.ts`)

```ts
export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: "PARTICIPANT" | "ORGANIZER";
};

// Ambiente tipado de toda a aplicação: `new Hono<AppEnv>()`.
export type AppEnv = {
  Variables: {
    db: Db;
    user: CurrentUser | null;
  };
};
```

`createApp` passa a instanciar `new Hono<AppEnv>()`, grava `db` no contexto e aplica o middleware de sessão em todas as rotas. Cada feature exporta uma fábrica de rotas `Hono<AppEnv>` e lê `c.var.db` e `c.var.user`.

### Sessão e guardas (`src/features/contas/session.ts`)

| Export | Comportamento |
|---|---|
| `loadSession` | Middleware global. Lê o cookie, carrega o usuário e grava `c.var.user` (ou `null`) |
| `requireParticipant` | Middleware. Visitante: `302` para `/entrar?next=<caminho>`. Organizador: `403` com a página de acesso negado. Participante: segue |
| `requireOrganizer` | Middleware. Visitante: `302` para `/entrar?next=<caminho>`. Participante: `403` com a página de acesso negado. Organizador: segue |

A página de acesso negado mostra só o título `Acesso negado` dentro do layout. Ela nunca renderiza conteúdo da rota protegida.

### Identificadores (`src/shared/ids.ts`)

`newId(prefix)` devolve `<prefix>_<12 caracteres aleatórios em base32 minúscula>`, gerados com `node:crypto`. Prefixos: `usr` para conta e `ses` para sessão. F02 e F03 usam `evt` e `tkt`.

### Layout

`Layout` recebe `user: CurrentUser | null` e monta a navegação:

| Quem | Links no cabeçalho |
|---|---|
| Visitante | `Entrar`, `Criar conta` |
| Participante | nome, botão `Sair` |
| Organizador | nome, `Área do organizador`, botão `Sair` |

F03 acrescenta `Meus ingressos` para o participante.

### Contas da seed

| Conta | E-mail | Senha | Papel |
|---|---|---|---|
| Organizador A | `org-a@catraca.test` | `catraca-org-a` | `ORGANIZER` |
| Organizador B | `org-b@catraca.test` | `catraca-org-b` | `ORGANIZER` |
| Participante | `participante@catraca.test` | `catraca-participante` | `PARTICIPANT` |

### Apoio aos testes (`src/test/accounts.ts`)

| Export | Para quê |
|---|---|
| `createUser(db, { role })` | Cria uma conta com e-mail único e devolve a conta e a senha |
| `loginAs(app, { email, password })` | Faz o login pela rota e devolve o valor do cabeçalho `Cookie` para as próximas requisições |

## Decisões técnicas

1. **Identificadores no código em inglês; URLs, pastas de feature e textos da interface em português.** Os valores de status da API do brief já são em inglês (`pending`, `confirmed`), e misturar idiomas nos nomes de tipo confunde. A pasta da feature é `src/features/contas/`.
2. **Tabelas e colunas em `snake_case`**, por `@@map` e `@map` no Prisma (`users`, `password_hash`). Facilita a conferência por `psql`, que o avaliador usa.
3. **Senha com `scrypt` do `node:crypto`.** É da biblioteca padrão, sem dependência nativa para compilar na imagem Alpine. Formato gravado: `scrypt$<salt em hex>$<hash em hex>`, com sal de 16 bytes por conta e comparação por `timingSafeEqual`. Alternativa descartada: `bcrypt` ou `argon2`, que trazem binário nativo.
4. **Sessão guardada no banco, com token opaco no cookie.** O cookie `catraca_session` leva um token aleatório de 32 bytes; o banco guarda só o SHA-256 dele. O logout apaga a linha, então o cookie antigo deixa de valer na hora. Alternativa descartada: cookie assinado sem estado, que não permite invalidar a sessão no logout.
5. **Cookie `HttpOnly`, `SameSite=Lax`, `Path=/`, validade de 7 dias, sem `Secure`.** O produto roda em `http://localhost`. `SameSite=Lax` impede que outro site envie os formulários `POST` com a sessão do usuário; por isso não há middleware de CSRF, que exigiria o cabeçalho `Origin` em toda chamada por linha de comando.
6. **Validação de formulário com Zod.** Entra como dependência aqui e é reaproveitada na API de parceiros (F04). Consulte a documentação da versão instalada antes de usar.
7. **E-mail normalizado**: sem espaços nas pontas e em minúsculas, no cadastro e no login. A unicidade vale sobre o valor normalizado.
8. **Cookies e formulários com os recursos do próprio Hono** (`hono/cookie`, `c.req.parseBody()`), sem biblioteca extra.
9. **O papel nunca vem da requisição.** O serviço de cadastro público não recebe papel: grava `PARTICIPANT` fixo. Organizador só é criado pelo seeder.

## Modelo de dados

Arquivo `prisma/models/f01_contas.prisma`, migração `f01_contas`.

| Tabela | Coluna | Tipo | Observação |
|---|---|---|---|
| `users` | `id` | texto | PK, `usr_...` |
| | `name` | texto | |
| | `email` | texto | único, normalizado |
| | `password_hash` | texto | formato da decisão 3 |
| | `role` | enum `UserRole` | `PARTICIPANT` ou `ORGANIZER` |
| | `created_at` | timestamptz | padrão `now()` |
| `sessions` | `id` | texto | PK, `ses_...` |
| | `token_hash` | texto | único, SHA-256 do token em hex |
| | `user_id` | texto | FK para `users`, apaga em cascata |
| | `expires_at` | timestamptz | |
| | `created_at` | timestamptz | padrão `now()` |

## Rotas e telas

| Método e caminho | Quem acessa | O que faz |
|---|---|---|
| `GET /cadastro` | Todos | Formulário com `name`, `email` e `password` |
| `POST /cadastro` | Todos | Cria participante, abre a sessão e responde `303` para `/`. Erro de validação: `422` com o formulário e as mensagens |
| `GET /entrar` | Todos | Formulário com `email` e `password`; preserva `next` |
| `POST /entrar` | Todos | Abre a sessão e responde `303` para `next`, ou para `/organizador` se organizador, ou para `/`. Credenciais inválidas: `401` com a mensagem `E-mail ou senha inválidos` |
| `POST /sair` | Todos | Apaga a sessão, expira o cookie e responde `303` para `/` |
| `GET /organizador` | Organizador | Página com o título `Área do organizador` |

Os nomes dos campos dos formulários são os da tabela (`name`, `email`, `password`).

### Mensagens de validação do cadastro

| Situação | Mensagem |
|---|---|
| Nome vazio | `Informe o nome` |
| E-mail mal formado | `Informe um e-mail válido` |
| Senha com menos de 8 caracteres | `A senha precisa ter pelo menos 8 caracteres` |
| E-mail já cadastrado | `Este e-mail já está cadastrado` |

## Regras e casos de borda

- **`next` só aceita caminho local**: começa com `/`, não começa com `//`, e não contém barra invertida nem caractere de controle (TAB, CR, LF, NUL e os demais abaixo de U+0020, mais U+007F), nem depois de decodificado da URL. Fora disso é ignorado e o destino passa a ser o padrão do papel, para não virar redirecionamento aberto: navegadores descartam TAB, CR e LF ao interpretar uma URL, então `/<TAB>/example.com` vira `//example.com`. Um `next` inválido nunca causa erro: o login acontece normalmente.
- **Mesma resposta para e-mail desconhecido e senha errada**: mesmo status, mesmo corpo. Quando o e-mail não existe, o serviço ainda calcula um hash, para o tempo de resposta não denunciar a diferença.
- **Cadastro com e-mail duplicado em corrida**: a restrição única do banco decide; o erro de violação vira a mensagem de e-mail já cadastrado, não um `500`.
- **Sessão expirada ou token desconhecido**: tratada como visitante.
- **Seed idempotente**: `upsert` por e-mail. Rodar de novo regrava nome, papel e senha das três contas e não cria linhas.
- **O formulário reexibido após erro** mantém nome e e-mail, nunca a senha.

## Estratégia de testes

Todos contra o Postgres real, com contas de e-mail único por teste.

| Alvo | O que cobre |
|---|---|
| Hash de senha | Senha certa confere, errada não; dois hashes da mesma senha são diferentes |
| Serviço de contas | Cadastro válido, cada validação, e-mail duplicado (inclusive com outra caixa), autenticação |
| Rotas | Cadastro, login, logout, cookie antigo recusado depois do logout, mesma resposta nas duas formas de credencial inválida, `next` externo ignorado |
| Guardas | Visitante, participante e organizador em `requireOrganizer` e em `requireParticipant` |
| Papel | Campos extras no `POST /cadastro` (`role`, `papel`, `isOrganizer`) não mudam o papel gravado |
| Seed | Rodar duas vezes mantém três contas, com os papéis certos e login funcionando |
