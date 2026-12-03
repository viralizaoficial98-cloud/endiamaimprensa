#!/usr/bin/env bash
# Garante que nenhuma RewriteRule do modelo de .htaccess usa a flag [P]/proxy,
# que o Apache do cPanel (EA4) recusa em .htaccess. Testa também o próprio
# detector com um exemplo que tem de falhar.
set -euo pipefail
cd "$(dirname "$0")/../../.."
has_proxy_flag() {
  awk '$1 == "RewriteRule" { f = $NF; gsub(/[\[\]]/, "", f); n = split(f, a, ","); for (i = 1; i <= n; i++) if (a[i] == "P" || tolower(a[i]) == "proxy") bad = 1 } END { exit bad ? 0 : 1 }' "$1"
}
template=deploy/cpanel/public_html/htaccess.template
if has_proxy_flag "$template"; then echo "ERRO: $template contém uma RewriteRule com [P]." >&2; exit 1; fi
sample="$(mktemp)"; trap 'rm -f "$sample"' EXIT
printf 'RewriteRule ^(.*)$ http://127.0.0.1:5180/$1 [L,P]\n' > "$sample"
has_proxy_flag "$sample" || { echo "ERRO: o detector de [P] não reconheceu uma regra proxy." >&2; exit 1; }
grep -q 'endiama-gateway.php' "$template" || { echo "ERRO: o modelo não encaminha para o gateway." >&2; exit 1; }
echo "OK: modelo de .htaccess sem flags [P]; detector verificado."
