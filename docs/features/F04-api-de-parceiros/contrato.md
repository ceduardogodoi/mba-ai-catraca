# Contrato: F04 API de parceiros

Acordo entre implementador e avaliador. O avaliador exercita cada item abaixo, no ambiente de pé, e registra o veredito com evidência.

## Pré-requisitos de ambiente

- Docker, Git, Node.js LTS e `curl`.
- Repositório (ou worktree) no commit a avaliar, com a árvore de trabalho limpa. Todos os comandos rodam a partir da raiz dele.
- Nenhum produto de pé de outra execução nesta pasta: rode `npm run down` antes.
- `npm run up` concluído, **sem definir** `GATEWAY_DELAY_SCALE` nem `GATEWAY_POLL_MS`. Se a porta 3210 estiver em uso por outra pasta, suba com `CATRACA_PORT=<porta> npm run up` e exporte `WEB=http://localhost:<porta>` antes do passo seguinte.
- Funções de apoio carregadas e contas da seed logadas:

  ```bash
  export TMP=<uma pasta temporária sua>
  source scripts/contract-helpers.sh
  entrar_seed   # cookies em $TMP/a.txt (organizador A), $TMP/b.txt (organizador B) e $TMP/p.txt (participante)
  ```

  O script define `$WEB`, `$API`, `$KEY` e as funções `sql`, `participante`, `rascunho`, `publicar`, `evento`, `editar`, `comprar`, `ingressos`, `codigo` e `gestao`. Leia o cabeçalho de cada função no arquivo.

Use um nome único em cada evento. Os cartões de final `0003` e `0004` levam de 30 a 40 segundos para responder; os demais, de 2 a 5.

Convenções deste contrato:

```bash
api() { curl -s -w "\n%{http_code}\n" -H "X-Api-Key: $KEY" "$@"; }
comprar_api() { api -X POST "$API/api/partner/events/$1/purchases" \
  -H "Content-Type: application/json" -d "$2"; }
chaves() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(Object.keys(Array.isArray(j)?j[0]:j).sort().join(','))})"; }
```

Onde um item pede um evento cancelado, monte o estado direto no banco: `sql "UPDATE events SET status = 'CANCELLED' WHERE id = '<id>'"`.

## Itens verificáveis

### I-01: gates passam, com o teste de concorrência

- **Passos:** `npm run gates`. Depois `npm run test:docker -- src/features/parceiros/routes.concurrency`.
- **Esperado:** os dois terminam com `Gates: passou` e código de saída 0. O primeiro mostra testes em `src/features/parceiros/`. O segundo lista como aprovado o teste da rajada de 30 compras em lotação 5, repetido 20 vezes.

### I-02: sem chave ou com chave inválida, tudo responde 401

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Para cada uma das três rotas (`GET /api/partner/events`; `POST /api/partner/events/$E/purchases` com corpo válido; `GET /api/partner/tickets/tkt_qualquer`), faça a requisição: sem o cabeçalho; com `X-Api-Key:` vazio; com `X-Api-Key: errada`; com a chave certa em maiúsculas; com a chave certa seguida de `x`. Repita sem chave: a compra com corpo `{}` em `evt_naoexiste000`; `GET $API/api/partner/inexistente`; e a listagem enviando o cookie `$TMP/a.txt`. Ao final, `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"`.
- **Esperado:** todas respondem `401` com o corpo exato `{"error":"unauthorized"}`. A contagem é `0`.

### I-03: a listagem traz só eventos à venda, com os campos do contrato

- **Passos:**
  1. `R=$(rascunho "$TMP/a.txt" "<nome R>" 2 "100,00")`; `P=$(evento "$TMP/a.txt" "<nome P>" 2 "100,00")`; `C=$(evento "$TMP/a.txt" "<nome C>" 2 "100,00")` e marque `$C` como cancelado.
  2. `api -i "$API/api/partner/events"`.
  3. `curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events" | chaves`.
- **Esperado:**
  2. `200` com `Content-Type` `application/json`. O corpo é uma lista que contém `$P` e não contém `$R` nem `$C`. O objeto de `$P` tem `name` igual ao nome, `priceCents` `10000`, `availableSeats` `2` e `startsAt` no formato `AAAA-MM-DDT21:00:00-03:00`.
  3. `availableSeats,id,name,priceCents,startsAt`.

