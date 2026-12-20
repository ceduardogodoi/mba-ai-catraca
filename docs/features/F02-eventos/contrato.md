# Contrato: F02 Eventos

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

Convenções usadas nos itens. `$TMP` é uma pasta temporária sua.

```bash
WEB=http://localhost:3210
sql() { docker compose exec -T db psql -U catraca -d catraca -At -c "$1"; }
entrar() { curl -s -o /dev/null -c "$3" --data-urlencode "email=$1" \
  --data-urlencode "password=$2" "$WEB/entrar"; }
entrar org-a@catraca.test catraca-org-a "$TMP/a.txt"
entrar org-b@catraca.test catraca-org-b "$TMP/b.txt"
entrar participante@catraca.test catraca-participante "$TMP/p.txt"

# Data no formato do formulário, deslocada em dias a partir de hoje, às 21:00.
data() { node -e "const d=new Date(Date.now()+$1*864e5);console.log(d.toISOString().slice(0,10)+'T21:00')"; }

# Cria um evento e imprime o status HTTP e o destino do redirecionamento.
# Uso: criar <cookie> <nome> <startsAt> <local> <lotação> <preço>
criar() { curl -s -o "$TMP/corpo.html" -w "%{http_code} %{redirect_url}\n" -b "$1" \
  --data-urlencode "name=$2" --data-urlencode "startsAt=$3" \
  --data-urlencode "venue=$4" --data-urlencode "capacity=$5" \
  --data-urlencode "price=$6" "$WEB/organizador/eventos"; }
```

O id do evento criado é o último segmento do destino do redirecionamento. Use nomes únicos nos eventos (por exemplo, com `$(date +%s)`), para poder procurá-los nas páginas.

Onde um item pede um evento cancelado, monte o estado direto no banco: `sql "UPDATE events SET status = 'CANCELLED' WHERE id = '<id>'"`. A ação de cancelar chega com a feature F07.

## Itens verificáveis

### I-01: gates passam

- **Passos:** `npm run gates`.
- **Esperado:** termina com `Gates: passou` e código de saída 0; a saída mostra testes em `src/features/eventos/` e continua mostrando os de `src/features/contas/`.

### I-02: criação de evento válido nasce rascunho, do organizador logado

- **Passos:**
  1. Como A: `criar "$TMP/a.txt" "<nome>" "$(data 30)" "Bar do Porão" 2 "100,00"`.
  2. `sql "SELECT status, capacity, price_cents, venue, organizer_id = (SELECT id FROM users WHERE email='org-a@catraca.test'), to_char(starts_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') FROM events WHERE id = '<id>'"`.
  3. Repita o passo 1 com outro nome, acrescentando ao formulário `--data-urlencode "organizerId=<id do organizador B>"` e `--data-urlencode "status=PUBLISHED"`, e consulte `status` e o dono do evento criado.
- **Esperado:**
  1. `303` com destino `$WEB/organizador/eventos/<id>`, e o id começa com `evt_`.
  2. `DRAFT|2|10000|Bar do Porão|t|21:00`.
  3. O evento é `DRAFT` e pertence ao organizador A.

### I-03: criação inválida é rejeitada com mensagem e não cria evento

- **Passos:** conte os eventos com `sql "SELECT count(*) FROM events"`. Como A, tente criar, mantendo os demais campos válidos:

  | Tentativa | Campo alterado |
  |---|---|
  | a | `name` vazio |
  | b | `name` com três espaços |
  | c | `venue` vazio |
  | d | `startsAt` vazio |
  | e | `startsAt=amanha` |
  | f | `capacity=0` |
  | g | `capacity=1.5` |
  | h | `capacity=abc` |
  | i | `capacity=99999999999` |
  | j | `price=0` |
  | k | `price=-5` |
  | l | `price=abc` |
  | m | `price=10,999` |

  Conte os eventos de novo.
- **Esperado:** todas respondem `422`. O corpo traz: a e b, `Informe o nome`; c, `Informe o local`; d e e, `Informe a data e a hora de início`; f a i, `A lotação precisa ser um número inteiro maior ou igual a 1`; j a m, `O preço precisa ser maior que zero`. Nenhuma responde `500`. A contagem não muda.

### I-04: formatos de preço aceitos

- **Passos:** como A, crie quatro eventos válidos com `price` igual a `100`, `100,00`, `100.00` e `1.234,56`, e um quinto com `0,01`. Consulte `price_cents` de cada um.
- **Esperado:** os cinco respondem `303`, e os valores são `10000`, `10000`, `10000`, `123456` e `1`.

