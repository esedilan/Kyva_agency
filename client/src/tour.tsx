// KYVA guided tour — the AI walks BRAND-NEW accounts through the
// platform step by step. It renders only while the account's
// tour_completed_at is empty (the server stamps every pre-existing
// account, and markTourDone stamps the account when the tour ends or
// is skipped), so it is a once-in-an-account-lifetime experience.
// Each step navigates to the real screen it explains, behind a soft
// dim, while the card advances with spring transitions and a progress
// rail. KUBI hosts the welcome and the farewell.

import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
ArrowLeft, ArrowRight, Briefcase, CreditCard, FilePlus2, MessageCircle,
Search, Sparkles, UserRound, X,
} from "lucide-react";
import { api } from "./api";
import type { Route, Shell } from "./types";
import { Kubi } from "./ui";
import { t, type TKey } from "./i18n";

type Step = {
  icon: typeof Search;
  titleKey: TKey;
  bodyKey: TKey;
  route?: Route;
  kubi?: boolean;
};

const STEPS: Step[] = [
  { icon: Sparkles, titleKey: "tour.s1t", bodyKey: "tour.s1b", route: { name: "home" }, kubi: true },
  { icon: Search, titleKey: "tour.s2t", bodyKey: "tour.s2b", route: { name: "explore", focus: "professionals" } },
  { icon: Sparkles, titleKey: "tour.s3t", bodyKey: "tour.s3b", route: { name: "aimatch" } },
  // Step 4 is the REQUEST form on purpose (its copy describes
  // posting a request) and it only runs for brand-new accounts,
  // which always start in client mode — the role-sensitive "publish"
  // route therefore shows them PublishRequest. The role chips on the
  // publish screens sit at the top of the page, above the tour card
  // docked at the bottom, so the tour never covers them.
  { icon: FilePlus2, titleKey: "tour.s4t", bodyKey: "tour.s4b", route: { name: "publish" } },
  { icon: UserRound, titleKey: "tour.s5t", bodyKey: "tour.s5b", route: { name: "profileEdit" } },
  { icon: MessageCircle, titleKey: "tour.s6t", bodyKey: "tour.s6b", route: { name: "chat" } },
  { icon: CreditCard, titleKey: "tour.s7t", bodyKey: "tour.s7b", route: { name: "plans" } },
  { icon: Briefcase, titleKey: "tour.s8t", bodyKey: "tour.s8b", route: { name: "dashboard" }, kubi: true },
];

export function GuidedTour({ shell, onClose }: { shell: Shell; onClose: () => void }) {
  const qc = useQueryClient();
  const userId = shell.user!.id;
  const [step, setStep] = useState(0);
  const current = STEPS[step]!;
  const isLast = step === STEPS.length - 1;

  const done = useMutation({
    mutationFn: async () => await api.markTourDone({ userId }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["session", userId] });
      onClose();
    },
  });

  // Each step shows the REAL screen it explains.
  useEffect(() => {
    if (current.route) shell.go(current.route);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") done.mutate();
      if (e.key === "ArrowRight" && !isLast) setStep((s) => s + 1);
      if (e.key === "ArrowLeft" && step > 0) setStep((s) => s - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, isLast]);

  const Icon = current.icon;

  return (
    <div className="fixed inset-0 z-[95]" role="dialog" aria-modal="true" aria-label={t("tour.aria")}>
      {/* Soft dim: the real screen stays visible behind the lesson. */}
      <div className="backdrop-in absolute inset-0 bg-[#0b1220]/45 backdrop-blur-[2px]" aria-hidden="true" />
      <div className="absolute inset-x-0 bottom-0 flex justify-center px-3 pb-[calc(0.85rem+env(safe-area-inset-bottom))] sm:px-6 lg:justify-end lg:pb-8 lg:pr-10">
        <div className="tour-card relative w-full max-w-md overflow-hidden rounded-[28px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_36px_90px_rgba(6,10,16,0.5)]">
          {/* Progress rail */}
          <div className="h-1.5 w-full bg-[var(--surface-2)]" aria-hidden="true">
            <div
              className="tour-progress h-full rounded-r-full bg-[var(--accent)]"
              style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
            />
          </div>
          <button
            type="button"
            onClick={() => done.mutate()}
            disabled={done.isPending}
            className="absolute right-4 top-4 inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[11px] font-extrabold text-[var(--dim)] transition hover:text-[var(--text)] active:scale-95"
          >
            {t("tour.skip")} <X size={13} aria-hidden="true" />
          </button>

          <div key={step} className="tour-step p-6 pt-5">
            <div className="flex items-center gap-4">
              {current.kubi ? (
                <span className="kyva-float block shrink-0">
                  <Kubi size={64} className="shadow-[0_14px_30px_rgba(22,59,92,0.28)] ring-4 ring-[var(--accent-soft)]" />
                </span>
              ) : (
                <span className="relative grid h-16 w-16 shrink-0 place-items-center rounded-3xl bg-[var(--accent)] text-white shadow-[0_16px_32px_rgba(36,107,253,0.35)]">
                  <span className="scan-ring absolute inset-0 rounded-3xl border-2 border-[var(--accent)]" aria-hidden="true" />
                  <Icon size={28} aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[var(--accent)]">
                  KYVA AI · {step + 1} / {STEPS.length}
                </p>
                <h2 className="mt-1 text-xl font-extrabold leading-tight tracking-tight text-[var(--text)]">
                  {t(current.titleKey)}
                </h2>
              </div>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-[var(--dim)]">{t(current.bodyKey)}</p>

            <div className="mt-6 flex items-center justify-between gap-3">
              <div className="flex gap-1.5" aria-hidden="true">
                {STEPS.map((s, i) => (
                  <span
                    key={s.titleKey}
                    className={`h-2 rounded-full transition-all duration-500 ${i === step ? "w-7 bg-[var(--accent)]" : i < step ? "w-2 bg-[var(--accent)]/50" : "w-2 bg-[var(--surface-2)]"}`}
                  />
                ))}
              </div>
              <div className="flex gap-2">
                {step > 0 && (
                  <button
                    type="button"
                    onClick={() => setStep((s) => s - 1)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)] active:scale-95"
                  >
                    <ArrowLeft size={15} aria-hidden="true" /> {t("tour.back")}
                  </button>
                )}
                {isLast ? (
                  <button
                    type="button"
                    onClick={() => done.mutate()}
                    disabled={done.isPending}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95 disabled:opacity-50"
                  >
                    {t("tour.start")} <ArrowRight size={15} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setStep((s) => s + 1)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95"
                  >
                    {t("tour.next")} <ArrowRight size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
