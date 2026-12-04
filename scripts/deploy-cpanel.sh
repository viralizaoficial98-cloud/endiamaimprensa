#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────
# ENDIAMA Sala de Imprensa — publicação no cPanel SEM root.
#
# Uso (Terminal do cPanel):
#   cd ~/endiamaimprensa
#   git pull --ff-only origin main
#   bash scripts/deploy-cpanel.sh              # publica o commit actual (HEAD)
#
# Outras acções:
#   bash scripts/deploy-cpanel.sh --check            só verificações prévias (nada muda)
#   bash scripts/deploy-cpanel.sh --status           estado da versão publicada
#   bash scripts/deploy-cpanel.sh --rollback         volta à versão publicada anterior
#   bash scripts/deploy-cpanel.sh --adopt-cron       (1.ª vez) desactiva, com cópia de
#                                                    segurança, o watchdog antigo do Cron
#                                                    e instala o watchdog deste deploy
#   bash scripts/deploy-cpanel.sh --apply-migrations aplica migrations Prisma pendentes
#                                                    (com cópia da base de dados antes)
#
# O que NUNCA faz: sudo, systemctl, reiniciar o Apache, editar VirtualHosts,
# regras [P]/proxy no .htaccess, pkill, prisma migrate reset, seed, apagar
# uploads ou dados. Só pára processos que escutam nas portas desta aplicação
# E correm a partir das pastas desta aplicação.
# ─────────────────────────────────────────────────────────────────────────
set -Eeuo pipefail
umask 022

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMMON_DIR="$SCRIPT_DIR/cpanel/lib"
# shellcheck source=cpanel/lib/common.sh
source "$COMMON_DIR/common.sh"

ACTION="deploy"
ADOPT_CRON=0
APPLY_MIGRATIONS=0
for arg in "$@"; do
  case "$arg" in
    --check) ACTION="check" ;;
    --status) ACTION="status" ;;
    --rollback) ACTION="rollback" ;;
    --adopt-cron) ADOPT_CRON=1 ;;
    --apply-migrations) APPLY_MIGRATIONS=1 ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    *) die "Opção desconhecida: $arg (ver --help)" ;;
  esac
done

STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$BACKUP_ROOT/$STAMP"
NEW_RELEASE=""
SWITCHED=0
PREVIOUS_RELEASE=""
GATEWAY_CHANGED=0
LEGACY_SNAPSHOTS=()

