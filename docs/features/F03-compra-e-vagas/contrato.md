# Contrato: F03 Compra e vagas

Acordo entre implementador e avaliador. O avaliador exercita cada item abaixo, no ambiente de pé, e registra o veredito com evidência.

## Pré-requisitos de ambiente

- Docker, Git, Node.js LTS e `curl`.
- Repositório no commit a avaliar, com a árvore de trabalho limpa.
- Nenhum produto de pé de outra execução: rode `npm run down` antes.
- `npm run up` concluído, **sem definir** `GATEWAY_DELAY_SCALE` nem `GATEWAY_POLL_MS`: os tempos avaliados são os do modo padrão.
- Produto em `http://localhost:3210`.
- Contas da seed: organizador A (`org-a@catraca.test` / `catraca-org-a`), organizador B (`org-b@catraca.test` / `catraca-org-b`) e participante (`participante@catraca.test` / `catraca-participante`).

Vários itens esperam o gateway de verdade: os cartões de final `0003` e `0004` levam de 30 a 40 segundos. Reserve o tempo.

Convenções usadas nos itens. `$TMP` é uma pasta temporária sua.

```bash
WEB=http://localhost:3210
sql() { docker compose exec -T db psql -U catraca -d catraca -At -c "$1"; }
entrar() { curl -s -o /dev/null -c "$3" --data-urlencode "email=$1" \
  --data-urlencode "password=$2" "$WEB/entrar"; }
entrar org-a@catraca.test catraca-org-a "$TMP/a.txt"

# Cria um participante novo e guarda o cookie no arquivo indicado.
# Uso: participante <arquivo de cookie>   (imprime o e-mail criado)
participante() { local e="p$(date +%s)$RANDOM@example.com"; curl -s -o /dev/null -c "$1" \
  --data-urlencode "name=Participante Teste" --data-urlencode "email=$e" \
  --data-urlencode "password=senha-de-teste" "$WEB/cadastro"; echo "$e"; }

# Cria e publica um evento do organizador A; imprime o id.
# Uso: evento <nome> <lotação> <preço>
evento() { local d; d=$(node -e "console.log(new Date(Date.now()+30*864e5).toISOString().slice(0,10)+'T21:00')")
  local id; id=$(curl -s -o /dev/null -w "%{redirect_url}" -b "$TMP/a.txt" \
    --data-urlencode "name=$1" --data-urlencode "startsAt=$d" --data-urlencode "venue=Bar" \
    --data-urlencode "capacity=$2" --data-urlencode "price=$3" "$WEB/organizador/eventos" | sed 's|.*/||')
  curl -s -o /dev/null -b "$TMP/a.txt" -X POST "$WEB/organizador/eventos/$id/publicar"; echo "$id"; }

# Compra pela vitrine; imprime status HTTP, destino e tempo total da resposta.
# Uso: comprar <cookie> <id do evento> <cartão>
comprar() { curl -s -o /dev/null -w "%{http_code} %{redirect_url} %{time_total}s\n" -b "$1" \
  --data-urlencode "cardNumber=$3" "$WEB/eventos/$2/comprar"; }

# Status dos ingressos de um evento, do mais antigo para o mais novo.
ingressos() { sql "SELECT status FROM tickets WHERE event_id = '$1' ORDER BY created_at, id"; }
# Texto de vagas na página pública.
vagas() { curl -s "$WEB/eventos/$1" | grep -o "Vagas disponíveis: [0-9]*"; }
```

Use um nome único em cada evento. Onde um item pede um evento cancelado ou um ingresso em um status que só F07 produz, monte o estado direto no banco, como o item indica.

## Itens verificáveis

### I-01: gates passam, com os testes de concorrência

- **Passos:** `npm run gates`. Depois `npm run test:docker -- src/features/compra/purchase.concurrency`.
- **Esperado:** os dois terminam com `Gates: passou` e código de saída 0. A saída do primeiro mostra testes em `src/features/compra/`, `src/features/eventos/` e `src/features/contas/`. A do segundo mostra aprovados os testes de rajada de compras e de compras com edição de lotação, cada um repetido 20 vezes.

### I-02: compra pela vitrine nasce pendente e é confirmada em até 5 segundos

- **Passos:**
  1. `E=$(evento "<nome>" 3 "100,00")`; `participante "$TMP/p1.txt"`.
  2. `comprar "$TMP/p1.txt" $E 4000000000000001`, anotando o horário.
  3. Imediatamente: `curl -s -b "$TMP/p1.txt" $WEB/meus-ingressos` e `sql "SELECT status, channel, price_paid_cents, buyer_user_id IS NOT NULL, code FROM tickets WHERE event_id = '$E'"`.
  4. Consulte `ingressos $E` a cada meio segundo até mudar, medindo o tempo desde o passo 2.
  5. `curl -s -b "$TMP/p1.txt" $WEB/meus-ingressos`.
