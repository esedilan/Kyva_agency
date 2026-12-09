// KYVA AI MATCH — natural-language matching. The user describes what they
// need; the server parses category, specialty, location, budget, modality,
// urgency and experience with ctx.inference, then ranks REAL professionals
// and explains why each one matches. Nothing is invented: no fake
// certifications, availability or ratings.

import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Sparkles, Wand2 } from "lucide-react";
import { api } from "./api";
import type { Shell } from "./types";
import { Avatar, Chip, FIELDS, Kubi, RatingSummary, money, moneyShort } from "./ui";
import { t } from "./i18n";

const EXAMPLES: Record<"es" | "en", string[]> = {
  es: [
    "Necesito un abogado especializado en contratos mercantiles en Ciudad de México, con experiencia en empresas y un presupuesto de $3,500.",
    "Busco una psicóloga que atienda por videollamada, con experiencia en ansiedad.",
    "Necesito un electricista disponible hoy en Ecatepec para reparar una falla, presupuesto de $800.",
  ],
  en: [
    "I need a lawyer specialized in commercial contracts in Mexico City, with business experience and a $3,500 budget.",
    "I'm looking for a psychologist who works over video call, with experience in anxiety.",
    "I need an electrician available today in Ecatepec to fix a fault, budget $800.",
  ],
};

