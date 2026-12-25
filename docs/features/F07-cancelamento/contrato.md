# Contrato: F07 Cancelamento

Acordo entre implementador e avaliador. O avaliador exercita cada item abaixo, no ambiente de pé, e registra o veredito com evidência.

Este é o contrato que junta todas as features. Nenhum item monta estado direto no banco: o evento é cancelado pela ação, os ingressos vêm de compras reais (vitrine e API), e o check-in e o painel são os da interface. Consultas ao banco servem só para conferir.

## Pré-requisitos de ambiente

- Docker, Git, Node.js LTS e `curl`.
- Repositório no commit a avaliar, com a árvore de trabalho limpa. Todos os comandos rodam a partir da raiz dele.
- Nenhum produto de pé de outra execução nesta pasta: rode `npm run down` antes.
- `npm run up` concluído, **sem definir** `GATEWAY_DELAY_SCALE`, `GATEWAY_POLL_MS` nem `PARTNER_API_KEY`.
- Funções de apoio carregadas e contas da seed logadas:

  ```bash
  export TMP=<uma pasta temporária sua>
  source scripts/contract-helpers.sh
  entrar_seed   # cookies em $TMP/a.txt (organizador A), $TMP/b.txt (organizador B) e $TMP/p.txt (participante)
  ```

  O script define `$WEB`, `$API`, `$KEY` e as funções `sql`, `participante`, `rascunho`, `publicar`, `evento`, `editar`, `comprar`, `ingressos`, `codigo`, `gestao`, `cancelar`, `checkin`, `painel`, `api`, `comprar_api`, `campo` e `status_api`. Leia o cabeçalho de cada função no arquivo.

Use um nome único em cada evento. Os cartões de final `0003` e `0004` levam de 30 a 40 segundos para responder; os demais, de 2 a 5. Meça os tempos com relógio e registre.

## Itens verificáveis

### I-01: gates passam, com os testes de concorrência e de integração

- **Passos:** `npm run gates`. Depois `npm run test:docker -- src/features/cancelamento`.
- **Esperado:** os dois terminam com `Gates: passou` e código de saída 0. O segundo lista como aprovados: os testes de compras e de check-ins simultâneos ao cancelamento, repetidos 20 vezes; e os testes de integração com eventos, compra, API de parceiros, check-in e painel.

### I-02: o organizador cancela um evento publicado; rascunho não é cancelado

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. `gestao "$TMP/a.txt" $E`.
  2. Sem confirmação: `curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" -b "$TMP/a.txt" -X POST "$WEB/organizador/eventos/$E/cancelar"`; `sql "SELECT status FROM events WHERE id = '$E'"`.
  3. `cancelar "$TMP/a.txt" $E`; `sql "SELECT status FROM events WHERE id = '$E'"`. Abra o destino do redirecionamento (`curl -s -b "$TMP/a.txt" "<destino>"`) e, depois, a página de gestão sem query string (`gestao "$TMP/a.txt" $E`).
  4. `R=$(rascunho "$TMP/a.txt" "<nome R>" 5 "100,00")`; `gestao "$TMP/a.txt" $R`; `cancelar "$TMP/a.txt" $R`; `sql "SELECT status FROM events WHERE id = '$R'"`; abra o destino do redirecionamento.
- **Esperado:**
  1. A seção `Cancelamento` traz o botão `Cancelar evento` e a caixa `confirm`, e não traz `Disponível em breve.`.
  2. `303` para `...?cancelamento=confirme`; `PUBLISHED`.
  3. `303` para `$WEB/organizador/eventos/$E?cancelamento=cancelado`; `CANCELLED`. O destino do redirecionamento mostra `Evento cancelado.` em `<p role="status">`. A página de gestão sem query string mostra o rótulo `Cancelado` e `Este evento foi cancelado.`, e não mostra mais a mensagem do redirecionamento.
  4. A página do rascunho não tem o botão `Cancelar evento`. A requisição responde `303` para `...?cancelamento=nao-publicado`; o status continua `DRAFT`; a página aberta mostra `Só evento publicado pode ser cancelado.`.

### I-03: o cancelamento é irreversível

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre com final `0001`; espere 6 segundos. `cancelar "$TMP/a.txt" $E`. Depois:
  1. `curl -s -o /dev/null -w "%{http_code}\n" -b "$TMP/a.txt" -X POST "$WEB/organizador/eventos/$E/publicar"`.
  2. `editar "$TMP/a.txt" $E "<nome novo>" 9 "1,00"`.
  3. `cancelar "$TMP/a.txt" $E`, de novo.
  4. `sql "SELECT status, name, capacity FROM events WHERE id = '$E'"`; `ingressos $E`.
  5. `gestao "$TMP/a.txt" $E | grep -c -e ">Salvar<" -e ">Publicar<" -e ">Cancelar evento<"`.
