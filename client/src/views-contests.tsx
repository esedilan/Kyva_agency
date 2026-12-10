// KYVA CONCURSOS (fase 4) — tablero público, detalle con participaciones,
// publicación con pago del premio en escrow y panel de KYVA ADMIN.
//
// Texto grande y claro, botones grandes, siguiente paso obvio y lenguaje
// sencillo (criterio del dueño: usable por personas mayores).

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Clock, Flag, MessageCircle, ShieldCheck, Trophy } from "lucide-react";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import type { Shell } from "./types";
import { Chip, EmptyState, FIELDS, fmtDate, money, money2 } from "./ui";
import { getLang, t } from "./i18n";

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
const labelCls = "text-sm font-bold text-[var(--text)]";
const bigBtn = "rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_10px_24px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-95 disabled:opacity-50";
const ghostBtn = "rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)] active:scale-95 disabled:opacity-50";

type Contest = ApiResponse<typeof api, "listContests">["contests"][number];
type ContestEntry = ApiResponse<typeof api, "getContest">["entries"][number];

function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h1 className="text-3xl font-extrabold text-[var(--text)]">{title}</h1>
      {sub && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{sub}</p>}
    </div>
  );
}

export function contestStatusLabel(status: string): string {
  return status === "open" ? t("contest.statusOpen")
    : status === "judging" ? t("contest.statusJudging")
    : status === "awarded" ? t("contest.statusAwarded")
    : status === "draft" ? t("contest.statusDraft")
    : status === "in_review" ? t("contest.statusInReview")
    : status === "cancelled" ? t("contest.statusCancelled")
    : status === "closed_no_winner" ? t("contest.statusClosedNoWinner")
    : status;
}

function escrowLabel(status: string): string {
  return status === "held" ? t("contest.escrowHeld")
    : status === "released" ? t("contest.escrowReleased")
    : status === "refunded" ? t("contest.escrowRefunded")
    : "";
}

function ContestCard({ contest, onOpen }: { contest: Contest; onOpen: (id: number) => void }) {
  return (
    <article className="flex h-full flex-col rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={contest.status === "open" ? "green" : contest.status === "awarded" ? "blue" : "amber"}>{contestStatusLabel(contest.status)}</Chip>
        <span className="text-xs font-bold text-[var(--dim)]">{contest.category}{contest.specialty ? ` · ${contest.specialty}` : ""}</span>
      </div>
      <h2 className="mt-3 text-lg font-extrabold leading-snug text-[var(--text)]">{contest.title}</h2>
      <p className="mt-1 line-clamp-3 text-sm leading-relaxed text-[var(--dim)]">{contest.description}</p>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-[var(--surface-2)] px-2 py-2.5">
          <p className="text-base font-extrabold text-[var(--text)]">{money(contest.prizeMxn)}</p>
          <p className="mt-0.5 text-[11px] font-bold text-[var(--faint)]">{t("contest.prize")}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] px-2 py-2.5">
          <p className="text-base font-extrabold text-[var(--text)]">{contest.entryCount}</p>
          <p className="mt-0.5 text-[11px] font-bold text-[var(--faint)]">{t("contest.entries")}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] px-2 py-2.5">
          <p className="text-sm font-extrabold text-[var(--text)]">{fmtDate(contest.deadlineAt)}</p>
          <p className="mt-0.5 text-[11px] font-bold text-[var(--faint)]">{t("contest.deadline")}</p>
        </div>
      </div>
      {contest.winnerName && (
        <p className="mt-3 flex items-center gap-1.5 text-sm font-bold text-[var(--text)]">
          <Trophy size={16} className="text-[var(--amber)]" aria-hidden="true" /> {t("contest.winner")}: {contest.winnerName}
        </p>
      )}
      <button type="button" onClick={() => onOpen(contest.id)} className={`${bigBtn} mt-4 w-full`}>{t("contest.view")}</button>
    </article>
  );
}

// ---------------- Tablero público + mis concursos ----------------

