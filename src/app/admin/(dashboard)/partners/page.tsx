"use client";

import { useEffect, useState } from "react";
import { adminDelete, adminGet, adminPatch, adminPost, adminUploadFile } from "@/infrastructure/api/admin-http-client";
import { isParentEntityName, safeExternalUrl } from "@/lib/grupo-endiama";
import { resolveMediaUrl } from "@/lib/media";

interface PartnerRow {
  id: string;
  name: string;
  logo: string;
  website: string | null;
  description: string | null;
  order: number;
  status: "ACTIVE" | "INACTIVE";
}

type FormState = { name: string; logo: string; website: string; description: string; order: number };
const EMPTY_FORM: FormState = { name: "", logo: "", website: "", description: "", order: 0 };

const hasLogo = (logo: string) => Boolean(logo) && logo !== "PLACEHOLDER";
const logoSrc = (logo: string) => resolveMediaUrl(logo, "");

function visibility(row: PartnerRow): { label: string; tone: "ok" | "warn" | "off" } {
  if (isParentEntityName(row.name)) return { label: "Empresa-mãe — mostrada à parte", tone: "off" };
  if (row.status !== "ACTIVE") return { label: "Inactiva — não aparece no portal", tone: "off" };
  if (!hasLogo(row.logo)) return { label: "Sem logótipo — não aparece no portal", tone: "warn" };
  return { label: "Visível no carrossel", tone: "ok" };
}

/** Pré-visualização com o mesmo enquadramento do cartão público (fundo branco, object-contain). */
function LogoPreview({ logo, name }: { logo: string; name: string }) {
  return (
    <div className="flex w-56 flex-col items-center rounded-2xl border border-neutral-200 bg-white px-5 pb-4 pt-5 text-center">
      <div className="flex h-24 w-full items-center justify-center">
        {hasLogo(logo) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoSrc(logo)} alt={name || "Logótipo"} className="max-h-24 max-w-full object-contain" />
        ) : (
          <span className="text-xs text-neutral-400">Sem logótipo</span>
        )}
      </div>
      <p className="mt-4 line-clamp-2 text-sm font-semibold text-neutral-800">{name || "Nome da entidade"}</p>
    </div>
  );
}

