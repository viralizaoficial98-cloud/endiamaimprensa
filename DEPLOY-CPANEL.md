# Deploy no cPanel (sem root) — Sala de Imprensa ENDIAMA

Este guia substitui o antigo `DEPLOY_CPANEL.md`. Esse guia dependia do
Application Manager/Passenger, que não está activo nesta conta, e de regras
`[P]` no `.htaccess`, que o Apache do cPanel recusa.

**Resumo.** Cada publicação é um único comando no Terminal do cPanel. Não usa
root, sudo, alterações ao Apache/VirtualHosts, Passenger, Nginx nem Docker.

```bash
cd /home/novoendiamaimpre/endiamaimprensa && git pull --ff-only origin main && bash scripts/deploy-cpanel.sh
```

---

## 1. Diagnóstico

**Sintoma.** `https://www.novo.endiamaimprensa.com` devolvia **HTTP 403**. O
log de erros do Apache mostrava:

```
[EA4-418] mod_rewrite: proxy [P] flag is not permitted in per-directory context
```

**Causa principal.** O `.htaccess` do `public_html` reencaminhava os pedidos
para o Node com `RewriteRule … http://127.0.0.1:5180/$1 [P,L]`. O Apache do
cPanel (EasyApache 4) proíbe a flag `[P]` em `.htaccess`, e a única forma de a
permitir é uma configuração administrativa: `RewriteOptions AllowPerDirProxy`
no VirtualHost/Include, ou o Application Manager. Nenhuma está ao alcance
desta conta.

O domínio sem `www` continuava a responder 301 porque essa regra não usa `[P]`.

**Problemas adicionais encontrados.**

| Problema | Efeito | Correcção |
|---|---|---|
| `package-lock.json` gerado em Windows | `npm ci` falhava (`Missing: @swc/helpers@0.5.24`) e faltava o binário nativo Linux do `@swc/core` | Lockfile regenerado em Linux, com Node 20.20.2 e npm 10.8.2 |
| `generateStaticParams` em `/noticia`, `/categoria` e `/entrevistas` | O `next build` chamava a API e falhava quando ela não estava acessível (`Failed to collect page data`) | Removido; as páginas já eram renderizadas a pedido |
| O servidor Next.js usava `NEXT_PUBLIC_API_URL` para falar com a API | Pedidos internos davam a volta pelo domínio público | Nova variável `INTERNAL_API_URL`, usada só no servidor |
| `tsconfig.json` incluía `backend/` | Erros de tipos cruzados entre os dois projectos | `backend`, `deploy` e `scripts` excluídos |
| `camera-controls@3.1.2` exige Node ≥ 22 | Aviso EBADENGINE com o Node 20 do servidor | Fixado em `3.1.0` (compatível com Node 20) |
| Next 15.5.20 | Avisos críticos de segurança (Image Optimization) | Actualizado para 15.5.29 |
| Rate limit da API | Todo o SSR contava como um único cliente "127.0.0.1" | Pedidos locais directos do Next.js ficam isentos; os pedidos que passam pelo gateway continuam limitados por visitante |

---

## 2. Alternativas avaliadas

| | A. Exportação estática | **B. Gateway PHP (escolhida)** | C. Híbrido (API noutro serviço) |
|---|---|---|---|
| Funciona sem root | Sim | **Sim** | Sim |
| Mantém o i18n por cookie, o ISR, `/api/revalidate`, a optimização de imagens e as páginas dinâmicas | Não | **Sim** | Sim |
| Painel admin (login, uploads) | Teria de expor a API noutro sítio | **Sim, pelo mesmo domínio** | Sim, mas com CORS e um segundo domínio |
| Custos e aprovações extra | Nenhum | **Nenhum** | Novo serviço externo, custos e aprovação |
| SEO (www canónico, 301, sitemaps, OG, JSON-LD) | Teria de ser refeito | **Mantido sem alterações** | Mantido |

**Porque não as outras.**

- **A** perde funcionalidades que já estão em produção, e mesmo assim a API
  continuaria a precisar de ser exposta.
- **C** depende de serviços e decisões fora desta conta.
- **B** usa só o que a conta tem: PHP com curl, `.htaccess` sem `[P]` e
  processos Node do próprio utilizador.

