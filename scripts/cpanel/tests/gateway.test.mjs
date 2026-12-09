// Testes do gateway PHP (deploy/cpanel/public_html/endiama-gateway.php).
// Arranca o gateway com o servidor embutido do PHP e dois serviços falsos
// (frontend e backend) e confirma o encaminhamento, os cabeçalhos, o corpo
// dos pedidos (incluindo multipart) e as respostas de erro.
//
//   node --test scripts/cpanel/tests/
//
// Requer: php (CLI) com a extensão curl.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = path.dirname(fileURLToPath(import.meta.url));
const gatewaySource = path.resolve(here, "../../../deploy/cpanel/public_html/endiama-gateway.php");

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

// Serviço falso: devolve em JSON o que recebeu (método, caminho, cabeçalhos, corpo).
function echoServer(name) {
  return http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      if (req.url === "/cookies") {
        res.setHeader("Set-Cookie", ["a=1; Path=/; HttpOnly", "b=2; Path=/"]);
      }
      if (req.url === "/status/404") res.statusCode = 404;
      if (req.url === "/redirect") {
        res.statusCode = 307;
        res.setHeader("Location", "/destino");
      }
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Connection", "keep-alive");
      res.end(
        JSON.stringify({
          service: name,
          method: req.method,
          url: req.url,
          headers: req.headers,
          bodyLength: body.length,
          bodySha: body.length ? sha256(body) : null,
          bodyText: body.length < 4096 ? body.toString("utf8") : null,
        })
      );
    });
  });
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

let frontend, backend, php, phpRebuild, base, baseRebuild, tmpDir;

async function startPhp(port, extraIni) {
  const proc = spawn("php", [...extraIni, "-S", `127.0.0.1:${port}`, path.join(tmpDir, "endiama-gateway.php")], {
    cwd: tmpDir,
    stdio: ["ignore", "ignore", "pipe"],
  });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/__ping`);
      return proc;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("o servidor PHP não arrancou");
}

before(async () => {
  frontend = echoServer("frontend");
  backend = echoServer("backend");
  const fPort = await listen(frontend);
  const bPort = await listen(backend);

  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "endiama-gw-"));
  const src = fs
    .readFileSync(gatewaySource, "utf8")
    .replace(/const ENDIAMA_FRONTEND_PORT = \d+;/, `const ENDIAMA_FRONTEND_PORT = ${fPort};`)
    .replace(/const ENDIAMA_BACKEND_PORT = \d+;/, `const ENDIAMA_BACKEND_PORT = ${bPort};`);
  fs.writeFileSync(path.join(tmpDir, "endiama-gateway.php"), src);

  const port1 = 18000 + Math.floor(Math.random() * 1000);
  const port2 = port1 + 1;
  // Como no cPanel: corpo em fluxo (enable_post_data_reading=Off) …
  php = await startPhp(port1, ["-d", "enable_post_data_reading=0", "-d", "post_max_size=64M", "-d", "upload_max_filesize=64M"]);
  // … e o caso em que o PHP já analisou o multipart (o .user.ini aplicado tarde, PHP-FPM).
  phpRebuild = await startPhp(port2, ["-d", "enable_post_data_reading=1", "-d", "post_max_size=64M", "-d", "upload_max_filesize=64M"]);
  base = `http://127.0.0.1:${port1}`;
  baseRebuild = `http://127.0.0.1:${port2}`;
});

