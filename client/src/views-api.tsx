// KYVA API PÚBLICA (fase 5) — panel de claves de API y documentación.
//
// El panel vive en Mi cuenta → Claves de API (ruta "apiKeys", solo
// con sesión). La documentación es pública (ruta "apiDocs", enlazada
// desde el pie de página y desde Ayuda): explica cómo crear una
// clave, cómo llamar con Authorization: Bearer, los endpoints, los
// límites y los errores. Todo en ES/EN, claro y oscuro (variables
// --surface / --text / --border del tema, como el resto del sitio).

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api } from "./api";
import type { Shell } from "./types";
import { EmptyState, fmtDateTime } from "./ui";
import { t } from "./i18n";

function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h1 className="text-3xl font-extrabold tracking-tight text-[var(--text)]">{title}</h1>
      {sub ? <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">{sub}</p> : null}
    </div>
  );
}

const inputCls =
  "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";

export function ApiKeysPanel({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ["apiKeys", userId], queryFn: () => api.listApiKeys({ userId }) });
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<{ kind: "revoke" | "regen"; id: number } | null>(null);

  const create = useMutation({
    mutationFn: async () => await api.createApiKey({ userId, name: name.trim() }),
    onSuccess: (r) => {
      setNewKey(r.apiKey);
      setCopied(false);
      setName("");
      setError("");
      void qc.invalidateQueries({ queryKey: ["apiKeys", userId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t("api.createBtn")),
  });
  const revoke = useMutation({
    mutationFn: async (keyId: number) => await api.revokeApiKey({ userId, keyId }),
    onSuccess: () => {
      setConfirm(null);
      void qc.invalidateQueries({ queryKey: ["apiKeys", userId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t("api.revoke")),
  });
  const regen = useMutation({
    mutationFn: async (keyId: number) => await api.regenerateApiKey({ userId, keyId }),
    onSuccess: (r) => {
      setNewKey(r.apiKey);
      setCopied(false);
      setConfirm(null);
      setError("");
      void qc.invalidateQueries({ queryKey: ["apiKeys", userId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : t("api.regen")),
  });

  const copyNewKey = async () => {
    try {
      await navigator.clipboard.writeText(newKey);
      setCopied(true);
    } catch {
      // Portapapeles no disponible: el valor sigue visible para copiarlo a mano.
    }
  };

  const list = keys.data?.keys ?? [];
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <PageTitle title={t("api.title")} sub={t("api.sub")} />
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => shell.go({ name: "apiDocs" })}
          className="inline-flex items-center gap-2 rounded-full bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
        >
          <BookOpen size={16} aria-hidden="true" /> {t("api.goDocs")}
        </button>
      </div>

      {newKey && (
        <div className="mt-6 rounded-[var(--radius)] border-2 border-[var(--green)] bg-[var(--green-soft)] p-5" role="status">
          <p className="flex items-center gap-2 font-extrabold text-[var(--text)]">
            <ShieldCheck size={18} className="text-[var(--green)]" aria-hidden="true" /> {t("api.newTitle")}
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{t("api.newBody")}</p>
          <p className="mt-3 break-all rounded-xl bg-[var(--surface)] px-4 py-3 font-mono text-sm font-bold text-[var(--text)]">{newKey}</p>
          <button
            type="button"
            onClick={() => void copyNewKey()}
            className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90"
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            {copied ? t("api.copied") : t("api.copy")}
          </button>
        </div>
      )}

      <section aria-labelledby="api-create-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="api-create-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
          <KeyRound size={18} className="text-[var(--accent)]" aria-hidden="true" /> {t("api.createBtn")}
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {t("api.maxNote")} {t("api.limitNote")}
        </p>
        <form
          className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) return;
            create.mutate();
          }}
        >
          <div className="min-w-0 flex-1">
            <label htmlFor="api-key-name" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">
              {t("api.createLabel")}
            </label>
            <input
              id="api-key-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("api.createPh")}
              maxLength={60}
              className={inputCls}
            />
          </div>
          <button
            type="submit"
            disabled={create.isPending || name.trim().length < 2}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            <Plus size={16} aria-hidden="true" /> {create.isPending ? "…" : t("api.createBtn")}
          </button>
        </form>
        {error && (
          <p className="mt-3 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">
            {error}
          </p>
        )}
      </section>

      <section aria-labelledby="api-list-h" className="mt-6">
        <h2 id="api-list-h" className="text-lg font-extrabold text-[var(--text)]">{t("api.keysTitle")}</h2>
        {keys.isPending && <p className="mt-3 text-sm text-[var(--dim)]">…</p>}
        {keys.data && list.length === 0 && (
          <div className="mt-3">
            <EmptyState title={t("api.empty")} body={t("api.emptyHint")} />
          </div>
        )}
        <div className="mt-3 grid gap-3">
          {list.map((k) => (
            <article key={k.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-extrabold text-[var(--text)]">{k.name}</p>
                  <p className="mt-0.5 break-all font-mono text-sm text-[var(--dim)]">
                    {k.keyPrefix}…{k.keyLast4}
                  </p>
                  <p className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
                    <span
                      className={`rounded-full px-2.5 py-1 ${
                        k.status === "active"
                          ? "bg-[var(--green-soft)] text-[var(--green)]"
                          : "bg-[var(--surface-2)] text-[var(--faint)]"
                      }`}
                    >
                      {k.status === "active" ? t("api.active") : t("api.revoked")}
                    </span>
                    <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[var(--accent-strong)]">
                      {t("api.readOnly")}
                    </span>
                  </p>
                  <p className="mt-2 text-xs font-semibold text-[var(--faint)]">
                    {t("api.lastUsed")}: {k.lastUsedAt ? fmtDateTime(k.lastUsedAt) : t("api.never")} · {t("api.today")}:{" "}
                    {k.requestsToday} · {fmtDateTime(k.createdAt)}
                  </p>
                </div>
                {k.status === "active" && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "regen", id: k.id })}
                      disabled={regen.isPending}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
                    >
                      <RefreshCw size={15} aria-hidden="true" /> {t("api.regen")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "revoke", id: k.id })}
                      disabled={revoke.isPending}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--red)] px-3.5 py-2.5 text-sm font-bold text-[var(--red)] transition hover:bg-[var(--red-soft)] disabled:opacity-50"
                    >
                      <Trash2 size={15} aria-hidden="true" /> {t("api.revoke")}
                    </button>
                  </div>
                )}
              </div>
              {confirm?.id === k.id && (
                <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-4" role="alert">
                  <p className="text-sm font-semibold text-[var(--text)]">
                    {confirm.kind === "revoke" ? t("api.revokeSure") : t("api.regenSure")}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm.kind === "revoke") revoke.mutate(k.id);
                        else regen.mutate(k.id);
                      }}
                      disabled={revoke.isPending || regen.isPending}
                      className="rounded-xl bg-[var(--red)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
                    >
                      {confirm.kind === "revoke" ? t("api.revokeConfirm") : t("api.regenConfirm")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirm(null)}
                      className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]"
                    >
                      {t("api.cancel")}
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export function ApiDocsPage({ shell }: { shell: Shell }) {
  const base = typeof window !== "undefined" ? window.location.origin : "https://kyvaagency-eight.vercel.app";
  const endpoints: Array<{ method: string; path: string; desc: string }> = [
    { method: "GET", path: "/api/v1/health", desc: t("api.docsEpHealth") },
    { method: "GET", path: "/api/v1/professionals?category=&country=&query=&limit=20&offset=0", desc: t("api.docsEpPros") },
    { method: "GET", path: "/api/v1/professionals/{id}", desc: t("api.docsEpPro") },
    { method: "GET", path: "/api/v1/requests?category=&country=&query=&limit=20&offset=0", desc: t("api.docsEpReqs") },
    { method: "GET", path: "/api/v1/requests/{id}", desc: t("api.docsEpReq") },
    { method: "GET", path: "/api/v1/categories", desc: t("api.docsEpCats") },
  ];
  const errors: Array<{ code: string; desc: string }> = [
    { code: "400", desc: t("api.docsErr400") },
    { code: "401", desc: t("api.docsErr401") },
    { code: "404", desc: t("api.docsErr404") },
    { code: "429", desc: t("api.docsErr429") },
  ];
  const example = `curl ${base}/api/v1/professionals?limit=5 \\
  -H "Authorization: Bearer kyva_live_TU_CLAVE_AQUI"`;
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <PageTitle title={t("api.docsTitle")} sub={t("api.docsSub")} />
      <div className="mt-4">
        <button
          type="button"
          onClick={() => shell.go(shell.user ? { name: "apiKeys" } : { name: "login" })}
          className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
        >
          <KeyRound size={16} aria-hidden="true" /> {t("api.goKeys")} <ArrowRight size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="mt-7 grid gap-4 md:grid-cols-3">
        {[
          { title: t("api.docsStep1T"), body: t("api.docsStep1B") },
          { title: t("api.docsStep2T"), body: t("api.docsStep2B") },
          { title: t("api.docsStep3T"), body: t("api.docsStep3B") },
        ].map((s) => (
          <div key={s.title} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-extrabold text-[var(--text)]">{s.title}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{s.body}</p>
          </div>
        ))}
      </div>

      <section aria-labelledby="api-docs-endpoints-h" className="mt-8">
        <h2 id="api-docs-endpoints-h" className="text-xl font-extrabold text-[var(--text)]">{t("api.docsEndpoints")}</h2>
        <div className="mt-3 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full min-w-[560px] text-left text-sm">
            <tbody>
              {endpoints.map((e) => (
                <tr key={e.path} className="border-b border-[var(--border)] last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 font-extrabold text-[var(--green)]">{e.method}</td>
                  <td className="break-all px-4 py-3 font-mono text-xs font-bold text-[var(--text)]">{e.path}</td>
                  <td className="px-4 py-3 text-[var(--dim)]">{e.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="api-docs-example-h" className="mt-8">
        <h2 id="api-docs-example-h" className="text-xl font-extrabold text-[var(--text)]">{t("api.docsExample")}</h2>
        <pre className="mt-3 overflow-x-auto rounded-[var(--radius)] bg-[var(--navy)] p-4 font-mono text-xs leading-relaxed text-white sm:text-sm">
          {example}
        </pre>
      </section>

      <section aria-labelledby="api-docs-filters-h" className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="api-docs-filters-h" className="text-lg font-extrabold text-[var(--text)]">{t("api.docsFilters")}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("api.docsFiltersB")}</p>
      </section>

      <section aria-labelledby="api-docs-limits-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="api-docs-limits-h" className="text-lg font-extrabold text-[var(--text)]">{t("api.docsLimits")}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("api.docsLimitsB")}</p>
      </section>

      <section aria-labelledby="api-docs-errors-h" className="mt-6">
        <h2 id="api-docs-errors-h" className="text-xl font-extrabold text-[var(--text)]">{t("api.docsErrors")}</h2>
        <div className="mt-3 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full min-w-[420px] text-left text-sm">
            <tbody>
              {errors.map((e) => (
                <tr key={e.code} className="border-b border-[var(--border)] last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 font-extrabold text-[var(--red)]">{e.code}</td>
                  <td className="px-4 py-3 text-[var(--dim)]">{e.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="api-docs-privacy-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="api-docs-privacy-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
          <ShieldCheck size={18} className="text-[var(--accent)]" aria-hidden="true" /> {t("api.docsPrivacy")}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("api.docsPrivacyB")}</p>
      </section>
    </div>
  );
}
