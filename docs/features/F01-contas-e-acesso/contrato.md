# Contrato: F01 Contas e acesso

Acordo entre implementador e avaliador. O avaliador exercita cada item abaixo, no ambiente de pé, e registra o veredito com evidência.

## Pré-requisitos de ambiente

- Docker, Git, Node.js LTS e `curl`.
- Repositório no commit a avaliar, com a árvore de trabalho limpa.
- Nenhum produto de pé de outra execução: rode `npm run down` antes.
- `npm run up` concluído; produto em `http://localhost:3210`.
- Contas da seed:

  | Conta | E-mail | Senha |
  |---|---|---|
  | Organizador A | `org-a@catraca.test` | `catraca-org-a` |
  | Organizador B | `org-b@catraca.test` | `catraca-org-b` |
  | Participante | `participante@catraca.test` | `catraca-participante` |

Convenções usadas nos itens:

```bash
WEB=http://localhost:3210
# Consulta ao banco do produto:
sql() { docker compose exec -T db psql -U catraca -d catraca -At -c "$1"; }
# Login que guarda o cookie em um arquivo:
entrar() { curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" -c "$3" \
  --data-urlencode "email=$1" --data-urlencode "password=$2" "$WEB/entrar"; }
```

Use um e-mail novo a cada cadastro (por exemplo, com `$(date +%s)` no nome), para o item poder ser repetido.

## Itens verificáveis

### I-01: gates passam

- **Passos:** `npm run gates`.
- **Esperado:** termina com `Gates: passou` e código de saída 0; a saída mostra testes da feature em `src/features/contas/`.

### I-02: cadastro de participante e entrada com a conta nova

- **Passos:**
  1. `POST $WEB/cadastro` com `name`, `email` novo e `password` de 8 ou mais caracteres, guardando o cookie.
  2. `GET $WEB/` com o cookie.
  3. `POST $WEB/sair` com o cookie; depois `entrar` com o mesmo e-mail e senha, em um arquivo de cookie novo.
  4. `sql "SELECT role FROM users WHERE email = '<e-mail>'"`.
- **Esperado:**
  1. Status `303` com `Location: /`.
  2. A página mostra o nome cadastrado e o botão `Sair`, e não mostra `Criar conta`.
  3. O login responde `303`.
  4. `PARTICIPANT`.

### I-03: cadastro inválido não cria conta

- **Passos:** conte as contas com `sql "SELECT count(*) FROM users"`. Envie `POST $WEB/cadastro` quatro vezes: nome vazio; e-mail `sem-arroba`; senha `1234567`; e-mail `ORG-A@catraca.test` (já cadastrado, em outra caixa). Conte as contas de novo.
- **Esperado:** cada tentativa responde `422` e o corpo traz, na ordem: `Informe o nome`; `Informe um e-mail válido`; `A senha precisa ter pelo menos 8 caracteres`; `Este e-mail já está cadastrado`. A contagem não muda.

### I-04: login, logout e cookie invalidado

- **Passos:**
  1. `entrar org-a@catraca.test catraca-org-a /tmp/a.txt`.
  2. `curl -s -o /dev/null -w "%{http_code}\n" -b /tmp/a.txt $WEB/organizador`.
  3. Copie `/tmp/a.txt` para `/tmp/a-antigo.txt`. `curl -s -o /dev/null -w "%{http_code}\n" -b /tmp/a.txt -c /tmp/a.txt -X POST $WEB/sair`.
  4. Repita o passo 2 com `/tmp/a-antigo.txt`.
- **Esperado:**
  1. `303` com destino `/organizador`.
  2. `200`.
  3. `303`.
  4. `302` para `/entrar`: o cookie anterior ao logout não vale mais.

### I-05: credenciais inválidas têm a mesma resposta

- **Passos:** `POST $WEB/entrar` com e-mail inexistente e qualquer senha; depois com `org-a@catraca.test` e senha errada. Guarde status e corpo dos dois.
- **Esperado:** os dois respondem `401`, os dois corpos contêm `E-mail ou senha inválidos`, e os corpos são idênticos depois de removido o valor do campo de e-mail reexibido. Nenhum dos dois define cookie de sessão.

### I-06: o cadastro público nunca cria organizador

