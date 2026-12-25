# Funções de apoio para exercitar os contratos das features.
#
#   source scripts/contract-helpers.sh
#
# Rode a partir da raiz do repositório (ou da worktree) que está de pé, para o
# `docker compose` achar os containers certos. Variáveis aceitas:
#
#   WEB   endereço do produto (padrão http://localhost:3210)
#   TMP   pasta para cookies e respostas (padrão: uma pasta temporária nova)

WEB="${WEB:-http://localhost:3210}"
API="${API:-$WEB}"
KEY="${KEY:-pk_catraca_demo_2026}"
TMP="${TMP:-$(mktemp -d)}"
mkdir -p "$TMP"

# Consulta ao banco do produto. Uso: sql "SELECT ..."
sql() { docker compose exec -T db psql -U catraca -d catraca -At -c "$1"; }

# Login que guarda o cookie. Uso: entrar <e-mail> <senha> <arquivo de cookie>
entrar() {
  curl -s -o /dev/null -c "$3" --data-urlencode "email=$1" \
    --data-urlencode "password=$2" "$WEB/entrar"
}

# Login das três contas da seed, em $TMP/a.txt, $TMP/b.txt e $TMP/p.txt.
entrar_seed() {
  entrar org-a@catraca.test catraca-org-a "$TMP/a.txt"
  entrar org-b@catraca.test catraca-org-b "$TMP/b.txt"
  entrar participante@catraca.test catraca-participante "$TMP/p.txt"
}

# Cria um participante novo, guarda o cookie e imprime o e-mail.
# Uso: participante <arquivo de cookie>
participante() {
  local email="p$(date +%s)$RANDOM@example.com"
  curl -s -o /dev/null -c "$1" --data-urlencode "name=Participante Teste" \
    --data-urlencode "email=$email" --data-urlencode "password=senha-de-teste" \
    "$WEB/cadastro"
  echo "$email"
}

# Data no formato do formulário, deslocada em dias, às 21:00. Uso: data 30
data() {
  node -e "console.log(new Date(Date.now()+$1*864e5).toISOString().slice(0,10)+'T21:00')"
}

# Cria um evento em rascunho e imprime o id.
# Uso: rascunho <cookie do organizador> <nome> <lotação> <preço>
rascunho() {
  curl -s -o /dev/null -w "%{redirect_url}" -b "$1" \
    --data-urlencode "name=$2" --data-urlencode "startsAt=$(data 30)" \
    --data-urlencode "venue=Bar do Porão" --data-urlencode "capacity=$3" \
    --data-urlencode "price=$4" "$WEB/organizador/eventos" | sed 's|.*/||'
}

# Publica um evento. Uso: publicar <cookie do organizador> <id>
publicar() {
  curl -s -o /dev/null -b "$1" -X POST "$WEB/organizador/eventos/$2/publicar"
}

# Cria e publica um evento e imprime o id.
# Uso: evento <cookie do organizador> <nome> <lotação> <preço>
evento() {
  local id
  id=$(rascunho "$1" "$2" "$3" "$4")
  publicar "$1" "$id"
  echo "$id"
}

# Edita um evento, mantendo data e local. Imprime o status HTTP.
# Uso: editar <cookie do organizador> <id> <nome> <lotação> <preço>
editar() {
  curl -s -o "$TMP/editar.html" -w "%{http_code}\n" -b "$1" \
    --data-urlencode "name=$3" --data-urlencode "startsAt=$(data 30)" \
    --data-urlencode "venue=Bar do Porão" --data-urlencode "capacity=$4" \
    --data-urlencode "price=$5" "$WEB/organizador/eventos/$2"
}

# Compra pela vitrine. Imprime status HTTP, destino e tempo da resposta.
# Uso: comprar <cookie do participante> <id do evento> <cartão>
comprar() {
  curl -s -o /dev/null -w "%{http_code} %{redirect_url} %{time_total}s\n" -b "$1" \
    --data-urlencode "cardNumber=$3" "$WEB/eventos/$2/comprar"
}

# Ingressos de um evento, do mais antigo para o mais novo: código|status.
# Uso: ingressos <id do evento>
ingressos() {
  sql "SELECT code || '|' || status FROM tickets WHERE event_id = '$1' ORDER BY created_at, id"
}

# Código do enésimo ingresso de um evento (1 é o mais antigo).
# Uso: codigo <id do evento> <n>
codigo() {
  sql "SELECT code FROM tickets WHERE event_id = '$1' ORDER BY created_at, id OFFSET $(($2 - 1)) LIMIT 1"
}

# Página de gestão de um evento. Uso: gestao <cookie do organizador> <id>
gestao() { curl -s -b "$1" "$WEB/organizador/eventos/$2"; }

# Cancela um evento, confirmando a ação. Imprime status HTTP e destino.
# Uso: cancelar <cookie do organizador> <id>
cancelar() {
  curl -s -o /dev/null -w "%{http_code} %{redirect_url}\n" -b "$1" \
    --data-urlencode "confirm=sim" "$WEB/organizador/eventos/$2/cancelar"
}

# Envia um código ao check-in e imprime a mensagem exibida na página de gestão.
# Uso: checkin <cookie do organizador> <id do evento> <código>
checkin() {
  curl -s -L -b "$1" --data-urlencode "code=$3" \
    "$WEB/organizador/eventos/$2/check-in" |
    grep -o '<p role="status">[^<]*</p>' | sed 's/<[^>]*>//g'
}

# Imprime os seis números do painel de um evento, um por linha, rótulo=valor.
# Uso: painel <cookie do organizador> <id do evento>
painel() {
  gestao "$1" "$2" |
    grep -o '<dt>[^<]*</dt><dd data-metric="[^"]*">[^<]*</dd>' |
    sed -E 's|<dt>([^<]*)</dt><dd data-metric="[^"]*">([^<]*)</dd>|\1=\2|'
}

# Requisição à API de parceiros com a chave; imprime o corpo e, na última
# linha, o status HTTP. Uso: api [opções do curl] <url>
api() { curl -s -w "\n%{http_code}\n" -H "X-Api-Key: $KEY" "$@"; }

# Compra pela API de parceiros; imprime o corpo JSON da resposta.
# Uso: comprar_api <id do evento> <cartão>
comprar_api() {
  curl -s -X POST "$API/api/partner/events/$1/purchases" \
    -H "X-Api-Key: $KEY" -H "Content-Type: application/json" \
    -d "{\"buyerEmail\":\"parceiro@example.com\",\"cardNumber\":\"$2\"}"
}

# Extrai um campo de um JSON lido da entrada. Uso: comprar_api ... | campo code
campo() {
  node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s)['$1']))"
}

# Status de um ingresso pela API de parceiros. Uso: status_api <ticketId>
status_api() {
  curl -s -H "X-Api-Key: $KEY" "$API/api/partner/tickets/$1" | campo status
}
