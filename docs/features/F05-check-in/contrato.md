# Contrato: F05 Check-in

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
# Envia um código ao check-in e imprime a mensagem exibida na página de gestão.
# Uso: checkin <cookie do organizador> <id do evento> <código>
checkin() { curl -s -L -b "$1" --data-urlencode "code=$3" \
  "$WEB/organizador/eventos/$2/check-in" | grep -o '<p role="status">[^<]*</p>' | sed 's/<[^>]*>//g'; }
```

Esta feature não tem a API de parceiros nem a ação de cancelar. Os ingressos vêm de compras pela vitrine (`comprar`). Onde um item pede um evento cancelado, ou um ingresso em um status que só F07 produz, monte o estado direto no banco, como o item indica.

## Itens verificáveis

### I-01: gates passam, com o teste de concorrência

- **Passos:** `npm run gates`. Depois `npm run test:docker -- src/features/checkin/checkin.concurrency`.
- **Esperado:** os dois terminam com `Gates: passou` e código de saída 0. O primeiro mostra testes em `src/features/checkin/`. O segundo lista como aprovado o teste de 20 check-ins simultâneos, repetido 20 vezes.

### I-02: as cinco mensagens de R10, com o texto exato

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`; `participante "$TMP/p1.txt"`. Compre com final `0001` e depois com final `0002`. Espere 6 segundos. `C1=$(codigo $E 1)`; `C2=$(codigo $E 2)`.
  2. `checkin "$TMP/a.txt" $E $C1`; de novo `checkin "$TMP/a.txt" $E $C1`; `checkin "$TMP/a.txt" $E $C2`; `checkin "$TMP/a.txt" $E ZZZZZZZZ`.
  3. `sql "UPDATE events SET status = 'CANCELLED' WHERE id = '$E'"`; `checkin "$TMP/a.txt" $E $C1`.
  4. Repita uma das chamadas guardando a resposta completa, com `curl -s -i` e sem `-L`.
- **Esperado:**
  2. Na ordem: `Entrada liberada`; `Ingresso já utilizado`; `Ingresso não confirmado`; `Ingresso inválido para este evento`.
  3. `Evento cancelado`.
  4. `303` com `Location` para `/organizador/eventos/$E?checkin=...`.

### I-03: a ordem da lista vale quando mais de uma situação é verdadeira

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome E>" 5 "100,00")`; `F=$(evento "$TMP/a.txt" "<nome F>" 5 "100,00")`. Com um participante, compre três vezes em `$E` (finais `0001`, `0001`, `0003`) e uma vez em `$F` (final `0001`). Espere 6 segundos.
  2. Faça o check-in do primeiro ingresso de `$E` (`Entrada liberada`).
  3. Marque `$E` como cancelado no banco.
  4. No check-in de `$E`: o código de `$F`; o primeiro de `$E` (confirmado, já usado); o segundo (confirmado, sem check-in); o terceiro (pendente); `ZZZZZZZZ`.
  5. `sql "SELECT code, status, checked_in_at IS NOT NULL FROM tickets WHERE event_id = '$E' ORDER BY created_at, id"`.
- **Esperado:**
  4. Na ordem: `Ingresso inválido para este evento`; `Evento cancelado`; `Evento cancelado`; `Evento cancelado`; `Ingresso inválido para este evento`.
  5. Só o primeiro ingresso tem a marca; nenhum `status` mudou (`CONFIRMED`, `CONFIRMED`, `PENDING`).