---

## 3. Arquitectura

```
Navegador ──HTTPS──▶ Apache (cPanel, public_html)
                      │
                      ├─ /_next/static/*   → ficheiros copiados para public_html (servidos pelo Apache, cache 1 ano)
                      ├─ /.well-known/*    → AutoSSL, sem alterações
                      ├─ sem www / http    → 301 para https://www.novo.endiamaimprensa.com
                      └─ restantes pedidos → endiama-gateway.php (RewriteRule SEM [P])
                                               │  destino FIXO em 127.0.0.1 (não é um proxy aberto)
                                               ├─ /api/revalidate          → Next.js  127.0.0.1:5180
                                               ├─ /api/*, /uploads/*, /rss.xml → Express 127.0.0.1:4000
                                               └─ tudo o resto            → Next.js  127.0.0.1:5180
Next.js (servidor) ──INTERNAL_API_URL──▶ Express 127.0.0.1:4000 ──▶ MySQL
```

**Garantias do gateway**
(`deploy/cpanel/public_html/endiama-gateway.php`, testado em
`scripts/cpanel/tests/gateway.test.mjs`):

- **Destino fixo.** Só envia para as duas portas locais configuradas. O URL
  pedido nunca escolhe o servidor de destino, por isso não há SSRF nem proxy
  aberto.
- **Pedido.** Valida o método (lista fechada) e o URI (sem caracteres de
  controlo, no máximo 8 KB).
- **Cabeçalhos.**
  - Passam o `Authorization`, os cookies e o `Host` originais.
  - São definidos `X-Forwarded-For`, `-Proto`, `-Host` e `-Port`; o Express usa
    `trust proxy = 1`. O `X-Forwarded-For`, o `X-Real-IP` e o `Forwarded`
    enviados pelo cliente são descartados: o `X-Forwarded-For` reencaminhado
    contém apenas o `REMOTE_ADDR` visto pelo Apache, pelo que o IP não pode ser
    forjado (limite de pedidos, auditoria, comentários).
  - Os cabeçalhos hop-by-hop são removidos.
  - Vários `Set-Cookie` são preservados.
- **Uploads e respostas.** O corpo dos uploads é transmitido em fluxo; se o
  PHP-FPM já tiver analisado o multipart, o formulário é reconstruído. As
  respostas são enviadas à medida que chegam.
- **Erros.** Se o serviço estiver parado, devolve 502/504 com uma página de
  manutenção e `Retry-After: 30`, sem dados inventados.

**Organização em disco.** Tudo fica fora do `public_html`:

```
~/endiamaimprensa/                 checkout Git (git pull). Os .env, o backend/.env e o backend/uploads/ REAIS ficam aqui.
~/endiamaimprensa-deploy/
  deploy.env                       configuração do deploy (sem segredos)
  releases/<data>-<commit>/        versões compiladas (por omissão mantêm-se 3)
    .env, backend/.env, backend/uploads → ligações simbólicas para ~/endiamaimprensa/ (nunca copiados nem apagados)
  current → releases/…             versão publicada
  backups/<data>/                  .htaccess, gateway, .user.ini, crontab, processos antigos, dump da BD (se houver migrations)
  logs/                            deploy-*.log, frontend.log, backend.log, watchdog.log
  run/                             pids, lock, indicador de manutenção, caminho do Node
```

**Gestão de processos (sem Passenger).**

- O deploy arranca o frontend (`node server.js` do build standalone) e o
  backend (`node dist/server.js`), destacados, só em `127.0.0.1`.
- Um **watchdog no Cron** do utilizador, de 5 em 5 minutos, volta a arrancá-los
  se caírem ou deixarem de responder.
- O watchdog nunca toca em processos que não sejam desta aplicação e não usa
  `pkill`.

---

## 4. Variáveis de ambiente

**`~/endiamaimprensa/.env`** (frontend; nunca vai para o Git)