export function ContestsBoard({ shell }: { shell: Shell }) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const list = useQuery({
    queryKey: ["contests", { category, query, status }],
    queryFn: () => api.listContests({ category, query, status: status as "" | "open" | "judging" | "awarded" }),
  });
  const mine = useQuery({
    queryKey: ["myContests", shell.user?.id],
    queryFn: () => api.myContests({ userId: shell.user!.id }),
    enabled: !!shell.user,
  });
  return (
    <div className="mx-auto max-w-6xl px-4 pb-8 pt-6 sm:pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageTitle title={t("contest.title")} sub={t("contest.sub")} />
        <button type="button" onClick={() => shell.go(shell.user ? { name: "publishContest" } : { name: "login" })} className={bigBtn}>{t("contest.publish")}</button>
      </div>

      <section aria-label={t("contest.howTitle")} className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-lg font-extrabold text-[var(--text)]">{t("contest.howTitle")}</h2>
        <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[var(--dim)]">
          <li>{t("contest.how1")}</li>
          <li>{t("contest.how2")}</li>
          <li>{t("contest.how3")}</li>
          <li>{t("contest.how4")}</li>
        </ul>
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={getLang() === "en" ? "Search contests…" : "Buscar concursos…"}
          className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm font-semibold text-[var(--text)]"
          aria-label={getLang() === "en" ? "Search contests" : "Buscar concursos"}
        />
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-sm font-bold text-[var(--text)]" aria-label={t("contest.fCategory")}>
          <option value="">{getLang() === "en" ? "All categories" : "Todas las categorías"}</option>
          {boot.data?.categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-sm font-bold text-[var(--text)]" aria-label={getLang() === "en" ? "Status" : "Estado"}>
          <option value="">{getLang() === "en" ? "All statuses" : "Todos los estados"}</option>
          <option value="open">{t("contest.statusOpen")}</option>
          <option value="judging">{t("contest.statusJudging")}</option>
          <option value="awarded">{t("contest.statusAwarded")}</option>
        </select>
      </div>

      {list.isPending && <p className="mt-6 text-sm text-[var(--dim)]">{getLang() === "en" ? "Loading contests…" : "Cargando concursos…"}</p>}
      {list.data && list.data.contests.length === 0 && (
        <div className="mt-6"><EmptyState title={t("contest.empty")} body={t("contest.emptyHint")} /></div>
      )}
      <div className="mt-6 grid items-stretch gap-4 md:grid-cols-2">
        {list.data?.contests.map((c) => (
          <ContestCard key={c.id} contest={c} onOpen={(id) => shell.go({ name: "contest", contestId: id })} />
        ))}
      </div>

      {shell.user && mine.data && (mine.data.mine.length > 0 || mine.data.entered.length > 0) && (
        <section aria-labelledby="my-contests-h" className="mt-10">
          <h2 id="my-contests-h" className="text-xl font-extrabold text-[var(--text)]">{t("contest.myContests")}</h2>
          {mine.data.mine.length > 0 && (
            <div className="mt-4 grid items-stretch gap-4 md:grid-cols-2">
              {mine.data.mine.map((c) => <ContestCard key={c.id} contest={c} onOpen={(id) => shell.go({ name: "contest", contestId: id })} />)}
            </div>
          )}
          {mine.data.entered.length > 0 && (
            <>
              <h3 className="mt-6 text-lg font-extrabold text-[var(--text)]">{t("contest.myEntries")}</h3>
              <div className="mt-4 grid items-stretch gap-4 md:grid-cols-2">
                {mine.data.entered.map((c) => <ContestCard key={c.id} contest={c} onOpen={(id) => shell.go({ name: "contest", contestId: id })} />)}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

// ---------------- Publicar concurso + pagar premio ----------------

export function PublishContest({ shell }: { shell: Shell }) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ id: number; status: string; totalMxn: number; ivaMxn: number } | null>(null);
  const [paid, setPaid] = useState(false);
  const [form, setForm] = useState({ title: "", category: "", specialty: "", description: "", rules: "", prize: "", deadline: "" });
  const prizeNum = Number(form.prize || 0);
  const ivaNum = Math.round(prizeNum * 0.16 * 100) / 100;
  const totalNum = Math.round((prizeNum + ivaNum) * 100) / 100;

  const create = useMutation({
    mutationFn: async () => await api.createContest({
      clientId: shell.user!.id,
      title: form.title,
      category: form.category,
      specialty: form.specialty,
      description: form.description,
      rules: form.rules,
      prizeMxn: prizeNum,
      deadlineAt: new Date(`${form.deadline}T23:59:59`).toISOString(),
    }),
    onSuccess: (r) => { setCreated(r); qc.invalidateQueries({ queryKey: ["contests"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo crear el concurso."),
  });
  const pay = useMutation({
    mutationFn: async () => await api.payContestPrize({ contestId: created!.id, userId: shell.user!.id }),
    onSuccess: () => { setPaid(true); qc.invalidateQueries({ queryKey: ["contests"] }); qc.invalidateQueries({ queryKey: ["contest", created!.id] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo pagar el premio."),
  });

  if (!shell.user) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <EmptyState title={t("contest.loginToPublish")} body={t("contest.sub")}>
          <button type="button" onClick={() => shell.go({ name: "login" })} className={`${bigBtn} mt-4`}>{t("nav.login")}</button>
        </EmptyState>
      </div>
    );
  }

  if (created && paid) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <EmptyState title={t("contest.paidOk")} body={t("contest.how3")}>
          <button type="button" onClick={() => shell.go({ name: "contest", contestId: created.id })} className={`${bigBtn} mt-4`}>{t("contest.view")}</button>
        </EmptyState>
      </div>
    );
  }

  if (created && created.status === "in_review") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <EmptyState title={t("contest.createdReview")} body={t("contest.inReviewNote")}>
          <button type="button" onClick={() => shell.go({ name: "contests" })} className={`${ghostBtn} mt-4`}>{t("contest.back")}</button>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <PageTitle title={t("contest.publish")} sub={t("contest.sub")} />
      {created && (
        <section aria-labelledby="pay-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 id="pay-h" className="text-xl font-extrabold text-[var(--text)]">{t("contest.payTitle")}</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("contest.payBody")}</p>
          <dl className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between gap-3"><dt className="font-semibold text-[var(--dim)]">{t("contest.prize")}</dt><dd className="font-extrabold text-[var(--text)]">{money2(prizeNum)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="font-semibold text-[var(--dim)]">IVA 16%</dt><dd className="font-extrabold text-[var(--text)]">{money2(created.ivaMxn)}</dd></div>
            <div className="flex justify-between gap-3 border-t border-[var(--border)] pt-2"><dt className="font-bold text-[var(--text)]">{t("contest.totalToPay")}</dt><dd className="font-extrabold text-[var(--text)]">{money2(created.totalMxn)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="font-semibold text-[var(--dim)]">{t("contest.winnerGets")}</dt><dd className="font-bold text-[var(--text)]">{money(Math.round(prizeNum * 0.95))}</dd></div>
            <div className="flex justify-between gap-3"><dt className="font-semibold text-[var(--dim)]">{t("contest.kyvaGets")}</dt><dd className="font-bold text-[var(--text)]">{money(Math.round(prizeNum * 0.05))}</dd></div>
          </dl>
          <p className="mt-3 text-xs font-semibold text-[var(--dim)]">{t("contest.testNote")}</p>
          {error && <p className="mt-3 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <button type="button" onClick={() => { setError(""); pay.mutate(); }} disabled={pay.isPending} className={`${bigBtn} mt-4 w-full`}>{pay.isPending ? t("contest.paying") : t("contest.payPrize")}</button>
        </section>
      )}
      {!created && (
        <form
          onSubmit={(e: FormEvent) => { e.preventDefault(); setError(""); create.mutate(); }}
          className="mt-6 space-y-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5"
        >
          <div>
            <label htmlFor="ct-title" className={labelCls}>{t("contest.fTitle")}</label>
            <input id="ct-title" {...FIELDS.createContest.title} required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t("contest.fTitlePh")} className={inputCls} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ct-category" className={labelCls}>{t("contest.fCategory")}</label>
              <select id="ct-category" {...FIELDS.createContest.category} required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputCls}>
                <option value="">{getLang() === "en" ? "Choose a category" : "Elige una categoría"}</option>
                {boot.data?.categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ct-specialty" className={labelCls}>{t("contest.fSpecialty")}</label>
              <input id="ct-specialty" {...FIELDS.createContest.specialty} value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} className={inputCls} />
            </div>
          </div>
          <div>
            <label htmlFor="ct-desc" className={labelCls}>{t("contest.fDesc")}</label>
            <textarea id="ct-desc" {...FIELDS.createContest.description} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={4} placeholder={t("contest.fDescPh")} className={inputCls} />
          </div>
          <div>
            <label htmlFor="ct-rules" className={labelCls}>{t("contest.fRules")}</label>
            <textarea id="ct-rules" {...FIELDS.createContest.rules} value={form.rules} onChange={(e) => setForm({ ...form, rules: e.target.value })} rows={4} placeholder={t("contest.fRulesPh")} className={inputCls} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ct-prize" className={labelCls}>{t("contest.fPrize")}</label>
              <input id="ct-prize" {...FIELDS.createContest.prizeMxn} type="number" inputMode="numeric" min={500} required value={form.prize} onChange={(e) => setForm({ ...form, prize: e.target.value })} placeholder="5000" className={inputCls} />
              {prizeNum >= 500 && (
                <p className="mt-1.5 text-xs font-semibold leading-relaxed text-[var(--dim)]">
                  {t("contest.totalToPay")}: {money2(totalNum)} · {t("contest.winnerGets")}: {money(Math.round(prizeNum * 0.95))}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="ct-deadline" className={labelCls}>{t("contest.fDeadline")}</label>
              <input id="ct-deadline" type="date" required value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} className={inputCls} />
            </div>
          </div>
          <p className="text-xs font-semibold leading-relaxed text-[var(--dim)]">{t("contest.prizeNote")}</p>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <button type="submit" disabled={create.isPending} className={`${bigBtn} w-full`}>{create.isPending ? t("contest.creating") : t("contest.create")}</button>
        </form>
      )}
    </div>
  );
}

// ---------------- Detalle del concurso ----------------

function EntryCard({ shell, contestId, entry, isOwner, isMine, onChanged }: {
  shell: Shell; contestId: number; entry: ContestEntry; isOwner: boolean; isMine: boolean; onChanged: () => void;
}) {
  const [comment, setComment] = useState("");
  const [notice, setNotice] = useState("");
  const detail = useQuery({ queryKey: ["contest", contestId], queryFn: () => api.getContest({ contestId, viewerId: shell.user?.id ?? 0 }) });
  const comments = (detail.data?.comments ?? []).filter((c) => c.entryId === entry.id);
  const addComment = useMutation({
    mutationFn: async (kind: "comment" | "revision_request") =>
      await api.addContestComment({ userId: shell.user!.id, contestId, entryId: entry.id, kind, body: comment }),
    onSuccess: () => { setComment(""); setNotice(""); onChanged(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo enviar."),
  });
  const pick = useMutation({
    mutationFn: async () => await api.pickContestWinner({ userId: shell.user!.id, contestId, entryId: entry.id }),
    onSuccess: () => onChanged(),
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo elegir."),
  });
  return (
    <article className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-extrabold text-[var(--text)]">{entry.title}</h3>
          <p className="mt-0.5 text-sm font-semibold text-[var(--dim)]">{entry.professionalName}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {entry.status === "winner" && <Chip tone="green"><Trophy size={13} aria-hidden="true" /> {t("contest.entryWinner")}</Chip>}
          {entry.status === "not_selected" && <Chip tone="neutral">{t("contest.entryNotSelected")}</Chip>}
          {entry.status === "flagged" && <Chip tone="amber">{t("contest.entryInReview")}</Chip>}
          {entry.status === "rejected" && <Chip tone="red">{t("contest.entryRejected")}</Chip>}
        </div>
      </div>
      {entry.imageUrl && <img src={entry.imageUrl} alt={entry.title} className="mt-3 max-h-72 w-full rounded-xl object-cover" loading="lazy" />}
      <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{entry.description}</p>

      {isOwner && entry.status === "submitted" && (
        <button type="button" onClick={() => pick.mutate()} disabled={pick.isPending} className={`${bigBtn} mt-4`}>
          <Award size={16} className="mr-1.5 inline" aria-hidden="true" /> {pick.isPending ? t("contest.picking") : t("contest.pickWinner")}
        </button>
      )}

      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <h4 className="flex items-center gap-1.5 text-sm font-extrabold text-[var(--text)]"><MessageCircle size={16} aria-hidden="true" /> {t("contest.comments")}</h4>
        {comments.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">{t("contest.noComments")}</p>}
        <ul className="mt-2 space-y-2">
          {comments.map((c) => (
            <li key={c.id} className="rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
              <p className="text-xs font-extrabold text-[var(--text)]">{c.userName} {c.kind === "revision_request" ? `· ${t("contest.askRevision")}` : ""}</p>
              <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">{c.body}</p>
            </li>
          ))}
        </ul>
        {(isOwner || isMine) && shell.user && (
          <form
            className="mt-3"
            onSubmit={(e: FormEvent) => { e.preventDefault(); if (comment.trim()) addComment.mutate("comment"); }}
          >
            <label htmlFor={`cm-${entry.id}`} className="sr-only">{t("contest.commentPh")}</label>
            <textarea id={`cm-${entry.id}`} value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder={t("contest.commentPh")} className={inputCls} />
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="submit" disabled={addComment.isPending || !comment.trim()} className={bigBtn}>{t("contest.sendComment")}</button>
              {isOwner && (
                <button type="button" disabled={addComment.isPending || !comment.trim()} onClick={() => { if (comment.trim()) addComment.mutate("revision_request"); }} className={ghostBtn}>{t("contest.askRevision")}</button>
              )}
            </div>
          </form>
        )}
        {notice && <p className="mt-2 rounded-lg bg-[var(--red-soft)] px-3 py-2 text-sm font-semibold text-[var(--red)]" role="alert">{notice}</p>}
      </div>
    </article>
  );
}

export function ContestDetail({ shell, contestId }: { shell: Shell; contestId: number }) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [entryForm, setEntryForm] = useState({ title: "", description: "" });
  const [entryFile, setEntryFile] = useState<File | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const detail = useQuery({ queryKey: ["contest", contestId], queryFn: () => api.getContest({ contestId, viewerId: shell.user?.id ?? 0 }) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["contest", contestId] }); qc.invalidateQueries({ queryKey: ["contests"] }); };
  const contest = detail.data?.contest;
  const isOwner = !!shell.user && contest?.clientId === shell.user.id;
  const isWinner = !!shell.user && contest?.winnerId === shell.user.id;
  const myEntries = detail.data?.myEntries ?? [];
  const entriesLeft = Math.max(0, 3 - myEntries.filter((e) => e.status !== "removed").length);
  const hasPlan = shell.hasPlan("professional") || shell.hasPlan("company");

  const pay = useMutation({
    mutationFn: async () => await api.payContestPrize({ contestId, userId: shell.user!.id }),
    onSuccess: () => { setNotice(t("contest.paidOk")); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo pagar el premio."),
  });
  const close = useMutation({
    mutationFn: async () => await api.closeContestEntries({ userId: shell.user!.id, contestId }),
    onSuccess: () => refresh(),
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo cerrar."),
  });
  const cancel = useMutation({
    mutationFn: async () => await api.cancelContest({ userId: shell.user!.id, contestId, reason: cancelReason.trim() || "Cancelado por el cliente." }),
    onSuccess: () => { setNotice(t("contest.cancelledOk")); setShowCancel(false); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo cancelar."),
  });
  const submitEntry = useMutation({
    mutationFn: async () => {
      let image: { dataBase64: string; mimeType: string } | undefined;
      if (entryFile) {
        const enc = await fileToBase64(entryFile);
        image = { dataBase64: enc.dataBase64, mimeType: entryFile.type };
      }
      return await api.submitContestEntry({ professionalId: shell.user!.id, contestId, title: entryForm.title, description: entryForm.description, image });
    },
    onSuccess: (r) => {
      setNotice(r.moderationStatus === "flagged" ? t("contest.entryReview") : t("contest.entryOk"));
      setEntryForm({ title: "", description: "" }); setEntryFile(null); refresh();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo enviar la participación."),
  });
  const claim = useMutation({
    mutationFn: async () => await api.claimContestSettlementToWallet({ userId: shell.user!.id }),
    onSuccess: (r) => { setNotice(r.claimedMxn > 0 ? t("contest.claimedOk") : ""); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo reclamar el premio."),
  });
  const report = useMutation({
    mutationFn: async () => await api.reportTarget({ reporterId: shell.user!.id, targetType: "contest", targetId: contestId, reason: "Contenido de este concurso que creo que KYVA debe revisar." }),
    onSuccess: () => setNotice(t("contest.reportedOk")),
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo reportar."),
  });

  if (detail.isPending) return <div className="mx-auto max-w-4xl px-4 py-10 text-sm text-[var(--dim)]">{getLang() === "en" ? "Loading contest…" : "Cargando concurso…"}</div>;
  if (detail.error || !contest) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <EmptyState title={t("contest.notFound")} body={detail.error instanceof Error ? detail.error.message : ""}>
          <button type="button" onClick={() => shell.go({ name: "contests" })} className={`${ghostBtn} mt-4`}>{t("contest.back")}</button>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-10 pt-6 sm:pt-8">
      <button type="button" onClick={() => shell.go({ name: "contests" })} className="text-sm font-bold text-[var(--accent-strong)]">← {t("contest.back")}</button>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Chip tone={contest.status === "open" ? "green" : contest.status === "awarded" ? "blue" : "amber"}>{contestStatusLabel(contest.status)}</Chip>
        {escrowLabel(contest.escrowStatus) && <Chip tone="neutral"><ShieldCheck size={13} aria-hidden="true" /> {escrowLabel(contest.escrowStatus)}</Chip>}
        <span className="text-xs font-bold text-[var(--dim)]">{contest.category}{contest.specialty ? ` · ${contest.specialty}` : ""}</span>
      </div>
      <h1 className="mt-3 text-3xl font-extrabold leading-tight text-[var(--text)]">{contest.title}</h1>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">{contest.clientName} · <Clock size={13} className="inline" aria-hidden="true" /> {t("contest.deadline")}: {fmtDate(contest.deadlineAt)}</p>
      <p className="mt-3 text-base leading-relaxed text-[var(--dim)]">{contest.description}</p>

      <div className="mt-5 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-3">
          <p className="text-lg font-extrabold text-[var(--text)]">{money(contest.prizeMxn)}</p>
          <p className="mt-0.5 text-[11px] font-bold text-[var(--faint)]">{t("contest.prize")}</p>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-3">
          <p className="text-lg font-extrabold text-[var(--text)]">{money(contest.winnerNetMxn)}</p>
          <p className="mt-0.5 text-[11px] font-bold text-[var(--faint)]">{t("contest.winnerGets")}</p>
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-3">
          <p className="text-lg font-extrabold text-[var(--text)]">{contest.entryCount}</p>
          <p className="mt-0.5 text-[11px] font-bold text-[var(--faint)]">{t("contest.entries")}</p>
        </div>
      </div>

      <section aria-labelledby="rules-h" className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="rules-h" className="text-lg font-extrabold text-[var(--text)]">{t("contest.rules")}</h2>
        <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-[var(--dim)]">{contest.rules}</p>
      </section>

      {contest.status === "in_review" && <p className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold text-[var(--amber)]" role="status">{t("contest.inReviewNote")}</p>}
      {contest.status === "draft" && isOwner && (
        <section aria-labelledby="pay-h" className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 id="pay-h" className="text-lg font-extrabold text-[var(--text)]">{t("contest.payTitle")}</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("contest.payBody")}</p>
          <p className="mt-2 text-sm"><span className="font-semibold text-[var(--dim)]">{t("contest.totalToPay")}: </span><span className="font-extrabold text-[var(--text)]">{money2(contest.totalMxn)}</span></p>
          <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{t("contest.testNote")}</p>
          <button type="button" onClick={() => { setError(""); pay.mutate(); }} disabled={pay.isPending} className={`${bigBtn} mt-3 w-full`}>{pay.isPending ? t("contest.paying") : t("contest.payPrize")}</button>
        </section>
      )}
      {contest.status === "draft" && !isOwner && <p className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold text-[var(--amber)]" role="status">{t("contest.draftNote")}</p>}
      {contest.winnerName && (
        <p className="mt-4 flex items-center gap-2 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-sm font-extrabold text-[var(--green)]" role="status">
          <Trophy size={18} aria-hidden="true" /> {t("contest.winner")}: {contest.winnerName} · {money(contest.winnerNetMxn)}
        </p>
      )}
      {isWinner && contest.status === "awarded" && (
        <button type="button" onClick={() => { setError(""); claim.mutate(); }} disabled={claim.isPending} className={`${bigBtn} mt-4 w-full`}>{claim.isPending ? t("contest.claiming") : t("contest.claim")}</button>
      )}
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {error && <p className="mt-4 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}

      {isOwner && (contest.status === "open" || contest.status === "judging") && (
        <div className="mt-5 flex flex-wrap gap-2">
          {contest.status === "open" && (
            <button type="button" onClick={() => { setError(""); close.mutate(); }} disabled={close.isPending} className={bigBtn}>{close.isPending ? t("contest.closing") : t("contest.closeEntries")}</button>
          )}
          <button type="button" onClick={() => setShowCancel((v) => !v)} className={ghostBtn}>{t("contest.cancel")}</button>
        </div>
      )}
      {isOwner && showCancel && (
        <form
          className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5"
          onSubmit={(e: FormEvent) => { e.preventDefault(); setError(""); cancel.mutate(); }}
        >
          <label htmlFor="ct-cancel-reason" className={labelCls}>{t("contest.cancelReason")}</label>
          <input id="ct-cancel-reason" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder={t("contest.cancelReasonPh")} className={inputCls} />
          <p className="mt-2 text-xs font-semibold text-[var(--dim)]">{t("contest.cancelConfirm")}</p>
          <button type="submit" disabled={cancel.isPending} className={`${bigBtn} mt-3 w-full`}>{t("contest.cancel")}</button>
        </form>
      )}

      <h2 className="mt-8 text-xl font-extrabold text-[var(--text)]">{t("contest.entries")}{detail.data ? ` (${detail.data.entries.length})` : ""}</h2>
      {detail.data && detail.data.entries.length === 0 && (
        <div className="mt-4"><EmptyState title={getLang() === "en" ? "No entries yet" : "Aún no hay participaciones"} body={getLang() === "en" ? "Professionals with an active membership can enter while the contest is open." : "Los profesionales con membresía activa pueden participar mientras el concurso esté abierto."} /></div>
      )}
      <div className="mt-4 space-y-4">
        {detail.data?.entries.map((e) => (
          <EntryCard key={e.id} shell={shell} contestId={contestId} entry={e} isOwner={isOwner} isMine={e.professionalId === shell.user?.id} onChanged={refresh} />
        ))}
      </div>

      {contest.status === "open" && shell.user && !isOwner && (
        <section aria-labelledby="enter-h" className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 id="enter-h" className="text-xl font-extrabold text-[var(--text)]">{t("contest.enterTitle")}</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("contest.enterDesc")} {t("contest.entriesLeft")}: {entriesLeft} / 3.</p>
          {!hasPlan ? (
            <div className="mt-4">
              <p className="rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold text-[var(--amber)]" role="status">{t("contest.needPlan")}</p>
              <button type="button" onClick={() => shell.go({ name: "plans" })} className={`${bigBtn} mt-3`}>{t("contest.getPlan")}</button>
            </div>
          ) : (
            <form
              className="mt-4 space-y-4"
              onSubmit={(e: FormEvent) => { e.preventDefault(); setError(""); submitEntry.mutate(); }}
            >
              <div>
                <label htmlFor="ce-title" className={labelCls}>{t("contest.fEntryTitle")}</label>
                <input id="ce-title" {...FIELDS.submitContestEntry.title} value={entryForm.title} onChange={(e) => setEntryForm({ ...entryForm, title: e.target.value })} placeholder={t("contest.fEntryTitlePh")} className={inputCls} />
              </div>
              <div>
                <label htmlFor="ce-desc" className={labelCls}>{t("contest.fEntryDesc")}</label>
                <textarea id="ce-desc" {...FIELDS.submitContestEntry.description} value={entryForm.description} onChange={(e) => setEntryForm({ ...entryForm, description: e.target.value })} rows={4} placeholder={t("contest.fEntryDescPh")} className={inputCls} />
              </div>
              <div>
                <label htmlFor="ce-image" className={labelCls}>{t("contest.fEntryImage")}</label>
                <input id="ce-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setEntryFile(e.target.files?.[0] ?? null)} className={`${inputCls} py-2`} />
                {entryFile && <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{entryFile.name}</p>}
              </div>
              <button type="submit" disabled={submitEntry.isPending || entriesLeft <= 0} className={`${bigBtn} w-full`}>{submitEntry.isPending ? t("contest.sending") : t("contest.sendEntry")}</button>
            </form>
          )}
        </section>
      )}
      {contest.status === "open" && !shell.user && (
        <p className="mt-8 rounded-xl bg-[var(--surface)] border border-[var(--border)] px-4 py-3 text-sm font-semibold text-[var(--dim)]">{t("contest.loginToEnter")}</p>
      )}

      {shell.user && !isOwner && (
        <button type="button" onClick={() => { setError(""); report.mutate(); }} disabled={report.isPending} className={`${ghostBtn} mt-8`}>
          <Flag size={15} className="mr-1.5 inline" aria-hidden="true" /> {t("contest.report")}
        </button>
      )}
    </div>
  );
}

// ---------------- Panel de KYVA ADMIN ----------------

export function AdminContests({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [resolution, setResolution] = useState<Record<number, string>>({});
  const [decision, setDecision] = useState<Record<number, "refund" | "award_entry">>({});
  const [newWinner, setNewWinner] = useState<Record<number, string>>({});
  const data = useQuery({ queryKey: ["adminContests", adminId], queryFn: () => api.adminContestOverview({ adminId }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["adminContests", adminId] });
  const moderate = useMutation({
    mutationFn: async (args: { contestId: number; decision: "approved" | "rejected" }) => await api.adminModerateContest({ adminId, contestId: args.contestId, decision: args.decision }),
    onSuccess: () => { setNotice("Concurso moderado."); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo moderar."),
  });
  const moderateEntry = useMutation({
    mutationFn: async (args: { entryId: number; decision: "approved" | "rejected" | "removed" }) => await api.adminModerateContestEntry({ adminId, entryId: args.entryId, decision: args.decision }),
    onSuccess: () => { setNotice("Participación moderada."); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo moderar."),
  });
  const cancel = useMutation({
    mutationFn: async (contestId: number) => await api.adminCancelContest({ adminId, contestId, reason: "Cancelado por KYVA ADMIN." }),
    onSuccess: () => { setNotice("Concurso cancelado y premio reembolsado."); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo cancelar."),
  });
  const resolve = useMutation({
    mutationFn: async (contestId: number) => await api.adminResolveContestDispute({
      adminId, contestId,
      resolution: resolution[contestId] ?? "",
      decision: decision[contestId] ?? "refund",
      entryId: decision[contestId] === "award_entry" && newWinner[contestId] ? Number(newWinner[contestId]) : undefined,
    }),
    onSuccess: () => { setNotice("Disputa resuelta."); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo resolver."),
  });

  if (data.isPending) return <p className="mt-4 text-sm text-[var(--dim)]">Cargando concursos…</p>;
  if (data.error || !data.data) return <p className="mt-4 text-sm text-[var(--red)]">No se pudo cargar el panel de concursos.</p>;
  const m = data.data.metrics;
  return (
    <section aria-labelledby="adm-contests-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-contests-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Trophy size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("contest.adminTitle")}
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("contest.adminBody")}</p>
      {notice && <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {error && <p className="mt-3 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {([
          [String(m.total), getLang() === "en" ? "Contests" : "Concursos"],
          [money(m.escrowHeldMxn), t("contest.adminHeld")],
          [money(m.paidOutMxn), t("contest.adminPaidOut")],
          [money(m.refundedMxn), t("contest.adminRefunded")],
          [String(m.flaggedEntries), t("contest.adminFlagged")],
        ] as Array<[string, string]>).map(([value, label]) => (
          <div key={label} className="rounded-xl bg-[var(--surface-2)] p-3.5">
            <p className="text-lg font-extrabold text-[var(--text)]">{value}</p>
            <p className="mt-0.5 text-[11px] font-semibold leading-snug text-[var(--faint)]">{label}</p>
          </div>
        ))}
      </div>

      <h3 className="mt-6 text-base font-extrabold text-[var(--text)]">{t("contest.adminFlagged")}</h3>
      {data.data.flaggedEntries.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">{t("contest.adminFlaggedEmpty")}</p>}
      <div className="mt-2 space-y-2.5">
        {data.data.flaggedEntries.map((e) => (
          <article key={e.id} className="rounded-xl border border-[var(--border)] p-4">
            <p className="text-sm font-extrabold text-[var(--text)]">{e.title} <span className="font-semibold text-[var(--dim)]">· {e.professionalName} · {e.contestTitle}</span></p>
            <p className="mt-1 text-sm text-[var(--dim)]">{e.description}</p>
            <p className="mt-1 text-xs font-semibold text-[var(--amber)]">{e.moderationReason}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => moderateEntry.mutate({ entryId: e.id, decision: "approved" })} className={bigBtn}>{t("contest.adminApprove")}</button>
              <button type="button" onClick={() => moderateEntry.mutate({ entryId: e.id, decision: "rejected" })} className={ghostBtn}>{t("contest.adminReject")}</button>
              <button type="button" onClick={() => moderateEntry.mutate({ entryId: e.id, decision: "removed" })} className={ghostBtn}>{t("contest.adminRemove")}</button>
            </div>
          </article>
        ))}
      </div>

      <h3 className="mt-6 text-base font-extrabold text-[var(--text)]">{t("contest.title")}</h3>
      {data.data.contests.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">{t("contest.adminEmpty")}</p>}
      <div className="mt-2 space-y-2.5">
        {data.data.contests.map((c) => (
          <article key={c.id} className="rounded-xl border border-[var(--border)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-extrabold text-[var(--text)]">{c.title}</p>
                <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">
                  {c.clientName} · {c.clientEmail} · {contestStatusLabel(c.status)} · {t("contest.prize")}: {money(c.prizeMxn)} · {escrowLabel(c.escrowStatus) || c.escrowStatus} · {c.entryCount} {t("contest.entries").toLowerCase()}
                  {c.winnerName ? ` · ${t("contest.winner")}: ${c.winnerName}` : ""}
                </p>
                {c.moderationReason && <p className="mt-1 text-xs font-semibold text-[var(--amber)]">{c.moderationReason}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {c.status === "in_review" && (
                  <>
                    <button type="button" onClick={() => moderate.mutate({ contestId: c.id, decision: "approved" })} className={bigBtn}>{t("contest.adminApprove")}</button>
                    <button type="button" onClick={() => moderate.mutate({ contestId: c.id, decision: "rejected" })} className={ghostBtn}>{t("contest.adminReject")}</button>
                  </>
                )}
                {(c.status === "open" || c.status === "judging") && (
                  <button type="button" onClick={() => cancel.mutate(c.id)} className={ghostBtn}>{t("contest.adminCancel")}</button>
                )}
              </div>
            </div>
            {(c.status === "open" || c.status === "judging" || c.status === "awarded") && (
              <form
                className="mt-3 rounded-xl bg-[var(--surface-2)] p-3.5"
                onSubmit={(e: FormEvent) => { e.preventDefault(); resolve.mutate(c.id); }}
              >
                <label htmlFor={`res-${c.id}`} className="text-xs font-extrabold text-[var(--text)]">{t("contest.adminDispute")} — {t("contest.adminResolution")}</label>
                <input id={`res-${c.id}`} value={resolution[c.id] ?? ""} onChange={(e) => setResolution({ ...resolution, [c.id]: e.target.value })} placeholder={t("contest.adminResolutionPh")} className={inputCls} />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select value={decision[c.id] ?? "refund"} onChange={(e) => setDecision({ ...decision, [c.id]: e.target.value as "refund" | "award_entry" })} className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-bold text-[var(--text)]">
                    <option value="refund">{t("contest.adminDisputeRefund")}</option>
                    <option value="award_entry">{t("contest.adminDisputeAward")}</option>
                  </select>
                  {decision[c.id] === "award_entry" && (
                    <input type="number" inputMode="numeric" value={newWinner[c.id] ?? ""} onChange={(e) => setNewWinner({ ...newWinner, [c.id]: e.target.value })} placeholder={t("contest.adminNewWinner")} className="w-44 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                  )}
                  <button type="submit" disabled={resolve.isPending} className={bigBtn}>{t("contest.adminDispute")}</button>
                </div>
              </form>
            )}
          </article>
        ))}
      </div>

      {data.data.reports.length > 0 && (
        <>
          <h3 className="mt-6 text-base font-extrabold text-[var(--text)]">{getLang() === "en" ? "Contest reports" : "Reportes sobre concursos"}</h3>
          <ul className="mt-2 space-y-2">
            {data.data.reports.map((r) => (
              <li key={r.id} className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm">
                <span className="font-extrabold text-[var(--text)]">{r.reporterName}</span>
                <span className="text-[var(--dim)]"> · {r.targetType} #{r.targetId} · {r.status}</span>
                <p className="mt-0.5 text-[var(--dim)]">{r.reason}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
