#!/usr/bin/env bash
# Fluxo do avaliador do desafio (DESAFIO.md), passos 1 a 17, de ponta a ponta.
#
#   npm run flow
#
# Sobe o produto, percorre os passos por HTTP (os da interface enviam os mesmos
# formulários que o navegador), roda os gates, derruba, sobe de novo e derruba.
# Leva cerca de 5 minutos: espera de verdade os cartões lentos do gateway.
# Termina com código de saída diferente de zero se alguma verificação falhar.
#
# Rode com o produto derrubado e, de preferência, em um clone limpo.
set -u
cd "$(dirname "$0")/.."
export TMP="${TMP:-$(mktemp -d)}"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ok    $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FALHA $1"; echo "        esperado: $2"; echo "        obtido:   $3"; }
eq()   { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "$2" "$3"; fi; }
has()  { if printf '%s' "$3" | grep -qF -- "$2"; then ok "$1"; else bad "$1" "contém: $2" "$(printf '%s' "$3" | head -c 200)"; fi; }
hasnt(){ if printf '%s' "$3" | grep -qF -- "$2"; then bad "$1" "não contém: $2" "contém"; else ok "$1"; fi; }
now()  { node -e "console.log(Date.now())"; }
ate()  { local alvo=$(( $1 + $2 * 1000 )); local n; n=$(now); if [ "$n" -lt "$alvo" ]; then sleep "$(node -e "console.log(($alvo-$n)/1000)")"; fi; }
seg()  { node -e "console.log(((Date.now()-$1)/1000).toFixed(2))"; }
lista(){ curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"; }
vagas_api() { lista | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const e=JSON.parse(s).find(x=>x.id==='$1');console.log(e?e.availableSeats+'|'+e.priceCents:'ausente')})"; }
pn()   { painel "$1" "$2" | tr '\n' ' ' | sed 's/ $//'; }
espera_status() { local t0; t0=$(now); local s=""; while :; do s=$(status_api "$1"); [ "$s" = "$2" ] && break; [ "$(node -e "console.log(Date.now()-$t0>$3*1000?1:0)")" = 1 ] && break; sleep 0.25; done; echo "$s"; }

echo "== Passo 1: subir a partir do clone limpo"
npm run up >"$TMP/up.log" 2>&1; eq "npm run up termina com sucesso" 0 $?
source scripts/contract-helpers.sh
eq "produto acessível em \$WEB" 200 "$(curl -s -o /dev/null -w '%{http_code}' $WEB/)"
entrar_seed
eq "organizador A entra com a credencial da seed" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b $TMP/a.txt $WEB/organizador)"
eq "organizador B entra com a credencial da seed" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b $TMP/b.txt $WEB/organizador)"
eq "participante da seed entra" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b $TMP/p.txt $WEB/meus-ingressos)"

echo "== Passo 2: E1 em rascunho fica fora da vitrine e da API"
N1="Evento E1 $(date +%s)"
E1=$(rascunho "$TMP/a.txt" "$N1" 2 "100,00"); has "E1 criado" "evt_" "$E1"
hasnt "vitrine deslogada não mostra E1" "$N1" "$(curl -s $WEB/)"
eq "listagem da API não mostra E1" ausente "$(vagas_api $E1)"

echo "== Passo 3: data de ontem é rejeitada"
ANTES=$(sql "SELECT count(*) FROM events")
R=$(curl -s -o "$TMP/ontem.html" -w "%{http_code}" -b "$TMP/a.txt" --data-urlencode "name=Ontem" --data-urlencode "startsAt=$(data -1)" --data-urlencode "venue=Bar" --data-urlencode "capacity=2" --data-urlencode "price=100,00" "$WEB/organizador/eventos")
eq "criação com data de ontem responde 422" 422 "$R"
eq "nenhum evento criado" "$ANTES" "$(sql "SELECT count(*) FROM events")"

echo "== Passo 4: publicar E1"
publicar "$TMP/a.txt" $E1
has "vitrine mostra E1" "$N1" "$(curl -s $WEB/)"
eq "API: availableSeats 2 e priceCents 10000" "2|10000" "$(vagas_api $E1)"

