# shellcheck shell=bash
# Funções partilhadas por deploy-cpanel.sh e watchdog.sh.
# Só usa operações permitidas a um utilizador cPanel sem root: ficheiros da
# própria conta, processos do próprio utilizador, crontab do utilizador.

DEPLOY_ROOT="${DEPLOY_ROOT:-$HOME/endiamaimprensa-deploy}"
RELEASES_DIR="$DEPLOY_ROOT/releases"
CURRENT_LINK="$DEPLOY_ROOT/current"
RUN_DIR="$DEPLOY_ROOT/run"
LOG_DIR="$DEPLOY_ROOT/logs"
BACKUP_ROOT="$DEPLOY_ROOT/backups"
MAINTENANCE_FLAG="$RUN_DIR/deploy-in-progress"

ts() { date '+%Y-%m-%d %H:%M:%S'; }
info() { printf '[%s] %s\n' "$(ts)" "$*"; }
ok() { printf '[%s] OK   %s\n' "$(ts)" "$*"; }
warn() { printf '[%s] AVISO %s\n' "$(ts)" "$*" >&2; }
fail() { printf '[%s] ERRO %s\n' "$(ts)" "$*" >&2; }
die() { fail "$*"; exit 1; }

ensure_dirs() {
  mkdir -p "$RELEASES_DIR" "$RUN_DIR" "$LOG_DIR" "$BACKUP_ROOT"
  chmod 700 "$DEPLOY_ROOT" "$BACKUP_ROOT" 2>/dev/null || true
}

# deploy.env: configuração sem segredos, criada a partir do exemplo do repo.
load_config() {
  local example="$1"
  if [[ ! -f "$DEPLOY_ROOT/deploy.env" ]]; then
    [[ -n "$example" && -f "$example" ]] || die "Falta $DEPLOY_ROOT/deploy.env e o modelo $example."
    mkdir -p "$DEPLOY_ROOT"
    cp "$example" "$DEPLOY_ROOT/deploy.env"
    info "Criado $DEPLOY_ROOT/deploy.env a partir do modelo (rever os valores se necessário)."
  fi
  # shellcheck disable=SC1091
  source "$DEPLOY_ROOT/deploy.env"
  : "${APP_HOME:?APP_HOME em falta no deploy.env}"
  : "${PUBLIC_HTML:?PUBLIC_HTML em falta no deploy.env}"
  : "${CANONICAL_HOST:?}" "${ALT_HOST:?}"
  FRONTEND_PORT="${FRONTEND_PORT:-5180}"
  BACKEND_PORT="${BACKEND_PORT:-4000}"
  BIND_HOST="${BIND_HOST:-127.0.0.1}"
  VERIFY_FRONTEND_PORT="${VERIFY_FRONTEND_PORT:-5181}"
  VERIFY_BACKEND_PORT="${VERIFY_BACKEND_PORT:-4001}"
  KEEP_RELEASES="${KEEP_RELEASES:-3}"
  MIN_FREE_MB="${MIN_FREE_MB:-3072}"
  ROBOTS_HEADER="${ROBOTS_HEADER-noindex, nofollow}"
  SERVER_PUBLIC_IP="${SERVER_PUBLIC_IP:-}"
}

# Lê KEY de um ficheiro .env SEM o executar (última atribuição; aspas removidas).
env_get() {
  local file="$1" key="$2" line value
  [[ -f "$file" ]] || return 0
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" | tail -n 1 || true)"
  [[ -n "$line" ]] || return 0
  value="${line#*=}"
  value="${value%$'\r'}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
  printf '%s' "$value"
}

node_bin() {
  if [[ -f "$RUN_DIR/node-path" ]]; then cat "$RUN_DIR/node-path"; else command -v node; fi
}

proc_helper() {
  # Usa o helper da versão em execução deste script (mesmo directório).
  "$(node_bin)" "$COMMON_DIR/proc.js" "$@"
}

http_code() {
  # http_code URL [extra curl args...] -> código HTTP ou 000
  local url="$1"; shift
  curl -sS -o /dev/null -w '%{http_code}' --max-time 20 "$@" "$url" 2>/dev/null || true
}

wait_http() {
  # wait_http URL TIMEOUT_SECONDS [EXPECTED_CODE]
  local url="$1" timeout="$2" expected="${3:-200}" waited=0 code
  while (( waited < timeout )); do
    code="$(http_code "$url")"
    [[ "$code" == "$expected" ]] && return 0
    sleep 2; waited=$((waited + 2))
  done
  fail "$url não respondeu $expected em ${timeout}s (último código: ${code:-000})."
  return 1
}