export function AiMatch({ shell }: { shell: Shell }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const match = useMutation({
    mutationFn: async (value: string) => await api.aiMatch({ text: value, lang: shell.lang, userId: shell.user?.id ?? 0 }),
    onError: (e) => setError(e instanceof Error ? e.message : "AI MATCH no pudo procesar tu texto."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (text.trim().length < 10) {
      setError(shell.lang === "en" ? "Describe your need in at least 10 characters." : "Describe tu necesidad en al menos 10 caracteres.");
      return;
    }
    match.mutate(text.trim());
  };

  const parsed = match.data?.parsed;
  const parsedRows: Array<[string, string]> = parsed
    ? [
        [shell.lang === "en" ? "Category" : "Categoría", parsed.category || "—"],
        [shell.lang === "en" ? "Specialty" : "Especialidad", parsed.specialty || "—"],
        [shell.lang === "en" ? "Location" : "Ubicación", parsed.location || "—"],
        [shell.lang === "en" ? "Budget" : "Presupuesto", parsed.budget > 0 ? money(parsed.budget) : "—"],
        [shell.lang === "en" ? "Modality" : "Modalidad", parsed.modality || "—"],
        [shell.lang === "en" ? "Urgency" : "Urgencia", parsed.urgency || "—"],
        [shell.lang === "en" ? "Experience" : "Experiencia", parsed.yearsExperience > 0 ? `${parsed.yearsExperience}+` : "—"],
      ]
    : [];

  return (
    <div className="mx-auto max-w-5xl px-4 pb-12">
      {/* IMMERSIVE MATCH STAGE — the composer sits inside the same
          living orbit the home hero radiates: a breathing blue glow
          and sonar rings rise from behind the stage, the iso grid
          grounds it, monumental condensed type carries the name and
          KUBI hosts from a floating medallion at the stage's edge. */}
      <section aria-labelledby="aimatch-h" className="clip-x relative pt-10 sm:pt-14">
        <div
          aria-hidden="true"
          className="orbit-mask pointer-events-none absolute left-1/2 top-0 aspect-square w-[min(115vw,760px)] -translate-x-1/2 -translate-y-1/3"
        >
          <div
            className="orbit-glow absolute left-1/2 top-1/2 h-full w-full rounded-full"
            style={{ background: "radial-gradient(circle closest-side, rgba(36,107,253,0.32) 0%, rgba(36,107,253,0.14) 45%, transparent 75%)" }}
          />
          <span className="orbit-ring absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border-2 border-[rgba(36,107,253,0.4)]" />
          <span className="orbit-ring orbit-ring-2 absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border-2 border-[rgba(36,107,253,0.4)]" />
          <span className="orbit-ring orbit-ring-3 absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border border-[rgba(36,107,253,0.3)]" />
        </div>
        <div className="iso-grid absolute inset-x-0 top-0 h-[340px]" aria-hidden="true" />

        <div className="relative text-center">
          <p className="kyva-rise inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[var(--accent)] shadow-[0_6px_18px_rgba(16,24,32,0.08)]">
            <Sparkles size={13} aria-hidden="true" /> {t("aimatch.heroKicker")}
          </p>
          <div className="relative mx-auto mt-5 w-fit">
            <h1 id="aimatch-h" className="kyva-rise" style={{ animationDelay: "60ms" }}>
              <span className="font-display block text-[46px] uppercase leading-[0.95] text-[var(--text)] sm:text-[76px] lg:text-[88px]">
                KYVA AI MATCH
              </span>
              <span className="serif-accent mt-1 block text-[22px] leading-tight text-[var(--dim)] sm:text-[30px]">
                {t("aimatch.heroAccent")}
              </span>
            </h1>
            <span className="kyva-float absolute -right-24 top-1/2 hidden -translate-y-1/2 lg:block" aria-hidden="true">
              <Kubi size={92} className="shadow-[0_18px_38px_rgba(22,59,92,0.3)] ring-4 ring-white/70" />
            </span>
          </div>
          <p className="kyva-rise mx-auto mt-4 max-w-2xl text-[15px] font-medium leading-relaxed text-[var(--dim)]" style={{ animationDelay: "120ms" }}>
            {t("aimatch.sub")}
          </p>
          <span className="kyva-rise mt-5 inline-block lg:hidden" style={{ animationDelay: "160ms" }} aria-hidden="true">
            <span className="kyva-float block">
              <Kubi size={72} className="shadow-[0_16px_34px_rgba(22,59,92,0.25)] ring-4 ring-white/70" />
            </span>
          </span>
        </div>

      <form onSubmit={submit} className={`glass-strong shine relative mx-auto mt-8 max-w-3xl rounded-[28px] p-4 sm:p-5 ${match.isPending ? "scan-glow" : ""}`}>
        <label htmlFor="aimatch-text" className="sr-only">{t("aimatch.title")}</label>
        <textarea
          id="aimatch-text"
          {...FIELDS.aiMatch.text}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder={t("aimatch.placeholder")}
          className="w-full resize-none bg-transparent text-[15px] font-medium leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--faint)]"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES[shell.lang].map((ex, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setText(ex)}
                className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:text-[var(--text)]"
              >
                {shell.lang === "en" ? `Example ${i + 1}` : `Ejemplo ${i + 1}`}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={match.isPending}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_10px_24px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95 disabled:opacity-50"
          >
            <Wand2 size={16} aria-hidden="true" />
            {match.isPending ? t("aimatch.running") : t("aimatch.run")}
          </button>
        </div>
      </form>
      </section>
      {error && <p className="mx-auto mt-3 max-w-3xl rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}

      {match.isPending && (
        <div className="glass mt-6 rounded-[28px] px-6 py-8" role="status" aria-label={t("aimatch.running")}>
          <div className="flex flex-col items-center text-center">
            <div className="relative grid h-32 w-32 place-items-center">
              <span className="scan-ring absolute inset-0 rounded-full border-2 border-[var(--accent)]" aria-hidden="true" />
              <span className="scan-ring-2 absolute inset-0 rounded-full border-2 border-[var(--accent)]" aria-hidden="true" />
              <span className="scan-ring-3 absolute inset-0 rounded-full border border-[#20a47a]" aria-hidden="true" />
              <span className="kyva-float relative block">
                <Kubi size={76} className="shadow-[0_16px_34px_rgba(22,59,92,0.3)] ring-4 ring-white/70" />
              </span>
              <Sparkles size={20} className="absolute -right-1 top-2 animate-pulse text-[var(--accent)]" aria-hidden="true" />
            </div>
            <ul className="mt-6 space-y-2 text-left">
              {[t("aimatch.scan1"), t("aimatch.scan2"), t("aimatch.scan3")].map((step, i) => (
                <li key={step} className="scan-step flex items-center gap-2.5 text-sm font-bold text-[var(--text)]" style={{ animationDelay: `${i * 0.55}s` }}>
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                    <Sparkles size={11} aria-hidden="true" />
                  </span>
                  {step}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {match.data && match.data.kind === "answer" && match.data.answer && (
        <div className="glass kyva-rise mt-6 rounded-[26px] p-6" role="status">
          <p className="inline-flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent)]">
            <Sparkles size={14} aria-hidden="true" /> {t("aimatch.answerKicker")}
          </p>
          <h2 className="mt-2 text-xl font-extrabold text-[var(--text)]">{match.data.answer.title}</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-[var(--dim)]">{match.data.answer.body}</p>
          <div className="mt-5 flex flex-wrap gap-2.5">
            {match.data.answer.links.includes("contact") && (
              <button type="button" onClick={() => shell.go({ name: "contact" })} className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-95">
                {t("aimatch.goContact")}
              </button>
            )}
            {match.data.answer.links.includes("help") && (
              <button type="button" onClick={() => shell.go({ name: "help" })} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition active:scale-95">
                {t("aimatch.goHelp")}
              </button>
            )}
            <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-full bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white transition active:scale-95">
              {t("aimatch.goExplore")}
            </button>
          </div>
        </div>
      )}

      {match.data && match.data.kind === "contact" && match.data.answer && (
        <div className="glass kyva-rise mt-6 rounded-[26px] p-6 text-center" role="status">
          <h2 className="text-xl font-extrabold text-[var(--text)]">{match.data.answer.title}</h2>
          <p className="mx-auto mt-2 max-w-lg text-[15px] leading-relaxed text-[var(--dim)]">{match.data.answer.body}</p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <button type="button" onClick={() => shell.go({ name: "contact" })} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-95">
              {t("aimatch.goContact")} <ArrowRight size={15} aria-hidden="true" />
            </button>
            <button type="button" onClick={() => shell.go({ name: "help" })} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition active:scale-95">
              {t("aimatch.goHelp")}
            </button>
          </div>
        </div>
      )}

      {parsed && match.data?.kind === "match" && (
        <section aria-labelledby="aimatch-parsed" className="kyva-rise mt-6">
          <h2 id="aimatch-parsed" className="text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("aimatch.parsedTitle")}</h2>
          <dl className="mt-2.5 flex flex-wrap gap-2">
            {parsedRows.map(([k, v]) => (
              <div key={k} className="glass rounded-full py-1.5 pl-3.5 pr-4 text-sm">
                <dt className="inline font-bold text-[var(--faint)]">{k}: </dt>
                <dd className="inline font-extrabold text-[var(--text)]">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {match.data && match.data.kind === "match" && match.data.matches.length === 0 && (
        <div className="glass kyva-rise mt-6 rounded-[26px] p-6" role="status">
          {/* No-results rule: say it plainly, echo what was searched,
              say what to try, and show real alternatives ONLY as
              suggestions — never as if they were the search results. */}
          <p className="text-center text-lg font-extrabold text-[var(--text)]">{t("aimatch.noMatchTitle")}</p>
          <p className="mx-auto mt-1.5 max-w-lg text-center text-sm leading-relaxed text-[var(--dim)]">
            {t("aimatch.noMatchBody")}
            {parsed?.category && <> {t("aimatch.searchedFor")} {parsed.category}{parsed.location ? ` · ${parsed.location}` : ""}.</>}
          </p>
          <p className="mx-auto mt-4 max-w-lg text-sm font-bold text-[var(--text)]">{t("explore.tryThis")}</p>
          <ul className="mx-auto mt-1.5 max-w-lg list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--dim)]">
            <li>{t("explore.tryWords")}</li>
            <li>{t("explore.tryBroader")}</li>
            <li>{t("explore.tryDropFilters")}</li>
            <li>{t("explore.trySimilar")}</li>
          </ul>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-full bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white">
              {t("hero.publish")}
            </button>
            <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)]">
              {t("aimatch.goExplore")}
            </button>
            <button type="button" onClick={() => shell.go({ name: "contact" })} className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white">
              {t("aimatch.goContact")}
            </button>
          </div>
          {(match.data.suggestions?.length ?? 0) > 0 && (
            <div className="mt-7 border-t border-[var(--border)] pt-5">
              <p className="text-sm font-extrabold text-[var(--text)]">{t("explore.suggestionsTitle")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">{t("explore.suggestionsNote")}</p>
              <ul className="mt-3 space-y-3">
                {match.data.suggestions!.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-[20px] border border-[var(--border)] bg-[var(--surface)] p-4">
                    <Avatar name={p.businessName || p.ownerName} size={44} src={p.avatarUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-extrabold text-[var(--text)]">{p.businessName || p.ownerName} <Chip tone="blue">{p.category}</Chip></p>
                      <p className="mt-0.5 line-clamp-1 text-sm text-[var(--dim)]">{p.headline}</p>
                    </div>
                    <button type="button" onClick={() => shell.go({ name: "professional", profileId: p.id })} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-95">
                      {t("aimatch.viewProfile")} <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {match.data && match.data.kind === "match" && match.data.matches.length > 0 && (
        <ul className="mt-6 space-y-4">
          {match.data.matches.map((p, i) => (
            <li key={p.id} className="glass lift kyva-rise rounded-[26px] p-5" style={{ animationDelay: `${i * 70}ms` }}>
              <div className="flex flex-wrap items-start gap-4">
                <Avatar name={p.businessName || p.ownerName} size={52} src={p.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-extrabold text-[var(--text)]">
                    {p.businessName || p.ownerName}
                    <Chip tone="blue">{p.category}</Chip>
                    {p.isVip && <Chip tone="amber">KYVA VIP</Chip>}
                    <Chip tone="green">{p.score}% match</Chip>
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-sm text-[var(--dim)]">{p.headline}</p>
                  <div className="mt-1.5"><RatingSummary profile={p} /></div>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--faint)]">{t("common.from")}</p>
                  <p className="text-lg font-extrabold text-[var(--text)]">{moneyShort(p.priceFrom)}</p>
                </div>
              </div>
              {p.reasons.length > 0 && (
                <div className="mt-3.5 border-t border-[var(--border)] pt-3">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("aimatch.why")}</p>
                  <ul className="mt-1.5 flex flex-wrap gap-1.5">
                    {p.reasons.map((r) => (
                      <li key={r}><Chip tone="green">{r}</Chip></li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                type="button"
                onClick={() => shell.go({ name: "professional", profileId: p.id })}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-95"
              >
                {t("aimatch.viewProfile")} <ArrowRight size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-8 text-center text-xs font-medium text-[var(--faint)]">{t("aimatch.disclaimer")}</p>
    </div>
  );
}