- **Esperado:**
  2. `303` para `$WEB/meus-ingressos`, em menos de 1 segundo.
  3. A página tem o título `Meus ingressos`, o nome do evento, o rótulo `pendente` e o código. O banco mostra `PENDING|WEB|10000|t|<código>`, e o código tem 8 caracteres entre `A-Z` e `2-9`.
  4. O status passa a `CONFIRMED` em não menos que 2 e não mais que 5 segundos.
  5. A página mostra `confirmado` e o mesmo código.

### I-03: cartão que não tem 16 dígitos é rejeitado sem criar ingresso

- **Passos:** `E=$(evento "<nome>" 3 "100,00")`. Com um participante, tente comprar com: `400000000000001` (15 dígitos); `40000000000000011` (17); `4000-0000-0000-0001`; `4000 0000 0000 0001`; `abcdefghijklmnop`; vazio; `４０００００００００００００００１` (dígitos de largura total). Depois de cada tentativa, abra o destino do redirecionamento com o cookie. Ao final, `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"` e `sql "SELECT count(*) FROM simulated_gateway_charges c JOIN tickets t ON t.id = c.ticket_id WHERE t.event_id = '$E'"`.
- **Esperado:** todas respondem `303` para `$WEB/eventos/$E?compra=cartao-invalido`; a página aberta mostra `Número de cartão inválido: informe 16 dígitos`. As duas contagens são `0`. Nenhuma responde `500`.

### I-04: ingresso pendente ocupa vaga, e a recusa libera

- **Passos:**
  1. `E=$(evento "<nome>" 2 "100,00")`; `vagas $E`.
  2. Com um participante: `comprar ... 4000000000000003` e, em seguida, `vagas $E` e `ingressos $E`.
  3. `comprar ... 4000000000000002` e, imediatamente, `vagas $E`, `ingressos $E` e `curl -s $WEB/eventos/$E | grep -c "Ingressos esgotados"`.
  4. Espere 6 segundos. `ingressos $E` e `vagas $E`.
- **Esperado:**
  1. `Vagas disponíveis: 2`.
  2. `Vagas disponíveis: 1`, com um ingresso `PENDING`.
  3. `Vagas disponíveis: 0`, dois ingressos `PENDING`, e a contagem de `Ingressos esgotados` é `1` ou mais.
  4. O segundo ingresso está `DECLINED`, o primeiro continua `PENDING`, e a página mostra `Vagas disponíveis: 1`.

### I-05: o gateway simulado segue a tabela do brief

- **Passos:** `E=$(evento "<nome>" 10 "10,00")`. Com um participante, compre em sequência rápida com os cartões de final `0001`, `0002`, `0003`, `0004` e `4000000000001234`, anotando o horário da primeira compra. Consulte `ingressos $E` em 1 segundo, 6 segundos, 29 segundos e 41 segundos depois da última compra.
- **Esperado**, na ordem das compras:

  | Momento | `0001` | `0002` | `0003` | `0004` | `1234` |
  |---|---|---|---|---|---|
  | 1 s | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` |
  | 6 s | `CONFIRMED` | `DECLINED` | `PENDING` | `PENDING` | `DECLINED` |
  | 29 s | `CONFIRMED` | `DECLINED` | `PENDING` | `PENDING` | `DECLINED` |
  | 41 s | `CONFIRMED` | `DECLINED` | `CONFIRMED` | `DECLINED` | `DECLINED` |

### I-06: sem vaga, a vitrine exibe `Ingressos esgotados` e não cria ingresso

- **Passos:**
  1. `E=$(evento "<nome>" 1 "100,00")`. Com o participante P1, `comprar ... 4000000000000001`.
  2. Com outro participante, P2: `curl -s -b "$TMP/p2.txt" $WEB/eventos/$E`.
  3. Com P2: `comprar "$TMP/p2.txt" $E 4000000000000001` e abra o destino.
  4. `curl -s $WEB/` e localize a linha do evento.
  5. `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"`.
- **Esperado:**
  2. A página mostra `Ingressos esgotados` e `Vagas disponíveis: 0`, e não tem o campo `cardNumber`.
  3. `303` para `$WEB/eventos/$E?compra=esgotado`; a página mostra `Ingressos esgotados`.
  4. A vitrine mostra `Ingressos esgotados` junto do evento, e não junto de um evento com vaga.
  5. `1`.