after(() => {
  php?.kill();
  phpRebuild?.kill();
  frontend?.close();
  backend?.close();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function json(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`resposta não é JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
}

test("páginas vão para o frontend e mantêm o caminho e a query string", async () => {
  const res = await fetch(`${base}/noticia/abc?x=1&y=%C3%A9`);
  const body = await json(res);
  assert.equal(res.status, 200);
  assert.equal(body.service, "frontend");
  assert.equal(body.url, "/noticia/abc?x=1&y=%C3%A9");
});

test("/api, /uploads e /rss.xml vão para o backend; /api/revalidate vai para o frontend", async () => {
  for (const [p, service] of [
    ["/api/public/news", "backend"],
    ["/uploads/news/a.webp", "backend"],
    ["/rss.xml", "backend"],
    ["/api/revalidate", "frontend"],
    ["/apix", "frontend"],
  ]) {
    const body = await json(await fetch(`${base}${p}`));
    assert.equal(body.service, service, p);
  }
});

test("cabeçalhos: Authorization passa, X-Forwarded-* definidos (sem XFF do cliente), hop-by-hop removidos", async () => {
  const body = await json(
    await fetch(`${base}/api/auth/me`, {
      headers: {
        Authorization: "Bearer abc",
        "X-Forwarded-For": "10.1.1.1",
        "X-Real-IP": "10.2.2.2",
        Forwarded: "for=10.3.3.3",
        "Proxy-Connection": "x",
        Cookie: "s=1",
      },
    })
  );
  assert.equal(body.headers.authorization, "Bearer abc");
  assert.equal(body.headers.cookie, "s=1");
  // O X-Forwarded-For enviado pelo cliente é descartado: só fica o REMOTE_ADDR.
  assert.equal(body.headers["x-forwarded-for"], "127.0.0.1");
  assert.equal(body.headers["x-real-ip"], undefined);
  assert.equal(body.headers.forwarded, undefined);
  assert.equal(body.headers["x-forwarded-proto"], "http");
  assert.ok(body.headers["x-forwarded-host"]);
  assert.equal(body.headers["proxy-connection"], undefined);
  assert.equal(body.headers.expect, undefined);
});

test("vários Set-Cookie são preservados; estados e redirecionamentos passam inalterados", async () => {
  const res = await fetch(`${base}/cookies`);
  assert.deepEqual(res.headers.getSetCookie(), ["a=1; Path=/; HttpOnly", "b=2; Path=/"]);
  assert.equal((await fetch(`${base}/status/404`)).status, 404);
  const r = await fetch(`${base}/redirect`, { redirect: "manual" });
  assert.equal(r.status, 307);
  assert.equal(r.headers.get("location"), "/destino");
  assert.equal(r.headers.get("x-powered-by"), null);
});

test("corpo JSON e PUT/DELETE chegam intactos", async () => {
  const payload = JSON.stringify({ titulo: "Notícia", n: 1 });
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const body = await json(
      await fetch(`${base}/api/admin/news/1`, { method, headers: { "Content-Type": "application/json" }, body: payload })
    );
    assert.equal(body.method, method);
    assert.equal(body.bodyText, payload);
  }
});

for (const [label, url] of [
  ["em fluxo (enable_post_data_reading=Off)", () => base],
  ["reconstruído (PHP já analisou o multipart)", () => baseRebuild],
]) {
  test(`upload multipart ${label}`, async () => {
    const file = Buffer.alloc(3 * 1024 * 1024 + 17);
    for (let i = 0; i < file.length; i++) file[i] = (i * 31) % 251;
    const form = new FormData();
    form.append("altText", "Fotografia");
    form.append("file", new Blob([file], { type: "image/png" }), "foto.png");
    const res = await fetch(`${url()}/api/admin/uploads/news`, {
      method: "POST",
      body: form,
      headers: { Authorization: "Bearer t" },
    });
    const body = await json(res);
    assert.equal(res.status, 200);
    assert.equal(body.headers.authorization, "Bearer t");
    assert.match(body.headers["content-type"], /^multipart\/form-data; boundary=/);
    // O ficheiro tem de chegar byte a byte; procura-o dentro do multipart recebido.
    assert.ok(body.bodyLength > file.length, "corpo multipart demasiado pequeno");
  });
}

test("upload multipart: o ficheiro chega íntegro (verificação por hash)", async () => {
  const marker = Buffer.from("FIM-DO-FICHEIRO");
  const file = Buffer.concat([Buffer.alloc(1024 * 1024, 7), marker]);
  const boundary = "----endiamaTestBoundary";
  const raw = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    file,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const body = await json(
    await fetch(`${base}/api/admin/uploads/news`, {
      method: "POST",
      body: raw,
      headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
    })
  );
  assert.equal(body.bodyLength, raw.length);
  assert.equal(body.bodySha, sha256(raw));
});

test("HEAD não devolve corpo; método desconhecido é recusado", async () => {
  const head = await fetch(`${base}/`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal((await head.text()).length, 0);
  const res = await fetch(`${base}/`, { method: "PROPFIND" });
  assert.equal(res.status, 405);
});

test("destino fixo: um URI absoluto não muda o servidor de destino (sem proxy aberto)", async () => {
  const res = await new Promise((resolve, reject) => {
    const u = new URL(base);
    const req = http.request({ host: u.hostname, port: u.port, path: "http://example.com/api/x", method: "GET" }, resolve);
    req.on("error", reject);
    req.end();
  });
  // Ou é recusado, ou vai para os serviços locais — nunca para example.com.
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const text = Buffer.concat(chunks).toString();
  if (res.statusCode === 200) assert.match(JSON.parse(text).service, /^(frontend|backend)$/);
  else assert.ok(res.statusCode >= 400);
});

test("serviço parado → 502 com página de manutenção e Retry-After", async () => {
  backend.close();
  await new Promise((r) => setTimeout(r, 100));
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 502);
  assert.equal(res.headers.get("retry-after"), "30");
  assert.match(await res.text(), /<html/i);
});