| Variável | Produção | Notas |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `https://www.novo.endiamaimprensa.com/api` | Pública (vai para o navegador). **Nunca** `localhost` nem `127.0.0.1`: o deploy recusa. |
| `NEXT_PUBLIC_BACKEND_URL` | `https://www.novo.endiamaimprensa.com` | Origem das imagens em `/uploads`. Pública. |
| `NEXT_PUBLIC_SITE_URL` | `https://www.novo.endiamaimprensa.com` | Canonical, sitemaps, OG. |
| `INTERNAL_API_URL` | `http://127.0.0.1:4000/api` | **Nova.** Só o servidor Next.js a usa (SSR, sitemaps, build); nunca chega ao navegador. |
| `REVALIDATE_SECRET` | (opcional) | Sem alterações. |

**`~/endiamaimprensa/backend/.env`**

| Variável | Produção | Notas |
|---|---|---|
| `DATABASE_URL` | (existente) | Sem alterações. |
| `HOST` | `127.0.0.1` | **Nova.** Se ficar vazia, escuta em `0.0.0.0` (comportamento anterior). O deploy define-a sempre. |
| `DISABLE_SCHEDULED_JOBS` | `0` | **Nova.** O deploy usa `1` na instância de verificação para não duplicar as tarefas `node-cron`. |
| `FRONTEND_URL`, `ADDITIONAL_CORS_ORIGINS`, `API_BASE_URL` | `https://www.novo.endiamaimprensa.com` | Domínio público com www. |

`PORT` e `HOSTNAME` dos serviços são definidos pelo próprio deploy (5180/4000
em `127.0.0.1`), a partir de `~/endiamaimprensa-deploy/deploy.env`. As portas
mudam-se nesse ficheiro e não nos `.env`.

---

## 5. Primeira publicação (comandos exactos, Terminal do cPanel)

**1. Ver o estado do checkout.**

```bash
cd /home/novoendiamaimpre/endiamaimprensa && git status --short
```

**2. Repor os lockfiles alterados no servidor.**

O `npm install` antigo alterou-os, e o `git pull` recusaria. Os `.env` e os
`uploads/` não são tocados, porque não estão no Git.

```bash
git checkout -- package-lock.json backend/package-lock.json
```

Se o `git status` do passo 1 mostrar **outros** ficheiros alterados, pare e
analise antes de continuar.

**3. Actualizar o código.**

```bash
git pull --ff-only origin main
```

**4. Rever os `.env`** (secção 4). No mínimo, `INTERNAL_API_URL` em `.env` e
`HOST=127.0.0.1` em `backend/.env`.

```bash
nano .env
```

```bash
nano backend/.env
```

**5. Correr só as verificações prévias.** Nada é alterado.

```bash
bash scripts/deploy-cpanel.sh --check
```

**6. Primeira publicação.**

`--adopt-cron` desactiva o watchdog antigo do Cron e instala o novo. As linhas
antigas ficam comentadas e é guardada uma cópia do crontab.

```bash
bash scripts/deploy-cpanel.sh --adopt-cron
```

**O que o script faz, por esta ordem.** Termina com **erro explícito** se algo
falhar.

1. **Verificações.** Recusa correr como root. Verifica:
   - o Git, as permissões e o espaço em disco;
   - o Node ≥ 20.11 e o PHP com curl;
   - os `.env`: endereços públicos em `https` e sem `localhost`;
   - a pasta `uploads/`;
   - o Cron.
2. **Lock.** Impede publicações simultâneas e põe o watchdog em pausa.
3. **Build.** Compila numa pasta isolada (`releases/<data>-<commit>`) com
   `npm ci`; o portal em funcionamento não é afectado. Recusa um build que
   contenha endereços internos no JavaScript público.
4. **Base de dados.** Corre `prisma migrate status` e nada mais: nunca faz
   `reset`, seed ou `db push`. Se houver migrations pendentes, pára (ver
   secção 8).
5. **Verificação.** Arranca a nova versão nas portas **5181/4001** e testa a
   API, a página inicial (logótipo), todas as páginas principais, o
   `robots.txt`, os sitemaps, uma notícia e uma categoria.
6. **Cópia de segurança.** Regista os processos antigos para poderem ser
   relançados.
7. **Troca.** Pára apenas os processos desta aplicação nas portas 5180/4000 e
   arranca a nova versão. O portal fica indisponível ~5–20 s, e o gateway
   mostra a página de manutenção durante esse tempo.