- **Passos:**
  1. `POST $WEB/cadastro` com dados válidos e os campos extras `role=ORGANIZER`, `papel=organizador` e `isOrganizer=true`, guardando o cookie.
  2. `sql "SELECT role FROM users WHERE email = '<e-mail>'"`.
  3. `GET $WEB/organizador` com o cookie.
  4. Repita o passo 1 com outro e-mail, enviando os mesmos campos extras na query string da URL.
- **Esperado:**
  1. `303`.
  2. `PARTICIPANT`.
  3. `403`.
  4. A conta também é gravada como `PARTICIPANT`.

### I-07: seed com as três contas, idempotente

- **Passos:**
  1. `sql "SELECT email, role FROM users WHERE email LIKE '%@catraca.test' ORDER BY email"`.
  2. `entrar` com cada uma das três contas.
  3. `docker compose restart app`, espere `curl -s $WEB/healthz` responder, e repita os passos 1 e 2.
  4. `docker compose logs app | grep -ci error`.
  5. `npm run down && npm run up`, e repita o passo 2.
- **Esperado:**
  1. Exatamente três linhas: `org-a@catraca.test|ORGANIZER`, `org-b@catraca.test|ORGANIZER`, `participante@catraca.test|PARTICIPANT`.
  2. Os três logins respondem `303`.
  3. As mesmas três linhas, sem duplicata, e os três logins respondem `303`.
  4. `0`.
  5. Sobe sem erro e os três logins respondem `303`.

### I-08: acesso à área de organizador por papel

- **Passos:** `GET $WEB/organizador` em três situações: sem cookie; com o cookie do participante da seed; com o cookie do organizador A. Guarde status, `Location` e corpo.
- **Esperado:**
  - Sem cookie: `302` com `Location` começando por `/entrar`.
  - Participante: `403`; o corpo contém `Acesso negado` e não contém `Área do organizador`.
  - Organizador A: `200`; o corpo contém `Área do organizador`.

### I-09: nenhuma senha em texto puro

- **Passos:**
  1. `sql "SELECT count(*) FROM users WHERE password_hash NOT LIKE 'scrypt\$%'"`.
  2. `sql "SELECT count(*) FROM users WHERE password_hash LIKE '%catraca-org-a%'"`.
  3. `sql "SELECT column_name FROM information_schema.columns WHERE table_name = 'users'"`.
  4. `sql "SELECT count(DISTINCT password_hash) = count(*) FROM users"`.
- **Esperado:**
  1. `0`.
  2. `0`.
  3. As colunas são `id`, `name`, `email`, `password_hash`, `role` e `created_at`: nenhuma guarda a senha.
  4. `t`: cada conta tem sal próprio.

### I-10: redirecionamento após o login só para caminho local

- **Passos:**
  1. `POST "$WEB/entrar?next=https://example.com"` e depois `POST "$WEB/entrar?next=//example.com"`, ambos com as credenciais do participante da seed.
  2. Repita com `next=/organizador` usando o organizador A.
  3. Com o participante da seed, envie o login com cada um destes valores de `next`, guardando status, cabeçalho `Location` (confira os bytes com `od -c`) e a contagem de `sql "SELECT count(*) FROM sessions"` antes e depois de cada um: `/%09/example.com`, `/%0a/example.com`, `/%0d/example.com`, `/%0d%0aSet-Cookie:x=1`, `/%00/example.com` e `/%5Cexample.com`.
  4. Repita o primeiro valor do passo 3 enviando `next` como campo do formulário, em vez da query string.
  5. `docker compose logs app | grep -ci "error"`.
- **Esperado:**
  1. Os dois respondem `303` com `Location: /`.
  2. `303` com `Location: /organizador`.
  3. Todos respondem `303` com `Location: /` exato, sem nenhum outro byte, e cada login cria exatamente uma sessão. Nenhum responde `500`.
  4. `303` com `Location: /`.
  5. `0`.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F01-C01 | I-02, I-03 |
| F01-C02 | I-04, I-05, I-10 |
| F01-C03 | I-06 |
| F01-C04 | I-07 |
| F01-C05 | I-08 |
| F01-C06 | I-09 |

F01 não tem critério cross-feature atribuído: nenhuma dependência do grafo chega nela. O item I-01 cobre a exigência geral de gates do `AGENTS.md`.
