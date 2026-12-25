# Contrato: F06 Painel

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
# Imprime os seis números do painel de um evento, um por linha, como rótulo=valor.
# Uso: painel <cookie do organizador> <id do evento>
painel() { gestao "$1" "$2" | grep -o '<dt>[^<]*</dt><dd data-metric="[^"]*">[^<]*</dd>' \
  | sed -E 's|<dt>([^<]*)</dt><dd data-metric="[^"]*">([^<]*)</dd>|\1=\2|'; }
```

Esta feature não tem a API de parceiros, o check-in nem a ação de cancelar. Os ingressos vêm de compras pela vitrine (`comprar`). Onde um item pede check-in, estorno, cancelamento ou ingresso de parceiro, monte o estado direto no banco, como o item indica.

## Itens verificáveis

### I-01: gates passam

- **Passos:** `npm run gates`. Depois `npm run test:docker -- src/features/painel`.
- **Esperado:** os dois terminam com `Gates: passou` e código de saída 0. O segundo lista como aprovados os testes de `getDashboard` e o de leitura consistente durante rajada de compras.

### I-02: o painel mostra os seis números na página de gestão

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 7 "100,00")`; `painel "$TMP/a.txt" $E`; `gestao "$TMP/a.txt" $E | grep -c "Disponível em breve."`. Repita o `painel` para um rascunho novo de lotação 4.
- **Esperado:** seis linhas, nesta ordem: `Confirmados=0`, `Pendentes=0`, `Check-ins=0`, `Vagas disponíveis=7`, `Receita=R$ 0,00`, `Estornados=0`. A seção `Painel` não traz mais `Disponível em breve.` (o texto pode continuar nas seções `Check-in` e `Cancelamento`, então a contagem é no máximo `2`). O rascunho mostra os mesmos zeros, com `Vagas disponíveis=4`.

### I-03: Confirmados inclui quem fez check-in; Check-ins conta só confirmados com a marca

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 10 "100,00")`. Com um participante, compre quatro vezes com final `0001`. Espere 6 segundos.
  2. `sql "UPDATE tickets SET checked_in_at = now() WHERE code IN ('$(codigo $E 1)', '$(codigo $E 2)')"`; `painel "$TMP/a.txt" $E`.
  3. `sql "UPDATE tickets SET status = 'REFUNDED' WHERE code = '$(codigo $E 2)'"`; `painel "$TMP/a.txt" $E`.
- **Esperado:**
  2. `Confirmados=4`, `Check-ins=2`.
  3. `Confirmados=3`, `Check-ins=1`, `Estornados=1`: o ingresso estornado com marca de check-in deixa de contar como check-in.

### I-04: Receita soma só o valor pago pelos confirmados

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 10 "100,00")`. Com um participante, compre com os finais `0001`, `0001`, `0001`, `0002` e `0003`. Espere 6 segundos. `painel "$TMP/a.txt" $E`.
  2. No banco, passe o segundo ingresso para `REFUNDED`. `painel`.
  3. No banco, passe o quinto ingresso (pendente) para `CANCELLED`. `painel`.
  4. `gestao "$TMP/a.txt" $E | grep -o 'data-metric="revenue">[^<]*' | od -c | head -3`.
- **Esperado:**
  1. `Confirmados=3`, `Pendentes=1`, `Receita=R$ 300,00`: o recusado e o pendente não entram na receita.
  2. `Confirmados=2`, `Receita=R$ 200,00`, `Estornados=1`.
  3. `Pendentes=0`, `Receita=R$ 200,00`, `Estornados=1`: o cancelado não entra em nenhum número.
  4. Entre `R$` e o valor há um espaço comum (byte `040`), não um espaço não separável.

### I-05: Vagas disponíveis segue R05 e é zero em evento cancelado

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante, compre com os finais `0001`, `0003` e `0002`. Imediatamente: `painel "$TMP/a.txt" $E`.
  2. Espere 6 segundos. `painel`.
  3. `sql "UPDATE events SET status = 'CANCELLED' WHERE id = '$E'"`; `painel`.
- **Esperado:**
  1. `Pendentes=3`, `Vagas disponíveis=2`.
  2. `Confirmados=1`, `Pendentes=1`, `Vagas disponíveis=3`: a recusa liberou a vaga.
  3. A página de gestão continua acessível e mostra `Vagas disponíveis=0`, com os demais números inalterados.