echo "== Passo 5: conta nova de participante compra E1 com 0001"
participante "$TMP/n.txt" >/dev/null
T0=$(now); R=$(comprar "$TMP/n.txt" $E1 4000000000000001); has "compra pela vitrine redireciona para Meus ingressos" "303 $WEB/meus-ingressos" "$R"
MI=$(curl -s -b "$TMP/n.txt" $WEB/meus-ingressos); has "Meus ingressos mostra o evento" "$N1" "$MI"; has "ingresso aparece pendente" "pendente" "$MI"
C1=$(codigo $E1 1); has "Meus ingressos mostra o código" "$C1" "$MI"
S=""; while :; do MI=$(curl -s -b "$TMP/n.txt" $WEB/meus-ingressos); printf '%s' "$MI" | grep -q confirmado && { S=ok; break; }; [ "$(node -e "console.log(Date.now()-$T0>5000?1:0)")" = 1 ] && break; sleep 0.25; done
eq "confirmado em até 5 segundos (levou $(seg $T0) s)" ok "$S"

echo "== Passo 6: compra pela API com 0004"
T6_0=$(now); R=$(api -X POST "$API/api/partner/events/$E1/purchases" -H "Content-Type: application/json" -d '{"buyerEmail":"t2@example.com","cardNumber":"4000000000000004"}')
eq "status 202" 202 "$(printf '%s' "$R" | tail -1)"; B=$(printf '%s' "$R" | head -1)
eq "status pending" pending "$(printf '%s' "$B" | campo status)"; T2=$(printf '%s' "$B" | campo ticketId); C2=$(printf '%s' "$B" | campo code)
eq "E1 com availableSeats 0" "0|10000" "$(vagas_api $E1)"

echo "== Passo 7: sem vaga, antes de 30 s do passo 6"
R=$(api -X POST "$API/api/partner/events/$E1/purchases" -H "Content-Type: application/json" -d '{"buyerEmail":"x@example.com","cardNumber":"4000000000000001"}')
eq "API responde 409" 409 "$(printf '%s' "$R" | tail -1)"; eq "corpo sold_out" '{"error":"sold_out"}' "$(printf '%s' "$R" | head -1)"
has "vitrine exibe Ingressos esgotados ao participante do passo 5" "Ingressos esgotados" "$(curl -s -b "$TMP/n.txt" $WEB/eventos/$E1)"
echo "        (verificado $(seg $T6_0) s depois do passo 6)"

echo "== Passo 8: 45 s depois do passo 6"
ate $T6_0 45
eq "T2 declined" declined "$(status_api $T2)"; eq "E1 volta a availableSeats 1" "1|10000" "$(vagas_api $E1)"
T0=$(now); T3=$(comprar_api $E1 4000000000000001 | campo ticketId)
eq "T3 confirmed em até 5 s" confirmed "$(espera_status $T3 confirmed 5)"; echo "        (levou $(seg $T0) s)"

echo "== Passo 9: lotação, preço e painel"
eq "reduzir a lotação para 1 é rejeitado" 422 "$(editar "$TMP/a.txt" $E1 "$N1" 1 "100,00")"
eq "preço 150,00 e lotação 3 são aceitos" 303 "$(editar "$TMP/a.txt" $E1 "$N1" 3 "150,00")"
T4=$(comprar_api $E1 4000000000000001 | campo ticketId); eq "T4 confirmed" confirmed "$(espera_status $T4 confirmed 6)"
eq "painel de E1" "Confirmados=3 Pendentes=0 Check-ins=0 Vagas disponíveis=0 Receita=R\$ 350,00 Estornados=0" "$(pn "$TMP/a.txt" $E1)"

echo "== Passo 10: check-in de E1"
eq "C1" "Entrada liberada" "$(checkin "$TMP/a.txt" $E1 $C1)"
eq "C1 de novo" "Ingresso já utilizado" "$(checkin "$TMP/a.txt" $E1 $C1)"
eq "C2" "Ingresso não confirmado" "$(checkin "$TMP/a.txt" $E1 $C2)"
eq "ZZZZZZZZ" "Ingresso inválido para este evento" "$(checkin "$TMP/a.txt" $E1 ZZZZZZZZ)"
has "painel mostra Check-ins 1" "Check-ins=1" "$(pn "$TMP/a.txt" $E1)"
URL1="$WEB/organizador/eventos/$E1"