- **Esperado:**
  1. `409`.
  2. `409`.
  3. `303` para `...?cancelamento=cancelado`.
  4. `CANCELLED`, com o nome e a lotação originais; o ingresso está `REFUNDED`.
  5. `0`.

### I-04: confirmados viram estornados e pendentes viram cancelados, em até 10 segundos

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 6 "100,00")`. Com um participante, compre com os finais `0001`, `0001` e `0002`. Espere 6 segundos. Compre com final `0003`, anotando o horário, e em seguida com final `0004`.
  2. `ingressos $E`.
  3. `cancelar "$TMP/a.txt" $E`, anotando o horário. Consulte `ingressos $E` imediatamente e meça o tempo entre o cancelamento e a consulta.
- **Esperado:**
  2. `CONFIRMED`, `CONFIRMED`, `DECLINED`, `PENDING`, `PENDING`.
  3. `REFUNDED`, `REFUNDED`, `DECLINED`, `CANCELLED`, `CANCELLED`, em menos de 10 segundos depois do cancelamento.

### I-05: a resposta do gateway que chega depois não muda nada

- **Passos:** continue do I-04. Espere até 45 segundos depois da compra com final `0003`. `ingressos $E`; `sql "SELECT count(*) FROM simulated_gateway_charges c JOIN tickets t ON t.id = c.ticket_id WHERE t.event_id = '$E' AND c.delivered_at IS NULL"`; `docker compose logs app | grep -ci "error"`.
- **Esperado:** os mesmos cinco status do I-04, passo 3; `0` cobranças por entregar; `0`.

### I-06: compras simultâneas ao cancelamento não deixam ingresso ocupando vaga

- **Passos:** em três rodadas, cada uma em um evento novo `$E` de lotação 50:

  ```bash
  ( seq 60 | xargs -P 20 -I{} curl -s -o /dev/null -w "%{http_code}\n" \
      -X POST "$API/api/partner/events/$E/purchases" \
      -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
      -d '{"buyerEmail":"c{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c ) &
  sleep 0.1; cancelar "$TMP/a.txt" $E; wait
  ```

  Depois, 10 segundos mais tarde: `sql "SELECT status, count(*) FROM tickets WHERE event_id = '$E' GROUP BY status ORDER BY 1"`. Ao final, `docker compose logs app | grep -ci "error"`.
- **Esperado:** as respostas das compras são só `202`, `404` e `409`. Depois de 10 segundos, nenhum ingresso do evento está `PENDING` nem `CONFIRMED`. O log não tem erro. Se em uma rodada todas as compras responderem `404`, ou nenhuma, o cancelamento não cruzou com elas: ajuste o `sleep` e repita, até pelo menos uma rodada ter respostas `202` e `404` misturadas.

### I-07: só o dono cancela

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre com final `0001`; espere 6 segundos.
  1. `curl -s -o "$TMP/alheio.html" -w "%{http_code}\n" -b "$TMP/b.txt" --data-urlencode "confirm=sim" "$WEB/organizador/eventos/$E/cancelar"`; o mesmo para `evt_naoexiste000` em `$TMP/inexistente.html`; `cmp` dos dois.
  2. O mesmo `POST` sem cookie e com `$TMP/p.txt`.
  3. `sql "SELECT status FROM events WHERE id = '$E'"`; `ingressos $E`.
- **Esperado:**
  1. `404` nos dois; arquivos idênticos.
  2. Sem cookie: `302` para `/entrar...`. Participante: `403`.
  3. `PUBLISHED`; o ingresso continua `CONFIRMED`.

### I-08: a página de gestão do evento cancelado continua acessível ao dono

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`; `cancelar "$TMP/a.txt" $E`. `curl -s -o "$TMP/g.html" -w "%{http_code}\n" -b "$TMP/a.txt" "$WEB/organizador/eventos/$E"`. Depois `curl -s -o /dev/null -w "%{http_code}\n" -b "$TMP/b.txt" "$WEB/organizador/eventos/$E"`.
- **Esperado:** `200` para A. A página traz o nome do evento, o rótulo `Cancelado`, os títulos `Dados do evento`, `Check-in`, `Painel` e `Cancelamento`, e o texto `Este evento foi cancelado.`; não traz `Salvar`, `Publicar` nem `Cancelar evento` como botão. Para B, `404`.

### I-09: o evento cancelado pela ação sai da vitrine e não é editado nem republicado (X-11)

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome único>" 5 "100,00")`. `curl -s $WEB/ | grep -c "<nome único>"`; `curl -s -o /dev/null -w "%{http_code}\n" $WEB/eventos/$E`. `cancelar "$TMP/a.txt" $E`. Repita as duas consultas. Depois `editar "$TMP/a.txt" $E "<outro nome>" 5 "100,00"` e o `POST` de publicar.
- **Esperado:** antes, `1` e `200`. Depois, `0` e `404`. A edição e a publicação respondem `409`.

### I-10: a compra pela vitrine e "Meus ingressos" acompanham o cancelamento (X-12)

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`; `participante "$TMP/p1.txt"`. Compre com final `0001`; espere 6 segundos; compre com final `0003`. `C1=$(codigo $E 1)`; `C2=$(codigo $E 2)`.
  2. `cancelar "$TMP/a.txt" $E`.
  3. `comprar "$TMP/p1.txt" $E 4000000000000001`; `curl -s -o /dev/null -w "%{http_code}\n" $WEB/eventos/$E`.
  4. `curl -s -b "$TMP/p1.txt" $WEB/meus-ingressos`.
  5. `painel "$TMP/a.txt" $E | grep "Vagas"`; `sql "SELECT count(*) FROM tickets WHERE event_id = '$E'"`.
- **Esperado:**
  3. A compra responde `404`; a página pública, `404`.
  4. A linha de `$C1` mostra `estornado`; a de `$C2`, `cancelado`.
  5. `Vagas disponíveis=0`; `2` ingressos: a tentativa do passo 3 não criou nenhum.

### I-11: a API de parceiros acompanha o cancelamento (X-13)

Espelha os passos 12 a 14 do Fluxo do avaliador do desafio.

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "50,00")`. `T5=$(comprar_api $E 4000000000000003 | campo ticketId)`, anotando o horário; em seguida `T6=$(comprar_api $E 4000000000000001 | campo ticketId)`.
  2. Consulte `status_api $T6` até ser `confirmed`. Antes de completar 30 segundos da compra de `$T5`: `cancelar "$TMP/a.txt" $E`, anotando o horário.
  3. Imediatamente: `api "$API/api/partner/events"`; `comprar_api $E 4000000000000001`, com o status HTTP (`api -X POST ...`); `status_api $T6`; `status_api $T5`. Meça o tempo desde o cancelamento.
  4. 45 segundos depois da compra de `$T5`: `status_api $T5`; `status_api $T6`.
- **Esperado:**
  3. `$E` não está na listagem; a compra responde `404` com `{"error":"event_not_available"}`; `$T6` está `refunded` e `$T5` está `cancelled`, em menos de 10 segundos.
  4. `$T5` continua `cancelled`; `$T6` continua `refunded`.

### I-12: o check-in acompanha o cancelamento (X-14)

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome E>" 5 "100,00")`; `F=$(evento "$TMP/a.txt" "<nome F>" 5 "100,00")`. Em `$E`: `C1` e `C2` por `comprar_api` com final `0001`, e `C3` com final `0003` (guarde os `code`). Em `$F`: `CF` com final `0001`. Espere 6 segundos.
  2. `checkin "$TMP/a.txt" $E $C1`.
  3. `cancelar "$TMP/a.txt" $E`.
  4. `checkin "$TMP/a.txt" $E` com `$C1`, `$C2`, `$C3`, `$CF` e `ZZZZZZZZ`.
  5. `sql "SELECT code, status, checked_in_at IS NOT NULL FROM tickets WHERE event_id = '$E' ORDER BY created_at, id"`; `status_api` do ingresso de `$C1`, com o campo `checkedIn`.
- **Esperado:**
  2. `Entrada liberada`.
  4. `Evento cancelado`, `Evento cancelado`, `Evento cancelado`, `Ingresso inválido para este evento`, `Ingresso inválido para este evento`.
  5. `REFUNDED` com marca, `REFUNDED` sem marca, `CANCELLED` sem marca: nenhuma marca nova depois do cancelamento. Pela API, o primeiro ingresso está `refunded` com `checkedIn` `true`.

### I-13: o painel acompanha o cancelamento (X-15)

Espelha a conferência do painel no passo 14 do Fluxo do avaliador.

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Dois ingressos por `comprar_api` com final `0001` e um com final `0003`. Espere 6 segundos. Faça o check-in do primeiro código.
  2. `painel "$TMP/a.txt" $E`.
  3. `cancelar "$TMP/a.txt" $E`; `painel "$TMP/a.txt" $E`.
  4. 45 segundos depois da compra com final `0003`: `painel "$TMP/a.txt" $E`.
- **Esperado:**
  2. `Confirmados=2`, `Pendentes=1`, `Check-ins=1`, `Vagas disponíveis=2`, `Receita=R$ 200,00`, `Estornados=0`.
  3. `Confirmados=0`, `Pendentes=0`, `Check-ins=0`, `Vagas disponíveis=0`, `Receita=R$ 0,00`, `Estornados=2`.
  4. O mesmo do passo 3.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F07-C01 | I-02 |
| F07-C02 | I-03 |
| F07-C03 | I-04 |
| F07-C04 | I-05, I-11 |
| F07-C05 | I-01, I-06 |
| F07-C06 | I-07 |
| F07-C07 | I-03, I-08 |
| X-11 (F02 → F07) | I-09 |
| X-12 (F03 → F07) | I-10 |
| X-13 (F04 → F07) | I-11 |
| X-14 (F05 → F07) | I-12 |
| X-15 (F06 → F07) | I-13 |