8. **Gateway.** Instala o gateway e reescreve o `.htaccess`, com uma cópia do
   anterior. Mantém os blocos gerados pelo cPanel e a linha
   `X-Robots-Tag "noindex, nofollow"` existente.
9. **Testes externos pelo domínio público.**
   - 12 rotas;
   - `novo.…` → 301 → `www`;
   - `http` → 301 → `https`;
   - certificado SSL;
   - `X-Robots-Tag`.
10. **Rollback automático.** Se algum passo a partir da troca (passos 7–9)
    falhar, repõe a versão anterior, ou os processos antigos na primeira
    publicação, e os ficheiros do `public_html`.

**Ao terminar:** confirme no navegador
`https://www.novo.endiamaimprensa.com` (Ctrl+F5).

## 6. Publicações seguintes

```bash
cd /home/novoendiamaimpre/endiamaimprensa && git pull --ff-only origin main && bash scripts/deploy-cpanel.sh
```

Um `git pull` bem sucedido **não** é uma publicação: a publicação só está
concluída quando o script termina com `OK Publicação concluída`.

**Estado:**

```bash
bash scripts/deploy-cpanel.sh --status
```

---

## 7. Rollback

### Automático

Se a publicação falhar depois da troca, o script repõe sozinho a versão
anterior e o `public_html`, e termina com erro.

### Manual — voltar à versão publicada anterior

```bash
cd /home/novoendiamaimpre/endiamaimprensa && bash scripts/deploy-cpanel.sh --rollback
```

O rollback volta a correr os testes externos. O código da base de dados não é
revertido, porque nenhuma migration é aplicada sem `--apply-migrations`.

### Emergência — se o próprio script não puder correr

Os ficheiros do `public_html` têm cópia em
`~/endiamaimprensa-deploy/backups/<data>/public_html/`. Para repor o
`.htaccess` anterior, que é a situação de 403 do início, com as regras `[P]`:

```bash
ls -1t ~/endiamaimprensa-deploy/backups/ | head
```

```bash
cp ~/endiamaimprensa-deploy/backups/<DATA>/public_html/.htaccess ~/public_html/.htaccess
```

**Para voltar a arrancar os serviços da versão publicada:**

```bash
/bin/bash ~/endiamaimprensa-deploy/current/scripts/cpanel/watchdog.sh
```

---

## 8. Base de dados e migrations

- **Nunca executa:** `prisma migrate reset`, `prisma db push`, seed em
  produção, nem apaga dados ou uploads.
- **Em cada publicação:** só `prisma migrate status`.
- **Com migrations pendentes:** o deploy pára e mostra-as. Para as aplicar,
  depois de rever o SQL:

  ```bash
  bash scripts/deploy-cpanel.sh --apply-migrations
  ```

  1. **Cópia antes.** Primeiro faz `mysqldump` da base de dados para
     `backups/<data>/database-*.sql.gz` (permissões 600). As credenciais vêm
     do `DATABASE_URL`, através de um ficheiro temporário que nunca aparece na
     linha de comandos.
  2. **Aplicação.** Só depois corre `prisma migrate deploy`.
- **Situação actual.** Este repositório **não contém** ficheiros SQL de
  migrations, porque estavam excluídos por `*.sql` no `.gitignore`; já foi
  adicionada a excepção. Por isso `migrate status` responde "No migration
  found … Database schema is up to date!", e nenhuma migration é aplicada.
  Se no futuro forem criadas migrations para uma base já existente, é
  necessário um *baseline* (`prisma migrate resolve --applied …`), preparado
  e revisto à parte, com cópia de segurança.

---

## 9. Logs e diagnóstico

| O quê | Onde |
|---|---|
| Cada publicação/rollback | `~/endiamaimprensa-deploy/logs/deploy-<data>.log` |
| Frontend / backend | `~/endiamaimprensa-deploy/logs/frontend.log`, `backend.log` |
| Watchdog do Cron | `~/endiamaimprensa-deploy/logs/watchdog.log` (só escreve quando actua) |
| Erros do Apache/PHP | cPanel → Métricas → Erros |

```bash
tail -n 100 ~/endiamaimprensa-deploy/logs/backend.log
```

```bash
curl -s http://127.0.0.1:4000/api/health
```

