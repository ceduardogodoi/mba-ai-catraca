# Plano: F01 Contas e acesso

Etapas pequenas, em ordem. Cada etapa termina com `npm run gates` passando e vira um commit.

| # | Etapa | Arquivos principais | Pronto quando |
|---|---|---|---|
| 1 | Modelo de dados e identificadores | `prisma/models/f01_contas.prisma`, migração `f01_contas`, `src/shared/ids.ts` | A migração cria `users` e `sessions`; `newId` tem teste |
| 2 | Hash de senha e serviço de contas | `src/features/contas/password.ts`, `src/features/contas/accounts.ts` | Cadastro de participante e autenticação testados, com as validações e o e-mail duplicado |
| 3 | Ambiente do Hono, sessão e guardas | `src/shared/http.ts`, `src/features/contas/session.ts`, `src/app.tsx` | `c.var.db` e `c.var.user` disponíveis; guardas testadas para os três tipos de visitante |
| 4 | Páginas e rotas | `src/features/contas/routes.tsx`, `src/features/contas/pages.tsx`, `src/shared/layout.tsx` | Cadastro, login, logout e `/organizador` funcionam e têm teste de rota; o cabeçalho muda conforme o usuário |
| 5 | Seed das três contas | `src/features/contas/seed.ts`, `src/seed/index.ts` | As contas existem após `npm run up`; rodar a seed duas vezes tem teste |
| 6 | Apoio aos testes e documentação | `src/test/accounts.ts`, `README.md`, `AGENTS.md` | `createUser` e `loginAs` exportados e usados nos testes; credenciais no README; convenções das decisões 1 e 2 no `AGENTS.md` |

Ao final, suba o produto com `npm run up` e percorra os itens do contrato uma vez, antes de entregar para a avaliação.

## Riscos

| Risco | Como perceber cedo |
|---|---|
| O cliente Prisma gerado não refletir o novo modelo | `npm run gates` falha na verificação de tipos; a imagem gera o cliente a cada build |
| Tipagem de `c.var` não propagar para as rotas das features | Erro de tipo ao ler `c.var.user` em `routes.tsx`; resolver na etapa 3, antes das páginas |
| Seed rodando antes das migrações | `npm run up` falha no log da aplicação; a ordem é garantida pelo comando de início da imagem |
| Cookie não voltar nas requisições de teste | Os testes de rota da etapa 4 falham; usar o `loginAs` em todos |