### I-04: ingresso que não está confirmado

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 6 "100,00")`. Com um participante, compre com os finais `0003`, `0002`, `0001` e `0001`. Espere 6 segundos. No banco, passe o terceiro ingresso para `CANCELLED` e o quarto para `REFUNDED` (`sql "UPDATE tickets SET status = '...' WHERE code = '...'"`). Faça o check-in dos quatro códigos e consulte `sql "SELECT count(*) FROM tickets WHERE event_id = '$E' AND checked_in_at IS NOT NULL"`.
- **Esperado:** as quatro mensagens são `Ingresso não confirmado` (pendente, recusado, cancelado e estornado). A contagem é `0`.

### I-05: a entrada é liberada uma única vez

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre duas vezes com final `0001`. Espere 6 segundos. `C1=$(codigo $E 1)`; `C2=$(codigo $E 2)`.
  2. `checkin "$TMP/a.txt" $E $C1`; `M1=$(sql "SELECT checked_in_at FROM tickets WHERE code = '$C1'")`; espere 2 segundos; `checkin` de novo; `sql "SELECT checked_in_at FROM tickets WHERE code = '$C1'"`.
  3. Com `$C2`, dispare 20 check-ins ao mesmo tempo:
     `seq 20 | xargs -P 20 -I{} curl -s -o /dev/null -w "%{redirect_url}\n" -b "$TMP/a.txt" --data-urlencode "code=$C2" "$WEB/organizador/eventos/$E/check-in" | sed 's/.*checkin=//' | sort | uniq -c`.
  4. Repita o passo 3 em mais dois ingressos novos. Ao final, `docker compose logs app | grep -ci "error"`.
- **Esperado:**
  2. `Entrada liberada`, depois `Ingresso já utilizado`; a marca do banco é a mesma nas duas consultas.
  3. Exatamente `1 liberada` e `19 ja-utilizado`.
  4. O mesmo resultado nas duas repetições; `0`.

### I-06: o código é aceito com espaços nas pontas e em minúsculas, e entrada hostil não causa erro

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre duas vezes com final `0001`; espere 6 segundos.
  1. Faça o check-in do primeiro código em minúsculas e com dois espaços antes e depois.
  2. Faça o check-in do segundo código com os caracteres separados por espaço (`A B C D ...`).
  3. Envie como código: vazio; `' OR 1=1 --`; um texto de 5.000 caracteres; `%00`; e a requisição sem o campo `code`. Guarde o status HTTP de cada uma.
- **Esperado:**
  1. `Entrada liberada`.
  2. `Ingresso inválido para este evento`: só as pontas são aparadas.
  3. Todas resultam em `Ingresso inválido para este evento`; nenhuma responde `500`.

### I-07: só o dono do evento faz check-in

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre com final `0001`; espere 6 segundos; `C=$(codigo $E 1)`.
  1. Como B: `curl -s -o "$TMP/alheio.html" -w "%{http_code}\n" -b "$TMP/b.txt" --data-urlencode "code=$C" "$WEB/organizador/eventos/$E/check-in"`.
  2. Como B, o mesmo para `evt_naoexiste000`, em `$TMP/inexistente.html`. `cmp "$TMP/alheio.html" "$TMP/inexistente.html"`.
  3. Sem cookie, e depois com `$TMP/p.txt`, o mesmo `POST`.
  4. `sql "SELECT checked_in_at IS NULL FROM tickets WHERE code = '$C'"`.
- **Esperado:**
  1. `404`.
  2. `404`; os arquivos são idênticos.
  3. Sem cookie: `302` para `/entrar...`. Participante: `403`.
  4. `t`.

### I-08: o check-in vive na página de gestão e respeita o evento (X-07)

- **Passos:**
  1. `R=$(rascunho "$TMP/a.txt" "<nome>" 5 "100,00")`; `gestao "$TMP/a.txt" $R`. Publique e repita.
  2. `EB=$(evento "$TMP/b.txt" "<nome B>" 5 "100,00")`. Com um participante, compre em `$EB` com final `0001`; espere 6 segundos; `CB=$(codigo $EB 1)`.
  3. `checkin "$TMP/a.txt" $R $CB`; `sql "SELECT checked_in_at IS NULL FROM tickets WHERE code = '$CB'"`.
  4. `checkin "$TMP/b.txt" $EB $CB`.
- **Esperado:**
  1. Nas duas, a seção `Check-in` traz o formulário com o campo `code` e o botão `Fazer check-in`, e não traz `Disponível em breve.` nessa seção. As seções `Dados do evento`, `Painel` e `Cancelamento` continuam na página.
  3. `Ingresso inválido para este evento`; `t`.
  4. `Entrada liberada`.

### I-09: o check-in acompanha o gateway de verdade (X-08)

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre com os finais `0001`, `0002` e `0003`, nessa ordem.
  1. Imediatamente, faça o check-in do primeiro código.
  2. Espere 6 segundos. Faça o check-in dos três códigos, na ordem.
  3. Espere até 41 segundos depois da compra. Faça o check-in do terceiro código.
- **Esperado:**
  1. `Ingresso não confirmado`: o ingresso ainda está pendente.
  2. `Entrada liberada`; `Ingresso não confirmado` (recusado); `Ingresso não confirmado` (pendente).
  3. `Entrada liberada`.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F05-C01 | I-02 |
| F05-C02 | I-03 |
| F05-C03 | I-04 |
| F05-C04 | I-01, I-05 |
| F05-C05 | I-06 |
| F05-C06 | I-07 |
| X-07 (F02 → F05) | I-08 |
| X-08 (F03 → F05) | I-09 |
