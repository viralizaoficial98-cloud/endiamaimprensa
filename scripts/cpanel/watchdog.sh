#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────
# Watchdog do Cron (sem root): mantém em execução o frontend e o backend da
# versão publicada em ~/endiamaimprensa-deploy/current.
#
# Instalado pelo deploy (crontab do utilizador, de 5 em 5 minutos):
#   */5 * * * * /bin/bash "$HOME/endiamaimprensa-deploy/current/scripts/cpanel/watchdog.sh" >> ".../logs/watchdog.log" 2>&1
#
# - Não faz nada enquanto uma publicação está a decorrer (ficheiro
#   run/deploy-in-progress), excepto se esse ficheiro tiver mais de 2 horas.
# - Arranca um serviço quando a porta não tem ninguém a escutar.
# - Reinicia um serviço que escuta mas não responde em 3 verificações seguidas.
# - Nunca toca em processos que não sejam desta aplicação.
# ─────────────────────────────────────────────────────────────────────────
set -Euo pipefail

COMMON_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/lib" && pwd)"
# shellcheck source=lib/common.sh
source "$COMMON_DIR/common.sh"

[[ -f "$DEPLOY_ROOT/deploy.env" ]] || exit 0
load_config ""
[[ -L "$CURRENT_LINK" ]] || exit 0
RELEASE="$(readlink -f "$CURRENT_LINK")"

if [[ -f "$MAINTENANCE_FLAG" ]]; then
  started="$(cat "$MAINTENANCE_FLAG" 2>/dev/null || echo 0)"
  if (( $(date +%s) - ${started:-0} < 7200 )); then exit 0; fi
  warn "Indicador de publicação com mais de 2 horas — ignorado."
fi

# Uma só execução de cada vez.
exec 8>"$RUN_DIR/watchdog.lock"
if command -v flock >/dev/null 2>&1; then flock -n 8 || exit 0; fi

check() {
  # check NAME PORT HEALTH_URL
  local name="$1" port="$2" url="$3" failfile="$RUN_DIR/$1-watchdog.failures" code count
  if [[ -z "$(port_pids "$port")" ]]; then
    info "$name: nenhum processo na porta $port — a arrancar $(basename "$RELEASE")."
    rm -f "$failfile"
    start_service "$name" "$RELEASE" live
    return
  fi
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$url" 2>/dev/null || true)"
  if [[ "$code" == "000" || -z "$code" ]]; then
    count=$(( $(cat "$failfile" 2>/dev/null || echo 0) + 1 ))
    echo "$count" > "$failfile"
    warn "$name: sem resposta em $url ($count/3)."
    if (( count >= 3 )); then
      info "$name: a reiniciar."
      stop_port "$port"
      rm -f "$failfile"
      start_service "$name" "$RELEASE" live
    fi
  else
    rm -f "$failfile"
  fi
}

# Backend primeiro: o frontend depende dele para renderizar as páginas.
# /api/health devolve 503 quando a base de dados está em baixo — isso não é
# resolvido reiniciando o Node, por isso só "sem resposta" (000) conta.
check backend "$BACKEND_PORT" "http://127.0.0.1:$BACKEND_PORT/api/health"
check frontend "$FRONTEND_PORT" "http://127.0.0.1:$FRONTEND_PORT/robots.txt"