export default function AdminPartnersPage() {
  const [rows, setRows] = useState<PartnerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      setRows(await adminGet<PartnerRow[]>("/admin/partners"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function resetForm() {
    setForm(EMPTY_FORM);
    setEditingId(null);
    setError(null);
  }

  function startEdit(row: PartnerRow) {
    setEditingId(row.id);
    setForm({
      name: row.name,
      logo: hasLogo(row.logo) ? row.logo : "",
      website: row.website ?? "",
      description: row.description ?? "",
      order: row.order,
    });
    setError(null);
    setNotice(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleUpload(file: File) {
    setUploading(true);
    setError(null);
    try {
      const result = await adminUploadFile("partners", file, form.name ? `Logótipo ${form.name}` : "Logótipo — Grupo ENDIAMA");
      setForm((f) => ({ ...f, logo: result.url }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao carregar logótipo.");
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const website = form.website.trim();
    if (website && !safeExternalUrl(website)) {
      setError("O website tem de ser um endereço completo, começado por https:// (ou http://).");
      return;
    }
    setSaving(true);
    setError(null);
    const payload = {
      name: form.name.trim(),
      logo: form.logo || "PLACEHOLDER",
      website: website || null,
      description: form.description || undefined,
      order: form.order,
    };
    try {
      if (editingId) {
        await adminPatch(`/admin/partners/${editingId}`, payload);
        setNotice("Entidade actualizada.");
      } else {
        await adminPost("/admin/partners", payload);
        setNotice("Entidade criada.");
      }
      resetForm();
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao guardar a entidade.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(row: PartnerRow) {
    await adminPatch(`/admin/partners/${row.id}`, { status: row.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" });
    load();
  }

  async function handleReorder(row: PartnerRow, direction: -1 | 1) {
    await adminPatch(`/admin/partners/${row.id}`, { order: row.order + direction });
    load();
  }

  async function handleDelete(row: PartnerRow) {
    if (!window.confirm(`Remover definitivamente «${row.name}»? Para apenas ocultar, use «Desactivar».`)) return;
    await adminDelete(`/admin/partners/${row.id}`);
    if (editingId === row.id) resetForm();
    load();
  }

  const inputClass = "w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-sm outline-none focus:border-brand-500";

  return (
    <div>
      <h1 className="font-heading text-2xl font-medium text-foreground">Empresas Subsidiárias e Participadas</h1>
      <p className="mt-1 max-w-3xl text-sm text-foreground/50">
        Entidades apresentadas no carrossel «Grupo ENDIAMA» da homepage. Só aparecem as entidades activas com logótipo; a
        ENDIAMA E.P. é sempre mostrada à parte, como empresa-mãe. Indique o website apenas quando o endereço oficial estiver
        confirmado — sem website, o cartão é apresentado sem ligação.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 flex max-w-4xl flex-col gap-6 rounded-xl border border-border-subtle bg-surface p-4 md:flex-row">
        <div className="flex-1 space-y-3">
          <p className="text-sm font-semibold text-foreground">{editingId ? "Editar entidade" : "Nova entidade"}</p>
          <div>
            <label htmlFor="partner-name" className="mb-1 block text-xs font-medium text-foreground/70">Nome oficial</label>
            <input id="partner-name" required minLength={2} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} className={inputClass} />
          </div>
          <div>
            <label htmlFor="partner-website" className="mb-1 block text-xs font-medium text-foreground/70">Website oficial (opcional)</label>
            <input
              id="partner-website"
              type="url"
              value={form.website}
              onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
              placeholder="https://..."
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="partner-description" className="mb-1 block text-xs font-medium text-foreground/70">Descrição interna (opcional)</label>
            <input id="partner-description" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className={inputClass} />
          </div>
          <div>
            <label htmlFor="partner-order" className="mb-1 block text-xs font-medium text-foreground/70">Ordem de apresentação</label>
            <input id="partner-order" type="number" value={form.order} onChange={(e) => setForm((f) => ({ ...f, order: Number(e.target.value) }))} className={`${inputClass} w-24`} />
          </div>
          <div>
            <label htmlFor="partner-logo" className="mb-1 block text-xs font-medium text-foreground/70">
              {form.logo ? "Substituir logótipo" : "Logótipo"} (PNG, WebP ou JPEG, de preferência com fundo transparente)
            </label>
            <input
              id="partner-logo"
              type="file"
              accept="image/png,image/webp,image/jpeg"
              onChange={(e) => e.target.files?.[0] && handleUpload(e.target.files[0])}
              className="text-sm"
            />
            {uploading ? <p className="mt-1 text-xs text-foreground/50">A carregar...</p> : null}
          </div>
          <div className="flex items-center gap-3 pt-1">
            <button type="submit" disabled={saving || uploading} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
              {saving ? "A guardar..." : editingId ? "Guardar alterações" : "Criar entidade"}
            </button>
            {editingId ? (
              <button type="button" onClick={resetForm} className="text-sm font-medium text-foreground/60 hover:underline">
                Cancelar
              </button>
            ) : null}
          </div>
          {error ? <p className="text-sm text-red-500">{error}</p> : null}
          {notice ? <p className="text-sm text-brand-700">{notice}</p> : null}
        </div>
        <div className="shrink-0">
          <p className="mb-2 text-xs font-medium text-foreground/70">Pré-visualização do cartão</p>
          <LogoPreview logo={form.logo} name={form.name} />
        </div>
      </form>

      <div className="mt-6 space-y-2">
        {loading ? (
          <p className="text-sm text-foreground/40">A carregar...</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-foreground/40">
            Nenhuma entidade registada. Enquanto a lista estiver vazia, o portal mostra o catálogo oficial do Grupo ENDIAMA.
          </p>
        ) : (
          [...rows]
            .sort((a, b) => a.order - b.order)
            .map((row) => {
              const vis = visibility(row);
              return (
                <div key={row.id} className="flex flex-wrap items-center gap-4 rounded-xl border border-border-subtle bg-surface p-3">
                  <div className="flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-neutral-200 bg-white p-1.5">
                    {hasLogo(row.logo) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={logoSrc(row.logo)} alt={row.name} className="max-h-11 max-w-full object-contain" />
                    ) : (
                      <span className="text-[10px] text-neutral-400">sem logótipo</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{row.name}</p>
                    <p className="truncate text-xs text-foreground/50">
                      {row.website || "sem website"} · ordem {row.order} ·{" "}
                      <span className={vis.tone === "ok" ? "text-brand-700" : vis.tone === "warn" ? "text-amber-600" : "text-foreground/50"}>{vis.label}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button type="button" aria-label={`Subir ${row.name}`} onClick={() => handleReorder(row, -1)} className="rounded-md border border-border-subtle px-2 py-1 text-xs text-foreground/60 hover:border-brand-500">
                      ↑
                    </button>
                    <button type="button" aria-label={`Descer ${row.name}`} onClick={() => handleReorder(row, 1)} className="rounded-md border border-border-subtle px-2 py-1 text-xs text-foreground/60 hover:border-brand-500">
                      ↓
                    </button>
                    <button type="button" onClick={() => startEdit(row)} className="rounded-md border border-border-subtle px-2.5 py-1 text-xs font-medium text-foreground/70 hover:border-brand-500">
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(row)}
                      title={row.status === "ACTIVE" ? "Clique para desactivar" : "Clique para activar"}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium ${row.status === "ACTIVE" ? "bg-brand-600/10 text-brand-700" : "bg-foreground/10 text-foreground/50"}`}
                    >
                      {row.status === "ACTIVE" ? "Activa" : "Inactiva"}
                    </button>
                    <button type="button" onClick={() => handleDelete(row)} className="text-xs font-medium text-red-500 hover:underline">
                      Remover
                    </button>
                  </div>
                </div>
              );
            })
        )}
      </div>
    </div>
  );
}