### I-07: rajada de compras pela vitrine nunca passa da lotação

- **Passos:** em duas rodadas, cada uma em um evento novo de lotação 5 e com um participante:
  `seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" -b "$TMP/p1.txt" --data-urlencode "cardNumber=4000000000000001" "$WEB/eventos/$E/comprar" | sort | uniq -c`.
  Depois de cada rodada: `sql "SELECT count(*) FROM tickets WHERE event_id = '$E' AND status IN ('PENDING','CONFIRMED')"`, `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"` e `vagas $E`. Ao final, `docker compose logs app | grep -ci "error"`.
- **Esperado:** em cada rodada, exatamente 5 respostas `303` para `/meus-ingressos` e 25 respostas `303` para `/eventos/$E?compra=esgotado`, e nenhuma outra. As duas contagens são `5`, e a página mostra `Vagas disponíveis: 0`. O log não tem erro.

### I-08: código único, e "Meus ingressos" só mostra os ingressos da própria conta

- **Passos:**
  1. `E=$(evento "<nome>" 5 "100,00")`. P1 compra dois ingressos; P2 compra um. Espere 6 segundos.
  2. `curl -s -b "$TMP/p1.txt" $WEB/meus-ingressos` e o mesmo para P2.
  3. `sql "SELECT count(*) = count(DISTINCT code), bool_and(code ~ '^[A-Z2-9]{8}$') FROM tickets"`.
- **Esperado:**
  2. A página de P1 mostra os dois códigos de P1, com o nome do evento e o rótulo `confirmado`, e não mostra o código de P2. A de P2 mostra só o código de P2.
  3. `t|t`.

### I-09: o ingresso guarda o preço da hora da compra

- **Passos:**
  1. `E=$(evento "<nome>" 5 "100,00")`. Um participante compra com `0001`.
  2. Como A, edite o evento para o preço `150,00`, mantendo os outros campos (lotação 5).
  3. O participante compra de novo com `0001`.
  4. `sql "SELECT price_paid_cents FROM tickets WHERE event_id = '$E' ORDER BY created_at, id"`.
- **Esperado:** a edição responde `303`. O resultado é `10000` e `15000`, nessa ordem.

### I-10: resposta do gateway não muda ingresso que já saiu de pendente

- **Passos:**
  1. `E=$(evento "<nome>" 5 "100,00")`. Um participante compra duas vezes com `4000000000000003`.
  2. Antes de 20 segundos: `sql "UPDATE tickets SET status = 'CANCELLED' WHERE id = (SELECT id FROM tickets WHERE event_id = '$E' ORDER BY created_at, id LIMIT 1)"`, e marque o outro como `REFUNDED` do mesmo jeito (`OFFSET 1`).
  3. 45 segundos depois da compra: `ingressos $E` e `sql "SELECT count(*) FROM simulated_gateway_charges c JOIN tickets t ON t.id = c.ticket_id WHERE t.event_id = '$E' AND c.delivered_at IS NOT NULL"`.
  4. `docker compose logs app | grep -ci "error"`.
- **Esperado:**
  3. `CANCELLED` e `REFUNDED`; `2` cobranças entregues.
  4. `0`.

### I-11: evento em rascunho ou cancelado não aceita compra

- **Passos:**
  1. Como A, crie um evento sem publicar (id `$E`). Com um participante: `comprar ... 4000000000000001`.
  2. Publique `$E` e compre de novo.
  3. `sql "UPDATE events SET status = 'CANCELLED' WHERE id = '$E'"` e compre de novo.
  4. Com o participante: `comprar "$TMP/p1.txt" evt_naoexiste000 4000000000000001` e o mesmo com o id `%27%00`.
  5. `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"`.
- **Esperado:**
  1. `404`.
  2. `303` para `/meus-ingressos`.
  3. `404`.
  4. `404` nos dois, nenhum `500`.
  5. `1`.

### I-12: só participante compra

- **Passos:** `E=$(evento "<nome>" 5 "100,00")`.
  1. Sem cookie: `curl -s $WEB/eventos/$E`; depois `curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" --data-urlencode "cardNumber=4000000000000001" $WEB/eventos/$E/comprar`; depois `GET $WEB/meus-ingressos`.
  2. Com o cookie do organizador A: os mesmos três.
  3. Com um participante, compre enviando também `--data-urlencode "buyerEmail=outro@example.com"`, `--data-urlencode "buyerUserId=<id do organizador A>"`, `--data-urlencode "price=1"` e `--data-urlencode "status=CONFIRMED"`.
  4. `sql "SELECT status, price_paid_cents, buyer_email, buyer_user_id FROM tickets WHERE event_id = '$E'"`.