### I-04: a compra responde 202 sem esperar o gateway, e o ingresso é confirmado

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 3 "100,00")`.
  2. `curl -s -w "\n%{http_code} %{time_total}s\n" -X POST "$API/api/partner/events/$E/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001"}'`. Guarde o `ticketId` em `$T`.
  3. `sql "SELECT status, channel, buyer_user_id IS NULL, buyer_email, price_paid_cents FROM tickets WHERE id = '$T'"`, imediatamente.
  4. Consulte `api "$API/api/partner/tickets/$T"` a cada meio segundo, medindo o tempo desde o passo 2.
- **Esperado:**
  2. `202` em menos de 1 segundo. O corpo tem exatamente as chaves `ticketId`, `code` e `status`; `status` é `pending`; `code` tem 8 caracteres; `ticketId` começa com `tkt_`.
  3. `PENDING|PARTNER|t|ana@example.com|10000`.
  4. `status` passa a `confirmed` em não mais que 5 segundos.

### I-05: os erros da compra seguem a ordem do contrato fixo

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 1 "100,00")`; `R=$(rascunho "$TMP/a.txt" "<nome R>" 1 "100,00")`; `C=$(evento ...)` marcado como cancelado. Com `V='{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001"}'`:

  | # | Evento | Corpo |
  |---|---|---|
  | a | `$E` | `{"cardNumber":"4000000000000001"}` |
  | b | `$E` | `{"buyerEmail":"ana@example.com"}` |
  | c | `$E` | `{"buyerEmail":"ana-sem-arroba","cardNumber":"4000000000000001"}` |
  | d | `$E` | `{"buyerEmail":"ana@example.com","cardNumber":"123"}` |
  | e | `$E` | `{"buyerEmail":"ana@example.com","cardNumber":4000000000000001}` |
  | f | `$E` | `{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001 "}` |
  | g | `$E` | `{"buyerEmail":` (JSON malformado) |
  | h | `$E` | corpo vazio |
  | i | `$E` | `[]` |
  | j | `evt_naoexiste000` | `{"cardNumber":"123"}` |
  | k | `evt_naoexiste000` | `$V` |
  | l | `$R` | `$V` |
  | m | `$C` | `$V` |
  | n | `%27%00` | `$V` |
  | o | `$E` | `$V` (primeira compra: ocupa a única vaga) |
  | p | `$E` | `$V` |
  | q | `$E` | `{"cardNumber":"123"}` (corpo inválido em evento esgotado) |

  Ao final: `sql "SELECT count(*) FROM tickets WHERE event_id IN ('$E','$R','$C')"`.
- **Esperado:** de `a` a `j` e `q`: `422` com `{"error":"invalid_request"}`. De `k` a `n`: `404` com `{"error":"event_not_available"}`. `o`: `202`. `p`: `409` com `{"error":"sold_out"}`. Nenhuma responde `500`. A contagem é `1`.

### I-06: a consulta de ingresso traz os campos do contrato, para qualquer canal

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Compre pela API com final `0002` (`$T1`) e, com um participante novo, compre pela vitrine com final `0001`. Espere 6 segundos. `T2=$(sql "SELECT id FROM tickets WHERE event_id = '$E' AND channel = 'WEB'")`.
  2. `api "$API/api/partner/tickets/$T1"` e `api "$API/api/partner/tickets/$T2"`; passe o corpo do primeiro por `chaves`.
  3. `sql "UPDATE tickets SET checked_in_at = now() WHERE id = '$T2'"` e consulte `$T2` de novo.
  4. `api "$API/api/partner/tickets/tkt_naoexiste000"`, e o mesmo com os ids `%27`, `%00` e um de 5.000 caracteres.
- **Esperado:**
  2. `200` nos dois. `$T1`: `status` `declined`, `checkedIn` `false`, `eventId` igual a `$E`. `$T2`: `status` `confirmed`, `checkedIn` `false`, e o `code` que o participante vê em "Meus ingressos". Chaves: `checkedIn,code,eventId,status,ticketId`.
  3. `checkedIn` passa a `true`.
  4. Todas respondem `404` com `{"error":"ticket_not_found"}`; nenhuma `500`.

### I-07: compra pela API não fica vinculada a conta

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`; `EMAIL=$(participante "$TMP/p1.txt")`. Compre pela API com `buyerEmail` igual a `$EMAIL` e cartão final `0001`; guarde o `code`. Depois: `curl -s -b "$TMP/p1.txt" $WEB/meus-ingressos | grep -c "<code>"` e `sql "SELECT buyer_user_id IS NULL, channel FROM tickets WHERE event_id = '$E'"`.
- **Esperado:** a compra responde `202`; a contagem é `0`; o banco mostra `t|PARTNER`.

### I-08: 30 compras simultâneas resultam em exatamente 5 respostas 202 e 25 respostas 409

- **Passos:** em duas rodadas, cada uma em um evento novo `$E` de lotação 5 e preço `10,00`:

  ```bash
  seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST "$API/api/partner/events/$E/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c
  ```

  Depois de cada rodada: `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"`; a listagem da API; e, 10 segundos depois, `sql "SELECT status, count(*) FROM tickets WHERE event_id = '$E' GROUP BY status"`. Ao final, `docker compose logs app | grep -ci "error"`.
- **Esperado:** em cada rodada, exatamente `5` respostas `202` e `25` respostas `409`, nenhuma outra. A contagem de ingressos é `5`; `$E` aparece na listagem com `availableSeats` `0`; depois de 10 segundos, `CONFIRMED|5`. O log não tem erro.

### I-09: a API funciona com a chave padrão documentada, sem configuração

- **Passos:** `grep -n "pk_catraca_demo_2026" README.md`; `grep -c "PARTNER_API_KEY" compose.yaml`; `docker compose exec -T app printenv PARTNER_API_KEY; echo "saída: $?"`; `curl -s -o /dev/null -w "%{http_code}\n" -H "X-Api-Key: pk_catraca_demo_2026" "$API/api/partner/events"`.
- **Esperado:** o README traz a chave na seção de credenciais; `0`; a variável não está definida no container; `200`.

### I-10: o que o organizador faz na interface chega à listagem (X-05)

- **Passos:**
  1. `R=$(rascunho "$TMP/a.txt" "<nome>" 4 "100,00")`; consulte a listagem.
  2. `publicar "$TMP/a.txt" $R`; consulte a listagem e a data com `sql "SELECT to_char(starts_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD\"T\"HH24:MI:SS') FROM events WHERE id = '$R'"`.
  3. `editar "$TMP/a.txt" $R "<nome>" 4 "150,00"`; consulte a listagem.
- **Esperado:**
  1. `$R` não aparece.
  2. `$R` aparece com `priceCents` `10000`, `availableSeats` `4` e `startsAt` igual ao valor do banco seguido de `-03:00`.
  3. A edição responde `303`, e `$R` aparece com `priceCents` `15000`.

### I-11: vitrine e API dividem as mesmas vagas e o mesmo gateway (X-06)

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 2 "100,00")`; `participante "$TMP/p1.txt"`; `comprar "$TMP/p1.txt" $E 4000000000000001`. Consulte `availableSeats` de `$E` na listagem.
  2. Compre pela API com final `0002` (`$T`). Imediatamente: a listagem; `curl -s $WEB/eventos/$E | grep -c "Ingressos esgotados"`; e outra compra pela API com final `0001`.
  3. Espere 6 segundos. `api "$API/api/partner/tickets/$T"`, a listagem e `curl -s $WEB/eventos/$E | grep -o "Vagas disponíveis: [0-9]*"`.
  4. Compre pela API com final `0001` (`$T3`) e, 6 segundos depois, consulte `$T3`.
  5. `T1=$(sql "SELECT id FROM tickets WHERE event_id = '$E' AND channel = 'WEB'")`; `api "$API/api/partner/tickets/$T1"`.
- **Esperado:**
  1. `availableSeats` `1`.
  2. `availableSeats` `0`; a contagem é `1` ou mais; a compra responde `409` com `{"error":"sold_out"}`.
  3. `$T` está `declined`; `availableSeats` voltou a `1`; a página mostra `Vagas disponíveis: 1`.
  4. `202`; depois `confirmed`.
  5. `200` com `status` `confirmed`.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F04-C01 | I-02 |
| F04-C02 | I-03 |
| F04-C03 | I-04 |
| F04-C04 | I-05 |
| F04-C05 | I-06 |
| F04-C06 | I-07 |
| F04-C07 | I-01, I-08 |
| F04-C08 | I-09 |
| X-05 (F02 → F04) | I-03, I-10 |
| X-06 (F03 → F04) | I-04, I-06, I-11 |