# ── Pré-requisitos ─────────────────────────────────────────────────────────
preflight() {
  info "== Verificações prévias =="
  [[ "$(id -u)" -ne 0 || "${ENDIAMA_ALLOW_ROOT:-0}" == 1 ]] || die "Não correr como root: este deploy foi feito para o utilizador cPanel."
  info "Utilizador: $(id -un) | HOME: $HOME | Servidor: $(hostname 2>/dev/null || echo '?')"

  [[ -d "$APP_HOME/.git" ]] || die "APP_HOME ($APP_HOME) não é um checkout Git."
  [[ "$(cd "$APP_HOME" && pwd -P)" == "$(cd "$REPO_DIR" && pwd -P)" ]] ||
    warn "Este script está em $REPO_DIR mas APP_HOME é $APP_HOME — vai ser publicado o HEAD de APP_HOME."
  [[ -w "$APP_HOME" && -w "$PUBLIC_HTML" ]] || die "Sem permissão de escrita em $APP_HOME ou $PUBLIC_HTML."
  case "$(cd "$DEPLOY_ROOT" 2>/dev/null && pwd -P || echo "$DEPLOY_ROOT")/" in
    "$(cd "$PUBLIC_HTML" && pwd -P)/"*) die "DEPLOY_ROOT não pode ficar dentro do public_html." ;;
  esac

  local cmd
  for cmd in git node npm curl tar crontab php; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      [[ "$cmd" == crontab || "$cmd" == php ]] && { warn "Comando '$cmd' não encontrado."; continue; }
      die "Comando obrigatório não encontrado: $cmd"
    fi
  done

  local node_version npm_version
  node_version="$(node -p 'process.versions.node')"
  npm_version="$(npm -v)"
  node -e '
    const [maj, min] = process.versions.node.split(".").map(Number);
    process.exit(maj === 20 ? (min >= 11 ? 0 : 1) : (maj === 21 || maj === 22) ? 0 : 1);
  ' || die "Node.js $node_version não suportado (necessário 20.11+ ou 22.x). No Terminal: source do nodevenv ou PATH para o Node 20."
  info "Node.js $node_version, npm $npm_version ($(command -v node))"

  if command -v php >/dev/null 2>&1; then
    php -m 2>/dev/null | grep -qi '^curl$' && ok "PHP (linha de comandos) com a extensão curl." ||
      warn "A extensão PHP curl não aparece no PHP da linha de comandos — confirme em 'Select PHP Version'/'MultiPHP' que está activa para o domínio."
  fi

  # Os binários nativos do SWC (compilador do Next.js) recusam uma cache em
  # ~/.cache com escrita para o grupo/outros — corrige-se na própria conta.
  if [[ -d "$HOME/.cache" ]] && find "$HOME/.cache" -maxdepth 0 -perm /022 | grep -q .; then
    chmod go-w "$HOME/.cache" && warn "Removida a permissão de escrita de grupo/outros em ~/.cache (exigido pelo compilador SWC)."
  fi

  local free_mb
  free_mb="$(df -Pm "$HOME" 2>/dev/null | awk 'NR==2 {print $4}')"
  if [[ -n "$free_mb" ]]; then
    (( free_mb >= MIN_FREE_MB )) || die "Espaço livre insuficiente: ${free_mb} MB (mínimo ${MIN_FREE_MB} MB). Apague versões antigas em $RELEASES_DIR ou ajuste MIN_FREE_MB."
    info "Espaço livre: ${free_mb} MB"
  else
    warn "Não foi possível medir o espaço livre."
  fi
  if command -v quota >/dev/null 2>&1; then quota -s 2>/dev/null | tail -n +1 | sed 's/^/        quota: /' || true; fi

  # Configuração de produção (lida, nunca alterada).
  [[ -f "$APP_HOME/.env" ]] || die "Falta $APP_HOME/.env (frontend)."
  [[ -f "$APP_HOME/backend/.env" ]] || die "Falta $APP_HOME/backend/.env."
  local public_api site_url backend_url
  public_api="$(env_get "$APP_HOME/.env" NEXT_PUBLIC_API_URL)"
  site_url="$(env_get "$APP_HOME/.env" NEXT_PUBLIC_SITE_URL)"
  backend_url="$(env_get "$APP_HOME/.env" NEXT_PUBLIC_BACKEND_URL)"
  [[ "$public_api" == https://* ]] || die "NEXT_PUBLIC_API_URL em .env tem de ser o endereço público https (actual: '${public_api:-vazio}'). Ex.: https://$CANONICAL_HOST/api"
  if [[ "$public_api$backend_url" =~ (localhost|127\.0\.0\.1|0\.0\.0\.0) ]]; then
    die "NEXT_PUBLIC_API_URL/NEXT_PUBLIC_BACKEND_URL não podem apontar para localhost/127.0.0.1: esses valores vão para o JavaScript dos navegadores. Use INTERNAL_API_URL para o endereço interno."
  fi
  [[ "$site_url" == "https://$CANONICAL_HOST" || -z "$site_url" ]] ||
    warn "NEXT_PUBLIC_SITE_URL='$site_url' difere do domínio canónico https://$CANONICAL_HOST."
  [[ -n "$(env_get "$APP_HOME/backend/.env" DATABASE_URL)" ]] || die "DATABASE_URL em falta em backend/.env."
  ok "Ficheiros .env presentes; endereços públicos válidos."

  # Um package-lock.json numa pasta acima do projecto fazia o Next.js usar essa
  # pasta como raiz e escrever o server.js fora de .next/standalone/. O
  # next.config.ts fixa agora a raiz; fica o aviso para limpeza.
  local dir f
  local -A seen=()
  for dir in "$(dirname "$APP_HOME")" "$(dirname "$DEPLOY_ROOT")"; do
    while [[ "$dir" != "/" && -n "$dir" && -z "${seen[$dir]:-}" ]]; do
      seen[$dir]=1
      for f in package-lock.json yarn.lock pnpm-lock.yaml; do
        if [[ -f "$dir/$f" ]]; then
          warn "Existe $dir/$f fora do projecto (não é usado por este deploy; pode ser removido depois de confirmar que não pertence a outra aplicação)."
        fi
      done
      dir="$(dirname "$dir")"
    done
  done

  [[ -d "$APP_HOME/backend/uploads" ]] || die "Falta $APP_HOME/backend/uploads (ficheiros carregados)."

  if [[ -n "$(git -C "$APP_HOME" status --porcelain --untracked-files=no)" ]]; then
    warn "Há alterações locais não commitadas em $APP_HOME — NÃO são publicadas (publica-se só o commit $(git -C "$APP_HOME" rev-parse --short HEAD))."
  fi

  check_cron
}

# ── Cron (watchdog) ────────────────────────────────────────────────────────
WATCHDOG_MARK="# endiama-deploy-watchdog"
watchdog_line() {
  printf '*/5 * * * * /bin/bash "%s/scripts/cpanel/watchdog.sh" >> "%s/watchdog.log" 2>&1 %s' "$CURRENT_LINK" "$LOG_DIR" "$WATCHDOG_MARK"
}

foreign_cron_lines() {
  # Linhas activas que gerem processos desta aplicação (arranque/vigilância de
  # node/npm) mas não são o watchdog deste deploy. Outras tarefas (ex.: cópias
  # de segurança) não são tocadas.
  crontab -l 2>/dev/null | grep -v '^[[:space:]]*#' | grep -vF "$WATCHDOG_MARK" |
    awk -v a="$APP_HOME" -v fp="$FRONTEND_PORT" -v bp="$BACKEND_PORT" '
      (index($0, a) || index($0, "endiamaimprensa") || index($0, fp) || index($0, bp)) &&
      tolower($0) ~ /node|npm|server\.js|watchdog|pm2|nohup|forever|start/
    ' || true
}

check_cron() {
  command -v crontab >/dev/null 2>&1 || { warn "crontab indisponível: configure o watchdog em cPanel → Cron Jobs (ver DEPLOY-CPANEL.md)."; return 0; }
  local foreign
  foreign="$(foreign_cron_lines)"
  if [[ -n "$foreign" ]]; then
    if (( ADOPT_CRON )); then
      info "Tarefas Cron existentes desta aplicação (serão desactivadas, com cópia de segurança):"
      printf '        %s\n' "$foreign"
    else
      fail "Existem tarefas Cron que gerem esta aplicação fora deste deploy (provavelmente o watchdog antigo):"
      printf '        %s\n' "$foreign" >&2
      die "Elas podiam voltar a arrancar a versão antiga durante a publicação. Execute uma vez: bash scripts/deploy-cpanel.sh --adopt-cron"
    fi
  fi
}

install_cron() {
  command -v crontab >/dev/null 2>&1 || return 0
  local current new
  current="$(crontab -l 2>/dev/null || true)"
  mkdir -p "$BACKUP_DIR"
  printf '%s\n' "$current" > "$BACKUP_DIR/crontab.before"
  new="$current"
  if (( ADOPT_CRON )); then
    local foreign line
    foreign="$(foreign_cron_lines)"
    local today; today="$(date +%Y-%m-%d)"
    while IFS= read -r line; do
      [[ -z "$line" ]] && continue
      new="$(printf '%s\n' "$new" | awk -v l="$line" -v d="$today" '$0 == l { print "# [desactivado pelo deploy " d "] " $0; next } { print }')"
    done <<< "$foreign"
  fi
  if ! printf '%s\n' "$new" | grep -qF "$WATCHDOG_MARK"; then
    new="$(printf '%s\n%s\n' "$new" "$(watchdog_line)" | sed '/^$/d')"
  fi
  if [[ "$new" != "$current" ]]; then
    printf '%s\n' "$new" | crontab -
    ok "Crontab actualizado (cópia anterior: $BACKUP_DIR/crontab.before)."
  fi
}

# ── Lock e modo de manutenção do watchdog ──────────────────────────────────
acquire_lock() {
  exec 9>"$RUN_DIR/deploy.lock"
  if command -v flock >/dev/null 2>&1; then
    flock -n 9 || die "Já está a decorrer outra publicação (lock $RUN_DIR/deploy.lock)."
  elif ! mkdir "$RUN_DIR/deploy.lock.d" 2>/dev/null; then
    die "Já está a decorrer outra publicação ($RUN_DIR/deploy.lock.d). Se tiver a certeza de que não, apague essa pasta."
  fi
  date +%s > "$MAINTENANCE_FLAG"
}

release_lock() {
  rm -f "$MAINTENANCE_FLAG"
  rmdir "$RUN_DIR/deploy.lock.d" 2>/dev/null || true
}

# ── Construção da nova versão (pasta isolada) ──────────────────────────────
build_release() {
  local sha short
  sha="$(git -C "$APP_HOME" rev-parse HEAD)"
  short="$(git -C "$APP_HOME" rev-parse --short HEAD)"
  NEW_RELEASE="$RELEASES_DIR/$STAMP-$short"
  info "== Nova versão $short em $NEW_RELEASE =="
  mkdir -p "$NEW_RELEASE"
  git -C "$APP_HOME" archive --format=tar HEAD | tar -x -C "$NEW_RELEASE"
  printf 'commit=%s\ndate=%s\nuser=%s\n' "$sha" "$(date -Is)" "$(id -un)" > "$NEW_RELEASE/.release"

  # Configuração e uploads reais: ligados, nunca copiados nem substituídos.
  ln -sfn "$APP_HOME/.env" "$NEW_RELEASE/.env"
  ln -sfn "$APP_HOME/backend/.env" "$NEW_RELEASE/backend/.env"
  rm -rf "$NEW_RELEASE/backend/uploads"
  ln -sfn "$APP_HOME/backend/uploads" "$NEW_RELEASE/backend/uploads"

  info "Backend: npm ci + build"
  ( cd "$NEW_RELEASE/backend" && npm ci --include=dev --no-audit --no-fund && npm run build ) || die "Falha na compilação do backend."

  info "Frontend: npm ci + build"
  local internal
  internal="$(env_get "$APP_HOME/.env" INTERNAL_API_URL)"
  ( cd "$NEW_RELEASE" && npm ci --include=dev --no-audit --no-fund &&
    INTERNAL_API_URL="${internal:-http://127.0.0.1:$BACKEND_PORT/api}" NEXT_TELEMETRY_DISABLED=1 npm run build ) ||
    die "Falha na compilação do frontend."

  [[ -f "$NEW_RELEASE/.next/standalone/server.js" ]] || die "Build sem .next/standalone/server.js."
  [[ -f "$NEW_RELEASE/backend/dist/server.js" ]] || die "Build sem backend/dist/server.js."
  if grep -rlE '127\.0\.0\.1|localhost:4000' "$NEW_RELEASE/.next/static" >/dev/null 2>&1; then
    die "O JavaScript público contém um endereço interno (127.0.0.1/localhost:4000) — verifique NEXT_PUBLIC_* em .env."
  fi
  ok "JavaScript público sem endereços internos."

  # O servidor standalone traz as suas próprias dependências mínimas.
  rm -rf "$NEW_RELEASE/node_modules" "$NEW_RELEASE/.next/cache"
  ok "Compilação concluída."
}

# ── Base de dados: nunca reset/seed; migrations só com autorização ─────────
check_migrations() {
  info "== Base de dados (prisma migrate status) =="
  local out rc=0
  out="$(cd "$NEW_RELEASE/backend" && npx --no-install prisma migrate status 2>&1)" || rc=$?
  printf '%s\n' "$out" | sed 's/^/        /'
  if printf '%s' "$out" | grep -q "Database schema is up to date"; then
    ok "Esquema da base de dados em dia — nenhuma migration a aplicar."
    return 0
  fi
  if printf '%s' "$out" | grep -qiE "not yet been applied|have not been applied"; then
    if (( APPLY_MIGRATIONS )); then
      backup_database
      ( cd "$NEW_RELEASE/backend" && npx --no-install prisma migrate deploy ) || die "Falha ao aplicar migrations (cópia da base: $BACKUP_DIR)."
      ok "Migrations aplicadas."
      return 0
    fi
    die "Há migrations pendentes. Reveja-as e publique com --apply-migrations (é feita uma cópia da base antes)."
  fi
  die "Não foi possível verificar o estado da base de dados (código $rc). O portal em funcionamento não foi alterado."
}

backup_database() {
  local url
  url="$(env_get "$APP_HOME/backend/.env" DATABASE_URL)"
  mkdir -p "$BACKUP_DIR"
  command -v mysqldump >/dev/null 2>&1 || die "mysqldump indisponível — faça uma cópia da base em cPanel → Backup antes de aplicar migrations."
  local cnf="$BACKUP_DIR/.my.cnf"
  DATABASE_URL="$url" node -e '
    const u = new URL(process.env.DATABASE_URL);
    const q = (s) => decodeURIComponent(s).replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
    process.stdout.write(`[client]\nuser="${q(u.username)}"\npassword="${q(u.password)}"\nhost="${u.hostname}"\nport=${u.port || 3306}\n`);
  ' > "$cnf"
  chmod 600 "$cnf"
  local db
  db="$(DATABASE_URL="$url" node -p 'decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1))')"
  info "Cópia da base de dados '$db' → $BACKUP_DIR/database.sql.gz"
  mysqldump --defaults-extra-file="$cnf" --single-transaction --routines --no-tablespaces "$db" | gzip > "$BACKUP_DIR/database.sql.gz"
  rm -f "$cnf"
  chmod 600 "$BACKUP_DIR/database.sql.gz"
}

# ── Verificação da nova versão ANTES de a publicar ─────────────────────────
VERIFY_RUNNING=0
stop_verify() {
  (( VERIFY_RUNNING )) || return 0
  stop_pidfile "$RUN_DIR/frontend-verify.pid"
  stop_pidfile "$RUN_DIR/backend-verify.pid"
  VERIFY_RUNNING=0
}

check_page() {
  # check_page BASE PATH EXPECTED [grep-pattern]
  local base="$1" path="$2" expected="$3" pattern="${4:-}" body code
  body="$(mktemp)"
  code="$(curl -sS -o "$body" -w '%{http_code}' --max-time 60 -H "Host: $CANONICAL_HOST" -H "X-Forwarded-Proto: https" "$base$path" 2>/dev/null || true)"
  if [[ "$code" != "$expected" ]]; then
    rm -f "$body"; fail "$path → HTTP $code (esperado $expected)"; return 1
  fi
  if [[ -n "$pattern" ]] && ! grep -q -- "$pattern" "$body"; then
    rm -f "$body"; fail "$path → HTTP $code mas sem o conteúdo esperado ('$pattern')"; return 1
  fi
  rm -f "$body"; ok "$path → HTTP $code"
}

verify_release() {
  info "== Verificação da nova versão (portas $VERIFY_FRONTEND_PORT/$VERIFY_BACKEND_PORT, sem afectar o portal) =="
  VERIFY_RUNNING=1
  start_service backend "$NEW_RELEASE" verify
  wait_http "http://127.0.0.1:$VERIFY_BACKEND_PORT/api/health" 90 || { tail -n 40 "$LOG_DIR/backend-verify.log" >&2; return 1; }
  start_service frontend "$NEW_RELEASE" verify
  wait_http "http://127.0.0.1:$VERIFY_FRONTEND_PORT/robots.txt" 90 || { tail -n 40 "$LOG_DIR/frontend-verify.log" >&2; return 1; }

  local fe="http://127.0.0.1:$VERIFY_FRONTEND_PORT" be="http://127.0.0.1:$VERIFY_BACKEND_PORT" failures=0 slug
  check_page "$be" /api/health 200 '"database":"connected"' || failures=$((failures + 1))
  check_page "$be" /api/public/banners 200 || failures=$((failures + 1))
  check_page "$fe" / 200 'logotipo_endiama_institucional' || failures=$((failures + 1))
  local path
  for path in /noticias /entrevistas /eventos /galeria /videos /audios /documentos /contacto /admin/login; do
    check_page "$fe" "$path" 200 || failures=$((failures + 1))
  done
  check_page "$fe" /robots.txt 200 "Sitemap: https://$CANONICAL_HOST/sitemap.xml" || failures=$((failures + 1))
  check_page "$fe" /sitemap.xml 200 '<sitemapindex' || failures=$((failures + 1))
  for path in /sitemaps/paginas.xml /sitemaps/noticias.xml /news-sitemap.xml /video-sitemap.xml; do
    check_page "$fe" "$path" 200 '<urlset' || failures=$((failures + 1))
  done
  slug="$(curl -sS --max-time 20 "$be/api/public/news?limit=1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const d=Array.isArray(j.data)?j.data:[];process.stdout.write(d[0]?.slug||"")}catch{}})')"
  if [[ -n "$slug" ]]; then check_page "$fe" "/noticia/$slug" 200 || failures=$((failures + 1)); else warn "Sem notícias publicadas para testar /noticia/<slug>."; fi
  slug="$(curl -sS --max-time 20 "$be/api/public/categories" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const d=Array.isArray(j.data)?j.data:[];process.stdout.write(d[0]?.slug||"")}catch{}})')"
  if [[ -n "$slug" ]]; then check_page "$fe" "/categoria/$slug" 200 || failures=$((failures + 1)); else warn "Sem categorias para testar /categoria/<slug>."; fi

  stop_verify
  (( failures == 0 )) || { fail "$failures verificação(ões) falharam na nova versão — o portal em funcionamento NÃO foi alterado."; return 1; }
  ok "Nova versão verificada."
}