- **Esperado:**
  1. A página mostra o link `Entre para comprar` e não tem o campo `cardNumber`. A compra responde `302` para `/entrar...`, e `/meus-ingressos` também.
  2. A página mostra `Organizadores não compram ingressos.` e não tem o campo `cardNumber`. A compra e `/meus-ingressos` respondem `403`.
  3. `303` para `/meus-ingressos`.
  4. Um único ingresso, `PENDING` (ou `CONFIRMED`, se já passou o tempo), com `10000`, o e-mail e o id do participante que comprou.

### I-13: ingresso pendente sobrevive ao reinício da aplicação

- **Passos:**
  1. `E=$(evento "<nome>" 5 "100,00")`. Um participante compra com `4000000000000003` e, em seguida, com `4000000000000001`.
  2. Imediatamente: `docker compose stop app`. Espere 45 segundos desde a compra. `ingressos $E`.
  3. `docker compose start app` e espere `curl -s $WEB/healthz` responder. Espere mais 3 segundos. `ingressos $E`.
- **Esperado:**
  2. Os dois ingressos continuam `PENDING`: sem a aplicação, ninguém entrega a resposta.
  3. Os dois estão `CONFIRMED`.

### I-14: a lotação nunca fica menor que as vagas ocupadas

- **Passos:**
  1. `E=$(evento "<nome>" 3 "100,00")`. Um participante compra com `0001` e com `0003`. Há duas vagas ocupadas, uma confirmada e uma pendente.
  2. Como A, envie a edição com `capacity=1`, mantendo os outros campos. Consulte `sql "SELECT capacity FROM events WHERE id = '$E'"`.
  3. Envie a edição com `capacity=2`, e depois com `capacity=5`.
  4. Em um evento novo de lotação 10, dispare ao mesmo tempo 30 compras com `0001` e 10 edições com `capacity=3` (dois `xargs -P` em segundo plano, com `wait`). Depois: `sql "SELECT (SELECT count(*) FROM tickets WHERE event_id = '$E2' AND status IN ('PENDING','CONFIRMED')) <= capacity, capacity FROM events WHERE id = '$E2'"`. Repita em mais dois eventos novos.
- **Esperado:**
  2. `422` com `A lotação não pode ser menor que as vagas ocupadas`; a lotação continua `3`.
  3. As duas respondem `303`.
  4. O primeiro valor é `t` nas três rodadas. Nenhuma resposta é `500`.

### I-15: nenhum dado de cartão é guardado

- **Passos:** depois dos itens anteriores:
  1. `sql "SELECT table_name || '.' || column_name FROM information_schema.columns WHERE table_name IN ('tickets','simulated_gateway_charges') ORDER BY 1"`.
  2. `docker compose exec -T db pg_dump -U catraca -d catraca --data-only | grep -c "400000000000"`.
  3. `docker compose logs app | grep -c "400000000000"`.
- **Esperado:**
  1. Só as colunas da spec: nenhuma guarda número de cartão.
  2. `0`.
  3. `0`.

### I-16: vagas disponíveis são zero em evento cancelado

O valor de vagas de um evento cancelado só aparece na interface com o painel (F06). Aqui a verificação é pelo teste automatizado.

- **Passos:** `npm run test:docker -- src/features/compra/seats`.
- **Esperado:** termina com `Gates: passou`, e a saída lista como aprovado um teste cujo nome diz que as vagas disponíveis são zero em evento cancelado, mesmo com lotação livre.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F03-C01 | I-02 |
| F03-C02 | I-03 |
| F03-C03 | I-04, I-05, I-16 |
| F03-C04 | I-04 |
| F03-C05 | I-02, I-04, I-05 |
| F03-C06 | I-06 |
| F03-C07 | I-01, I-07 |
| F03-C08 | I-02, I-08 |
| F03-C09 | I-09 |
| F03-C10 | I-10 |
| F03-C11 | I-11 |
| F03-C12 | I-12 |
| F03-C13 | I-13 |
| X-02 (F01 → F03) | I-02, I-08, I-12 |
| X-03 (F02 → F03) | I-06, I-09, I-11 |
| X-04 (F02 → F03) | I-01, I-14 |

O item I-15 cobre a decisão técnica 10 da spec, sem critério correspondente no PRD.