wait_answer() {
  # wait_answer URL TIMEOUT_SECONDS -> 0 quando o serviço responde com qualquer código HTTP
  local url="$1" timeout="$2" waited=0
  while (( waited < timeout )); do
    [[ "$(http_code "$url")" != "000" ]] && return 0
    sleep 2; waited=$((waited + 2))
  done
  return 1
}

# PIDs deste utilizador a escutar na porta. Termina com erro se a porta
# estiver ocupada por um processo de OUTRO utilizador.
port_pids() {
  local port="$1" out rc=0
  out="$(proc_helper listeners "$port")" || rc=$?
  if (( rc == 2 )); then
    die "A porta $port está ocupada por um processo de outro utilizador do servidor — escolha outra porta no deploy.env."
  fi
  printf '%s' "$out"
}

# Pára o(s) processo(s) que escutam na porta, apenas se pertencerem a esta
# aplicação (correm a partir de APP_HOME ou de DEPLOY_ROOT). Nunca usa pkill.
stop_port() {
  local port="$1" pid pids waited
  pids="$(port_pids "$port")"
  for pid in $pids; do
    if ! proc_helper belongs "$pid" "$APP_HOME" "$DEPLOY_ROOT"; then
      die "A porta $port é usada pelo processo $pid, que não pertence a esta aplicação ($(proc_helper info "$pid")). Não foi parado."
    fi
    info "A parar o processo $pid (porta $port)."
    kill -TERM "$pid" 2>/dev/null || true
  done
  for pid in $pids; do
    waited=0
    while proc_helper alive "$pid" && (( waited < 20 )); do sleep 1; waited=$((waited + 1)); done
    if proc_helper alive "$pid"; then
      warn "O processo $pid não terminou em 20s — a forçar (SIGKILL)."
      kill -KILL "$pid" 2>/dev/null || true
      sleep 1
    fi
  done
  # Confirma que a porta ficou livre.
  waited=0
  while [[ -n "$(port_pids "$port")" ]] && (( waited < 10 )); do sleep 1; waited=$((waited + 1)); done
  [[ -z "$(port_pids "$port")" ]] || die "A porta $port continua ocupada depois de parar a aplicação."
}

# start_service frontend|backend RELEASE_DIR live|verify
start_service() {
  local name="$1" release="$2" mode="$3" port bport pidfile log node internal
  node="$(node_bin)"
  if [[ "$mode" == "verify" ]]; then
    port=$([[ "$name" == frontend ]] && echo "$VERIFY_FRONTEND_PORT" || echo "$VERIFY_BACKEND_PORT")
    bport="$VERIFY_BACKEND_PORT"
    log="$LOG_DIR/$name-verify.log"
  else
    port=$([[ "$name" == frontend ]] && echo "$FRONTEND_PORT" || echo "$BACKEND_PORT")
    bport="$BACKEND_PORT"
    log="$LOG_DIR/$name.log"
  fi
  pidfile="$RUN_DIR/$name-$mode.pid"
  [[ -z "$(port_pids "$port")" ]] || die "A porta $port já está em uso — não é possível arrancar $name ($mode)."

  if [[ "$name" == backend ]]; then
    ( cd "$release/backend" &&
      env PORT="$port" HOST="$BIND_HOST" NODE_ENV=production \
        DISABLE_SCHEDULED_JOBS="$([[ "$mode" == verify ]] && echo 1 || echo 0)" \
        "$node" "$COMMON_DIR/proc.js" start "$pidfile" "$log" "$release/backend" -- "$node" dist/server.js >/dev/null )
  else
    internal="http://127.0.0.1:$bport/api"
    if [[ "$mode" == live ]]; then
      internal="$(env_get "$APP_HOME/.env" INTERNAL_API_URL)"
      internal="${internal:-http://127.0.0.1:$bport/api}"
    fi
    ( cd "$release/.next/standalone" &&
      env PORT="$port" HOSTNAME="$BIND_HOST" NODE_ENV=production INTERNAL_API_URL="$internal" \
        "$node" "$COMMON_DIR/proc.js" start "$pidfile" "$log" "$release/.next/standalone" -- \
        "$node" --env-file="$APP_HOME/.env" server.js >/dev/null )
  fi
  info "$name ($mode) arrancado na porta $port (pid $(cat "$pidfile"), log: $log)."
}

stop_pidfile() {
  local pidfile="$1" pid waited=0
  [[ -f "$pidfile" ]] || return 0
  pid="$(cat "$pidfile")"
  if [[ -n "$pid" ]] && proc_helper alive "$pid" && proc_helper belongs "$pid" "$DEPLOY_ROOT"; then
    kill -TERM "$pid" 2>/dev/null || true
    while proc_helper alive "$pid" && (( waited < 20 )); do sleep 1; waited=$((waited + 1)); done
    proc_helper alive "$pid" && kill -KILL "$pid" 2>/dev/null || true
  fi
  rm -f "$pidfile"
}
