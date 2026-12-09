// Verifica os logótipos do Grupo ENDIAMA (public/images/subsidiarias/):
// cada ficheiro referido no catálogo existe, não está vazio e os SVG não têm
// conteúdo activo (scripts, handlers, referências externas).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const catalogue = readFileSync(path.join(root, "src/lib/grupo-endiama.ts"), "utf8");
const dir = path.join(root, "public/images/subsidiarias");
const referenced = [...catalogue.matchAll(/`\$\{DIR\}\/([a-z0-9-]+\.(?:webp|svg|png))`/g)].map((m) => m[1]);

test("o catálogo referencia a empresa-mãe e 11 entidades", () => {
  assert.equal(referenced.length, 12);
  assert.ok(referenced.includes("endiama.webp"));
  assert.equal(new Set(referenced).size, referenced.length, "logótipo repetido no catálogo");
});

test("todos os logótipos referenciados existem e têm conteúdo", () => {
  for (const file of referenced) {
    const stat = statSync(path.join(dir, file));
    assert.ok(stat.size > 1000, `${file} demasiado pequeno`);
    assert.ok(stat.size < 400_000, `${file} demasiado pesado para um logótipo`);
  }
});

test("nomes de ficheiro normalizados (sem espaços, acentos ou maiúsculas)", () => {
  for (const file of readdirSync(dir)) assert.match(file, /^[a-z0-9-]+\.(webp|svg|png)$/, file);
});

test("os SVG não contêm conteúdo activo nem referências externas", () => {
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".svg"))) {
    const svg = readFileSync(path.join(dir, file), "utf8");
    assert.doesNotMatch(svg, /<script|<foreignObject|<iframe|<embed|<object/i, `${file}: elemento activo`);
    assert.doesNotMatch(svg, /\son[a-z]+\s*=/i, `${file}: atributo de evento`);
    assert.doesNotMatch(svg, /(?:xlink:)?href\s*=\s*["'](?!#)/i, `${file}: referência externa`);
    assert.doesNotMatch(svg, /@import|url\(\s*["']?(?!#)/i, `${file}: recurso externo em CSS`);
    assert.match(svg, /viewBox="[^"]+"/, `${file}: sem viewBox`);
  }
});