---

## 10. CI (GitHub Actions)

`.github/workflows/ci.yml` corre em cada push e pull request. **Não publica**:
o GitHub Actions não tem acesso ao servidor nem à base de dados de produção.

| Passo pedido | Onde corre |
|---|---|
| 1 checkout · 2 `npm ci` · 3 TypeScript · 4 lint · 5 testes · 6 build frontend · 7 build backend · 8 artefactos · 9 compatibilidade cPanel (PHP `-l`, testes do gateway, `.htaccess` sem `[P]`, `shellcheck`) | GitHub Actions |
| 10 cópia de segurança · 11 publicação · 12 health checks · 13 validação de rotas · 14 rollback | Servidor, `scripts/deploy-cpanel.sh` |

Testes locais:

```bash
npm test
```

```bash
cd backend && npm test
```

---

## 11. Limitações conhecidas

- **Workers PHP-FPM.** Cada pedido dinâmico (páginas, API, `/uploads`,
  `/_next/image`) ocupa um worker PHP-FPM enquanto dura. O `/_next/static` é
  servido directamente pelo Apache. Com muito tráfego simultâneo, o limite de
  workers do pool PHP-FPM da conta (`pm.max_children`, definido no WHM) pode
  formar fila. Se acontecer, o pedido ao administrador é **aumentar
  `pm.max_children` do domínio**; não é preciso nada de proxy.
- **`.user.ini`.** O PHP só relê o ficheiro a cada `user_ini.cache_ttl`
  (300 s). Na primeira publicação, os limites de upload (256 MB) podem
  demorar até 5 minutos a aplicar-se.
  - Em PHP-FPM, `enable_post_data_reading` no `.user.ini` não tem efeito; o
    gateway trata esse caso.
  - Se o administrador tiver um `LimitRequestBody` do Apache abaixo de 256 MB,
    esse valor prevalece.
- **Tamanho dos uploads.** Ficheiros maiores do que o limite do backend
  (`UPLOAD_MAX_SIZE_MB`) recebem do backend uma resposta 500 genérica. É um
  comportamento anterior a este trabalho.
- **Optimização de imagens.** O `/_next/image` obtém as imagens pelo domínio
  público (`NEXT_PUBLIC_BACKEND_URL`), por isso o servidor tem de conseguir
  aceder a si próprio pelo domínio. O deploy testa o domínio também com
  `--resolve` para o IP do servidor.
- **Tempo de indisponibilidade.** Há ~5–20 s de indisponibilidade na troca de
  versão, porque não há um balanceador para troca sem interrupção. O gateway
  mostra a página de manutenção com `Retry-After`.
- **Vulnerabilidades restantes no backend** (`npm audit`, 6). Exigem mudanças
  de versão major e não foram forçadas:
  - `zod` 3 → 4;
  - `uuid` (via `node-cron`);
  - `glob`/`minimatch` (via `swagger-jsdoc`, só documentação).
  O frontend ficou com 0.
  O `multer` 1.x (uploads) está marcado como obsoleto. A passagem para 2.x
  deve ser feita e testada à parte.
- **Lint do backend.** `npm run lint` no backend não tem configuração ESLint,
  um problema que já existia. A CI faz `tsc --noEmit` ao backend no lugar do
  lint.
- **Ambiente de teste.** Os testes de ponta a ponta foram feitos numa réplica:
  - Ubuntu, Apache 2.4 sem `mod_proxy_http` (o `[P]` falha);
  - PHP 8.3-FPM a correr como o utilizador;
  - MariaDB, Node 20.20.2 e o mesmo utilizador `novoendiamaimpre`.
  Não é o EasyApache 4 real, por isso o primeiro deploy em produção deve ser
  acompanhado.

## 12. Requisito administrativo

**Nenhum** para o funcionamento. Melhorias opcionais, por ordem de utilidade,
se um dia houver acesso de administrador:

1. Aumentar `pm.max_children` do PHP-FPM do domínio.
2. Activar o Application Manager (Passenger) ou `RewriteOptions
   AllowPerDirProxy` no VirtualHost. Isso permitiria dispensar o gateway PHP;
   o resto do deploy (builds isolados, verificação, rollback) continuaria
   válido.