### I-05: data de início que não está no futuro é rejeitada, ao criar e ao editar

- **Passos:**
  1. Como A, `criar` com `startsAt` igual a `$(data -1)`.
  2. Crie um evento válido (id `$E`). Envie a edição com a data de ontem:
     `curl -s -o "$TMP/corpo.html" -w "%{http_code}\n" -b "$TMP/a.txt" --data-urlencode "name=<nome>" --data-urlencode "startsAt=$(data -1)" --data-urlencode "venue=Bar" --data-urlencode "capacity=2" --data-urlencode "price=100,00" "$WEB/organizador/eventos/$E"`.
  3. `sql "SELECT starts_at > now() FROM events WHERE id = '$E'"`.
  4. Publique `$E` (`curl -s -o /dev/null -w "%{http_code}\n" -b "$TMP/a.txt" -X POST "$WEB/organizador/eventos/$E/publicar"`) e repita o passo 2.
- **Esperado:**
  1. `422` com `A data de início precisa estar no futuro`; nenhum evento criado.
  2. `422` com a mesma mensagem.
  3. `t`.
  4. A publicação responde `303`; a edição do evento publicado com a data de ontem responde `422` com a mesma mensagem.

### I-06: rascunho fica fora da vitrine; publicado aparece

- **Passos:**
  1. Como A, crie um evento com nome único, local `Bar do Porão`, lotação 2 e preço `100,00` (id `$E`).
  2. Sem cookie: `curl -s $WEB/ | grep -c "<nome>"` e `curl -s -o /dev/null -w "%{http_code}\n" $WEB/eventos/$E`.
  3. Publique `$E` e consulte `sql "SELECT status FROM events WHERE id = '$E'"`.
  4. Sem cookie: `curl -s $WEB/` e `curl -s -w "\n%{http_code}\n" $WEB/eventos/$E`.
- **Esperado:**
  2. `0` e `404`.
  3. `303` e `PUBLISHED`.
  4. A vitrine contém o nome, `Bar do Porão`, `R$ 100,00` (com espaço comum) e a data no formato `DD/MM/AAAA 21:00`, além de um link para `/eventos/$E`. A página pública responde `200` com os mesmos dados.

### I-07: página de gestão com URL própria e as quatro seções

- **Passos:** como A, crie dois eventos com nomes diferentes (`$E1`, `$E2`). `curl -s -b "$TMP/a.txt" $WEB/organizador/eventos/$E1` e o mesmo para `$E2`.
- **Esperado:** as duas respondem `200`. Cada página contém o nome do próprio evento e não o do outro; o rótulo `Rascunho`; um formulário com os campos `name`, `startsAt`, `venue`, `capacity` e `price` preenchidos com os dados do evento, e o botão `Salvar`; o botão `Publicar`; e os títulos de seção `Dados do evento`, `Check-in`, `Painel` e `Cancelamento`.

### I-08: edição de rascunho e de evento publicado

- **Passos:**
  1. Como A, crie um evento com lotação 2 e preço `100,00` (id `$E`). Edite para lotação 3 e preço `150,00`, mantendo os outros campos.
  2. `sql "SELECT capacity, price_cents FROM events WHERE id = '$E'"`.
  3. Publique `$E`. Edite para nome novo, lotação 5 e preço `80,00`.
  4. `sql "SELECT capacity, price_cents, status FROM events WHERE id = '$E'"` e `curl -s $WEB/`.
  5. Envie uma edição com `capacity=0`.
- **Esperado:**
  1. `303` para `$WEB/organizador/eventos/$E`.
  2. `3|15000`.
  3. As duas requisições respondem `303`.
  4. `5|8000|PUBLISHED`; a vitrine mostra o nome novo e `R$ 80,00`, e não mostra o nome antigo.
  5. `422` com `A lotação precisa ser um número inteiro maior ou igual a 1`; o banco continua com lotação 5.

### I-09: evento cancelado sai da vitrine e não pode ser editado nem publicado

- **Passos:**
  1. Como A, crie e publique um evento (id `$E`), confirme que ele está na vitrine e marque-o como cancelado no banco.
  2. Sem cookie: `curl -s $WEB/ | grep -c "<nome>"` e o status de `GET $WEB/eventos/$E`.
  3. `curl -s -b "$TMP/a.txt" $WEB/organizador/eventos/$E`.
  4. Envie uma edição válida para `$E` e depois `POST $WEB/organizador/eventos/$E/publicar`.
  5. `sql "SELECT status, name FROM events WHERE id = '$E'"`.