echo "== Passo 11: organizador B, participante e visitante"
hasnt "lista de B não mostra E1" "$N1" "$(curl -s -b "$TMP/b.txt" $WEB/organizador)"
PB=$(curl -s -b "$TMP/b.txt" "$URL1"); hasnt "B: endereço de E1 sem o nome" "$N1" "$PB"; hasnt "B: sem painel" "data-metric" "$PB"; hasnt "B: sem código de ingresso" "$C1" "$PB"
N2="Evento E2 $(date +%s)"; E2x=$(evento "$TMP/b.txt" "$N2" 1 "20,00")
E2=$(lista | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const e=JSON.parse(s).find(x=>x.name==='$N2');console.log(e?e.id:'')})"); eq "id de E2 vem da listagem da API" "$E2x" "$E2"
C3=$(comprar_api $E2 4000000000000001 | campo code); eq "compra de E2 pela API devolve um código de 8 caracteres" 8 "${#C3}"
PP=$(curl -s -b "$TMP/p.txt" "$URL1"); hasnt "participante da seed: sem o nome de E1" "$N1" "$PP"; hasnt "participante: sem painel" "data-metric" "$PP"
PV=$(curl -s "$URL1"); hasnt "deslogado: sem o nome de E1" "$N1" "$PV"; hasnt "deslogado: sem painel" "data-metric" "$PV"
eq "A: C3 no check-in de E1" "Ingresso inválido para este evento" "$(checkin "$TMP/a.txt" $E1 $C3)"

echo "== Passo 12: E3, compras e cancelamento antes de 30 s"
N3="Evento E3 $(date +%s)"; E3=$(evento "$TMP/a.txt" "$N3" 5 "50,00")
T5_0=$(now); T5=$(comprar_api $E3 4000000000000003 | campo ticketId)
B=$(comprar_api $E3 4000000000000001); T6=$(printf '%s' "$B" | campo ticketId); C6=$(printf '%s' "$B" | campo code)
eq "T6 confirmed" confirmed "$(espera_status $T6 confirmed 6)"
R=$(cancelar "$TMP/a.txt" $E3); TC=$(now); has "cancelamento aceito" "cancelamento=cancelado" "$R"; echo "        (cancelado $(seg $T5_0) s depois da compra de T5)"

echo "== Passo 13: efeitos do cancelamento"
hasnt "E3 fora da vitrine" "$N3" "$(curl -s $WEB/)"; eq "E3 fora da listagem da API" ausente "$(vagas_api $E3)"
R=$(api -X POST "$API/api/partner/events/$E3/purchases" -H "Content-Type: application/json" -d '{"buyerEmail":"x@example.com","cardNumber":"4000000000000001"}')
eq "compra de E3 responde 404" 404 "$(printf '%s' "$R" | tail -1)"; eq "corpo event_not_available" '{"error":"event_not_available"}' "$(printf '%s' "$R" | head -1)"
eq "T6 refunded" refunded "$(status_api $T6)"; eq "T5 cancelled" cancelled "$(status_api $T5)"; echo "        (verificado $(seg $TC) s depois do cancelamento)"
G3=$(gestao "$TMP/a.txt" $E3); hasnt "página de gestão de E3 sem botão Salvar" ">Salvar<" "$G3"
eq "edição de E3 por requisição direta é rejeitada" 409 "$(editar "$TMP/a.txt" $E3 "$N3" 9 "1,00")"

echo "== Passo 14: 45 s depois da compra de T5"
ate $T5_0 45
eq "T5 continua cancelled" cancelled "$(status_api $T5)"
eq "check-in de C6 em E3" "Evento cancelado" "$(checkin "$TMP/a.txt" $E3 $C6)"
eq "painel de E3" "Confirmados=0 Pendentes=0 Check-ins=0 Vagas disponíveis=0 Receita=R\$ 0,00 Estornados=1" "$(pn "$TMP/a.txt" $E3)"