### I-06: Estornados e Pendentes

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 10 "100,00")`. Com um participante, compre três vezes com final `0001` e duas com final `0003`. Espere 6 segundos. No banco, passe dois dos confirmados para `REFUNDED`. `painel "$TMP/a.txt" $E`.
- **Esperado:** `Confirmados=1`, `Pendentes=2`, `Vagas disponíveis=7`, `Receita=R$ 100,00`, `Estornados=2`.

### I-07: o painel conta os dois canais de venda

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 10 "100,00")`. Com um participante, compre três vezes com final `0001`. Espere 6 segundos. `painel "$TMP/a.txt" $E`. Depois, transforme dois ingressos em compras de parceiro: `sql "UPDATE tickets SET channel = 'PARTNER', buyer_user_id = NULL WHERE code IN ('$(codigo $E 1)', '$(codigo $E 2)')"`. `painel` de novo.
- **Esperado:** os dois painéis são idênticos: `Confirmados=3`, `Vagas disponíveis=7`, `Receita=R$ 300,00`.

### I-08: o painel não é exibido a quem não é dono

- **Passos:** `E=$(evento "$TMP/a.txt" "<nome>" 10 "123,45")`. Com um participante, compre com final `0001`; espere 6 segundos.
  1. `curl -s -o "$TMP/b.html" -w "%{http_code}\n" -b "$TMP/b.txt" $WEB/organizador/eventos/$E`; `grep -c -e "data-metric" -e "123,45" -e "Confirmados" "$TMP/b.html"`.
  2. O mesmo com `$TMP/p.txt` e sem cookie.
- **Esperado:**
  1. `404`; contagem `0`.
  2. Participante: `403`, contagem `0`. Sem cookie: `302` para `/entrar...`.

### I-09: cada evento tem o próprio painel, e a lotação editada chega às vagas (X-09)

- **Passos:**
  1. `E1=$(evento "$TMP/a.txt" "<nome 1>" 5 "100,00")`; `E2=$(evento "$TMP/a.txt" "<nome 2>" 8 "50,00")`. Com um participante, compre duas vezes em `$E1` e uma em `$E2`, com final `0001`. Espere 6 segundos. `painel` dos dois.
  2. `editar "$TMP/a.txt" $E1 "<nome 1>" 9 "100,00"`; `painel "$TMP/a.txt" $E1`.
- **Esperado:**
  1. `$E1`: `Confirmados=2`, `Vagas disponíveis=3`, `Receita=R$ 200,00`. `$E2`: `Confirmados=1`, `Vagas disponíveis=7`, `Receita=R$ 50,00`.
  2. A edição responde `303`; `Vagas disponíveis=7`: aumentou em 4, como a lotação.

### I-10: o painel acompanha compras reais e o preço de cada compra (X-10)

- **Passos:**
  1. `E=$(evento "$TMP/a.txt" "<nome>" 5 "100,00")`. Com um participante: `comprar ... 4000000000000003`. Imediatamente, `painel "$TMP/a.txt" $E`.
  2. `comprar ... 4000000000000001` e `comprar ... 4000000000000002`. Espere 6 segundos. `painel`.
  3. `editar "$TMP/a.txt" $E "<nome>" 5 "150,00"`; `comprar ... 4000000000000001`. Espere 6 segundos. `painel`.
  4. Espere até 41 segundos depois da primeira compra. `painel`.
- **Esperado:**
  1. `Confirmados=0`, `Pendentes=1`, `Vagas disponíveis=4`, `Receita=R$ 0,00`.
  2. `Confirmados=1`, `Pendentes=1`, `Vagas disponíveis=3`, `Receita=R$ 100,00`: a recusa não conta e devolveu a vaga.
  3. `Confirmados=2`, `Pendentes=1`, `Vagas disponíveis=2`, `Receita=R$ 250,00`: 100 mais 150.
  4. `Confirmados=3`, `Pendentes=0`, `Vagas disponíveis=2`, `Receita=R$ 350,00`: o ingresso lento foi confirmado pelo preço da hora da compra, 100.

## Mapeamento de critérios

| Critério | Itens |
|---|---|
| F06-C01 | I-02 |
| F06-C02 | I-03 |
| F06-C03 | I-04 |
| F06-C04 | I-05 |
| F06-C05 | I-06 |
| F06-C06 | I-07 |
| F06-C07 | I-08 |
| X-09 (F02 → F06) | I-02, I-09 |
| X-10 (F03 → F06) | I-05, I-10 |

O item I-01 cobre a exigência geral de gates do `AGENTS.md`.