# ── Gateway no public_html ─────────────────────────────────────────────────
render_htaccess() {
  # render_htaccess EXISTING_FILE OUTPUT_FILE DISCARDED_FILE
  local existing="$1" output="$2" discarded="$3" robots_line robots_block alt_regex template
  template="$NEW_RELEASE/deploy/cpanel/public_html/htaccess.template"
  [[ -f "$template" ]] || template="$REPO_DIR/deploy/cpanel/public_html/htaccess.template"
  : > "$discarded"
  robots_line=""
  if [[ -f "$existing" ]]; then
    # Linha X-Robots-Tag existente FORA do bloco gerido: é mantida tal como está.
    robots_line="$(awk '/^# BEGIN ENDIAMA-GATEWAY/{s=1} !s && /X-Robots-Tag/ {print; exit} /^# END ENDIAMA-GATEWAY/{s=0}' "$existing" | sed 's/^[[:space:]]*//')"
  fi
  if [[ -n "$robots_line" ]]; then
    robots_block="$robots_line"
    info "Mantida a configuração de indexação existente: $robots_line"
  elif [[ -n "$ROBOTS_HEADER" ]]; then
    robots_block="Header always set X-Robots-Tag \"$ROBOTS_HEADER\""
  else
    robots_block="# X-Robots-Tag desactivado (ROBOTS_HEADER vazio em deploy.env)"
  fi
  alt_regex="$(printf '%s' "$ALT_HOST" | sed 's/\./\\./g')"

  {
    # Blocos gerados pelo cPanel (versão de PHP, directivas php.ini) são mantidos.
    if [[ -f "$existing" ]]; then
      awk '
        /^# BEGIN ENDIAMA-GATEWAY/ {skip=1; next}
        /^# END ENDIAMA-GATEWAY/ {skip=0; next}
        skip {next}
        /^# (php -- BEGIN|BEGIN) cPanel-generated/ {keep=1}
        keep {print}
        /^# (php -- END|END) cPanel-generated/ {keep=0; print ""}
      ' "$existing"
    fi
    sed -e "s/{{CANONICAL_HOST}}/$CANONICAL_HOST/g" -e "s/{{ALT_HOST_REGEX}}/$alt_regex/g" "$template" |
      awk -v rb="$robots_block" '{ if ($0 == "{{ROBOTS_BLOCK}}") print rb; else print }'
  } > "$output"

  if [[ -f "$existing" ]]; then
    awk '
      /^# BEGIN ENDIAMA-GATEWAY/ {skip=1; next}
      /^# END ENDIAMA-GATEWAY/ {skip=0; next}
      skip {next}
      /^# (php -- BEGIN|BEGIN) cPanel-generated/ {keep=1}
      keep { if ($0 ~ /^# (php -- END|END) cPanel-generated/) keep=0; next }
      /X-Robots-Tag/ {next}
      /^[[:space:]]*$/ {next}
      {print}
    ' "$existing" > "$discarded"
  fi
  # Nenhuma RewriteRule pode usar a flag P/proxy (é o que o Apache recusa).
  if awk '$1 == "RewriteRule" { f = $NF; gsub(/[\[\]]/, "", f); n = split(f, a, ","); for (i = 1; i <= n; i++) if (a[i] == "P" || tolower(a[i]) == "proxy") bad = 1 } END { exit bad ? 0 : 1 }' "$output"; then
    die "O .htaccess gerado contém uma regra [P] — abortado."
  fi
  return 0
}

install_gateway() {
  info "== Gateway no public_html ($PUBLIC_HTML) =="
  mkdir -p "$BACKUP_DIR/public_html"
  local f
  for f in .htaccess endiama-gateway.php .user.ini; do
    [[ -e "$PUBLIC_HTML/$f" ]] && cp -p "$PUBLIC_HTML/$f" "$BACKUP_DIR/public_html/$f"
  done
  : > "$BACKUP_DIR/public_html/.manifest"
  for f in .htaccess endiama-gateway.php .user.ini; do
    [[ -e "$PUBLIC_HTML/$f" ]] && echo "$f" >> "$BACKUP_DIR/public_html/.manifest"
  done
  # A partir daqui, uma falha repõe estes ficheiros.
  GATEWAY_CHANGED=1

  # 1) Ficheiros estáticos com hash (servidos directamente pelo Apache).
  mkdir -p "$PUBLIC_HTML/_next/static"
  cp -R "$NEW_RELEASE/.next/static/." "$PUBLIC_HTML/_next/static/"

  # 2) Gateway e definições PHP.
  local src="$NEW_RELEASE/deploy/cpanel/public_html"
  sed -e "s/^const ENDIAMA_FRONTEND_PORT = [0-9]*;/const ENDIAMA_FRONTEND_PORT = $FRONTEND_PORT;/" \
      -e "s/^const ENDIAMA_BACKEND_PORT = [0-9]*;/const ENDIAMA_BACKEND_PORT = $BACKEND_PORT;/" \
      "$src/endiama-gateway.php" > "$PUBLIC_HTML/.endiama-gateway.php.new"
  if command -v php >/dev/null 2>&1; then
    php -l "$PUBLIC_HTML/.endiama-gateway.php.new" >/dev/null || die "endiama-gateway.php com erro de sintaxe."
  fi
  mv -f "$PUBLIC_HTML/.endiama-gateway.php.new" "$PUBLIC_HTML/endiama-gateway.php"
  chmod 644 "$PUBLIC_HTML/endiama-gateway.php"
  cp "$src/user.ini" "$PUBLIC_HTML/.user.ini.new" && mv -f "$PUBLIC_HTML/.user.ini.new" "$PUBLIC_HTML/.user.ini"

  # 3) .htaccess (por último, atómico).
  render_htaccess "$PUBLIC_HTML/.htaccess" "$PUBLIC_HTML/.htaccess.endiama-new" "$BACKUP_DIR/public_html/htaccess.discarded"
  if [[ -s "$BACKUP_DIR/public_html/htaccess.discarded" ]]; then
    warn "Linhas do .htaccess anterior que deixam de ser usadas (estão na cópia $BACKUP_DIR/public_html/.htaccess):"
    sed 's/^/        /' "$BACKUP_DIR/public_html/htaccess.discarded" >&2
  fi
  chmod 644 "$PUBLIC_HTML/.htaccess.endiama-new"
  mv -f "$PUBLIC_HTML/.htaccess.endiama-new" "$PUBLIC_HTML/.htaccess"
  ok "Gateway instalado (cópia anterior em $BACKUP_DIR/public_html)."
}

restore_gateway() {
  local dir="$1" f
  [[ -f "$dir/.manifest" ]] || return 0
  for f in .htaccess endiama-gateway.php .user.ini; do
    if grep -qx "$f" "$dir/.manifest"; then
      cp -p "$dir/$f" "$PUBLIC_HTML/$f"
    else
      rm -f "$PUBLIC_HTML/$f"
    fi
  done
  warn "Ficheiros do public_html repostos a partir de $dir."
}

prune_static() {
  # Remove ficheiros de builds antigos (com mais de 7 dias) que já não existem
  # na versão actual nem na anterior.
  local keep=("$CURRENT_LINK/.next/static")
  [[ -n "$PREVIOUS_RELEASE" && -d "$PREVIOUS_RELEASE/.next/static" ]] && keep+=("$PREVIOUS_RELEASE/.next/static")
  local file rel found k
  while IFS= read -r -d '' file; do
    rel="${file#"$PUBLIC_HTML/_next/static/"}"
    found=0
    for k in "${keep[@]}"; do [[ -e "$k/$rel" ]] && { found=1; break; }; done
    (( found )) || rm -f "$file"
  done < <(find "$PUBLIC_HTML/_next/static" -type f -mtime +7 -print0 2>/dev/null)
  find "$PUBLIC_HTML/_next/static" -mindepth 1 -type d -empty -delete 2>/dev/null || true
}

# ── Troca de versão ────────────────────────────────────────────────────────
current_release() { [[ -L "$CURRENT_LINK" ]] && readlink -f "$CURRENT_LINK" || true; }

point_current() {
  ln -sfn "$1" "$CURRENT_LINK.tmp" && mv -Tf "$CURRENT_LINK.tmp" "$CURRENT_LINK"
}

stop_live() {
  local port pid
  for port in "$FRONTEND_PORT" "$BACKEND_PORT"; do
    for pid in $(port_pids "$port"); do
      # Processos da instalação antiga (fora de DEPLOY_ROOT): guarda-se a linha
      # de comando e o ambiente para os poder voltar a arrancar num rollback.
      if proc_helper belongs "$pid" "$APP_HOME" && ! proc_helper belongs "$pid" "$DEPLOY_ROOT"; then
        mkdir -p "$BACKUP_DIR/legacy"
        proc_helper snapshot "$pid" "$BACKUP_DIR/legacy/port-$port.json"
        LEGACY_SNAPSHOTS+=("$BACKUP_DIR/legacy/port-$port.json")
        info "Processo da instalação anterior na porta $port registado para eventual rollback."
      fi
    done
    stop_port "$port"
  done
  rm -f "$RUN_DIR/frontend-live.pid" "$RUN_DIR/backend-live.pid"
}

start_live() {
  local release="$1"
  start_service backend "$release" live
  wait_http "http://127.0.0.1:$BACKEND_PORT/api/health" 90 || { tail -n 40 "$LOG_DIR/backend.log" >&2; return 1; }
  start_service frontend "$release" live
  wait_http "http://127.0.0.1:$FRONTEND_PORT/robots.txt" 90 || { tail -n 40 "$LOG_DIR/frontend.log" >&2; return 1; }
}

# ── Testes externos (através do Apache e do domínio público) ───────────────
public_curl() {
  # public_curl URL [args...] — tenta pelo DNS; se falhar a ligação, usa o IP do servidor.
  local url="$1"; shift
  local out
  out="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 30 "$@" "$url" 2>/dev/null || echo "000 ")"
  if [[ "${out%% *}" == "000" && -n "$SERVER_PUBLIC_IP" ]]; then
    local host scheme port
    scheme="${url%%://*}"; host="${url#*://}"; host="${host%%/*}"
    port=$([[ "$scheme" == https ]] && echo 443 || echo 80)
    out="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 30 --resolve "$host:$port:$SERVER_PUBLIC_IP" "$@" "$url" 2>/dev/null || echo "000 ")"
  fi
  printf '%s' "$out"
}

public_checks() {
  info "== Testes externos (https://$CANONICAL_HOST) =="
  local failures=0 out code loc path
  for path in / /noticias /galeria /videos /audios /admin/login /api/health /api/public/banners /sitemap.xml /news-sitemap.xml /video-sitemap.xml /robots.txt; do
    out="$(public_curl "https://$CANONICAL_HOST$path")"; code="${out%% *}"
    if [[ "$code" == 200 ]]; then ok "https://$CANONICAL_HOST$path → $code"; else fail "https://$CANONICAL_HOST$path → $code"; failures=$((failures + 1)); fi
  done
  out="$(public_curl "https://$ALT_HOST/noticias")"; code="${out%% *}"; loc="${out#* }"
  if [[ "$code" == 301 && "$loc" == "https://$CANONICAL_HOST/noticias" ]]; then ok "https://$ALT_HOST → 301 $loc"; else fail "https://$ALT_HOST/noticias → $code $loc (esperado 301 para https://$CANONICAL_HOST/noticias)"; failures=$((failures + 1)); fi
  out="$(public_curl "http://$CANONICAL_HOST/")"; code="${out%% *}"; loc="${out#* }"
  if [[ "$code" == 301 && "$loc" == "https://$CANONICAL_HOST/" ]]; then ok "http://$CANONICAL_HOST → 301 $loc"; else fail "http://$CANONICAL_HOST/ → $code $loc"; failures=$((failures + 1)); fi
  # Certificado SSL válido (sem -k).
  if curl -sS -o /dev/null --max-time 20 "https://$CANONICAL_HOST/robots.txt" 2>/dev/null; then ok "Certificado SSL válido para $CANONICAL_HOST"; else warn "Não foi possível validar o certificado SSL a partir do próprio servidor (DNS/hairpin) — confirme no navegador."; fi
  if [[ -n "$ROBOTS_HEADER" ]]; then
    if curl -sSI --max-time 20 "https://$CANONICAL_HOST/" 2>/dev/null | grep -qi '^x-robots-tag:'; then ok "Cabeçalho X-Robots-Tag presente."; else warn "Cabeçalho X-Robots-Tag não detectado (mod_headers activo?)."; fi
  fi
  (( failures == 0 ))
}

# ── Rollback ───────────────────────────────────────────────────────────────
rollback_after_failure() {
  fail "Publicação falhada — a repor a versão anterior."
  set +e
  stop_port "$FRONTEND_PORT"; stop_port "$BACKEND_PORT"
  if [[ -n "$PREVIOUS_RELEASE" && -d "$PREVIOUS_RELEASE" ]]; then
    point_current "$PREVIOUS_RELEASE"
    start_live "$PREVIOUS_RELEASE"
  elif (( ${#LEGACY_SNAPSHOTS[@]} )); then
    local snap port
    # backend primeiro (o frontend depende dele)
    for port in "$BACKEND_PORT" "$FRONTEND_PORT"; do
      snap="$BACKUP_DIR/legacy/port-$port.json"
      [[ -f "$snap" ]] || continue
      if proc_helper relaunch "$snap" "$LOG_DIR/legacy-$port.log" "$RUN_DIR/legacy-$port.pid" >/dev/null &&
        wait_answer "http://127.0.0.1:$port/" 60; then
        info "Instalação anterior relançada na porta $port (log: $LOG_DIR/legacy-$port.log)."
      else
        fail "Não foi possível relançar a instalação anterior na porta $port — ver $snap e $LOG_DIR/legacy-$port.log."
      fi
    done
    rm -f "$CURRENT_LINK"
  fi
  (( GATEWAY_CHANGED )) && restore_gateway "$BACKUP_DIR/public_html"
  set -e
}

on_exit() {
  local rc=$?
  trap - EXIT
  if (( rc != 0 )); then
    stop_verify || true
    if (( SWITCHED )); then rollback_after_failure || true; fi
    fail "Deploy terminou com erro (código $rc). Log: $LOG_FILE"
  fi
  release_lock
  exit "$rc"
}

cleanup_releases() {
  local keep_current keep_prev r count=0
  keep_current="$(current_release)"
  keep_prev="$PREVIOUS_RELEASE"
  while IFS= read -r r; do
    [[ -z "$r" ]] && continue
    count=$((count + 1))
    if (( count > KEEP_RELEASES )) && [[ "$r" != "$keep_current" && "$r" != "$keep_prev" ]]; then
      rm -rf "$r" && info "Versão antiga removida: $(basename "$r")"
    fi
  done < <(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d | sort -r)
}

# ── Acções ─────────────────────────────────────────────────────────────────
do_status() {
  local cur; cur="$(current_release)"
  echo "Versão publicada: ${cur:-nenhuma (instalação antiga ou primeiro deploy)}"
  [[ -n "$cur" && -f "$cur/.release" ]] && sed 's/^/  /' "$cur/.release"
  echo "Versões disponíveis:"; find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '  %f\n' 2>/dev/null | sort -r
  local port
  for port in "$FRONTEND_PORT" "$BACKEND_PORT"; do echo "Porta $port: pid(s) $(port_pids "$port" || true)"; done
  echo "Frontend interno: $(http_code "http://127.0.0.1:$FRONTEND_PORT/robots.txt")"
  echo "Backend interno:  $(http_code "http://127.0.0.1:$BACKEND_PORT/api/health")"
  echo "Público:          $(public_curl "https://$CANONICAL_HOST/")"
}

do_rollback() {
  local cur prev
  cur="$(current_release)"
  [[ -n "$cur" ]] || die "Não há versão publicada por este deploy."
  prev="$(find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d | sort -r | awk -v c="$cur" 'f {print; exit} $0 == c {f=1}')"
  [[ -n "$prev" ]] || die "Não existe versão anterior a $(basename "$cur")."
  info "Rollback: $(basename "$cur") → $(basename "$prev")"
  PREVIOUS_RELEASE="$cur"
  stop_live
  point_current "$prev"
  start_live "$prev" || die "A versão $(basename "$prev") não arrancou. Volte a publicar com: bash scripts/deploy-cpanel.sh"
  public_checks || die "Rollback feito, mas os testes externos falharam (ver acima)."
  ok "Rollback concluído para $(basename "$prev")."
}

main() {
  ensure_dirs
  load_config "$REPO_DIR/deploy/cpanel/deploy.env.example"
  LOG_FILE="$LOG_DIR/deploy-$STAMP.log"
  exec > >(tee -a "$LOG_FILE") 2>&1
  info "ENDIAMA Sala de Imprensa — $ACTION ($(date -Is)) | log: $LOG_FILE"
  # Caminho absoluto do Node usado pelo watchdog (o Cron não tem o PATH do Terminal).
  if [[ "$ACTION" != status ]] && command -v node >/dev/null 2>&1; then
    readlink -f "$(command -v node)" > "$RUN_DIR/node-path"
  fi

  case "$ACTION" in
    status) do_status; return ;;
    check) preflight; ok "Verificações prévias concluídas. Nada foi alterado."; return ;;
  esac

  acquire_lock
  trap on_exit EXIT

  if [[ "$ACTION" == rollback ]]; then do_rollback; return; fi

  preflight
  PREVIOUS_RELEASE="$(current_release)"
  build_release
  check_migrations
  verify_release || die "A nova versão não passou na verificação."

  info "== Publicação =="
  SWITCHED=1
  stop_live
  point_current "$NEW_RELEASE"
  start_live "$NEW_RELEASE" || die "A nova versão não arrancou."
  install_gateway
  sleep 2
  public_checks || die "Os testes externos falharam."
  SWITCHED=0

  install_cron
  prune_static
  cleanup_releases
  ok "Publicação concluída: $(basename "$NEW_RELEASE") ($(git -C "$APP_HOME" rev-parse --short HEAD))."
  if [[ -n "$PREVIOUS_RELEASE" ]]; then
    info "Versão anterior disponível para rollback: $(basename "$PREVIOUS_RELEASE") (bash scripts/deploy-cpanel.sh --rollback)."
  else
    info "Versão anterior: instalação antiga (processos registados em $BACKUP_DIR/legacy)."
  fi
}

main "$@"