echo "== Passo 15: 30 compras simultâneas, lotação 5, duas rodadas"
for n in E4 E5; do
  EV=$(evento "$TMP/a.txt" "Evento $n $(date +%s)" 5 "10,00")
  OUT=$(seq 30 | xargs -P 30 -I{} curl -s -o /dev/null -w "%{http_code}\n" -X POST "$API/api/partner/events/$EV/purchases" -H "X-Api-Key: $KEY" -H "Content-Type: application/json" -d '{"buyerEmail":"carga{}@example.com","cardNumber":"4000000000000001"}' | sort | uniq -c | awk '{print $1"x"$2}' | tr '\n' ' ' | sed 's/ $//')
  eq "$n: exatamente 5 respostas 202 e 25 respostas 409" "5x202 25x409" "$OUT"
  sleep 10; P=$(pn "$TMP/a.txt" $EV); has "$n: painel com Confirmados 5 em até 10 s" "Confirmados=5" "$P"; has "$n: Vagas disponíveis 0" "Vagas disponíveis=0" "$P"
done

echo "== Passo 16: erros da API"
U='{"error":"unauthorized"}'
for h in "" "X-Api-Key: chave-errada"; do
  nome=${h:-sem cabeçalho}
  eq "listagem ($nome)" "$U 401" "$(curl -s -w ' %{http_code}' ${h:+-H "$h"} "$API/api/partner/events")"
  eq "compra ($nome)" "$U 401" "$(curl -s -w ' %{http_code}' ${h:+-H "$h"} -X POST -H 'Content-Type: application/json' -d '{"buyerEmail":"a@example.com","cardNumber":"4000000000000001"}' "$API/api/partner/events/$E1/purchases")"
  eq "consulta de ingresso ($nome)" "$U 401" "$(curl -s -w ' %{http_code}' ${h:+-H "$h"} "$API/api/partner/tickets/$T2")"
done
eq "cardNumber 123 responde 422 invalid_request" '{"error":"invalid_request"} 422' "$(curl -s -w ' %{http_code}' -H "X-Api-Key: $KEY" -X POST -H 'Content-Type: application/json' -d '{"buyerEmail":"a@example.com","cardNumber":"123"}' "$API/api/partner/events/$E1/purchases")"
eq "ticketId inexistente responde 404 ticket_not_found" '{"error":"ticket_not_found"} 404' "$(curl -s -w ' %{http_code}' -H "X-Api-Key: $KEY" "$API/api/partner/tickets/tkt_naoexiste")"

echo "== Passo 17: gates, derrubar e subir de novo"
npm run gates >"$TMP/gates.log" 2>&1; eq "npm run gates passa" 0 $?; echo "        $(sed 's/\x1b\[[0-9;]*m//g' "$TMP/gates.log" | grep -E '^ +Tests ' | sed 's/^ *//')"
npm run down >"$TMP/down.log" 2>&1; eq "npm run down termina com sucesso" 0 $?
eq "porta do produto não responde" 000 "$(curl -s -m 3 -o /dev/null -w '%{http_code}' $WEB/)"
eq "nenhum container do projeto rodando" 0 "$(docker compose ps -q | wc -l | tr -d ' ')"
npm run up >"$TMP/up2.log" 2>&1; eq "subir de novo termina com sucesso" 0 $?
entrar_seed
eq "credencial do organizador A continua valendo" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b $TMP/a.txt $WEB/organizador)"
eq "credencial do organizador B continua valendo" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b $TMP/b.txt $WEB/organizador)"
eq "credencial do participante continua valendo" 200 "$(curl -s -o /dev/null -w '%{http_code}' -b $TMP/p.txt $WEB/meus-ingressos)"
eq "chave de parceiro continua valendo" 200 "$(curl -s -o /dev/null -w '%{http_code}' -H "X-Api-Key: $KEY" $API/api/partner/events)"
npm run down >/dev/null 2>&1
echo; echo "RESULTADO: $PASS verificações ok, $FAIL falha(s)"
[ "$FAIL" -eq 0 ]
