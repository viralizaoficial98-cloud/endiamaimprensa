/**
 * Sincroniza a tabela `partners` com o catálogo oficial do Grupo ENDIAMA
 * (logótipos em public/images/subsidiarias/ do frontend).
 *
 * NÃO DESTRUTIVO:
 *  - nunca apaga registos, nunca altera o estado (activo/inactivo) de registos
 *    existentes e nunca substitui um logótipo real já carregado no painel;
 *  - um registo existente com o mesmo nome só recebe o logótipo (e a ordem do
 *    catálogo) se ainda estiver com o marcador "PLACEHOLDER", sem logótipo ou
 *    com o logótipo da própria ENDIAMA reaproveitado;
 *  - entidades em falta são criadas como ACTIVE;
 *  - registos fora do catálogo (ex.: SODIAM, Catoca, MIREMPET) ficam intactos.
 *    Sem logótipo, não aparecem na secção pública — ver relatório no fim.
 *
 * Por omissão corre em modo de simulação (não escreve nada). Para aplicar:
 *   npx tsx scripts/sync-grupo-endiama-partners.ts --aplicar
 *
 * A ENDIAMA E.P. (empresa-mãe) não é inserida: é apresentada à parte pelo frontend.
 * Manter em sincronia com src/lib/grupo-endiama.ts.
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--aplicar");
const DIR = "/images/subsidiarias";

interface Entry {
  name: string;
  logo: string;
  aliases?: string[];
  website?: string;
}

const CATALOGUE: Entry[] = [
  { name: "ENDIAMA Mining", logo: `${DIR}/endiama-mining.webp` },
  { name: "ENDIAMA Lapidação", logo: `${DIR}/endiama-lapidacao.svg`, aliases: ["ENDIAMA Lapidacao"] },
  { name: "ENDITRADE", logo: `${DIR}/enditrade.webp` },
  { name: "ALFA 5, S.A.", logo: `${DIR}/alfa5.webp`, aliases: ["ALFA 5", "Alfa 5, SA", "Alfa 5 S.A."] },
  { name: "Clínica Sagrada Esperança", logo: `${DIR}/clinica-sagrada-esperanca.webp`, aliases: ["Clinica Sagrada Esperanca"] },
  { name: "Hotel Diamante", logo: `${DIR}/hotel-diamante.webp` },
  {
    name: "Grupo Desportivo Sagrada Esperança",
    logo: `${DIR}/grupo-desportivo-sagrada-esperanca.webp`,
    aliases: ["GD Sagrada Esperança", "G.D. Sagrada Esperança"],
  },
  { name: "ENDIAGRO", logo: `${DIR}/endiagro.webp` },
  {
    name: "Refinaria de Ouro de Angola — ROA",
    logo: `${DIR}/refinaria-ouro-angola.svg`,
    aliases: ["Refinaria de Ouro de Angola", "ROA"],
  },
  { name: "CEFOPE", logo: `${DIR}/cefope.svg` },
  { name: "GEOANGOL", logo: `${DIR}/geoangol.svg`, aliases: ["GEOANGOL - Geologia e Sondagens, S.A."] },
];

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[—–-]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** "Real" = logótipo próprio. O marcador PLACEHOLDER e o logótipo da ENDIAMA
 * reaproveitado (dados de demonstração antigos) não contam como logótipo da entidade. */
const hasRealLogo = (logo: string | null) => Boolean(logo) && logo !== "PLACEHOLDER" && !/logotipo_endiama/i.test(logo ?? "");

async function main() {
  console.log(APPLY ? "Modo: APLICAR alterações." : "Modo: SIMULAÇÃO (nada é escrito). Use --aplicar para gravar.");
  const existing = await prisma.partner.findMany();
  const matched = new Set<string>();

  for (const [index, entry] of CATALOGUE.entries()) {
    const order = index + 1;
    const keys = new Set([entry.name, ...(entry.aliases ?? [])].map(norm));
    const row = existing.find((p) => keys.has(norm(p.name)));

    if (!row) {
      console.log(`+ criar        ${entry.name} (ordem ${order})`);
      if (APPLY) {
        await prisma.partner.create({
          data: { name: entry.name, logo: entry.logo, website: entry.website ?? null, order, status: "ACTIVE" },
        });
      }
      continue;
    }

    matched.add(row.id);
    if (hasRealLogo(row.logo)) {
      console.log(`= manter       ${row.name} (já tem logótipo: ${row.logo})`);
      continue;
    }
    console.log(`~ logótipo     ${row.name}: ${row.logo || "(vazio)"} -> ${entry.logo} (ordem ${row.order} -> ${order})`);
    if (APPLY) {
      await prisma.partner.update({ where: { id: row.id }, data: { logo: entry.logo, order } });
    }
  }

  const others = existing.filter((p) => !matched.has(p.id) && !hasRealLogo(p.logo));
  if (others.length > 0) {
    console.log("\nRegistos fora do catálogo sem logótipo próprio (mantidos; não aparecem na secção pública):");
    for (const p of others) console.log(`  - ${p.name} [${p.status}]`);
  }
  console.log(APPLY ? "\nConcluído." : "\nSimulação concluída — nenhuma alteração gravada.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