- **Esperado:**
  2. `0` e `404`.
  3. `200`; a página mostra o nome e o rótulo `Cancelado`, e não contém os botões `Salvar` nem `Publicar`.
  4. As duas respondem `409`; os corpos contêm `Evento cancelado não pode ser editado` e `Evento cancelado não pode ser publicado`, respectivamente.
  5. `CANCELLED` e o nome original.

### I-10: a lista da área de organizador só mostra os eventos do próprio organizador

- **Passos:** como A, crie um evento de nome `<nome A>`. Como B, crie um de nome `<nome B>`. `curl -s -b "$TMP/a.txt" $WEB/organizador` e `curl -s -b "$TMP/b.txt" $WEB/organizador`.
- **Esperado:** as duas respondem `200` com o título `Área do organizador`. A lista de A contém `<nome A>` e não contém `<nome B>`; a de B contém `<nome B>` e não contém `<nome A>`. Cada nome é um link para a própria página de gestão.

### I-11: evento de outro organizador responde igual a evento inexistente

- **Passos:** como A, crie um rascunho com nome e local únicos (id `$E`).
  1. `curl -s -o "$TMP/alheio.html" -w "%{http_code}\n" -b "$TMP/b.txt" $WEB/organizador/eventos/$E`.
  2. `curl -s -o "$TMP/inexistente.html" -w "%{http_code}\n" -b "$TMP/b.txt" $WEB/organizador/eventos/evt_naoexiste000`.
  3. `cmp "$TMP/alheio.html" "$TMP/inexistente.html"`; `grep -c -e "<nome>" -e "<local>" "$TMP/alheio.html"`.
  4. Como B, envie uma edição válida para `$E` (com outro nome) e depois `POST .../$E/publicar`.
  5. `sql "SELECT status, name FROM events WHERE id = '$E'"`.
  6. Como B, `GET $WEB/organizador/eventos/` com estes ids: `%27`, `..%2F..%2Fetc`, `evt_%00`, e um id de 5.000 caracteres.
- **Esperado:**
  1. `404`.
  2. `404`.
  3. Os arquivos são idênticos; a contagem é `0`.
  4. As duas respondem `404`.
  5. `DRAFT` e o nome original.
  6. Nenhuma responde `500`.

### I-12: visitante e participante não acessam nenhuma rota da área de organizador

- **Passos:** como A, crie um rascunho com nome único (id `$E`). Para cada rota abaixo, faça a requisição sem cookie e depois com o cookie do participante da seed (`$TMP/p.txt`), guardando status, `Location` e corpo. Nos `POST`, envie um formulário válido.

  | Rota |
  |---|
  | `GET /organizador` |
  | `GET /organizador/eventos/novo` |
  | `POST /organizador/eventos` |
  | `GET /organizador/eventos/$E` |
  | `POST /organizador/eventos/$E` |
  | `POST /organizador/eventos/$E/publicar` |

  Depois: `sql "SELECT status, name FROM events WHERE id = '$E'"` e a contagem de eventos antes e depois.
- **Esperado:** sem cookie, todas respondem `302` com `Location` começando por `/entrar`. Com o participante, todas respondem `403`, com `Acesso negado` no corpo e sem o nome do evento. O evento continua `DRAFT` com o nome original e nenhum evento novo foi criado.

### I-13: edições simultâneas não causam erro

- **Passos:** como A, crie um evento (id `$E`). Dispare 20 edições válidas ao mesmo tempo, com lotações de 1 a 20:
  `seq 20 | xargs -P 20 -I{} curl -s -o /dev/null -w "%{http_code}\n" -b "$TMP/a.txt" --data-urlencode "name=Simultâneo" --data-urlencode "startsAt=$(data 30)" --data-urlencode "venue=Bar" --data-urlencode "capacity={}" --data-urlencode "price=10,00" "$WEB/organizador/eventos/$E" | sort | uniq -c`.
  Depois `sql "SELECT capacity BETWEEN 1 AND 20 FROM events WHERE id = '$E'"` e `docker compose logs app | grep -ci error`.
- **Esperado:** 20 respostas `303`, nenhuma outra; `t`; `0`.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F02-C01 | I-02, I-03, I-04 |
| F02-C02 | I-05 |
| F02-C03 | I-02, I-06 |
| F02-C04 | I-07 |
| F02-C05 | I-05, I-08, I-13 |
| F02-C06 | I-09 |
| F02-C07 | I-10 |
| F02-C08 | I-11 |
| X-01 (F01 → F02) | I-02, I-10, I-11, I-12 |

O item I-01 cobre a exigência geral de gates do `AGENTS.md`.
