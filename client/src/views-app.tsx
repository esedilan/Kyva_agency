// Signed-in surfaces: publish flow, dashboards (client + professional),
// KYVA CONNECT chat, contracts, KYVA PAY checkout, wallet, membership,
// verification center, account settings and KYVA ADMIN.

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
ArrowLeft, ArrowLeftRight, ArrowRight, Archive, BadgeCheck, Barcode, Bell, Bookmark, Briefcase, Building2, CalendarClock, Camera, Check, CheckCircle2, ChevronDown, CircleDashed, CircleDollarSign, Clock, CreditCard, Crown, Download, Eye, EyeOff, FileArchive, FileCheck2, FileSpreadsheet, FileText,
GraduationCap, HandHeart, Heart, ImagePlus, KeyRound, Landmark, Lock, Mail, MapPin, MessageCircle, Mic, MoreHorizontal, Paperclip, Pause, Pencil, Phone, PhoneMissed, PhoneOff, Play, Receipt, RotateCcw, Send, ShieldCheck, Sparkles, Star, Store, Timer, Trash2, TrendingUp, TriangleAlert, Video, Wallet, X,
} from "lucide-react";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import type { Stripe, StripeElements, StripePaymentElement as StripeElement } from "@stripe/stripe-js";
import type { Shell } from "./types";
import {
Avatar, AttachmentPicker, Chip, EmptyState, FIELDS, LevelBadge, PasswordChecklist, PasswordField, PlanFlowStepper, CopyButton, RatingSummary, ShareButtons, Stars, VerifiedBadges,
contractStatus, fmtDate, fmtDateTime, modalityLabel, money, money2, moneyShort, placeLabel, useTopOnSwap,
passwordMeetsPolicy, proposalStatus, urgencyLabel, COUNTRIES,
} from "./ui";
import { decryptBody, deriveConversationKey, encryptBody, ensureChatKeys, isEncryptedBody, rewrapChatKeyBackup } from "./e2ee";
import { ImageCropper } from "./cropper";
import { openChatState } from "./open-chat";
import { CallOverlay, fmtCallDuration, type CallKind, type CallSession } from "./call";
import { getLang, locale, t } from "./i18n";
import { LanguageToggle, ThemeToggle } from "./appearance";
import { AppInstallCard } from "./pwa-card";
import { CardLogos, MercadoPagoLogo, OxxoLogo, SpeiLogo } from "./brand-logos";
import { BLOCK_SLOTS, IMAGE_SLOTS, TEXT_SLOTS, type ImageSlot, type TextSlot } from "./cms";
import { AdminContests } from "./views-contests";

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
const labelCls = "text-sm font-bold text-[var(--text)]";

function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h1 className="text-3xl font-extrabold text-[var(--text)]">{title}</h1>
      {sub && <p className="mt-1 text-sm text-[var(--dim)]">{sub}</p>}
    </div>
  );
}

// ---------------- Publish request (multi-step) ----------------

export function PublishRequest({ shell }: { shell: Shell }) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [step, setStep] = useState(1);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ id: number; matched: number; uploadFailed: number } | null>(null);
  // Files picked in step 2 (image / video / PDF, max 5): the request
  // does not exist yet, so they upload right after it is created.
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [attachError, setAttachError] = useState("");
  const [form, setForm] = useState({
    title: "", category: "", specialty: "", description: "", budget: "",
    location: "", country: "México", modality: "ambos" as "presencial" | "remoto" | "ambos",
    urgency: "media" as "baja" | "media" | "alta", desiredDate: "",
  });
  useTopOnSwap(shell.top, [step]);
  useTopOnSwap(shell.top, [done]);

  const create = useMutation({
    mutationFn: async () =>
      await api.createRequest({
        clientId: shell.user!.id,
        title: form.title,
        category: form.category,
        specialty: form.specialty,
        description: form.description,
        budget: Number(form.budget || 0),
        location: form.location,
        country: form.country,
        modality: form.modality,
        urgency: form.urgency,
        desiredDate: form.desiredDate,
      }),
    onSuccess: async (r) => {
      // The request exists now: upload the files picked in step 2.
      // A failed file does not block the publish — the done screen
      // says which ones failed and how to add them later.
      let failed = 0;
      for (const f of pendingFiles) {
        try {
          const enc = await fileToBase64(f);
          await api.uploadRequestAttachment({
            userId: shell.user!.id,
            requestId: r.id,
            file: { dataBase64: enc.dataBase64, mimeType: f.type, fileName: f.name },
          });
        } catch {
          failed += 1;
        }
      }
      setDone({ id: r.id, matched: r.matchedProfessionals, uploadFailed: failed });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo publicar la solicitud."),
  });

  // KYVA BRIEF — structured intake that drafts the request for the user.
  const [briefMode, setBriefMode] = useState(false);
  const [brief, setBrief] = useState({
    description: "", objectives: "", budget: "", desiredDate: "", deliverables: "",
    requirements: "", location: "", modality: "ambos" as "presencial" | "remoto" | "ambos", category: "",
  });
  const briefGen = useMutation({
    mutationFn: async () =>
      await api.briefAssist({
        description: brief.description,
        objectives: brief.objectives,
        budget: Number(brief.budget || 0),
        desiredDate: brief.desiredDate,
        deliverables: brief.deliverables,
        requirements: brief.requirements,
        location: brief.location,
        modality: brief.modality,
        category: brief.category,
        lang: shell.lang,
        userId: shell.user?.id ?? 0,
      }),
    onSuccess: (r) => {
      setForm({
        title: r.title,
        category: brief.category,
        specialty: r.specialty,
        description: r.description,
        budget: brief.budget,
        location: brief.location,
        country: "México",
        modality: brief.modality,
        urgency: "media",
        desiredDate: brief.desiredDate,
      });
      setBriefMode(false);
      setError("");
      setStep(4);
      shell.top();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo generar el borrador."),
  });

  if (!shell.user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <EmptyState title="Inicia sesión para publicar" body="Publicar una solicitud es gratis. Solo necesitas tu cuenta KYVA.">
          <button type="button" onClick={() => shell.go({ name: "login" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Iniciar sesión</button>
          <button type="button" onClick={() => shell.go({ name: "register" })} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Crear cuenta gratis</button>
        </EmptyState>
      </div>
    );
  }

  if (done) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--green-soft)] text-[var(--green)]"><Check size={28} aria-hidden="true" /></span>
          <h1 className="mt-4 text-2xl font-extrabold text-[var(--text)]">{t("publishRequest.success")}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Tu solicitud ya aparece en el marketplace y {done.matched > 0 ? `avisamos a ${done.matched} profesionales de esta categoría` : "los profesionales de la categoría podrán encontrarla"}.
            Cuando lleguen propuestas, te notificaremos para que las compares.
          </p>
          {done.uploadFailed > 0 && (
            <p className="mt-3 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--amber)]" role="status">{t("req.attachPendingFail")}</p>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <button type="button" onClick={() => shell.go({ name: "request", requestId: done.id })} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white">Ver mi solicitud</button>
            <button type="button" onClick={() => shell.go({ name: "dashboard" })} className="rounded-xl border border-[var(--border)] px-5 py-3 text-sm font-bold text-[var(--text)]">Ir a mi panel</button>
          </div>
        </div>
      </div>
    );
  }

  const steps = [t("publishRequest.step1"), t("publishRequest.step2"), t("publishRequest.step3"), t("publishRequest.step4")];

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <PageTitle title={t("publishRequest.title")} sub={t("publishRequest.sub")} />
      {/* Persistent role chip: this form is always a REQUEST, never a
          project — the chip says so from the start, in both languages,
          and names the real role (company accounts post requests too). */}
      <p className="mt-3"><span className="inline-flex rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">{shell.user?.accountType === "company" ? t("publishRequest.roleChipCompany") : t("publishRequest.roleChip")}</span></p>
      <ol className="mt-6 flex flex-wrap gap-2" aria-label="Progreso">
        {steps.map((s, i) => (
          <li key={s} className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold ${step === i + 1 ? "bg-[var(--navy)] text-white" : step > i + 1 ? "bg-[var(--green-soft)] text-[#14704f]" : "bg-[var(--surface-2)] text-[var(--faint)]"}`}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      <div className="glass mt-5 rounded-[26px] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 font-extrabold text-[var(--text)]">
            <Sparkles size={17} className="text-[var(--accent)]" aria-hidden="true" /> KYVA BRIEF
          </p>
          <button
            type="button"
            onClick={() => setBriefMode(!briefMode)}
            aria-expanded={briefMode}
            className={`rounded-full px-4 py-2 text-sm font-extrabold transition active:scale-95 ${briefMode ? "bg-[var(--navy)] text-white" : "bg-[var(--accent)] text-white"}`}
          >
            {t("brief.cta")}
          </button>
        </div>
        <p className="mt-1.5 text-sm text-[var(--dim)]">{t("brief.body")}</p>
        {briefMode && (
          <form
            className="mt-4 grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (brief.description.trim().length < 10) { setError(t("brief.needDesc")); return; }
              briefGen.mutate();
            }}
          >
            <div className="sm:col-span-2">
              <label htmlFor="bf-desc" className={labelCls}>{t("brief.description")}</label>
              <textarea id="bf-desc" {...FIELDS.briefAssist.description} value={brief.description} onChange={(e) => setBrief({ ...brief, description: e.target.value })} rows={3} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-obj" className={labelCls}>{t("brief.objectives")}</label>
              <input id="bf-obj" {...FIELDS.briefAssist.objectives} value={brief.objectives} onChange={(e) => setBrief({ ...brief, objectives: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-cat" className={labelCls}>{t("brief.category")}</label>
              <select id="bf-cat" value={brief.category} onChange={(e) => setBrief({ ...brief, category: e.target.value })} className={inputCls}>
                <option value="">—</option>
                {boot.data?.categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="bf-budget" className={labelCls}>{t("brief.budget")}</label>
              <input id="bf-budget" {...FIELDS.briefAssist.budget} type="number" inputMode="numeric" value={brief.budget} onChange={(e) => setBrief({ ...brief, budget: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-date" className={labelCls}>{t("brief.date")}</label>
              <input id="bf-date" type="date" value={brief.desiredDate} onChange={(e) => setBrief({ ...brief, desiredDate: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-deliv" className={labelCls}>{t("brief.deliverables")}</label>
              <input id="bf-deliv" {...FIELDS.briefAssist.deliverables} value={brief.deliverables} onChange={(e) => setBrief({ ...brief, deliverables: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-req" className={labelCls}>{t("brief.requirements")}</label>
              <input id="bf-req" {...FIELDS.briefAssist.requirements} value={brief.requirements} onChange={(e) => setBrief({ ...brief, requirements: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-loc" className={labelCls}>{t("brief.location")}</label>
              <input id="bf-loc" {...FIELDS.briefAssist.location} value={brief.location} onChange={(e) => setBrief({ ...brief, location: e.target.value })} className={inputCls} />
            </div>
            <div>
              <label htmlFor="bf-mod" className={labelCls}>{t("brief.modality")}</label>
              <select id="bf-mod" value={brief.modality} onChange={(e) => setBrief({ ...brief, modality: e.target.value as typeof brief.modality })} className={inputCls}>
                <option value="presencial">{t("modality.presencial")}</option>
                <option value="remoto">{t("modality.remoto")}</option>
                <option value="ambos">{t("modality.ambos")}</option>
              </select>
            </div>
            <button type="submit" disabled={briefGen.isPending} className="justify-self-start rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 disabled:opacity-50 sm:col-span-2">
              {briefGen.isPending ? t("brief.generating") : t("brief.generate")}
            </button>
          </form>
        )}
      </div>

      <form
        className="mt-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (step < 4) { setError(""); setStep(step + 1); return; }
          create.mutate();
        }}
      >
        {step === 1 && (
          <fieldset>
            <legend className="text-lg font-extrabold text-[var(--text)]">{t("publishRequest.categoryLegend")}</legend>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {boot.data?.categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setForm({ ...form, category: c.name })}
                  aria-pressed={form.category === c.name}
                  className={`rounded-xl border px-3 py-3 text-left text-sm font-bold ${form.category === c.name ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--text)]"}`}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <div className="mt-4">
              <label htmlFor="pub-specialty" className={labelCls}>{t("publishRequest.specialtyLabel")}</label>
              <input id="pub-specialty" {...FIELDS.createRequest.specialty} value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} placeholder="Ej. Derecho familiar, Ansiedad, Tiendas en línea" className={inputCls} />
              {(boot.data?.categories.find((c) => c.name === form.category)?.subcategories.length ?? 0) > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {boot.data?.categories.find((c) => c.name === form.category)?.subcategories.map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={form.specialty === s}
                      onClick={() => setForm({ ...form, specialty: form.specialty === s ? "" : s })}
                      className={`rounded-full px-3 py-1.5 text-xs font-bold transition active:scale-95 ${form.specialty === s ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </fieldset>
        )}

        {step === 2 && (
          <div className="grid gap-4">
            <div>
              <label htmlFor="pub-title" className={labelCls}>{t("publishRequest.titleLabel")}</label>
              <input id="pub-title" {...FIELDS.createRequest.title} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ej. Necesito un abogado de arrendamiento para un conflicto con mi arrendador" className={inputCls} />
            </div>
            <div>
              <label htmlFor="pub-desc" className={labelCls}>{t("publishRequest.descLabel")}</label>
              <textarea id="pub-desc" {...FIELDS.createRequest.description} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={5} placeholder="Explica tu situación, qué esperas del servicio y cualquier detalle importante. No compartas documentos personales ni datos sensibles en la publicación." className={inputCls} />
              <p className="mt-1.5 text-xs text-[var(--faint)]">Tu publicación es pública: no incluyas datos personales sensibles. Los documentos se comparten después, dentro de la conversación privada.</p>
            </div>
            <div>
              <AttachmentPicker
                files={pendingFiles}
                onAdd={(fs) => {
                  const valid: File[] = [];
                  let tooBig = false;
                  for (const f of fs) {
                    const limit = f.type.startsWith("image/") ? 6_000_000 : f.type.startsWith("video/") ? 30_000_000 : f.type === "application/pdf" ? 10_000_000 : 0;
                    if (!limit || f.size > limit) { tooBig = true; continue; }
                    valid.push(f);
                  }
                  const overflow = pendingFiles.length + valid.length > 5;
                  if (overflow) setAttachError(t("req.attachTooMany"));
                  else if (tooBig) setAttachError(t("req.attachTooBig"));
                  else setAttachError("");
                  setPendingFiles([...pendingFiles, ...valid].slice(0, 5));
                }}
                onRemove={(i) => setPendingFiles((prev) => prev.filter((_, x) => x !== i))}
                max={5}
                error={attachError}
              />
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pub-budget" className={labelCls}>{t("publishRequest.budgetLabel")}</label>
              <input id="pub-budget" {...FIELDS.createRequest.budget} type="number" inputMode="numeric" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="0 = a cotizar" className={inputCls} />
            </div>
            <div>
              <label htmlFor="pub-location" className={labelCls}>{t("publishRequest.locationLabel")}</label>
              <input id="pub-location" {...FIELDS.createRequest.location} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Ciudad, Estado" className={inputCls} />
            </div>
            <div>
              <label htmlFor="pub-country" className={labelCls}>{t("publishRequest.countryLabel")}</label>
              <select id="pub-country" {...FIELDS.createRequest.country} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inputCls}>
                {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <p className="mt-1 text-xs text-[var(--faint)]">Puedes publicar desde cualquier país: los profesionales de todo el mundo verán tu solicitud.</p>
            </div>
            <div>
              <label htmlFor="pub-modality" className={labelCls}>{t("publishRequest.modalityLabel")}</label>
              <select id="pub-modality" value={form.modality} onChange={(e) => setForm({ ...form, modality: e.target.value as typeof form.modality })} className={inputCls}>
                <option value="ambos">Presencial o remoto</option>
                <option value="presencial">Presencial</option>
                <option value="remoto">Remoto / en línea</option>
              </select>
            </div>
            <div>
              <label htmlFor="pub-urgency" className={labelCls}>{t("publishRequest.urgencyLabel")}</label>
              <select id="pub-urgency" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value as typeof form.urgency })} className={inputCls}>
                <option value="baja">Sin prisa</option>
                <option value="media">Normal</option>
                <option value="alta">Urgente</option>
              </select>
            </div>
            <div>
              <label htmlFor="pub-date" className={labelCls}>{t("publishRequest.dateLabel")}</label>
              <input id="pub-date" {...FIELDS.createRequest.desiredDate} value={form.desiredDate} onChange={(e) => setForm({ ...form, desiredDate: e.target.value })} placeholder="Ej. Antes del 20 de enero" className={inputCls} />
            </div>
          </div>
        )}

        {step === 4 && (
          <div>
            <h2 className="text-lg font-extrabold text-[var(--text)]">{t("publishRequest.previewTitle")}</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">Así verán tu solicitud los profesionales:</p>
            <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-5">
              <div className="flex flex-wrap gap-1.5">
                <Chip tone="blue">{form.category || "Sin categoría"}</Chip>
                {form.specialty && <Chip>{form.specialty}</Chip>}
                <Chip>{modalityLabel(form.modality)}</Chip>
                <Chip tone={form.urgency === "alta" ? "red" : "neutral"}>{urgencyLabel(form.urgency)}</Chip>
              </div>
              <p className="mt-3 text-lg font-extrabold leading-snug text-[var(--text)]">{form.title}</p>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--dim)]">{form.description}</p>
              {pendingFiles.length > 0 && (
                <p className="mt-2 text-sm text-[var(--dim)]">{t("req.attachments")}: {pendingFiles.map((f) => f.name).join(", ")}</p>
              )}
              <p className="mt-3 border-t border-[var(--border)] pt-3 text-sm">
                <span className="font-semibold text-[var(--faint)]">Presupuesto: </span>
                <span className="font-extrabold text-[var(--text)]">{Number(form.budget || 0) > 0 ? money(Number(form.budget)) : "A cotizar"}</span>
                <span className="text-[var(--dim)]"> · {form.location || "Sin ubicación"}{form.desiredDate ? ` · ${form.desiredDate}` : ""}</span>
              </p>
            </div>
          </div>
        )}

        {error && <p className="mt-4 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep(step - 1)}
            className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] disabled:opacity-40"
          >
            Atrás
          </button>
          {step < 4 ? (
            <button
              type="button"
              onClick={() => {
                if (step === 1 && !form.category) { setError("Elige una categoría para continuar."); return; }
                if (step === 2 && (form.title.trim().length < 10 || form.description.trim().length < 20)) {
                  setError("El título necesita al menos 10 caracteres y la descripción al menos 20.");
                  return;
                }
                setError("");
                setStep(step + 1);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white"
            >
              Continuar <ArrowRight size={16} aria-hidden="true" />
            </button>
          ) : (
            <button type="submit" disabled={create.isPending} className="rounded-xl bg-[var(--green)] px-5 py-2.5 text-sm font-bold text-white">
              {create.isPending ? "Publicando…" : t("publishRequest.submit")}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

// ---------------- Publish a project (provider / company) ----------------

// The project publish flow lives on its OWN route (publishProject),
// extracted from ProfileEdit: one screen, one noun, one job. A
// project is a service in the data model, but the user never sees
// the word "servicio" here. Category / location / modality are
// inherited read-only from the profile — createService takes no
// category — and the portfolio field is pending server-side (there
// is no portfolio column on services; work samples live on the
// profile's PORTFOLIO module, linked from the note below).
export function PublishProject({ shell }: { shell: Shell }) {
  const userId = shell.user?.id ?? 0;
  const qc = useQueryClient();
  const [svc, setSvc] = useState({ title: "", description: "", price: "", deliveryTime: "", billingType: "fixed" as "fixed" | "hourly" });
  const [svcTiers, setSvcTiers] = useState<TierDraft[]>([]);
  const [svcExtras, setSvcExtras] = useState<ExtraDraft[]>([]);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ id: number } | null>(null);
  const profile = shell.profile;

  const create = useMutation({
    mutationFn: async () =>
      await api.createService({ userId, title: svc.title, description: svc.description, price: Number(svc.price || 0), billingType: svc.billingType, deliveryTime: svc.deliveryTime, tiers: svc.billingType === "hourly" ? [] : tiersToApi(svcTiers), extras: svc.billingType === "hourly" ? [] : extrasToApi(svcExtras) }),
    onSuccess: (r) => { setDone({ id: r.id }); qc.invalidateQueries({ queryKey: ["myServices", userId] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo publicar el proyecto."),
  });

  if (!shell.user) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <EmptyState title="Inicia sesión para publicar" body="Publicar un proyecto es gratis. Solo necesitas tu cuenta KYVA y tu perfil profesional.">
          <button type="button" onClick={() => shell.go({ name: "login" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Iniciar sesión</button>
          <button type="button" onClick={() => shell.go({ name: "register" })} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Crear cuenta gratis</button>
        </EmptyState>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <EmptyState title="Aún no tienes perfil profesional" body="Crea tu perfil para publicar proyectos: categoría, ubicación y modalidad se heredan de él.">
          <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Crear mi perfil profesional</button>
        </EmptyState>
      </div>
    );
  }

  if (done) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--green-soft)] text-[var(--green)]"><Check size={28} aria-hidden="true" /></span>
          <h1 className="mt-4 text-2xl font-extrabold text-[var(--text)]">{t("publishProject.success")}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("publishProject.successBody")}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <button type="button" onClick={() => shell.go({ name: "professional", profileId: profile.id })} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white">{t("publishProject.viewProject")}</button>
            <button type="button" onClick={() => shell.go({ name: "dashboard" })} className="rounded-xl border border-[var(--border)] px-5 py-3 text-sm font-bold text-[var(--text)]">{t("publishProject.goDashboard")}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <PageTitle title={t("publishProject.title")} sub={t("publishProject.sub")} />
      {/* Persistent role chip: this form is always a PROJECT, never a
          request — the chip says so from the start, and names the
          real role (company accounts publish projects too). */}
      <p className="mt-3"><span className="inline-flex rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">{shell.user?.accountType === "company" ? t("publishProject.roleChipCompany") : t("publishProject.roleChip")}</span></p>
      <form
        className="mt-5 grid gap-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (svc.title.trim().length < 5) { setError("El proyecto necesita un título de al menos 5 caracteres."); return; }
          create.mutate();
        }}
      >
        <p className="text-lg font-extrabold text-[var(--text)]">{t("publishProject.header")}</p>
        <div className="grid gap-3 rounded-[var(--radius)] bg-[var(--surface-2)] px-4 py-3 text-sm">
          <p className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{t("publishProject.categoryLabel")}: </span>{profile.category} ({t("publishProject.fromProfile")})</p>
          <p className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{t("publishProject.locationLabel")}: </span>{placeLabel(profile.location, profile.country)} ({t("publishProject.fromProfile")})</p>
          <p className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{t("publishProject.modalityLabel")}: </span>{modalityLabel(profile.modality)} ({t("publishProject.fromProfile")})</p>
        </div>
        <fieldset>
          <legend className={labelCls}>{t("publishProject.billingLabel")}</legend>
          <div className="mt-1.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("publishProject.billingLabel")}>
            {([["fixed", t("publish.fixed"), t("publish.fixedHint")], ["hourly", t("publish.hourly"), t("publish.hourlyHint")]] as const).map(([v, label, hint]) => (
              <button key={v} type="button" role="radio" aria-checked={svc.billingType === v} onClick={() => setSvc({ ...svc, billingType: v })} className={`rounded-xl border px-3.5 py-2.5 text-left transition ${svc.billingType === v ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)]"}`}>
                <span className="block text-sm font-extrabold text-[var(--text)]">{label}</span>
                <span className="block text-xs text-[var(--dim)]">{hint}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="pp-title" className={labelCls}>{t("publishProject.titleLabel")}</label>
            <input id="pp-title" {...FIELDS.createService.title} value={svc.title} onChange={(e) => setSvc({ ...svc, title: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pp-price" className={labelCls}>{svc.billingType === "hourly" ? t("publishProject.hourlyLabel") : t("publishProject.priceLabel")}</label>
            <input id="pp-price" {...FIELDS.createService.price} type="number" inputMode="numeric" value={svc.price} onChange={(e) => setSvc({ ...svc, price: e.target.value })} className={inputCls} />
          </div>
        </div>
        {svc.billingType === "hourly" && <p className="text-xs leading-relaxed text-[var(--dim)]">{t("publish.hourlyNote")}</p>}
        {/* IVA (migración 0046): el precio es la base; el IVA se suma al cobrar. Lenguaje claro, con ejemplo. */}
        <div className="rounded-2xl bg-[var(--amber-soft)] px-4 py-3">
          <p className="text-sm font-extrabold text-[var(--text)]">{t("publishProject.ivaTitle")}</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("publishProject.ivaBody")}</p>
        </div>
        <div>
          <label htmlFor="pp-desc" className={labelCls}>{t("publishProject.descLabel")}</label>
          <textarea id="pp-desc" {...FIELDS.createService.description} value={svc.description} onChange={(e) => setSvc({ ...svc, description: e.target.value })} rows={2} className={inputCls} />
        </div>
        <div>
          <label htmlFor="pp-time" className={labelCls}>{t("publishProject.timeLabel")}</label>
          <input id="pp-time" {...FIELDS.createService.deliveryTime} value={svc.deliveryTime} onChange={(e) => setSvc({ ...svc, deliveryTime: e.target.value })} placeholder="Ej. Entrega en 72 h" className={inputCls} />
        </div>
        {svc.billingType !== "hourly" && <TierExtraEditor tiers={svcTiers} setTiers={setSvcTiers} extras={svcExtras} setExtras={setSvcExtras} idPrefix="pp" />}
        <p className="text-xs leading-relaxed text-[var(--dim)]">{t("publishProject.portfolioNote")}</p>
        {svc.title.trim().length >= 5 && (
          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-5">
            <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("publishProject.previewTitle")}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip tone="blue">{profile.category}</Chip>
              <Chip>{modalityLabel(profile.modality)}</Chip>
            </div>
            <p className="mt-3 text-lg font-extrabold leading-snug text-[var(--text)]">{svc.title}</p>
            {svc.description.trim() && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--dim)]">{svc.description}</p>}
            <p className="mt-3 border-t border-[var(--border)] pt-3 text-sm">
              <span className="font-extrabold text-[var(--text)]">{svc.billingType === "hourly" ? `${money(Number(svc.price || 0))}/h` : money(Number(svc.price || 0))}</span>
              <span className="text-[var(--dim)]"> · {svc.deliveryTime || "Tiempo por definir"} · {placeLabel(profile.location, profile.country)}</span>
            </p>
          </div>
        )}
        {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
        <button type="submit" disabled={create.isPending} className="justify-self-start rounded-xl bg-[var(--navy)] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{create.isPending ? "Publicando…" : t("publishProject.submit")}</button>
      </form>
    </div>
  );
}

// ---------------- Dashboards ----------------

type Contract = ApiResponse<typeof api, "listContracts">["contracts"][number];

export function Dashboard({ shell }: { shell: Shell }) {
  if (!shell.user) return null;
  // A company account is both sides at once (KYVA BUSINESS): it gets
  // its own panel with both publish entries, never the single-role
  // dashboards and never the role switch.
  if (shell.user.accountType === "company") return <CompanyDashboard shell={shell} />;
  return shell.mode === "professional" ? <ProDashboard shell={shell} /> : <ClientDashboard shell={shell} />;
}

// ---------------- Company panel (KYVA BUSINESS) ----------------

// The company panel: one $120 membership unlocks both sides, so the
// first thing on the page is the explicit Solicitud ⇄ Proyecto
// switcher — two cards side by side, each with its role chip —
// followed by the company's requests, projects and recent contracts.
// It never shows the role-switch dialog: a company does not switch.
function CompanyDashboard({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const myReqs = useQuery({ queryKey: ["myRequests", userId], queryFn: () => api.myRequests({ userId }) });
  const myServices = useQuery({ queryKey: ["myServices", userId], queryFn: () => api.myServices({ userId }) });
  const myProps = useQuery({ queryKey: ["myProposals", userId], queryFn: () => api.myProposals({ userId }) });
  const contracts = useQuery({ queryKey: ["contracts", userId], queryFn: () => api.listContracts({ userId }) });
  const companySub = shell.subscriptions.find((s) => s.plan === "company" && s.status === "active");

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title={`Panel empresa`} sub={shell.profile ? `${shell.profile.businessName || shell.user!.name} · ${shell.profile.category}` : "Modo empresa: solicita y ofrece con una sola membresía."} />
      {!shell.profile && (
        <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
          <p className="font-bold text-[var(--text)]">Aún no tienes perfil de empresa</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Crea tu perfil de empresa para aparecer en el marketplace con el distintivo de Empresa y publicar proyectos.</p>
          <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Crear mi perfil de empresa</button>
        </div>
      )}
      {companySub ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--green)]/30 bg-[var(--green-soft)] px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-bold text-[#14704f]">
            <BadgeCheck size={17} aria-hidden="true" /> KYVA BUSINESS {t("planflow.activeUntil")} {fmtDate(companySub.currentPeriodEnd)}
          </p>
          <button type="button" onClick={() => shell.go({ name: "membership" })} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">{t("planflow.viewMembership")}</button>
        </div>
      ) : (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0d9a8] bg-[var(--amber-soft)] px-5 py-4">
          <p className="text-sm font-semibold text-[var(--text)]">Activa KYVA BUSINESS ($120 MXN/mes, precio final con IVA incluido) para solicitar y ofrecer con una sola membresía: mensajería privada, propuestas y cobros con KYVA PAY en ambos lados.</p>
          <button type="button" onClick={() => shell.go({ name: "plans" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">Ver planes</button>
        </div>
      )}

      <section aria-labelledby="company-publish-h" className="mt-8">
        <h2 id="company-publish-h" className="text-xl font-extrabold text-[var(--text)]">Publicar</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Tu empresa hace ambas cosas: publica solicitudes cuando necesita un servicio y publica proyectos cuando lo ofrece. Elige una:</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <span className="inline-flex w-fit rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">Solicitud</span>
            <p className="mt-3 text-lg font-extrabold text-[var(--text)]">{t("myreq.publishCta")}</p>
            <p className="mt-1 flex-1 text-sm leading-relaxed text-[var(--dim)]">Describe qué necesita tu empresa y recibe propuestas de profesionales. Publicar es gratis.</p>
            <button type="button" onClick={() => shell.go({ name: "publish" })} className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("myreq.publishCta")}</button>
          </div>
          <div className="flex flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <span className="inline-flex w-fit rounded-full bg-[var(--accent-soft)] px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">Proyecto</span>
            <p className="mt-3 text-lg font-extrabold text-[var(--text)]">{t("projects.publishCta")}</p>
            <p className="mt-1 flex-1 text-sm leading-relaxed text-[var(--dim)]">Ofrece un servicio de tu empresa con precio y tiempo de entrega. Aparecerá en tu perfil para que los clientes lo contraten.</p>
            <button type="button" onClick={() => shell.go({ name: "publishProject" })} className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("projects.publishCta")}</button>
          </div>
        </div>
      </section>

      <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Solicitudes publicadas", value: myReqs.data?.requests.length ?? "—" },
          { label: "Propuestas recibidas", value: myReqs.data?.requests.reduce((a, r) => a + r.proposalCount, 0) ?? "—" },
          { label: "Proyectos publicados", value: myServices.data?.services.length ?? "—" },
          { label: "Propuestas enviadas", value: myProps.data?.proposals.length ?? "—" },
        ].map((s) => (
          <div key={s.label} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-2xl font-extrabold text-[var(--text)]">{s.value}</p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--faint)]">{s.label}</p>
          </div>
        ))}
      </div>

      <section aria-labelledby="company-req-h" className="mt-9">
        <h2 id="company-req-h" className="text-xl font-extrabold text-[var(--text)]">{t("myreq.title")}{myReqs.data ? ` (${myReqs.data.requests.length})` : ""}</h2>
        {myReqs.data && myReqs.data.requests.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Aún no publicas solicitudes. Usa la tarjeta de arriba para publicar la primera.</p>}
        <ul className="mt-4 space-y-3">
          {myReqs.data?.requests.slice(0, 5).map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => shell.go({ name: "request", requestId: r.id })} className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]" aria-label={`Ver solicitud: ${r.title}`}>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[var(--text)]">{r.title}</span>
                  <Chip tone={r.status === "open" ? "green" : r.status === "in_progress" ? "blue" : "neutral"}>
                    {r.status === "open" ? "Abierta" : r.status === "in_progress" ? "En contratación" : "Cerrada"}
                  </Chip>
                </span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{r.category} · {r.proposalCount} propuestas · {fmtDate(r.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="company-proj-h" className="mt-9">
        <h2 id="company-proj-h" className="text-xl font-extrabold text-[var(--text)]">{t("projects.title")}{myServices.data ? ` (${myServices.data.services.length})` : ""}</h2>
        {myServices.data && myServices.data.services.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Aún no publicas proyectos. Usa la tarjeta de arriba para publicar el primero.</p>}
        <ul className="mt-4 space-y-3">
          {myServices.data?.services.slice(0, 5).map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]" aria-label={`Administrar proyecto: ${s.title}`}>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[var(--text)]">{s.title}</span>
                  <Chip tone={s.active ? "green" : "neutral"}>{s.active ? "Publicado" : "En pausa"}</Chip>
                </span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{s.billingType === "hourly" ? `${money(s.price)}/hora` : money(s.price)} · {s.deliveryTime || "Tiempo por definir"}</span>
              </button>
            </li>
          ))}
        </ul>
        {(myServices.data?.services.length ?? 0) > 0 && (
          <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-[var(--accent)]">Administrar mis proyectos <ArrowRight size={15} aria-hidden="true" /></button>
        )}
      </section>

      <section aria-labelledby="company-con-h" className="mt-9">
        <h2 id="company-con-h" className="text-xl font-extrabold text-[var(--text)]">Contrataciones recientes</h2>
        {(contracts.data?.contracts.length ?? 0) === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Aún no tienes contrataciones. Cuando aceptes una propuesta o contrates un servicio, aparecerá aquí con su seguimiento.</p>}
        <ul className="mt-4 space-y-3">
          {(contracts.data?.contracts ?? []).slice(0, 4).map((c) => <ContractRow key={c.id} shell={shell} contract={c} />)}
        </ul>
        {(contracts.data?.contracts.length ?? 0) > 0 && (
          <button type="button" onClick={() => shell.go({ name: "contracts" })} className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-[var(--accent)]">Ver todas mis contrataciones <ArrowRight size={15} aria-hidden="true" /></button>
        )}
      </section>
      <ReferralsPanel shell={shell} />
    </div>
  );
}

function ClientDashboard({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const myReqs = useQuery({ queryKey: ["myRequests", userId], queryFn: () => api.myRequests({ userId }) });
  const contracts = useQuery({ queryKey: ["contracts", userId], queryFn: () => api.listContracts({ userId }) });
  const payments = useQuery({ queryKey: ["myPayments", userId], queryFn: () => api.myPayments({ userId }) });
  const clientContracts = (contracts.data?.contracts ?? []).filter((c) => c.role === "client");
  const activeSub = shell.subscriptions.find((s) => s.plan === "client" && s.status === "active");
  // Delete is a modal (not the inline two-step of projects): the copy
  // distinguishes deleting from closing, and a blocked delete offers
  // Mis contrataciones instead of failing silently.
  const [deleteReqId, setDeleteReqId] = useState<number | null>(null);
  const [reqDeleteError, setReqDeleteError] = useState("");
  const [reqNotice, setReqNotice] = useState("");
  const deleteReq = useMutation({
    mutationFn: async (requestId: number) => await api.deleteRequest({ userId, requestId }),
    onSuccess: () => { setDeleteReqId(null); setReqDeleteError(""); setReqNotice(t("myreq.deleted")); qc.invalidateQueries({ queryKey: ["myRequests", userId] }); },
    onError: (e) => setReqDeleteError(e instanceof Error ? e.message : t("myreq.deleteError")),
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title={`Hola, ${shell.user!.name.split(" ")[0]}`} sub="Modo cliente: tus solicitudes, propuestas, contrataciones y pagos." />
      {!activeSub && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0d9a8] bg-[var(--amber-soft)] px-5 py-4">
          <p className="text-sm font-semibold text-[var(--text)]">
            Tu KYVA CLIENT no está activo: puedes explorar y publicar gratis, pero la mensajería privada requiere la membresía ($75 MXN/mes, precio final con IVA incluido).
          </p>
          <button type="button" onClick={() => shell.go({ name: "plans" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">{t("plans.activate")} KYVA CLIENT</button>
        </div>
      )}
      {activeSub && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--green)]/30 bg-[var(--green-soft)] px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-bold text-[#14704f]">
            <BadgeCheck size={17} aria-hidden="true" /> KYVA CLIENT {t("planflow.activeUntil")} {fmtDate(activeSub.currentPeriodEnd)}
          </p>
          <button type="button" onClick={() => shell.go({ name: "membership" })} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">{t("planflow.viewMembership")}</button>
        </div>
      )}
      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Solicitudes publicadas", value: myReqs.data?.requests.length ?? "—" },
          { label: "Propuestas recibidas", value: myReqs.data?.requests.reduce((a, r) => a + r.proposalCount, 0) ?? "—" },
          { label: "Contrataciones", value: clientContracts.length },
          { label: "Total pagado", value: moneyShort((payments.data?.payments ?? []).filter((p) => p.kind === "service").reduce((a, p) => a + p.amount, 0)) },
        ].map((s) => (
          <div key={s.label} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-2xl font-extrabold text-[var(--text)]">{s.value}</p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--faint)]">{s.label}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("myreq.publishCta")}</button>
        <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Explorar profesionales</button>
        <button type="button" onClick={() => shell.go({ name: "favorites" })} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]"><Heart size={15} aria-hidden="true" /> Favoritos</button>
        <button type="button" onClick={() => shell.go({ name: "payments" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Mis pagos</button>
      </div>

      <section aria-labelledby="myreq-h" className="mt-9">
        <h2 id="myreq-h" className="text-xl font-extrabold text-[var(--text)]">{t("myreq.title")}{myReqs.data ? ` (${myReqs.data.requests.length})` : ""}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Aquí publicas solicitudes nuevas, las editas y las eliminas. Toca una solicitud para ver sus propuestas y chatear con los profesionales.</p>
        {reqNotice && <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{reqNotice}</p>}
        {myReqs.data && myReqs.data.requests.length === 0 && (
          <div className="mt-4"><EmptyState title="Todavía no publicas solicitudes" body="Publica tu primera necesidad gratis y empieza a recibir propuestas de profesionales verificados.">
            <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Publicar solicitud</button>
          </EmptyState></div>
        )}
        <ul className="mt-4 space-y-3">
          {myReqs.data?.requests.map((r) => (
            <li key={r.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <button type="button" onClick={() => shell.go({ name: "request", requestId: r.id })} className="block w-full text-left" aria-label={`Ver solicitud: ${r.title}`}>
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[var(--text)]">{r.title}</span>
                  <Chip tone={r.status === "open" ? "green" : r.status === "in_progress" ? "blue" : "neutral"}>
                    {r.status === "open" ? "Abierta" : r.status === "in_progress" ? "En contratación" : "Cerrada"}
                  </Chip>
                </span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{r.category} · {r.proposalCount} propuestas · {fmtDate(r.createdAt)}</span>
              </button>
              <span className="mt-3 flex flex-wrap gap-2">
                {r.status === "open" && (
                  <button type="button" onClick={() => shell.go({ name: "request", requestId: r.id })} className="min-h-[45px] rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold text-[var(--text)]">
                    {t("myreq.edit")}
                  </button>
                )}
                <button type="button" onClick={() => { setReqDeleteError(""); setDeleteReqId(r.id); }} className="min-h-[45px] rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)] transition active:scale-95">
                  {t("myreq.delete")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      {deleteReqId != null && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="del-req-title">
          <div className="w-full max-w-md rounded-3xl bg-[var(--surface)] p-6 shadow-2xl">
            <h3 id="del-req-title" className="text-lg font-extrabold text-[var(--text)]">{t("myreq.deleteTitle")}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("myreq.deleteBody")}</p>
            {reqDeleteError && (
              <>
                <p className="mt-3 rounded-xl bg-[var(--amber-soft)] px-3 py-2 text-sm font-semibold text-[var(--amber)]" role="alert">{reqDeleteError}</p>
                <button type="button" onClick={() => shell.go({ name: "contracts" })} className="mt-2 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">{t("myreq.viewContracts")}</button>
              </>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" disabled={deleteReq.isPending} onClick={() => deleteReq.mutate(deleteReqId)} className="min-h-[45px] rounded-xl bg-[var(--red)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60">
                {deleteReq.isPending ? "Eliminando…" : t("myreq.deleteYes")}
              </button>
              <button type="button" onClick={() => { setDeleteReqId(null); setReqDeleteError(""); }} className="min-h-[45px] rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">{t("myreq.deleteCancel")}</button>
            </div>
          </div>
        </div>
      )}

      <section aria-labelledby="mycon-h" className="mt-9">
        <h2 id="mycon-h" className="text-xl font-extrabold text-[var(--text)]">Contrataciones recientes</h2>
        {clientContracts.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Aún no tienes contrataciones. Cuando aceptes una propuesta o contrates un servicio, aparecerá aquí con su seguimiento.</p>}
        <ul className="mt-4 space-y-3">
          {clientContracts.slice(0, 4).map((c) => <ContractRow key={c.id} shell={shell} contract={c} />)}
        </ul>
        {clientContracts.length > 0 && (
          <button type="button" onClick={() => shell.go({ name: "contracts" })} className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-[var(--accent)]">Ver todas mis contrataciones <ArrowRight size={15} aria-hidden="true" /></button>
        )}
      </section>
      <ReferralsPanel shell={shell} />
    </div>
  );
}

function ProDashboard({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const stats = useQuery({ queryKey: ["proStats", userId], queryFn: () => api.proStats({ userId }) });
  const opps = useQuery({ queryKey: ["requests", { category: "", query: "" }], queryFn: () => api.listRequests({ category: "", query: "", modality: "" }) });
  const myProps = useQuery({ queryKey: ["myProposals", userId], queryFn: () => api.myProposals({ userId }) });
  const activeSub = shell.subscriptions.find((s) => s.plan === "professional" && s.status === "active");
  const matching = shell.profile
    ? (opps.data?.requests ?? []).filter((r) => r.category === shell.profile!.category)
    : (opps.data?.requests ?? []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title={`Panel profesional`} sub={shell.profile ? `${shell.profile.businessName || shell.user!.name} · ${shell.profile.category}` : "Modo profesional: oportunidades, propuestas, clientes e ingresos."} />
      {!shell.profile && (
        <div className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
          <p className="font-bold text-[var(--text)]">Aún no tienes perfil profesional</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Crea tu perfil para aparecer en el marketplace, publicar servicios y recibir oportunidades.</p>
          <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Crear mi perfil profesional</button>
        </div>
      )}
      {shell.profile && !activeSub && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0d9a8] bg-[var(--amber-soft)] px-5 py-4">
          <p className="text-sm font-semibold text-[var(--text)]">Activa KYVA PROFESSIONAL ($75 MXN/mes, precio final con IVA incluido) para enviar propuestas, conversar con clientes y cobrar con KYVA PAY.</p>
          <button type="button" onClick={() => shell.go({ name: "plans" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">Ver planes</button>
        </div>
      )}
      {shell.profile && activeSub && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--green)]/30 bg-[var(--green-soft)] px-5 py-4">
          <p className="flex items-center gap-2 text-sm font-bold text-[#14704f]">
            <BadgeCheck size={17} aria-hidden="true" /> KYVA PROFESSIONAL {t("planflow.activeUntil")} {fmtDate(activeSub.currentPeriodEnd)}
          </p>
          <button type="button" onClick={() => shell.go({ name: "membership" })} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">{t("planflow.viewMembership")}</button>
        </div>
      )}
      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Ingresos recibidos", value: moneyShort(stats.data?.earnings ?? 0) },
          { label: "Contrataciones activas", value: stats.data?.contractsActive ?? "—" },
          { label: "Propuestas enviadas", value: stats.data?.proposalsSent ?? "—" },
          { label: "Calificación", value: stats.data?.rating ? `${stats.data.rating.toFixed(1)} ★` : "Sin reseñas" },
        ].map((s) => (
          <div key={s.label} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-2xl font-extrabold text-[var(--text)]">{s.value}</p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--faint)]">{s.label}</p>
          </div>
        ))}
      </div>
      <div className="mt-6 flex flex-wrap gap-2.5">
        <button type="button" onClick={() => shell.go({ name: "publishProject" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("projects.publishCta")}</button>
        <button type="button" onClick={() => shell.go({ name: "requests" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Explorar oportunidades</button>
        <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Mi perfil y servicios</button>
        <button type="button" onClick={() => shell.go({ name: "wallet" })} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]"><Wallet size={15} aria-hidden="true" /> KYVA WALLET</button>
        <button type="button" onClick={() => shell.go({ name: "verification" })} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]"><ShieldCheck size={15} aria-hidden="true" /> KYVA VERIFIED</button>
      </div>

      {/* KYVA INSIGHTS — every number comes from real platform activity */}
      {shell.profile && stats.data && (
        <section aria-labelledby="insights-h" className="glass mt-8 rounded-[26px] p-5 sm:p-6">
          <h2 id="insights-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
            <TrendingUp size={19} className="text-[var(--accent)]" aria-hidden="true" /> KYVA INSIGHTS
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("insights.note")}</p>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: t("insights.views"), value: stats.data.profileViews },
              { label: t("insights.requests"), value: stats.data.requestsReceived },
              { label: t("insights.proposals"), value: stats.data.proposalsSent },
              { label: t("insights.conversion"), value: `${stats.data.conversionPct}%` },
            ].map((s) => (
              <div key={s.label} className="rounded-2xl bg-[var(--surface-2)] p-4">
                <p className="text-2xl font-extrabold text-[var(--text)]">{s.value}</p>
                <p className="mt-0.5 text-xs font-semibold text-[var(--faint)]">{s.label}</p>
              </div>
            ))}
          </div>
          <p className="mt-5 text-sm font-bold text-[var(--text)]">{t("insights.monthly")}</p>
          <div className="mt-2.5 flex h-28 items-end gap-2" role="img" aria-label={t("insights.monthly")}>
            {stats.data.monthly.map((m) => {
              const max = Math.max(1, ...stats.data.monthly.map((x) => x.earnings));
              const monthLabel = new Date(`${m.month}-01T00:00:00`).toLocaleDateString(shell.lang === "en" ? "en-US" : "es-MX", { month: "short" });
              return (
                <div key={m.month} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="text-[10px] font-bold text-[var(--dim)]">{m.earnings > 0 ? moneyShort(m.earnings) : ""}</span>
                  <div
                    className="w-full rounded-t-lg bg-[var(--accent)] transition-all duration-700"
                    style={{ height: `${Math.max(4, (m.earnings / max) * 72)}px`, opacity: m.earnings > 0 ? 1 : 0.25 }}
                    title={`${monthLabel}: ${money(m.earnings)} · ${m.contracts} ${t("insights.contractsWord")}`}
                  />
                  <span className="text-[10px] font-bold capitalize text-[var(--faint)]">{monthLabel}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section aria-labelledby="opp-h" className="mt-9">
        <h2 id="opp-h" className="text-xl font-extrabold text-[var(--text)]">{shell.profile ? `Oportunidades en ${shell.profile.category}` : "Oportunidades recientes"}</h2>
        {matching.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">No hay solicitudes abiertas en tu categoría por ahora. Explora todas las categorías desde el tablero de solicitudes.</p>}
        <ul className="mt-4 space-y-3">
          {matching.slice(0, 5).map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => shell.go({ name: "request", requestId: r.id })} className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]" aria-label={`Ver oportunidad: ${r.title}`}>
                <span className="font-extrabold text-[var(--text)]">{r.title}</span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{r.location} · {r.budget > 0 ? `Presupuesto ${money(r.budget)}` : "Presupuesto a cotizar"} · {r.proposalCount} propuestas</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="sent-h" className="mt-9">
        <h2 id="sent-h" className="text-xl font-extrabold text-[var(--text)]">Propuestas enviadas</h2>
        {myProps.data && myProps.data.proposals.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Todavía no envías propuestas. Abre una oportunidad y cotiza con alcance, precio y tiempos claros.</p>}
        <ul className="mt-4 space-y-3">
          {myProps.data?.proposals.slice(0, 6).map((p) => {
            const st = proposalStatus(p.status);
            return (
              <li key={p.id}>
                <button type="button" onClick={() => shell.go({ name: "request", requestId: p.requestId })} className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]" aria-label={`Ver propuesta: ${p.serviceName}`}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-[var(--text)]">{p.serviceName}</span>
                    <Chip tone={st.tone}>{st.label}</Chip>
                  </span>
                  <span className="mt-1 block text-sm text-[var(--dim)]">Para “{p.requestTitle}” · {money(p.price)} · {fmtDate(p.createdAt)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <ReferralsPanel shell={shell} />
    </div>
  );
}

// ---------------- Contracts ----------------

function ContractRow({ shell, contract }: { shell: Shell; contract: Contract }) {
  const st = contractStatus(contract.status);
  return (
    <li>
      <button
        type="button"
        onClick={() => shell.go({ name: "contracts" })}
        className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]"
        aria-label={`Ver contratación: ${contract.title}`}
      >
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-extrabold text-[var(--text)]">{contract.title}</span>
          <Chip tone={st.tone}>{st.label}</Chip>
        </span>
        <span className="mt-1 block text-sm text-[var(--dim)]">
          {contract.role === "client" ? `Profesional: ${contract.professionalName}` : `Cliente: ${contract.clientName}`} · {money(contract.amount)} · {fmtDate(contract.createdAt)}
        </span>
      </button>
    </li>
  );
}

// ---------------- KYVA WORKSPACE + KYVA RESOLVE (per contract) ----------------

function WorkspacePanel({ contractId, userId, role }: { contractId: number; userId: number; role: "client" | "professional" }) {
  const qc = useQueryClient();
  const ws = useQuery({ queryKey: ["workspace", contractId, userId], queryFn: () => api.getWorkspace({ contractId, userId }) });
  const disputes = useQuery({ queryKey: ["disputes", userId], queryFn: () => api.listDisputes({ userId }) });
  const [taskTitle, setTaskTitle] = useState("");
  const [deliv, setDeliv] = useState({ title: "", note: "" });
  const [dispute, setDispute] = useState({ reason: "", evidence: "" });
  const [notice, setNotice] = useState("");
  const inv = () => { qc.invalidateQueries({ queryKey: ["workspace", contractId] }); qc.invalidateQueries({ queryKey: ["disputes", userId] }); qc.invalidateQueries({ queryKey: ["contracts", userId] }); };

  const addTask = useMutation({
    mutationFn: async () => await api.addProjectTask({ contractId, userId, title: taskTitle }),
    onSuccess: () => { setTaskTitle(""); inv(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo agregar la tarea."),
  });
  const toggleTask = useMutation({
    mutationFn: async (args: { taskId: number; done: boolean }) => await api.toggleProjectTask({ taskId: args.taskId, userId, done: args.done }),
    onSuccess: inv,
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar la tarea."),
  });
  const addDeliv = useMutation({
    mutationFn: async () => await api.addProjectDeliverable({ contractId, userId, title: deliv.title, note: deliv.note }),
    onSuccess: () => { setDeliv({ title: "", note: "" }); inv(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo registrar el entregable."),
  });
  const reviewDeliv = useMutation({
    mutationFn: async (args: { deliverableId: number; status: "approved" | "changes_requested" }) =>
      await api.setDeliverableStatus({ deliverableId: args.deliverableId, userId, status: args.status }),
    onSuccess: inv,
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar el entregable."),
  });
  const openDispute = useMutation({
    mutationFn: async () => await api.createDispute({ contractId, userId, reason: dispute.reason, evidence: dispute.evidence }),
    onSuccess: () => { setDispute({ reason: "", evidence: "" }); setNotice(t("resolve.opened")); inv(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo abrir el caso."),
  });

  const dstatus = (s: string) => (s === "open" ? t("dstatus.open") : s === "in_review" ? t("dstatus.in_review") : t("dstatus.resolved"));
  const delivStatus = (s: string) => (s === "delivered" ? t("workspace.delivered") : s === "approved" ? t("workspace.approved") : s === "changes_requested" ? t("workspace.changes") : t("workspace.pending"));
  const myCases = (disputes.data?.disputes ?? []).filter((d) => d.contractId === contractId);

  return (
    <div className="mt-7 space-y-6 border-t border-[var(--border)] pt-6">
      {notice && <p className="rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}

      <section aria-label={t("workspace.title")}>
        <h3 className="font-extrabold text-[var(--text)]">{t("workspace.title")}</h3>
        <div className="mt-3 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="text-sm font-bold text-[var(--text)]">{t("workspace.tasks")}</p>
            <ul className="mt-2 space-y-2">
              {(ws.data?.tasks ?? []).map((task) => (
                <li key={task.id} className="flex items-center gap-2.5 rounded-xl bg-[var(--surface-2)] px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={task.done}
                    onChange={(e) => toggleTask.mutate({ taskId: task.id, done: e.target.checked })}
                    className="h-5 w-5 shrink-0 accent-[#246bfd]"
                    aria-label={task.title}
                  />
                  <span className={`flex-1 text-sm font-semibold ${task.done ? "text-[var(--faint)] line-through" : "text-[var(--text)]"}`}>{task.title}</span>
                  <span className="text-[11px] font-semibold text-[var(--faint)]">{fmtDate(task.createdAt)}</span>
                </li>
              ))}
              {ws.data && ws.data.tasks.length === 0 && <li className="text-sm text-[var(--dim)]">{t("workspace.noTasks")}</li>}
            </ul>
            <form
              className="mt-2.5 flex gap-2"
              onSubmit={(e) => { e.preventDefault(); if (taskTitle.trim().length >= 2) addTask.mutate(); else setNotice(t("workspace.taskMin")); }}
            >
              <label htmlFor={`task-${contractId}`} className="sr-only">{t("workspace.addTask")}</label>
              <input id={`task-${contractId}`} {...FIELDS.addProjectTask.title} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder={t("workspace.addTask")} className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
              <button type="submit" disabled={addTask.isPending} className="min-h-[45px] min-w-[45px] shrink-0 rounded-lg bg-[var(--navy)] px-3.5 py-2 text-sm font-bold text-white">+</button>
            </form>
          </div>
          <div>
            <p className="text-sm font-bold text-[var(--text)]">{t("workspace.deliverables")}</p>
            <ul className="mt-2 space-y-2">
              {(ws.data?.deliverables ?? []).map((d) => (
                <li key={d.id} className="rounded-xl bg-[var(--surface-2)] px-3 py-2.5">
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--text)]">{d.title}</span>
                    <Chip tone={d.status === "approved" ? "green" : d.status === "changes_requested" ? "amber" : "blue"}>{delivStatus(d.status)}</Chip>
                  </p>
                  {d.note && <p className="mt-0.5 text-xs text-[var(--dim)]">{d.note}</p>}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {role === "client" && d.status === "delivered" && (
                      <>
                        <button type="button" disabled={reviewDeliv.isPending} onClick={() => reviewDeliv.mutate({ deliverableId: d.id, status: "approved" })} className="rounded-lg bg-[var(--green)] px-3 py-1.5 text-xs font-bold text-white">{t("workspace.approve")}</button>
                        <button type="button" disabled={reviewDeliv.isPending} onClick={() => reviewDeliv.mutate({ deliverableId: d.id, status: "changes_requested" })} className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)]">{t("workspace.requestChanges")}</button>
                      </>
                    )}
                  </div>
                </li>
              ))}
              {ws.data && ws.data.deliverables.length === 0 && <li className="text-sm text-[var(--dim)]">{t("workspace.noDeliverables")}</li>}
            </ul>
            <form
              className="mt-2.5 grid gap-2"
              onSubmit={(e) => { e.preventDefault(); if (deliv.title.trim().length >= 2) addDeliv.mutate(); else setNotice(t("workspace.taskMin")); }}
            >
              <label htmlFor={`deliv-${contractId}`} className="sr-only">{t("workspace.addDeliverable")}</label>
              <input id={`deliv-${contractId}`} {...FIELDS.addProjectDeliverable.title} value={deliv.title} onChange={(e) => setDeliv({ ...deliv, title: e.target.value })} placeholder={t("workspace.addDeliverable")} className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
              <div className="flex gap-2">
                <label htmlFor={`deliv-note-${contractId}`} className="sr-only">{t("workspace.deliverableNote")}</label>
                <input id={`deliv-note-${contractId}`} {...FIELDS.addProjectDeliverable.note} value={deliv.note} onChange={(e) => setDeliv({ ...deliv, note: e.target.value })} placeholder={t("workspace.deliverableNote")} className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                <button type="submit" disabled={addDeliv.isPending} className="min-h-[45px] min-w-[45px] shrink-0 rounded-lg bg-[var(--navy)] px-3.5 py-2 text-sm font-bold text-white">+</button>
              </div>
            </form>
          </div>
        </div>
      </section>

      <section aria-label={t("resolve.title")} className="rounded-2xl border border-[var(--border)] p-4">
        <h3 className="font-extrabold text-[var(--text)]">{t("resolve.title")}</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("resolve.body")}</p>
        {myCases.length > 0 && (
          <ul className="mt-3 space-y-2">
            {myCases.map((d) => (
              <li key={d.id} className="rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm">
                <span className="font-bold text-[var(--text)]">#{d.id} · {dstatus(d.status)}</span>
                <span className="block text-[var(--dim)]">{d.reason}</span>
                {d.resolution && <span className="mt-1 block font-semibold text-[var(--green)]">{d.resolution}</span>}
              </li>
            ))}
          </ul>
        )}
        <form
          className="mt-3 grid gap-2.5"
          onSubmit={(e) => { e.preventDefault(); if (dispute.reason.trim().length >= 10) openDispute.mutate(); else setNotice(t("resolve.needReason")); }}
        >
          <div>
            <label htmlFor={`disp-reason-${contractId}`} className="text-sm font-bold text-[var(--text)]">{t("resolve.reason")}</label>
            <textarea id={`disp-reason-${contractId}`} {...FIELDS.createDispute.reason} value={dispute.reason} onChange={(e) => setDispute({ ...dispute, reason: e.target.value })} rows={2} className={inputCls} />
          </div>
          <div>
            <label htmlFor={`disp-ev-${contractId}`} className="text-sm font-bold text-[var(--text)]">{t("resolve.evidence")}</label>
            <input id={`disp-ev-${contractId}`} {...FIELDS.createDispute.evidence} value={dispute.evidence} onChange={(e) => setDispute({ ...dispute, evidence: e.target.value })} className={inputCls} />
          </div>
          <button type="submit" disabled={openDispute.isPending} className="justify-self-start rounded-xl bg-[var(--red)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
            {t("resolve.open")}
          </button>
        </form>
      </section>
    </div>
  );
}

// ---------------- Contratos por hora: temporizador + registro semanal ----------------
// El profesional trabaja con un temporizador en vivo (la sesión la
// mide el servidor: iniciar crea la sesión y detener congela su
// duración real) o con captura manual. Las horas se agrupan por
// semana (lunes a domingo); el profesional envía el registro semanal
// y el cliente lo aprueba o pide cambios. Solo una semana aprobada se
// paga, con el reparto 95/5 de siempre y liquidación garantizada.

function fmtHours(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min`;
  return `${sec} s`;
}

function fmtTimer(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function HourlyPanel({ contractId, userId, role, hourlyRateMxn, shell, counterpartySuspended }: { contractId: number; userId: number; role: "client" | "professional"; hourlyRateMxn: number; shell: Shell; counterpartySuspended?: boolean }) {
  const qc = useQueryClient();
  const tt = useQuery({
    queryKey: ["timeTracking", contractId, userId],
    queryFn: () => api.getTimeTracking({ contractId, userId }),
    refetchInterval: 5000,
  });
  const [notice, setNotice] = useState("");
  const [timerNote, setTimerNote] = useState("");
  const [manual, setManual] = useState({ date: new Date().toISOString().slice(0, 10), hours: "1", minutes: "0", note: "" });
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [payMethod, setPayMethod] = useState<"card" | "spei">("card");
  // SPEI weekly payment proof (antifraud): sender name, key, receipt.
  const [wlPayerName, setWlPayerName] = useState("");
  const [wlTransferKey, setWlTransferKey] = useState("");
  const [wlProof, setWlProof] = useState<ProofImageState | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const data = tt.data;
  const running = data?.entries.find((e) => e.running) ?? null;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running?.id]);
  const elapsed = running ? Math.max(0, Math.floor((nowMs - new Date(running.startedAt).getTime()) / 1000)) : 0;

  const inv = () => {
    qc.invalidateQueries({ queryKey: ["timeTracking", contractId] });
    qc.invalidateQueries({ queryKey: ["contracts", userId] });
    qc.invalidateQueries({ queryKey: ["wallet", userId] });
  };
  const fail = (e: unknown) => setNotice(e instanceof Error ? e.message : "No se pudo completar la acción.");

  const start = useMutation({
    mutationFn: async () => await api.startTimer({ contractId, userId, note: timerNote }),
    onSuccess: () => { setTimerNote(""); setNotice("Temporizador en marcha: tu tiempo se está registrando en vivo."); inv(); },
    onError: fail,
  });
  const stop = useMutation({
    mutationFn: async (entryId: number) => await api.stopTimer({ entryId, userId, note: timerNote }),
    onSuccess: (r) => { setTimerNote(""); setNotice(`Sesión registrada: ${fmtHours(r.durationSec)} de trabajo.`); inv(); },
    onError: fail,
  });
  const addManual = useMutation({
    mutationFn: async () => await api.addManualTimeEntry({
      contractId, userId, date: manual.date,
      minutes: Math.round(Number(manual.hours || 0)) * 60 + Math.round(Number(manual.minutes || 0)),
      note: manual.note,
    }),
    onSuccess: () => { setManual({ ...manual, hours: "1", minutes: "0", note: "" }); setNotice("Hora manual registrada en su semana."); inv(); },
    onError: fail,
  });
  const del = useMutation({
    mutationFn: async (entryId: number) => await api.deleteTimeEntry({ entryId, userId }),
    onSuccess: () => inv(),
    onError: fail,
  });
  const submitWeek = useMutation({
    mutationFn: async (weekStart: string) => await api.submitWeeklyLog({ contractId, userId, weekStart }),
    onSuccess: (r) => { setNotice(`Registro semanal enviado al cliente: ${fmtHours(r.totalSeconds)} por ${money(r.totalAmountMxn)}. Queda en espera de su aprobación.`); inv(); },
    onError: fail,
  });
  const review = useMutation({
    mutationFn: async (args: { weeklyLogId: number; action: "approve" | "changes" }) =>
      await api.reviewWeeklyLog({ weeklyLogId: args.weeklyLogId, userId, action: args.action, note: reviewNotes[args.weeklyLogId] ?? "" }),
    onSuccess: (_r, vars) => { setNotice(vars.action === "approve" ? "Registro aprobado: ya puedes pagarlo con KYVA PAY." : "Pediste cambios: el profesional puede corregir sus horas y reenviar el registro."); inv(); },
    onError: fail,
  });
  const pay = useMutation({
    mutationFn: async (weeklyLogId: number) =>
      await api.payWeeklyLog({
        weeklyLogId,
        userId,
        method: payMethod,
        payerName: wlPayerName,
        transferKey: wlTransferKey,
        proofImage: wlProof ? { dataBase64: wlProof.dataBase64, mimeType: wlProof.mimeType } : undefined,
      }),
    onSuccess: (r) => {
      if (r.pendingVerification) {
        setNotice(`Comprobante SPEI enviado: el pago de esta semana está EN VERIFICACIÓN (referencia ${r.reference}). La semana se marcará pagada en cuanto KYVA confirme que la transferencia llegó.`);
        setWlProof(null);
      } else {
        setNotice(`Semana pagada: ${money(r.proNet + r.commission)}. El profesional recibe el 95% (${money(r.proNet)}), garantizado con el folio ${r.payoutReference}; KYVA retiene el 5% (${money(r.commission)}). Comprobante ${r.reference}.`);
      }
      inv();
    },
    onError: fail,
  });

  if (tt.isPending) return <p className="mt-6 text-sm text-[var(--dim)]">Cargando seguimiento de tiempo…</p>;
  if (!data) return null;

  const logById = new Map(data.weeklyLogs.map((l) => [l.id, l]));
  const logLabel = (s: string) => s === "submitted" ? "Enviado · esperando aprobación" : s === "approved" ? "Aprobado · listo para pagar" : s === "changes_requested" ? "Cambios pedidos" : "Pagado";
  // Semanas con horas cerradas aún sin enviar (solo las ve el profesional para enviarlas).
  const openWeeks = new Map<string, number>();
  for (const e of data.entries) {
    if (!e.running && e.weeklyLogId === 0) openWeeks.set(e.weekStart, (openWeeks.get(e.weekStart) ?? 0) + e.durationSec);
  }
  const earned = Math.round((hourlyRateMxn * data.totals.trackedSeconds) / 3600);

  return (
    <section aria-label="Seguimiento de tiempo por hora" className="mt-7 border-t border-[var(--border)] pt-6">
      <h3 className="flex flex-wrap items-center gap-2 font-extrabold text-[var(--text)]">
        <Timer size={18} className="text-[var(--accent)]" aria-hidden="true" /> Seguimiento de tiempo · por hora
        <Chip tone="blue">{money(hourlyRateMxn)}/hora</Chip>
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        El tiempo se registra con el temporizador (o captura manual), se agrupa por semana y el cliente aprueba cada registro semanal antes de pagarlo. Reparto de siempre: 95% para el profesional y 5% para KYVA, solo sobre semanas aprobadas y pagadas.
      </p>
      {notice && <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}

      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
          <p className="text-xs font-bold text-[var(--faint)]">Tiempo registrado</p>
          <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{fmtHours(data.totals.trackedSeconds)}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
          <p className="text-xs font-bold text-[var(--faint)]">Generado a la tarifa</p>
          <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{money(earned)}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
          <p className="text-xs font-bold text-[var(--faint)]">Sin enviar</p>
          <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{fmtHours(data.totals.unbilledSeconds)}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
          <p className="text-xs font-bold text-[var(--faint)]">Ya pagado</p>
          <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{money(data.totals.paidAmountMxn)}</p>
        </div>
      </div>

      {/* TEMPORIZADOR EN VIVO */}
      <div className={`mt-4 rounded-2xl border p-4 ${running ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)]"}`}>
        {running ? (
          <div className="flex flex-wrap items-center gap-4">
            <span className="relative grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white">
              <span className="dot-ring absolute inset-0 rounded-full" aria-hidden="true" />
              <Timer size={22} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">{role === "professional" ? "Estás trabajando ahora" : "El profesional está trabajando ahora"}</p>
              <p className="font-display text-3xl font-bold tabular-nums tracking-wide text-[var(--text)]" aria-live="off">{fmtTimer(elapsed)}</p>
              <p className="text-xs font-semibold text-[var(--dim)]">Desde las {fmtDateTime(running.startedAt)}{running.note ? ` · ${running.note}` : ""} · equivale a {money(Math.round((hourlyRateMxn * elapsed) / 3600))} hasta ahora</p>
            </div>
            {role === "professional" && (
              <button type="button" disabled={stop.isPending} onClick={() => stop.mutate(running.id)} className="rounded-xl bg-[var(--red)] px-5 py-3 text-sm font-extrabold text-white transition active:scale-[0.98] disabled:opacity-50">
                Detener y registrar
              </button>
            )}
          </div>
        ) : role === "professional" ? (
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-0 flex-1">
              <label htmlFor={`timer-note-${contractId}`} className="text-sm font-bold text-[var(--text)]">Temporizador</label>
              <input id={`timer-note-${contractId}`} {...FIELDS.startTimer.note} value={timerNote} onChange={(e) => setTimerNote(e.target.value)} placeholder="¿En qué vas a trabajar? (opcional)" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)]" />
            </div>
            <button type="button" disabled={start.isPending} onClick={() => start.mutate()} className="inline-flex items-center gap-2 rounded-xl bg-[var(--green)] px-5 py-2.5 text-sm font-extrabold text-white transition active:scale-[0.98] disabled:opacity-50">
              <Play size={16} aria-hidden="true" /> Iniciar temporizador
            </button>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--dim)]"><Timer size={16} className="text-[var(--faint)]" aria-hidden="true" /> El temporizador está detenido. Cuando el profesional lo inicie, verás su tiempo correr aquí en vivo.</p>
        )}
      </div>

      {/* CAPTURA MANUAL (profesional) */}
      {role === "professional" && (
        <form
          className="mt-4 grid gap-2.5 rounded-2xl border border-dashed border-[var(--border)] p-4 sm:grid-cols-[1fr_auto_auto_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            const mins = Math.round(Number(manual.hours || 0)) * 60 + Math.round(Number(manual.minutes || 0));
            if (!manual.date) { setNotice("Elige la fecha de la captura manual."); return; }
            if (mins < 1 || mins > 1440) { setNotice("La captura manual debe ser de 1 minuto a 24 horas."); return; }
            addManual.mutate();
          }}
        >
          <p className="text-sm font-extrabold text-[var(--text)] sm:col-span-5">¿Trabajaste sin temporizador? Regístralo manual</p>
          <div>
            <label htmlFor={`mt-date-${contractId}`} className="text-xs font-bold text-[var(--dim)]">Fecha</label>
            <input id={`mt-date-${contractId}`} type="date" value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
          </div>
          <div>
            <label htmlFor={`mt-hours-${contractId}`} className="text-xs font-bold text-[var(--dim)]">Horas</label>
            <input id={`mt-hours-${contractId}`} type="number" min={0} max={24} value={manual.hours} onChange={(e) => setManual({ ...manual, hours: e.target.value })} className="mt-1 w-20 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
          </div>
          <div>
            <label htmlFor={`mt-mins-${contractId}`} className="text-xs font-bold text-[var(--dim)]">Minutos</label>
            <input id={`mt-mins-${contractId}`} type="number" min={0} max={59} value={manual.minutes} onChange={(e) => setManual({ ...manual, minutes: e.target.value })} className="mt-1 w-20 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
          </div>
          <div>
            <label htmlFor={`mt-note-${contractId}`} className="text-xs font-bold text-[var(--dim)]">Nota</label>
            <input id={`mt-note-${contractId}`} {...FIELDS.addManualTimeEntry.note} value={manual.note} onChange={(e) => setManual({ ...manual, note: e.target.value })} placeholder="Qué hiciste…" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
          </div>
          <button type="submit" disabled={addManual.isPending} className="rounded-lg bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Registrar</button>
        </form>
      )}

      {/* REGISTROS SEMANALES */}
      <h4 className="mt-6 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">Registros semanales</h4>
      {role === "professional" && openWeeks.size > 0 && (
        <ul className="mt-2.5 space-y-2">
          {[...openWeeks.entries()].sort().map(([ws, secs]) => (
            <li key={ws} className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2.5">
              <span className="min-w-0 flex-1 text-sm font-bold text-[var(--accent-strong)]">Semana del {fmtDate(`${ws}T00:00:00`)} · {fmtHours(secs)} sin enviar · {money(Math.round((hourlyRateMxn * secs) / 3600))}</span>
              <button type="button" disabled={submitWeek.isPending} onClick={() => submitWeek.mutate(ws)} className="rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-extrabold text-white disabled:opacity-50">
                Enviar al cliente para aprobación
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-2.5 space-y-2.5">
        {data.weeklyLogs.map((l) => (
          <li key={l.id} className="rounded-xl bg-[var(--surface-2)] px-4 py-3">
            <p className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-[var(--text)]">Semana del {fmtDate(`${l.weekStart}T00:00:00`)} al {fmtDate(`${l.weekEnd}T00:00:00`)}</span>
              <Chip tone={l.status === "paid" ? "green" : l.status === "approved" ? "blue" : l.status === "changes_requested" ? "amber" : "neutral"}>{logLabel(l.status)}</Chip>
            </p>
            <p className="mt-1 text-sm text-[var(--dim)]">{fmtHours(l.totalSeconds)} a {money(l.hourlyRateMxn)}/hora = <strong className="text-[var(--text)]">{money(l.totalAmountMxn)}</strong> · el profesional recibe {money(l.totalAmountMxn - Math.round(l.totalAmountMxn * 0.05))} (95%) y KYVA {money(Math.round(l.totalAmountMxn * 0.05))} (5%)</p>
            {l.clientNote && <p className="mt-1 text-xs font-semibold text-[var(--dim)]">Nota del cliente: “{l.clientNote}”</p>}
            {role === "client" && l.status === "submitted" && (
              <div className="mt-2.5 flex flex-wrap items-end gap-2">
                <span className="min-w-0 flex-1">
                  <label htmlFor={`wl-note-${l.id}`} className="sr-only">Nota para el profesional (opcional)</label>
                  <input id={`wl-note-${l.id}`} {...FIELDS.reviewWeeklyLog.note} value={reviewNotes[l.id] ?? ""} onChange={(e) => setReviewNotes({ ...reviewNotes, [l.id]: e.target.value })} placeholder="Nota para el profesional (opcional)" className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
                </span>
                <button type="button" disabled={review.isPending} onClick={() => review.mutate({ weeklyLogId: l.id, action: "approve" })} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-50">Aprobar registro</button>
                <button type="button" disabled={review.isPending} onClick={() => review.mutate({ weeklyLogId: l.id, action: "changes" })} className="rounded-lg bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--text)] disabled:opacity-50">Pedir cambios</button>
              </div>
            )}
            {role === "client" && l.status === "approved" && (
              <div className="mt-2.5 grid gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    <label htmlFor={`wl-method-${l.id}`} className="sr-only">Método de pago KYVA PAY</label>
                    <select id={`wl-method-${l.id}`} value={payMethod} onChange={(e) => setPayMethod(e.target.value as "card" | "spei")} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm font-semibold text-[var(--text)]">
                      <option value="card">{t("pay.card")}</option>
                      <option value="spei">{t("pay.spei")}</option>
                    </select>
                  </span>
                  <button
                    type="button"
                    disabled={pay.isPending || counterpartySuspended}
                    onClick={() => {
                      if (payMethod === "spei") {
                        if (wlPayerName.trim().length < 5) { setNotice("Para pagar por SPEI escribe el nombre completo de quien transfirió, como aparece en su cuenta bancaria."); return; }
                        if (!wlProof) { setNotice("Para pagar por SPEI sube el comprobante de la transferencia: sin comprobante el pago no puede verificarse."); return; }
                      }
                      pay.mutate(l.id);
                    }}
                    className="rounded-lg bg-[var(--green)] px-4 py-2 text-sm font-extrabold text-white disabled:opacity-50"
                  >
                    {payMethod === "spei" ? `Enviar comprobante SPEI de ${money(l.totalAmountMxn)}` : `Pagar ${money(l.totalAmountMxn)} con KYVA PAY`}
                  </button>
                  {counterpartySuspended && <p className="text-xs font-bold text-[var(--red)]">{t("contract.counterpartySuspendedBody")}</p>}
                  <span className="text-xs font-semibold text-[var(--faint)]">{payMethod === "spei" ? "La semana se marca pagada cuando KYVA verifica tu transferencia." : "Entorno de pruebas: ningún cargo real."}</span>
                </div>
                {payMethod === "spei" && (
                  <>
                    <IdentityGateNotice userId={userId} shell={shell} />
                    <ProofFields idPrefix={`wl-spei-${l.id}`} channel="spei" payerName={wlPayerName} setPayerName={setWlPayerName} transferKey={wlTransferKey} setTransferKey={setWlTransferKey} proof={wlProof} setProof={setWlProof} />
                  </>
                )}
              </div>
            )}
            {l.status === "paid" && (
              <p className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-[#14704f]"><BadgeCheck size={13} aria-hidden="true" /> Pagada el {l.paidAt ? fmtDateTime(l.paidAt) : ""} · liquidación del 95% garantizada al profesional.</p>
            )}
          </li>
        ))}
        {data.weeklyLogs.length === 0 && <li className="text-sm text-[var(--dim)]">Aún no se envía ningún registro semanal. Las horas registradas aparecerán aquí semana a semana.</li>}
      </ul>

      {/* SESIONES REGISTRADAS */}
      <h4 className="mt-6 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">Sesiones registradas</h4>
      <ul className="mt-2.5 space-y-2">
        {data.entries.filter((e) => !e.running).map((e) => {
          const log = e.weeklyLogId ? logById.get(e.weeklyLogId) : undefined;
          const locked = !!log && ["submitted", "approved", "paid"].includes(log.status);
          return (
            <li key={e.id} className="flex flex-wrap items-center gap-2.5 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
              <Clock size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold text-[var(--text)]">{fmtHours(e.durationSec)} · {money(Math.round((hourlyRateMxn * e.durationSec) / 3600))}</span>
                <span className="block text-xs text-[var(--dim)]">{fmtDateTime(e.startedAt)} · {e.source === "timer" ? "Temporizador" : "Captura manual"}{e.note ? ` · ${e.note}` : ""}</span>
              </span>
              {log ? <Chip tone={log.status === "paid" ? "green" : "blue"}>Semana {fmtDate(`${log.weekStart}T00:00:00`)} · {logLabel(log.status)}</Chip> : <Chip tone="neutral">Sin enviar</Chip>}
              {role === "professional" && !locked && (
                <button type="button" disabled={del.isPending} onClick={() => del.mutate(e.id)} aria-label={`Borrar sesión del ${fmtDateTime(e.startedAt)}`} className="grid h-8 w-8 place-items-center rounded-lg text-[var(--red)] transition hover:bg-[var(--red-soft)] disabled:opacity-50">
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
        {data.entries.filter((e) => !e.running).length === 0 && <li className="text-sm text-[var(--dim)]">Todavía no hay sesiones registradas en este contrato.</li>}
      </ul>
    </section>
  );
}

// ---------------- Recurring plans (contratos recurrentes) ----------------

function RecurringPlansPanel({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const plans = useQuery({ queryKey: ["recurringPlans", userId], queryFn: () => api.listRecurringPlans({ userId }) });
  const [notice, setNotice] = useState("");
  const cancel = useMutation({
    mutationFn: async (planId: number) => await api.cancelRecurringPlan({ userId, planId }),
    onSuccess: () => { setNotice("Plan cancelado: no se harán más cargos mensuales."); qc.invalidateQueries({ queryKey: ["recurringPlans", userId] }); qc.invalidateQueries({ queryKey: ["contracts", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo cancelar el plan."),
  });
  const list = plans.data?.plans ?? [];
  if (plans.data && list.length === 0) return null;
  return (
    <section aria-labelledby="rec-h" className="mt-10">
      <h2 id="rec-h" className="text-xl font-extrabold text-[var(--text)]">Planes recurrentes</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">Planes mensuales con cobro automático cada 30 días vía KYVA PAY. Cancelar es un solo paso y el mes ya pagado nunca se retira.</p>
      {notice && <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <ul className="mt-4 space-y-3">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold text-[var(--text)]">{p.title}</span>
              <span className="block text-sm text-[var(--dim)]">
                {p.role === "client" ? `Profesional: ${p.otherName}` : `Cliente: ${p.otherName}`} · {money(p.amountMxn)}/mes{p.detail ? ` · ${p.detail}` : ""} · {p.chargesCount} {p.chargesCount === 1 ? "cargo" : "cargos"}
                {p.status === "active" ? ` · Próximo cargo: ${fmtDate(p.nextChargeAt)}` : ""}
              </span>
            </span>
            <Chip tone={p.status === "active" ? "green" : "neutral"}>{p.status === "active" ? "Activo" : "Cancelado"}</Chip>
            {p.status === "active" && (
              <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(p.id)} className="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--red)] disabled:opacity-50">
                Cancelar plan
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------- Referral program ----------------

export function ReferralsPanel({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const info = useQuery({ queryKey: ["referralInfo", userId], queryFn: () => api.referralInfo({ userId }) });
  if (!info.data) return null;
  const d = info.data;
  return (
    <section aria-labelledby="ref-h" className="mt-9 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ref-h" className="text-xl font-extrabold text-[var(--text)]">Invita y gana dinero real</h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-[var(--dim)]">
            Comparte tu código. Cuando tu invitado complete su primera contratación, ambos reciben {money(d.rewardMxn)} reales
            en su KYVA WALLET — no son créditos, no vencen — y tu invitado además recibe un descuento de {money(d.discountMxn)} en esa primera contratación, cubierto por KYVA.
          </p>
        </div>
        <div className="rounded-2xl bg-[var(--navy)] px-5 py-4 text-white">
          <p className="text-[11px] font-bold uppercase tracking-wide text-white/60">Tu código</p>
          <p className="mt-0.5 text-xl font-extrabold tracking-wide">{d.code}</p>
          <div className="mt-2.5"><CopyButton text={d.code} label={t("referrals.copyCode")} tone="onDark" /></div>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <ShareButtons text={`Únete a KYVA AGENCY con mi código de invitación ${d.code}: regístrate, y en tu primera contratación ambos ganamos ${money(d.rewardMxn)} reales en KYVA WALLET y tú un descuento de ${money(d.discountMxn)}.`} />
        <p className="text-sm font-semibold text-[var(--dim)]">
          Ganado hasta hoy: <span className="font-extrabold text-[var(--text)]">{money(d.totalEarned)}</span>
          {d.myDiscountPending && <span className="ml-2 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-xs font-bold text-[#14704f]">Tienes un descuento de referido pendiente para tu primera contratación</span>}
        </p>
      </div>
      {d.invited.length > 0 && (
        <ul className="mt-4 space-y-2">
          {d.invited.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm">
              <span className="font-bold text-[var(--text)]">{r.name}</span>
              <Chip tone={r.status === "rewarded" ? "green" : "blue"}>{r.status === "rewarded" ? `Recompensa acreditada · ${fmtDate(r.rewardedAt)}` : "Registrado · falta su primera contratación"}</Chip>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------- Factura CFDI de una contratación ----------------
// After a contract is paid AND completed, the client requests their
// CFDI with their receptor fiscal data; the professional issues it
// with their emisor data. The breakdown (total / KYVA 5% / pro 95%)
// is the same split recorded on the payment.

type InvoiceData = ApiResponse<typeof api, "myInvoices">["invoices"][number];

export function invoiceStatusChip(status: string) {
  if (status === "issued") return <Chip tone="green">Emitida</Chip>;
  if (status === "cancelled") return <Chip tone="red">Cancelada</Chip>;
  return <Chip tone="amber">Solicitada</Chip>;
}

export function InvoiceBreakdown({ inv }: { inv: Omit<InvoiceData, "role"> }) {
  return (
    <dl className="space-y-1.5 text-sm">
      <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Base (precio del servicio, sin IVA)</dt><dd className="font-bold text-[var(--text)]">{money2(inv.baseMxn ?? inv.totalMxn)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">IVA 16%</dt><dd className="font-bold text-[var(--text)]">{money2(inv.ivaMxn ?? 0)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Total facturado (lo que pagó el cliente)</dt><dd className="font-bold text-[var(--text)]">{money2(inv.totalMxn)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Comisión KYVA (5% sobre la base)</dt><dd className="font-bold text-[var(--text)]">{money(inv.commissionMxn)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Neto del profesional (95% de la base)</dt><dd className="font-bold text-[var(--text)]">{money(inv.proNetMxn)}</dd></div>
      <div className="flex justify-between gap-3 border-t border-[var(--border)] pt-1.5"><dt className="text-[var(--dim)]">Receptor</dt><dd className="text-right font-bold text-[var(--text)]">{inv.receptorRazonSocial} · {inv.receptorRfc}</dd></div>
      <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Uso de CFDI</dt><dd className="font-bold text-[var(--text)]">{inv.usoCfdi}</dd></div>
      {inv.emisorRfc && <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Emisor</dt><dd className="text-right font-bold text-[var(--text)]">{inv.emisorRazonSocial} · {inv.emisorRfc}</dd></div>}
      {inv.folio && <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Folio</dt><dd className="font-bold text-[var(--text)]">{inv.folio} <span className="font-semibold text-[var(--faint)]">(prueba — el folio fiscal del SAT lo asigna el PAC)</span></dd></div>}
      {inv.status === "cancelled" && inv.cancelReason && <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Motivo de cancelación</dt><dd className="text-right font-bold text-[var(--text)]">{inv.cancelReason}</dd></div>}
    </dl>
  );
}

function InvoicePanel({ shell, contractId, role }: { shell: Shell; contractId: number; role: "client" | "professional" }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ["myInvoices", userId], queryFn: () => api.myInvoices({ userId }) });
  const fiscal = useQuery({ queryKey: ["fiscalProfile", userId], queryFn: () => api.getFiscalProfile({ userId }) });
  const inv = mine.data?.invoices.find((i) => i.contractId === contractId && i.status !== "cancelled");
  const cancelledInv = mine.data?.invoices.find((i) => i.contractId === contractId && i.status === "cancelled");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ rfc: "", razonSocial: "", regimenFiscal: "", codigoPostal: "", usoCfdi: "G03" });
  const [msg, setMsg] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);

  const request = useMutation({
    mutationFn: async () => await api.requestInvoice({ userId, contractId, ...form }),
    onSuccess: (r) => {
      setMsg(r.emisorConfigured
        ? "Factura solicitada: el profesional ya tiene sus datos fiscales y puede emitirla. Te avisaremos cuando esté emitida."
        : "Factura solicitada. Aviso: el profesional aún no configura sus datos fiscales de emisor, así que la emisión puede tardar; KYVA ADMIN también ve tu solicitud.");
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["myInvoices", userId] });
    },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo solicitar la factura."),
  });
  const issue = useMutation({
    mutationFn: async (invoiceId: number) => await api.issueInvoice({ userId, invoiceId }),
    onSuccess: (r) => { setMsg(`Factura emitida con el folio de prueba ${r.folio}. El cliente ya fue notificado.`); qc.invalidateQueries({ queryKey: ["myInvoices", userId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo emitir la factura."),
  });
  const cancel = useMutation({
    mutationFn: async (invoiceId: number) => await api.cancelInvoice({ userId, invoiceId, reason: cancelReason }),
    onSuccess: () => { setMsg("Factura cancelada y la otra parte notificada."); setShowCancel(false); setCancelReason(""); qc.invalidateQueries({ queryKey: ["myInvoices", userId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo cancelar la factura."),
  });

  const prefill = () => {
    const p = fiscal.data?.profile;
    if (p) setForm({ rfc: p.rfc, razonSocial: p.razonSocial, regimenFiscal: p.regimenFiscal, codigoPostal: p.codigoPostal, usoCfdi: p.usoCfdiDefault || "G03" });
    setOpen(true);
  };

  return (
    <section aria-labelledby={`inv-h-${contractId}`} className="mt-5 rounded-xl border border-[var(--border)] p-4">
      <h3 id={`inv-h-${contractId}`} className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
        <Receipt size={16} className="text-[var(--accent)]" aria-hidden="true" /> Factura (CFDI)
        {inv && invoiceStatusChip(inv.status)}
      </h3>
      {msg && <p className="mt-2.5 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--accent-strong)]" role="status">{msg}</p>}
      {inv ? (
        <div className="mt-3">
          <InvoiceBreakdown inv={inv} />
          {inv.status === "requested" && role === "professional" && (
            <div className="mt-3">
              {mine.data && !mine.data.myFiscalComplete ? (
                <p className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--amber)]">
                  Para emitirla primero configura tus datos fiscales de emisor (RFC, razón social, régimen y código postal).
                  <button type="button" onClick={() => shell.go({ name: "billing" })} className="rounded-lg bg-[var(--amber)] px-3 py-1.5 text-xs font-extrabold text-white">Configurar mis datos fiscales</button>
                </p>
              ) : (
                <button type="button" disabled={issue.isPending} onClick={() => issue.mutate(inv.id)} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                  {issue.isPending ? "Emitiendo…" : "Emitir factura (CFDI)"}
                </button>
              )}
            </div>
          )}
          {inv.status === "requested" && role === "client" && (
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--faint)]">Tu solicitud ya llegó al profesional y a KYVA ADMIN. La factura se emite con los datos fiscales del emisor; en modo de pruebas lleva folio KYVA y, cuando el PAC esté conectado, el folio fiscal del SAT.</p>
          )}
          {inv.status === "issued" && (
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--faint)]">Factura emitida el {inv.issuedAt ? fmtDateTime(inv.issuedAt) : ""} en el entorno de pruebas. El XML y el PDF timbrados por el PAC estarán disponibles cuando el emisor conecte su facturación real.</p>
          )}
          {!(inv.status === "issued" && role === "client") && (
            <div className="mt-3">
              {showCancel ? (
                <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (cancelReason.trim().length >= 3) cancel.mutate(inv.id); }}>
                  <label htmlFor={`inv-cancel-${contractId}`} className="text-xs font-bold text-[var(--text)]">Motivo de la cancelación</label>
                  <input id={`inv-cancel-${contractId}`} {...FIELDS.cancelInvoice.reason} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={inputCls} placeholder="Ej. Datos del receptor incorrectos" />
                  <div className="flex gap-2">
                    <button type="submit" disabled={cancel.isPending || cancelReason.trim().length < 3} className="rounded-lg bg-[var(--red)] px-3.5 py-2 text-xs font-extrabold text-white disabled:opacity-50">Confirmar cancelación</button>
                    <button type="button" onClick={() => setShowCancel(false)} className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold text-[var(--text)]">Volver</button>
                  </div>
                </form>
              ) : (
                <button type="button" onClick={() => setShowCancel(true)} className="text-xs font-bold text-[var(--red)]">Cancelar {inv.status === "issued" ? "factura" : "solicitud"}</button>
              )}
            </div>
          )}
        </div>
      ) : role === "client" ? (
        <div className="mt-2.5">
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            Esta contratación está pagada y completada: puedes pedir tu factura (CFDI) con tus datos fiscales. El desglose mostrará la base, el IVA del 16%, el total, la comisión KYVA del 5% y el neto del profesional (95%).
            {cancelledInv ? " La solicitud anterior fue cancelada; puedes pedirla de nuevo." : ""}
          </p>
          {!open ? (
            <button type="button" onClick={prefill} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Solicitar factura (CFDI)</button>
          ) : (
            <form
              className="mt-3 grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => { e.preventDefault(); setMsg(""); request.mutate(); }}
            >
              <div>
                <label htmlFor={`inv-rfc-${contractId}`} className={labelCls}>RFC del receptor</label>
                <input id={`inv-rfc-${contractId}`} {...FIELDS.requestInvoice.rfc} value={form.rfc} onChange={(e) => setForm({ ...form, rfc: e.target.value.toUpperCase() })} className={inputCls} placeholder="Ej. ABCD010101XY1" autoComplete="off" />
              </div>
              <div>
                <label htmlFor={`inv-rs-${contractId}`} className={labelCls}>Razón social</label>
                <input id={`inv-rs-${contractId}`} {...FIELDS.requestInvoice.razonSocial} value={form.razonSocial} onChange={(e) => setForm({ ...form, razonSocial: e.target.value })} className={inputCls} placeholder="Como aparece en tu constancia del SAT" />
              </div>
              <div>
                <label htmlFor={`inv-reg-${contractId}`} className={labelCls}>Régimen fiscal</label>
                <select id={`inv-reg-${contractId}`} value={form.regimenFiscal} onChange={(e) => setForm({ ...form, regimenFiscal: e.target.value })} className={inputCls}>
                  <option value="">Elige tu régimen…</option>
                  {(fiscal.data?.regimenes ?? []).map((r) => <option key={r.code} value={r.code}>{r.code} · {r.label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={`inv-cp-${contractId}`} className={labelCls}>Código postal fiscal</label>
                <input id={`inv-cp-${contractId}`} {...FIELDS.requestInvoice.codigoPostal} value={form.codigoPostal} onChange={(e) => setForm({ ...form, codigoPostal: e.target.value })} inputMode="numeric" className={inputCls} placeholder="5 dígitos" />
              </div>
              <div>
                <label htmlFor={`inv-uso-${contractId}`} className={labelCls}>Uso de CFDI</label>
                <select id={`inv-uso-${contractId}`} value={form.usoCfdi} onChange={(e) => setForm({ ...form, usoCfdi: e.target.value })} className={inputCls}>
                  {(fiscal.data?.usosCfdi ?? []).map((u) => <option key={u.code} value={u.code}>{u.code} · {u.label}</option>)}
                </select>
              </div>
              <div className="flex items-end gap-2">
                <button type="submit" disabled={request.isPending} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{request.isPending ? "Enviando…" : "Enviar solicitud"}</button>
                <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Cerrar</button>
              </div>
              <p className="text-xs leading-relaxed text-[var(--faint)] sm:col-span-2">Escribe tus datos tal como están en tu constancia de situación fiscal. Si ya los guardaste en Facturación, el formulario se llena solo. KYVA no inventa ni completa datos fiscales.</p>
            </form>
          )}
        </div>
      ) : (
        <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">El cliente aún no solicita la factura de esta contratación. Cuando la pida, aparecerá aquí y en Facturación para que la emitas con tus datos de emisor.</p>
      )}
    </section>
  );
}

// ---- Conferencias: the calls held under this contract ----
// Every KYVA CONNECT call that ends with a summary files it here:
// what was discussed, the agreements, decisions and next steps KYVA
// heard — the contract's own meeting history, readable by both sides.
function ConferencesPanel({ userId, contractId }: { userId: number; contractId: number }) {
  const confs = useQuery({
    queryKey: ["conferences", contractId, userId],
    queryFn: () => api.listConferences({ contractId, userId }),
    refetchInterval: 15000,
  });
  const rows = confs.data?.conferences ?? [];
  const listBlock = (label: string, items: string[]) =>
    items.length > 0 ? (
      <div className="mt-3">
        <h4 className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{label}</h4>
        <ul className="mt-1.5 space-y-1.5">
          {items.map((item) => (
            <li key={item} className="flex items-start gap-2 text-sm leading-relaxed text-[var(--text)]">
              <Check size={14} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {item}
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <section className="mt-6" aria-label="Conferencias de esta contratación">
      <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">
        <Video size={15} aria-hidden="true" /> Conferencias
      </h3>
      {confs.isPending && <p className="mt-2.5 text-sm text-[var(--dim)]">Cargando conferencias…</p>}
      {confs.data && rows.length === 0 && (
        <p className="mt-2.5 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
          Todavía no hay conferencias en esta contratación. Cuando ambas partes hagan una llamada o videollamada desde KYVA CONNECT, al colgar KYVA genera el resumen de lo hablado y queda guardado aquí: acuerdos, decisiones y próximos pasos.
        </p>
      )}
      <ul className="mt-3 space-y-3">
        {rows.map((c) => (
          <li key={c.conferenceId} className="rounded-2xl border border-[var(--border)] p-4">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-extrabold text-[var(--text)]">
              {c.kind === "video" ? <Video size={15} className="text-[var(--accent)]" aria-hidden="true" /> : <Phone size={15} className="text-[var(--accent)]" aria-hidden="true" />}
              {c.kind === "video" ? "Videollamada" : "Llamada de voz"}
              <span className="font-bold text-[var(--dim)]">· {fmtCallDuration(c.durationSec)}</span>
              <span className="w-full text-xs font-semibold text-[var(--faint)] sm:w-auto">
                {fmtDateTime(c.createdAt)} · Resumen de {c.createdByName}
              </span>
            </p>
            <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">{c.summary}</p>
            {c.topics.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {c.topics.map((topic) => (
                  <span key={topic} className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-bold text-[var(--accent-strong)]">{topic}</span>
                ))}
              </div>
            )}
            {listBlock("Acuerdos", c.agreements)}
            {listBlock("Decisiones", c.decisions)}
            {listBlock("Próximos pasos", c.nextSteps)}
            <p className="mt-3 text-[11px] font-semibold leading-relaxed text-[var(--faint)]">
              {c.sourceKind === "transcript"
                ? "Resumen generado por KYVA a partir de la transcripción en vivo que una de las partes activó durante la llamada: el servicio de voz de su navegador convirtió su micrófono en texto."
                : "Resumen generado por KYVA a partir de las notas que una de las partes escribió al terminar la llamada."}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------- Crear contrato por hora (cliente) ----------------

function CreateHourlyContract({ shell, onNotice }: { shell: Shell; onNotice: (msg: string) => void }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const pros = useQuery({ queryKey: ["hourlyPros"], queryFn: () => api.searchProfessionals({}) });
  const [form, setForm] = useState({ professionalId: 0, title: "", hourlyRateMxn: "350", scope: "" });
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: async () => await api.createHourlyContract({
      clientId: userId,
      professionalId: form.professionalId,
      title: form.title,
      scope: form.scope,
      hourlyRateMxn: Number(form.hourlyRateMxn || 0),
    }),
    onSuccess: () => {
      setForm({ professionalId: 0, title: "", hourlyRateMxn: "350", scope: "" });
      setOpen(false);
      onNotice("Contrato por hora creado y activo: el profesional ya puede registrar su tiempo con el temporizador. Tú apruebas y pagas cada registro semanal.");
      qc.invalidateQueries({ queryKey: ["contracts", userId] });
    },
    onError: (e) => onNotice(e instanceof Error ? e.message : "No se pudo crear el contrato por hora."),
  });
  const list = (pros.data?.professionals ?? []).filter((p) => p.userId !== userId);
  return (
    <section aria-label="Nuevo contrato por hora" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
      {/* Stacked on phones: icon + title on their own row, the
          explanation at FULL width under them and the button full
          width at the bottom — the old single flex row let the wide
          button crush the text column to a word per line. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 items-start gap-3 sm:flex-1">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]"><Timer size={20} aria-hidden="true" /></span>
          <div className="min-w-0">
            <h2 className="font-extrabold text-[var(--text)]">Contratos por hora</h2>
            <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">Paga solo el tiempo trabajado: temporizador en vivo, registro semanal que tú apruebas y el reparto 95/5 de siempre.</p>
          </div>
        </div>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white sm:w-auto">
          {open ? "Cerrar" : "Nuevo contrato por hora"}
        </button>
      </div>
      {open && (
        <form
          className="mt-4 grid gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!form.professionalId) { onNotice("Elige al profesional del contrato por hora."); return; }
            if (form.title.trim().length < 5) { onNotice("El contrato por hora necesita un título de al menos 5 caracteres."); return; }
            if (!(Number(form.hourlyRateMxn) >= 1)) { onNotice("Indica la tarifa por hora acordada (MXN)."); return; }
            create.mutate();
          }}
        >
          <div>
            <label htmlFor="hc-pro" className={labelCls}>Profesional</label>
            <select id="hc-pro" value={form.professionalId} onChange={(e) => setForm({ ...form, professionalId: Number(e.target.value) })} className={inputCls}>
              <option value={0}>Elige un profesional…</option>
              {list.map((p) => <option key={p.id} value={p.userId}>{p.businessName || p.ownerName} · {p.category}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="hc-rate" className={labelCls}>Tarifa por hora (MXN)</label>
            <input id="hc-rate" {...FIELDS.createHourlyContract.hourlyRateMxn} type="number" inputMode="numeric" value={form.hourlyRateMxn} onChange={(e) => setForm({ ...form, hourlyRateMxn: e.target.value })} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="hc-title" className={labelCls}>Título del trabajo</label>
            <input id="hc-title" {...FIELDS.createHourlyContract.title} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ej. Asesoría legal continua para mi empresa" className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="hc-scope" className={labelCls}>Alcance (opcional)</label>
            <textarea id="hc-scope" {...FIELDS.createHourlyContract.scope} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} rows={2} className={inputCls} placeholder="Qué incluye el trabajo por hora, entregables esperados, horarios…" />
          </div>
          <p className="text-xs leading-relaxed text-[var(--faint)] sm:col-span-2">El contrato nace activo y sin pago anticipado: el profesional registra su tiempo, te envía el registro de cada semana y solo pagas las semanas que apruebes.</p>
          <button type="submit" disabled={create.isPending} className="justify-self-start rounded-xl bg-[var(--green)] px-5 py-2.5 text-sm font-extrabold text-white disabled:opacity-50">
            {create.isPending ? "Creando…" : "Crear contrato por hora"}
          </button>
        </form>
      )}
    </section>
  );
}

// ---------- NDA con firma de ambas partes (migración 0042) ----------
// Panel del acuerdo de confidencialidad en el detalle del contrato:
// muestra el estado de firmas (servidor), el texto bilingüe del
// acuerdo, el formulario de firma de la parte que está viendo y, cuando
// hay firmas, la vista del documento firmado y su descarga. El
// documento descargado es exactamente el HTML que generó el servidor
// (getNda.documentHtml): el cliente nunca reescribe su contenido.
function NdaPanel({ shell, contract }: { shell: Shell; contract: Contract }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const nda = useQuery({ queryKey: ["nda", contract.id, userId], queryFn: () => api.getNda({ userId, contractId: contract.id }) });
  const [showText, setShowText] = useState(false);
  const [legalName, setLegalName] = useState(shell.user!.name ?? "");
  const [accepted, setAccepted] = useState(false);
  const [msg, setMsg] = useState("");
  const sign = useMutation({
    mutationFn: async () => await api.signNda({ userId, contractId: contract.id, legalName: legalName.trim(), accepted }),
    onSuccess: () => {
      setMsg(t("nda.signedOk"));
      qc.invalidateQueries({ queryKey: ["nda", contract.id, userId] });
      qc.invalidateQueries({ queryKey: ["contracts", userId] });
    },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo firmar."),
  });
  const status = nda.data?.status ?? contract.ndaStatus;
  const mySig = nda.data?.signatures.find((s) => s.role === contract.role);
  const otherSig = nda.data?.signatures.find((s) => s.role !== contract.role);
  const lines = getLang() === "en" ? (nda.data?.agreementEn ?? []) : (nda.data?.agreementEs ?? []);
  const download = () => {
    if (!nda.data) return;
    const url = URL.createObjectURL(new Blob([nda.data.documentHtml], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyva-nda-contrato-${contract.id}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  const statusChip =
    status === "signed" ? <Chip tone="green"><BadgeCheck size={12} aria-hidden="true" /> {t("nda.statusSigned")}</Chip>
    : status === "partial" ? <Chip tone="amber"><Clock size={12} aria-hidden="true" /> {t("nda.statusPartial")}</Chip>
    : status === "not_applicable" ? <Chip tone="neutral"><FileText size={12} aria-hidden="true" /> {t("nda.statusNotApplicable")}</Chip>
    : <Chip tone="blue"><Lock size={12} aria-hidden="true" /> {t("nda.statusPending")}</Chip>;
  const statusBody =
    status === "signed" ? t("nda.statusSignedBody")
    : status === "partial" ? t("nda.statusPartialBody")
    : status === "not_applicable" ? t("nda.statusNotApplicableBody")
    : t("nda.statusPendingBody");
  return (
    <section aria-labelledby={`nda-h-${contract.id}`} className="mt-4 rounded-xl border border-[var(--border)] p-4">
      <h3 id={`nda-h-${contract.id}`} className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
        <Lock size={16} className="text-[var(--accent)]" aria-hidden="true" /> {t("nda.title")}
        {statusChip}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("nda.sub")}</p>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{statusBody}</p>
      {msg && <p className="mt-2.5 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--accent-strong)]" role="status">{msg}</p>}
      {nda.data && status !== "not_applicable" && (
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-[var(--dim)]">{contract.role === "client" ? "Cliente" : "Profesional"} ({getLang() === "en" ? "you" : "tú"})</dt>
            <dd className="font-bold text-[var(--text)]">{mySig ? `${t("nda.signedBy")}: ${mySig.legalName} · ${fmtDateTime(mySig.signedAt)}` : t("nda.pendingSignature")}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt className="text-[var(--dim)]">{contract.role === "client" ? "Profesional" : "Cliente"}</dt>
            <dd className="font-bold text-[var(--text)]">{otherSig ? `${t("nda.signedBy")}: ${otherSig.legalName} · ${fmtDateTime(otherSig.signedAt)}` : t("nda.pendingSignature")}</dd>
          </div>
        </dl>
      )}
      {nda.data && status !== "not_applicable" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setShowText((v) => !v)} className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">
            {showText ? t("nda.hide") : t("nda.view")}
          </button>
          <button type="button" onClick={download} className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)]">
            <Download size={15} aria-hidden="true" /> {t("nda.download")}
          </button>
        </div>
      )}
      {nda.data && status !== "not_applicable" && (
        <p className="mt-2 text-xs leading-relaxed text-[var(--faint)]">{t("nda.downloadHint")}</p>
      )}
      {showText && nda.data && (
        <div className="mt-3 max-h-96 overflow-y-auto rounded-xl bg-[var(--surface-2)] p-4 text-sm leading-relaxed text-[var(--text)]">
          {lines.map((l, i) => (i === 0 ? <h4 key={i} className="text-sm font-extrabold">{l}</h4> : <p key={i} className="mt-2.5">{l}</p>))}
        </div>
      )}
      {nda.data && status !== "not_applicable" && !mySig && (
        <form
          className="mt-4 grid gap-3 rounded-xl bg-[var(--surface-2)] p-4"
          onSubmit={(e) => { e.preventDefault(); if (legalName.trim().length >= 3 && accepted) sign.mutate(); }}
        >
          <div>
            <label htmlFor={`nda-name-${contract.id}`} className={labelCls}>{t("nda.legalName")}</label>
            <input id={`nda-name-${contract.id}`} value={legalName} onChange={(e) => setLegalName(e.target.value)} className={inputCls} placeholder={t("nda.legalNamePh")} autoComplete="name" />
          </div>
          <label className="flex items-start gap-2.5 text-sm leading-relaxed text-[var(--text)]">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5 h-4.5 w-4.5 shrink-0 accent-[#246bfd]" />
            <span>{t("nda.accept")}</span>
          </label>
          <button type="submit" disabled={sign.isPending || legalName.trim().length < 3 || !accepted} className="justify-self-start rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-extrabold text-[var(--on-accent)] disabled:opacity-50">
            {sign.isPending ? t("nda.signing") : t("nda.sign")}
          </button>
        </form>
      )}
      {nda.data && status !== "not_applicable" && mySig && status !== "signed" && (
        <p className="mt-3 text-sm font-semibold leading-relaxed text-[var(--dim)]">{t("nda.youSigned")} · {t("nda.waitingOther")}</p>
      )}
    </section>
  );
}

export function Contracts({ shell, contractId }: { shell: Shell; contractId?: number }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const contracts = useQuery({ queryKey: ["contracts", userId], queryFn: () => api.listContracts({ userId }) });
  // A notification can deep-link one contract: open it selected.
  // When the user taps another contract (or another notification)
  // the prop changes and the selection follows.
  const [selectedId, setSelectedId] = useState<number | null>(contractId ?? null);
  useEffect(() => { if (contractId) setSelectedId(contractId); }, [contractId]);
  const [notice, setNotice] = useState("");
  const [review, setReview] = useState({ quality: 5, communication: 5, professionalism: 5, punctuality: 5, comment: "" });
  // Refund request form: the reason travels to Dilan with the full case.
  const [showRefundForm, setShowRefundForm] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [refundEvidence, setRefundEvidence] = useState("");
  // Fotos que el cliente adjunta a su reseña (máx. 3): la evidencia
  // visual de lo que recibió, visible en el perfil del profesional.
  const [reviewImages, setReviewImages] = useState<Array<{ dataBase64: string; mimeType: string; preview: string }>>([]);
  const [reviewImageError, setReviewImageError] = useState("");
  const pickReviewImage = async (file: File | undefined) => {
    if (!file) return;
    setReviewImageError("");
    if (reviewImages.length >= 3) { setReviewImageError("Puedes adjuntar hasta 3 fotos por reseña."); return; }
    try {
      const f = await fileToBase64(file);
      setReviewImages((prev) => [...prev, { dataBase64: f.dataBase64, mimeType: file.type || f.mimeType, preview: URL.createObjectURL(file) }]);
    } catch {
      setReviewImageError("No se pudo leer la foto. Inténtalo de nuevo.");
    }
  };

  const act = useMutation({
    mutationFn: async (args: { contractId: number; action: "start" | "deliver" | "complete" | "cancel" | "refund" | "dispute"; reason?: string; evidence?: string }) =>
      await api.updateContractStatus({ contractId: args.contractId, userId, action: args.action, reason: args.reason ?? "", evidence: args.evidence ?? "" }),
    onSuccess: (_r, vars) => { setNotice(vars.action === "refund" ? "Solicitud de reembolso enviada: quedó en revisión por el súper admin de KYVA. Dilan se pondrá en contacto con el proveedor y te avisaremos en cuanto se decida." : "Estado actualizado. Avisamos a la otra parte."); qc.invalidateQueries({ queryKey: ["contracts", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar."),
  });
  const release = useMutation({
    mutationFn: async (contractId: number) => await api.releaseEscrow({ contractId, userId }),
    onSuccess: () => { setNotice("Pago liberado: la liquidación del profesional ya quedó garantizada a su nombre."); qc.invalidateQueries({ queryKey: ["contracts", userId] }); qc.invalidateQueries({ queryKey: ["wallet", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo liberar el pago."),
  });
  const sendReview = useMutation({
    mutationFn: async (contractId: number) =>
      await api.createReview({
        contractId, clientId: userId, ...review,
        images: reviewImages.map((i) => ({ dataBase64: i.dataBase64, mimeType: i.mimeType })),
      }),
    onSuccess: () => {
      setNotice("¡Gracias! Tu reseña ya aparece en el perfil del profesional.");
      setReviewImages([]);
      setReview({ quality: 5, communication: 5, professionalism: 5, punctuality: 5, comment: "" });
      qc.invalidateQueries({ queryKey: ["contracts", userId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo enviar la reseña."),
  });

  const list = contracts.data?.contracts ?? [];
  // With no deep link the first contract opens (old behavior). With
  // a deep link, NEVER fall back to another contract: showing the
  // wrong one would be worse than showing the list.
  const selected = selectedId != null ? list.find((c) => c.id === selectedId) : list[0];
  // D2 — desglose del pago con IVA: del pago real del contrato
  // (paidTotalMxn > 0) y, sin pago registrado, del importe acordado
  // como base + 16%. La comisión y el neto se reparten sobre la base,
  // igual que en Mis pagos y en el checkout.
  const paid = selected
    ? selected.paidTotalMxn > 0
      ? { base: selected.paidBaseMxn, iva: selected.paidIvaMxn, total: selected.paidTotalMxn }
      : { base: selected.amount, iva: Math.round(selected.amount * 0.16 * 100) / 100, total: Math.round(selected.amount * 1.16 * 100) / 100 }
    : null;
  const paidCommission = paid ? Math.round(paid.base * 0.05) : 0;
  const paidProNet = paid ? paid.base - paidCommission : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title="Mis contrataciones" sub="Seguimiento completo: alcance, importe, pagos, estado y reseñas." />
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <CreateHourlyContract shell={shell} onNotice={setNotice} />
      {contracts.data && list.length === 0 && (
        <div className="mt-6"><EmptyState title="Sin contrataciones todavía" body="Contrata un servicio desde un perfil o acepta una propuesta en una de tus solicitudes para empezar.">
          <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Explorar profesionales</button>
        </EmptyState></div>
      )}
      {contracts.data && selectedId != null && !selected && (
        <p className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold text-[var(--amber)]" role="status">
          Esa contratación no aparece en tu lista (puede haberse eliminado o no ser tuya). Estas son tus contrataciones.
        </p>
      )}
      <div className="mt-6 grid gap-5 lg:grid-cols-[380px_1fr]">
        <ul className="space-y-3" aria-label="Lista de contrataciones">
          {list.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => setSelectedId(c.id)}
                aria-pressed={selected?.id === c.id}
                className={`w-full rounded-[var(--radius)] border bg-[var(--surface)] p-4 text-left transition ${selected?.id === c.id ? "border-[var(--accent)] shadow-[0_8px_24px_rgba(22,59,92,0.10)]" : "border-[var(--border)]"}`}
              >
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-[var(--text)]">{c.title}</span>
                  <Chip tone={contractStatus(c.status).tone}>{contractStatus(c.status).label}</Chip>
                </span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{c.role === "client" ? c.professionalName : c.clientName} · {money(c.amount)}</span>
                {c.billingType === "hourly" && (
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <Chip tone="blue"><Timer size={11} aria-hidden="true" /> {t("publish.hourly")} · {money(c.hourlyRateMxn)}/h</Chip>
                    <span className="text-xs font-bold text-[var(--dim)]">{fmtHours(c.trackedSeconds)} registrados · {money(c.earnedMxn)} generados</span>
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>

        {selected && (
          <article className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6" aria-label="Detalle de contratación">
            <h2 className="text-xl font-extrabold text-[var(--text)]">{selected.title}</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">
              Cliente: {selected.clientName} · Profesional: {selected.professionalName} · Creada el {fmtDate(selected.createdAt)} · Actualizada el {fmtDateTime(selected.updatedAt)}
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
                <p className="text-xs font-bold text-[var(--faint)]">{selected.billingType === "hourly" ? "Tarifa por hora · pagado a la fecha" : "Importe acordado"}</p>
                <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{selected.billingType === "hourly" ? `${money(selected.hourlyRateMxn)}/h · ${money(selected.amount)}` : money(selected.amount)}</p>
              </div>
              <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
                <p className="text-xs font-bold text-[var(--faint)]">Estado</p>
                <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{contractStatus(selected.status).label}</p>
              </div>
              <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
                <p className="text-xs font-bold text-[var(--faint)]">Tu rol</p>
                <p className="mt-0.5 text-lg font-extrabold text-[var(--text)]">{selected.role === "client" ? "Cliente" : "Profesional"}</p>
              </div>
            </div>
            {selected.billingType !== "hourly" && selected.status !== "pending_payment" && selected.status !== "cancelled" && paid && (
              <div className="mt-4 rounded-xl border border-[var(--border)] p-4">
                <h3 className="text-sm font-extrabold text-[var(--text)]">{t("contractDetail.title")}</h3>
                <dl className="mt-2.5 space-y-1.5 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">{t("contractDetail.base")}</dt><dd className="font-bold text-[var(--text)]">{money2(paid.base)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">{t("iva.iva")}</dt><dd className="font-bold text-[var(--text)]">{money2(paid.iva)}</dd></div>
                  <div className="flex justify-between gap-3 border-t border-[var(--border)] pt-2"><dt className="font-extrabold text-[var(--text)]">{t("contractDetail.totalPaid")}</dt><dd className="font-extrabold text-[var(--text)]">{money2(paid.total)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">{t("contractDetail.fee")}</dt><dd className="font-bold text-[var(--text)]">{money(paidCommission)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">{t("contractDetail.proNet")}</dt><dd className="font-bold text-[var(--text)]">{money(paidProNet)}</dd></div>
                </dl>
                <p className="mt-2.5 text-xs leading-relaxed text-[var(--faint)]">{t("contractDetail.note")}</p>
              </div>
            )}
            {selected.status === "completed" && (
              <InvoicePanel shell={shell} contractId={selected.id} role={selected.role === "client" ? "client" : "professional"} />
            )}
            {selected.escrowStatus === "held" && (
              <div className="mt-4 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-3.5" role="status">
                <p className="flex items-center gap-2 text-sm font-extrabold text-[var(--accent-strong)]">
                  <Lock size={16} aria-hidden="true" /> Pago protegido con KYVA ESCROW · retenido
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--accent-strong)]">
                  {selected.role === "client"
                    ? selected.deliveredAt
                      ? `El profesional ya entregó. Si todo está correcto, libera el pago ahora; si no haces nada, se liberará automáticamente el ${fmtDateTime(new Date(new Date(selected.deliveredAt).getTime() + 48 * 3600_000).toISOString())} (48 horas después de la entrega). Si algo salió mal, abre una disputa antes de que se libere.`
                      : "Tu dinero está retenido y protegido: el profesional recibe su 95% solo cuando apruebes la entrega, o automáticamente 48 horas después de que la marque entregada si no respondes."
                    : "Tu liquidación del 95% está retenida con folio propio: se libera en cuanto el cliente apruebe la entrega, o automáticamente 48 horas después de que la marques entregada. En cuanto se libere quedará garantizada en tu KYVA WALLET."}
                </p>
                {selected.role === "client" && (
                  <button type="button" disabled={release.isPending || selected.counterpartySuspended} onClick={() => release.mutate(selected.id)} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-50">
                    Liberar el pago ahora
                  </button>
                )}
              </div>
            )}
            {(selected.escrowStatus === "released" || selected.escrowStatus === "auto_released") && (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-sm font-semibold leading-relaxed text-[#14704f]" role="status">
                <BadgeCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                {selected.escrowStatus === "auto_released"
                  ? "El pago protegido se liberó automáticamente al cumplirse las 48 horas desde la entrega sin respuesta del cliente. La liquidación del profesional ya está garantizada."
                  : "El cliente aprobó la entrega y el pago protegido se liberó: la liquidación del profesional ya está garantizada con su folio."}
              </p>
            )}
            {selected.paymentMode === "immediate" && selected.status !== "pending_payment" && selected.status !== "cancelled" && selected.status !== "refunded" && (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm font-semibold leading-relaxed text-[var(--dim)]" role="status">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
                Vía inmediata: este profesional tiene historial verificado en KYVA, así que su liquidación del 95% quedó garantizada desde el pago, sin retención.
              </p>
            )}
            {(selected.includeNda || selected.ipTransfer) && (
              <div className="mt-4 flex flex-wrap gap-2">
                {selected.includeNda && <Chip tone="blue"><Lock size={12} aria-hidden="true" /> NDA incluido (gratis)</Chip>}
                {selected.ipTransfer && <Chip tone="blue"><FileCheck2 size={12} aria-hidden="true" /> Cesión de propiedad intelectual al pagar (gratis)</Chip>}
                {selected.referralDiscountMxn > 0 && <Chip tone="green">Descuento de referido aplicado: {money(selected.referralDiscountMxn)} cubiertos por KYVA</Chip>}
              </div>
            )}
            <NdaPanel shell={shell} contract={selected} />
            {selected.status === "refund_requested" && (
              <div className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3" role="status">
                <p className="flex items-start gap-2 text-sm font-semibold leading-relaxed text-[var(--amber)]">
                  <RotateCcw size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    Reembolso en revisión por el súper admin de KYVA (Dilan, el CEO). Él se pondrá en contacto con el proveedor y decidirá si aplica: si se aprueba, el cliente recibe el 100% de lo que pagó y KYVA devuelve también su comisión del 5%; si no aplica, la contratación sigue su curso y no se mueve dinero.
                    {selected.refundReason && <> Motivo: “{selected.refundReason}”.</>}
                  </span>
                </p>
              </div>
            )}
            {selected.status === "refunded" && (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-sm font-semibold leading-relaxed text-[#14704f]" role="status">
                <BadgeCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                Reembolso completado: se devolvió el 100% de lo que pagó el cliente, se revirtió el 95% del profesional y KYVA devolvió su comisión del 5%. El comprobante conserva la referencia original del pago.
                {selected.refundDecisionNote && <> Motivo registrado: {selected.refundDecisionNote}</>}
              </p>
            )}
            {selected.scope && (
              <>
                <h3 className="mt-5 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">Alcance contratado</h3>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[var(--dim)]">{selected.scope}</p>
              </>
            )}
            {selected.deliverables && (
              <>
                <h3 className="mt-5 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">Entregables</h3>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[var(--dim)]">{selected.deliverables}</p>
              </>
            )}
            {selected.deliveryDate && (
              <p className="mt-4 flex items-center gap-2 text-sm font-bold text-[var(--text)]">
                <CalendarClock size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                Fecha de entrega acordada: {fmtDate(`${selected.deliveryDate}T00:00:00`)}
              </p>
            )}
            <ConferencesPanel userId={userId} contractId={selected.id} />
            {selected.billingType === "hourly" && (
              <HourlyPanel contractId={selected.id} userId={userId} role={selected.role === "client" ? "client" : "professional"} hourlyRateMxn={selected.hourlyRateMxn} shell={shell} counterpartySuspended={selected.counterpartySuspended} />
            )}
            {selected.counterpartySuspended && (
              <div className="mt-4 rounded-[var(--radius)] border border-[var(--red)]/30 bg-[var(--red-soft)] px-4 py-3" role="alert">
                <p className="text-sm font-extrabold text-[var(--red)]">{t("contract.counterpartySuspended")}</p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("contract.counterpartySuspendedBody")}</p>
              </div>
            )}
            <div className="mt-6 flex flex-wrap gap-2">
              {selected.status === "pending_payment" && selected.role === "client" && !selected.counterpartySuspended && (
                <button type="button" onClick={() => shell.go({ name: "checkout", kind: "contract", contractId: selected.id, title: selected.title, amount: selected.amount })} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">
                  Pagar con KYVA PAY
                </button>
              )}
              {selected.status === "paid" && selected.role === "professional" && (
                <button type="button" disabled={act.isPending} onClick={() => act.mutate({ contractId: selected.id, action: "start" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Iniciar el servicio</button>
              )}
              {(selected.status === "in_progress" || selected.status === "paid") && selected.role === "professional" && (
                <button type="button" disabled={act.isPending} onClick={() => act.mutate({ contractId: selected.id, action: "deliver" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Marcar como entregado</button>
              )}
              {selected.status === "delivered" && selected.role === "client" && (
                <button type="button" disabled={act.isPending || selected.counterpartySuspended} onClick={() => act.mutate({ contractId: selected.id, action: "complete" })} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Confirmar recepción y completar</button>
              )}
              <button type="button" onClick={() => shell.go({ name: "chat" })} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">
                <MessageCircle size={15} aria-hidden="true" /> Abrir conversación
              </button>
              {(selected.status === "pending_payment" || (selected.billingType === "hourly" && (selected.status === "in_progress" || selected.status === "paid"))) && (
                <button type="button" disabled={act.isPending} onClick={() => act.mutate({ contractId: selected.id, action: "cancel" })} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--red)]">Cancelar</button>
              )}
              {selected.role === "client" && ["paid", "in_progress", "delivered"].includes(selected.status) && (
                <button type="button" onClick={() => setShowRefundForm(!showRefundForm)} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--amber)]" aria-expanded={showRefundForm}>Solicitar reembolso</button>
              )}
              {[ "paid", "in_progress", "delivered", "completed"].includes(selected.status) && (
                <button type="button" disabled={act.isPending} onClick={() => act.mutate({ contractId: selected.id, action: "dispute" })} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--red)]">Abrir disputa</button>
              )}
            </div>
            {/* Refund request: the reason goes to Dilan with the full
                case, and the request stays pending until the super admin
                decides. Nothing is promised before that decision. */}
            {showRefundForm && selected.role === "client" && ["paid", "in_progress", "delivered"].includes(selected.status) && (
              <form
                className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (refundReason.trim().length < 10) { setNotice("Cuéntanos el motivo del reembolso en al menos 10 caracteres."); return; }
                  act.mutate({ contractId: selected.id, action: "refund", reason: refundReason.trim(), evidence: refundEvidence.trim() });
                  setShowRefundForm(false); setRefundReason(""); setRefundEvidence("");
                }}
              >
                <h3 className="font-extrabold text-[var(--text)]">Solicitar reembolso</h3>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">Tu solicitud queda en revisión por el súper admin de KYVA (Dilan, el CEO): él se pondrá en contacto con el proveedor y decidirá si aplica. Mientras tanto no se mueve dinero y no se promete nada.</p>
                <label htmlFor="refund-reason" className="mt-3 block text-sm font-bold text-[var(--text)]">Motivo del reembolso</label>
                <textarea id="refund-reason" {...FIELDS.updateContractStatus.reason} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} rows={3} placeholder="Qué salió mal y por qué pides el reembolso…" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                <label htmlFor="refund-evidence" className="mt-3 block text-sm font-bold text-[var(--text)]">Evidencia (opcional)</label>
                <input id="refund-evidence" {...FIELDS.updateContractStatus.evidence} value={refundEvidence} onChange={(e) => setRefundEvidence(e.target.value)} placeholder="Enlace o descripción de la evidencia…" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
                <div className="mt-3 flex gap-2">
                  <button type="submit" disabled={act.isPending} className="rounded-xl bg-[var(--amber)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">Enviar solicitud</button>
                  <button type="button" onClick={() => setShowRefundForm(false)} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Cancelar</button>
                </div>
              </form>
            )}

            <WorkspacePanel contractId={selected.id} userId={userId} role={selected.role === "client" ? "client" : "professional"} />

            {selected.status === "completed" && selected.role === "client" && !selected.hasReview && (
              <form
                className="mt-7 border-t border-[var(--border)] pt-6"
                onSubmit={(e) => { e.preventDefault(); sendReview.mutate(selected.id); }}
              >
                <h3 className="font-extrabold text-[var(--text)]">Califica al profesional</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">Tu reseña queda vinculada a esta contratación verificada.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {([
                    ["quality", "Calidad"],
                    ["communication", "Comunicación"],
                    ["professionalism", "Profesionalismo"],
                    ["punctuality", "Puntualidad"],
                  ] as const).map(([key, label]) => (
                    <div key={key} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
                      <span className="text-sm font-bold text-[var(--text)]">{label}</span>
                      <span className="inline-flex gap-1" role="group" aria-label={`${label}: ${review[key]} de 5`}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button key={n} type="button" onClick={() => setReview({ ...review, [key]: n })} aria-label={`${label}: ${n} estrellas`} aria-pressed={review[key] === n} className="p-0.5">
                            <Star size={19} className={n <= review[key] ? "fill-[#e8a33d] text-[#e8a33d]" : "text-[var(--faint)]"} aria-hidden="true" />
                          </button>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
                <label htmlFor="review-comment" className="mt-4 block text-sm font-bold text-[var(--text)]">Comentario</label>
                <textarea id="review-comment" {...FIELDS.createReview.comment} value={review.comment} onChange={(e) => setReview({ ...review, comment: e.target.value })} rows={3} className={inputCls} placeholder="Cuenta cómo fue tu experiencia…" />
                <div className="mt-4">
                  <span className="block text-sm font-bold text-[var(--text)]">Fotos de lo que recibiste <span className="font-semibold text-[var(--faint)]">(opcional, hasta 3)</span></span>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">Muestra el resultado tal como te llegó — bueno o malo — para que otros clientes sepan qué van a comprar. Las fotos se publican junto a tu reseña.</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {reviewImages.map((img, i) => (
                      <span key={img.preview} className="relative block overflow-hidden rounded-xl ring-1 ring-[var(--border)]">
                        <img src={img.preview} alt={`Foto ${i + 1} lista para adjuntar a la reseña`} className="h-20 w-20 object-cover" />
                        <button
                          type="button"
                          onClick={() => setReviewImages((prev) => prev.filter((_, j) => j !== i))}
                          aria-label={`Quitar foto ${i + 1}`}
                          className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white transition active:scale-90"
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                    {reviewImages.length < 3 && (
                      <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] text-[var(--dim)] transition hover:border-[var(--accent)]">
                        <ImagePlus size={18} className="text-[var(--accent)]" aria-hidden="true" />
                        <span className="text-[10px] font-bold">Agregar foto</span>
                        <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Agregar foto a la reseña" onChange={(e) => { void pickReviewImage(e.target.files?.[0]); e.target.value = ""; }} />
                      </label>
                    )}
                  </div>
                  {reviewImageError && <p className="mt-2 text-xs font-semibold text-[var(--red)]" role="alert">{reviewImageError}</p>}
                </div>
                <button type="submit" disabled={sendReview.isPending} className="mt-4 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white">Publicar reseña</button>
              </form>
            )}
            {selected.status === "completed" && selected.hasReview && (
              <p className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-sm font-bold text-[#14704f]"><BadgeCheck size={16} aria-hidden="true" /> Reseña registrada para esta contratación.</p>
            )}
          </article>
        )}
      </div>
      <RecurringPlansPanel shell={shell} />
    </div>
  );
}

// ---------------- KYVA BOOKING ----------------

export function Bookings({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["bookings", userId], queryFn: () => api.listBookings({ userId }) });
  const [notice, setNotice] = useState("");
  const [reschedule, setReschedule] = useState<Record<number, { date: string; time: string }>>({});
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);

  // 24 h reminders: opening the agenda fires the reminder sweep, so
  // any appointment starting within the next day reminds BOTH
  // parties (in-app + Web Push) exactly once — the server stamps the
  // booking, so re-opening the page never double-sends.
  const reminders = useMutation({
    mutationFn: async () => await api.runBookingReminders({ userId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bookings", userId] }),
  });
  useEffect(() => {
    reminders.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = useMutation({
    mutationFn: async (args: { bookingId: number; action: "confirm" | "cancel" | "reschedule"; date?: string; time?: string }) =>
      await api.updateBooking({ bookingId: args.bookingId, userId, action: args.action, date: args.date ?? "", time: args.time ?? "" }),
    onSuccess: () => { setNotice(t("booking.updated")); qc.invalidateQueries({ queryKey: ["bookings", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar la reserva."),
  });

  const bstatus = (s: string) =>
    s === "confirmed" ? t("bstatus.confirmed") : s === "cancelled" ? t("bstatus.cancelled") : s === "rescheduled" ? t("bstatus.rescheduled") : s === "completed" ? t("bstatus.completed") : t("bstatus.pending");
  const list = data.data?.bookings ?? [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <PageTitle title={t("booking.myTitle")} sub={t("booking.mySub")} />
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {data.data && list.length === 0 && (
        <div className="mt-6">
          <EmptyState title={t("booking.emptyT")} body={t("booking.emptyB")}>
            <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("cta.explore")}</button>
          </EmptyState>
        </div>
      )}
      <ul className="mt-6 space-y-3.5">
        {list.map((b) => {
          const rs = reschedule[b.id] ?? { date: b.date, time: b.time };
          return (
            <li key={b.id} className="glass lift rounded-[24px] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 font-extrabold text-[var(--text)]">
                    <CalendarClock size={16} className="text-[var(--accent)]" aria-hidden="true" />
                    {b.date} · {b.time} · {b.durationMin} min
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--dim)]">
                    {b.role === "client" ? `${t("booking.withPro")} ${b.professionalName}` : `${t("booking.withClient")} ${b.clientName}`}
                    {` · ${b.modality === "remoto" ? t("booking.virtual") : t("booking.inPerson")}`}
                  </p>
                  {b.contractTitle && (
                    <p className="mt-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-[11px] font-extrabold text-[#14704f]">
                        <BadgeCheck size={12} aria-hidden="true" /> {t("agenda.contract")}: {b.contractTitle}
                      </span>
                    </p>
                  )}
                  {b.note && <p className="mt-1 text-sm text-[var(--dim)]">{b.note}</p>}
                  {b.status === "cancelled" && b.cancelFeeMxn > 0 && (
                    <p className="mt-1.5 text-[13px] font-semibold text-[var(--dim)]">
                      {b.cancelledBy === userId ? t("agenda.cancelledByMe") : t("agenda.cancelledByOther")} · {t("agenda.feeLine")}
                    </p>
                  )}
                </div>
                <Chip tone={b.status === "confirmed" ? "green" : b.status === "cancelled" ? "neutral" : "amber"}>{bstatus(b.status)}</Chip>
              </div>
              {b.status !== "cancelled" && b.status !== "completed" && (
                <div className="mt-3.5 flex flex-wrap items-end gap-2">
                  {b.role === "professional" && b.status === "pending" && (
                    <button type="button" disabled={update.isPending} onClick={() => update.mutate({ bookingId: b.id, action: "confirm" })} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white">{t("booking.confirm")}</button>
                  )}
                  <span className="flex items-end gap-1.5">
                    <span>
                      <label htmlFor={`rs-date-${b.id}`} className="sr-only">{t("booking.date")}</label>
                      <input id={`rs-date-${b.id}`} type="date" value={rs.date} onChange={(e) => setReschedule({ ...reschedule, [b.id]: { ...rs, date: e.target.value } })} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]" />
                    </span>
                    <span>
                      <label htmlFor={`rs-time-${b.id}`} className="sr-only">{t("booking.time")}</label>
                      <input id={`rs-time-${b.id}`} type="time" value={rs.time} onChange={(e) => setReschedule({ ...reschedule, [b.id]: { ...rs, time: e.target.value } })} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]" />
                    </span>
                    <button type="button" disabled={update.isPending || !rs.date} onClick={() => update.mutate({ bookingId: b.id, action: "reschedule", date: rs.date, time: rs.time })} className="rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold text-[var(--text)]">{t("booking.reschedule")}</button>
                  </span>
                  <button type="button" disabled={update.isPending} onClick={() => setConfirmCancelId(confirmCancelId === b.id ? null : b.id)} aria-expanded={confirmCancelId === b.id} className="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--red)]">{t("booking.cancel")}</button>
                </div>
              )}
              {b.status !== "cancelled" && b.status !== "completed" && confirmCancelId === b.id && (
                <div className="menu-in mt-3 rounded-2xl bg-[var(--red-soft)] px-4 py-3.5" role="alertdialog" aria-label={t("booking.cancel")}>
                  <p className="flex items-start gap-2 text-sm font-semibold leading-relaxed text-[var(--text)]">
                    <TriangleAlert size={16} className="mt-0.5 shrink-0 text-[var(--red)]" aria-hidden="true" />
                    {t("agenda.cancelFeeWarn")}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={update.isPending}
                      onClick={() => { update.mutate({ bookingId: b.id, action: "cancel" }); setConfirmCancelId(null); }}
                      className="rounded-lg bg-[var(--red)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
                    >
                      {t("agenda.cancelFeeBtn")}
                    </button>
                    <button type="button" onClick={() => setConfirmCancelId(null)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">
                      {t("agenda.keepBtn")}
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------- KYVA CONNECT ----------------

// ---------------- KYVA CONNECT voice notes ----------------
// A voice note renders as a living waveform player: play/pause, a bar
// wave that fills with the playback position, the clip's duration —
// and underneath, the LIVE transcript the sender's device produced
// while recording, decrypted locally like every other message body.
// Bar heights are deterministic (derived from the message id), so the
// same note draws the same wave on every device and every render.

function voiceWave(seed: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => {
    const x = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453;
    return 0.22 + (x - Math.floor(x)) * 0.78;
  });
}

function fmtVoiceTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// ---- Chat documents: human size, type label and per-type icon ----
function fmtFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function docTypeLabel(mime: string): string {
  if (mime === "application/pdf") return "PDF";
  if (mime === "application/msword" || mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "Word";
  if (mime === "application/vnd.ms-excel" || mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "Excel";
  if (mime === "application/vnd.ms-powerpoint" || mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "PowerPoint";
  if (mime === "text/plain") return "TXT";
  if (mime === "application/zip") return "ZIP";
  return "";
}

function DocTypeIcon({ mime }: { mime: string }) {
  if (mime === "application/vnd.ms-excel" || mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return <FileSpreadsheet size={22} aria-hidden="true" />;
  }
  if (mime === "application/zip") {
    return <FileArchive size={22} aria-hidden="true" />;
  }
  return <FileText size={22} aria-hidden="true" />;
}

function VoiceBubble({
  id, url, durationSec, transcript, undecryptable, timeLabel, canTranscribe, onTranscribe,
}: {
  id: number;
  url: string;
  durationSec: number;
  transcript: string;
  undecryptable: boolean;
  timeLabel: string;
  /** True when this device may request the on-demand transcription
   * (real message, clip URL present, conversation key ready). */
  canTranscribe?: boolean;
  /** Runs the opt-in transcription; resolves with its outcome. The
   * transcript itself lands through the thread refetch. */
  onTranscribe?: () => Promise<"ok" | "unavailable" | "error">;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const bars = voiceWave(id, 30);
  const shownSec = playing || progress > 0 ? progress * (durationSec || 0) : durationSec;
  // On-demand transcription (2026-12-10, Dilan's rule: ONLY when
  // asked). Nothing is sent anywhere from render: the flow is
  // idle → confirm (the notice that the audio leaves the device) →
  // busy → done (the transcript arrives via refetch) / unavailable
  // (fail-closed state) / error (retryable).
  const [txPhase, setTxPhase] = useState<"idle" | "confirm" | "busy" | "unavailable" | "error">("idle");
  const runTranscribe = async () => {
    if (!onTranscribe || txPhase === "busy") return;
    setTxPhase("busy");
    const out = await onTranscribe().catch(() => "error" as const);
    if (out === "ok") setTxPhase("idle");
    else setTxPhase(out);
  };

  // One voice note plays at a time across the whole thread: starting
  // one broadcasts its id, and every other bubble pauses itself.
  useEffect(() => {
    const onOther = (e: Event) => {
      if ((e as CustomEvent<number>).detail !== id) audioRef.current?.pause();
    };
    window.addEventListener("kyva-voice-play", onOther);
    return () => window.removeEventListener("kyva-voice-play", onOther);
  }, [id]);

  const toggle = () => {
    const a = audioRef.current;
    if (!a || !url) return;
    if (a.paused) {
      window.dispatchEvent(new CustomEvent("kyva-voice-play", { detail: id }));
      void a.play().catch(() => { /* autoplay policies: a tap is a gesture, so this is a no-op guard */ });
    } else {
      a.pause();
    }
  };

  return (
    <div className="w-[min(72vw,320px)] px-3.5 py-3">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={toggle}
          disabled={!url}
          aria-label={playing ? t("chat.voicePause") : t("chat.voicePlay")}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white shadow-[0_8px_20px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-90 disabled:opacity-40"
        >
          {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} className="ml-0.5" aria-hidden="true" />}
        </button>
        <div className="flex h-8 min-w-0 flex-1 items-center gap-[2.5px]" aria-hidden="true">
          {bars.map((h, i) => (
            <span
              key={i}
              className="w-[3px] shrink-0 rounded-full transition-colors duration-150"
              style={{
                height: `${Math.round(h * 26)}px`,
                background: i / bars.length <= progress ? "var(--accent)" : "var(--border)",
              }}
            />
          ))}
        </div>
        <span className="shrink-0 text-[11px] font-extrabold tabular-nums text-[var(--dim)]">{fmtVoiceTime(shownSec)}</span>
      </div>
      {url && (
        <audio
          ref={audioRef}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setProgress(0); }}
          onTimeUpdate={(e) => {
            const a = e.currentTarget;
            if (a.duration > 0) setProgress(a.currentTime / a.duration);
          }}
        />
      )}
      <div className="mt-2.5 border-t border-[var(--border)] pt-2">
        {undecryptable ? (
          <p className="flex items-center gap-1.5 text-xs italic leading-relaxed text-[var(--dim)]">
            <Lock size={12} className="shrink-0" aria-hidden="true" /> {t("chat.undecryptable")}
          </p>
        ) : transcript ? (
          <>
            <p className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wide text-[var(--accent)]">
              <Mic size={11} aria-hidden="true" /> {t("chat.voiceTranscript")}
            </p>
            <p className="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-[var(--text)]">{transcript}</p>
          </>
        ) : txPhase === "unavailable" ? (
          <p className="text-xs italic leading-relaxed text-[var(--faint)]">{t("chat.transcribeUnavailable")}</p>
        ) : canTranscribe && onTranscribe ? (
          <div>
            {txPhase === "confirm" || txPhase === "error" ? (
              <>
                <p className="text-xs leading-relaxed text-[var(--dim)]">{t("chat.transcribeNotice")}</p>
                {txPhase === "error" && <p className="mt-1 text-xs font-bold text-[var(--red)]" role="alert">{t("chat.transcribeError")}</p>}
                <span className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void runTranscribe()}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:opacity-90 active:scale-95"
                  >
                    <FileText size={12} aria-hidden="true" /> {t("chat.transcribeConfirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTxPhase("idle")}
                    className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--dim)] transition hover:bg-[var(--surface-2)] active:scale-95"
                  >
                    {t("crop.cancel")}
                  </button>
                </span>
              </>
            ) : (
              <button
                type="button"
                disabled={txPhase === "busy"}
                onClick={() => setTxPhase("confirm")}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--accent-strong)] transition hover:opacity-90 active:scale-95 disabled:opacity-60"
              >
                {txPhase === "busy" ? (
                  <>
                    <span className="rec-dot h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                    {t("chat.transcribing")}
                  </>
                ) : (
                  <>
                    <FileText size={12} aria-hidden="true" /> {t("chat.transcribe")}
                  </>
                )}
              </button>
            )}
          </div>
        ) : (
          <p className="text-xs italic leading-relaxed text-[var(--faint)]">{t("chat.voiceNote")}</p>
        )}
        <p className="mt-1.5 text-right text-[10px] font-semibold text-[var(--faint)]">{timeLabel}</p>
      </div>
    </div>
  );
}

/** Real presence label: online (seen in the last 120 s), last-seen time,
 * or "Ausente" when never seen. The server computes it from the
 * heartbeat timestamp (lastSeenAt), never from a static dot. */
function presenceLabel(online: boolean, lastSeenAt: string | null): string {
  if (online) return t("presence.online");
  if (!lastSeenAt) return t("presence.away");
  const d = new Date(lastSeenAt);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${t("presence.lastSeen")} ${hh}:${mm}`;
}

export function Chat({ shell, conversationId }: { shell: Shell; conversationId?: number }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const convs = useQuery({
    queryKey: ["conversations", userId],
    queryFn: () => api.listConversations({ userId }),
    // Real-time inbox: the conversation list refreshes itself, and every
    // incoming message also lands as a KYVA notification (server-side).
    refetchInterval: 3000,
  });
  // The live KYVA CONNECT call (voice/video) this screen is showing,
  // as caller or callee; null while no call is on screen.
  const [callSession, setCallSession] = useState<CallSession | null>(null);
  // Incoming calls ring here: polled every 2.5 s while no call is on
  // screen, so a call surfaces over whichever conversation is open.
  const incoming = useQuery({
    queryKey: ["incomingCall", userId],
    queryFn: () => api.getIncomingCall({ userId }),
    refetchInterval: 2500,
    enabled: callSession === null,
  });
  const incomingCall =
    incoming.data?.call && incoming.data.call.status === "ringing" && !incoming.data.call.iAmCaller
      ? incoming.data.call
      : null;
  const [activeId, setActiveId] = useState<number | null>(conversationId ?? null);
  // Mobile: the inbox and the open thread are two full-screen views.
  const [threadOpen, setThreadOpen] = useState<boolean>(Boolean(conversationId));
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Inbox vs archived: the inbox is the default view and the default
  // active thread; archived chats live in their own section below.
  const inboxConvs = convs.data?.conversations.filter((c) => !c.archived) ?? [];
  const archivedConvs = convs.data?.conversations.filter((c) => c.archived) ?? [];
  const active = activeId ?? inboxConvs[0]?.id ?? null;
  const thread = useQuery({
    queryKey: ["messages", active, userId],
    queryFn: () => api.getMessages({ conversationId: active!, userId }),
    enabled: active !== null,
    // Real-time thread: new messages, edits and read receipts land on
    // their own within ~1.5s, and React Query also refetches the moment
    // the tab regains focus, so a conversation left open stays live —
    // on every device the account signs in from.
    refetchInterval: 1500,
  });

  useEffect(() => {
    if (conversationId) {
      setActiveId(conversationId);
      setThreadOpen(true);
    }
  }, [conversationId]);

  // ---- End-to-end encryption state ----
  // The conversation key is derived on THIS device from my private key
  // (browser-only) and the other participant's published public key.
  // Without a derived key nothing can be sent: no message ever leaves
  // this device unencrypted. The key pair itself is backed up wrapped
  // with the account password (see e2ee.ts), so signing in on a new
  // device restores it and the whole history decrypts there too.
  const [convKey, setConvKey] = useState<CryptoKey | null>(null);
  const [keyReady, setKeyReady] = useState(false);
  const peerPublicKey = thread.data?.peerPublicKey ?? "";
  useEffect(() => {
    let cancelled = false;
    setConvKey(null);
    setKeyReady(false);
    if (active === null) return;
    (async () => {
      await ensureChatKeys(userId).catch(() => { /* retried later */ });
      if (!peerPublicKey) {
        if (!cancelled) setKeyReady(true);
        return;
      }
      const k = await deriveConversationKey(userId, peerPublicKey, active).catch(() => null);
      if (!cancelled) {
        setConvKey(k);
        setKeyReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [active, peerPublicKey, userId]);

  // Display messages: ciphertext bodies are decrypted locally; legacy
  // pre-encryption messages (stored as plain text) render as-is; a
  // body this device cannot decrypt shows an explicit placeholder.
  // Card payloads (service / charge) are public catalog + contract
  // data, so those cards render even when the label cannot decrypt.
  type RawMsg = ApiResponse<typeof api, "getMessages">["messages"][number];
  type DisplayMsg = RawMsg & { plain: string; undecryptable: boolean };
  const [displayMessages, setDisplayMessages] = useState<DisplayMsg[]>([]);
  useEffect(() => {
    let cancelled = false;
    const msgs = thread.data?.messages ?? [];
    (async () => {
      const out: DisplayMsg[] = [];
      for (const m of msgs) {
        if (isEncryptedBody(m.body)) {
          const plain = convKey ? await decryptBody(convKey, m.body) : null;
          out.push({ ...m, plain: plain ?? "", undecryptable: plain === null });
        } else {
          out.push({ ...m, plain: m.body, undecryptable: false });
        }
      }
      if (!cancelled) setDisplayMessages(out);
    })();
    return () => { cancelled = true; };
  }, [thread.data, convKey]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [displayMessages.length, threadOpen]);

  // ---- Mobile thread = a full-screen sheet glued to the VISUAL
  // viewport (bug 1, 2026-12-10) ----
  // The old thread lived in the page flow with a hand-computed
  // height (visualViewport height minus a guessed header and a
  // bottom-nav reserve that flipped between 84px and 10px based on a
  // "baseline" that only ever grew). On iOS Safari the page itself
  // also scrolls when the keyboard opens, the reserves stopped
  // matching reality, and the composer ended up stranded mid-screen
  // over a huge empty gap — even AFTER the keyboard closed.
  // Now, below the lg split view, the open thread is a fixed sheet
  // whose height and top track visualViewport EXACTLY (no reserves,
  // no baseline): the keyboard shrinks the sheet, the composer —
  // the last item of its flex column — rides right above the
  // keyboard, and closing the keyboard restores the full sheet.
  // The page behind is scroll-locked while the sheet is up so it
  // can never drag the thread away. Desktop keeps its fixed column.
  const [threadH, setThreadH] = useState<number | null>(null);
  const [threadTop, setThreadTop] = useState(0);
  useEffect(() => {
    if (!threadOpen) {
      setThreadH(null);
      return;
    }
    const vv = window.visualViewport;
    const update = () => {
      if (window.innerWidth >= 1024) {
        setThreadH(null);
        return;
      }
      setThreadH(Math.round(vv ? vv.height : window.innerHeight));
      setThreadTop(Math.round(vv ? vv.offsetTop : 0));
    };
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    const prevOverflow = document.body.style.overflow;
    if (window.innerWidth < 1024) document.body.style.overflow = "hidden";
    return () => {
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.body.style.overflow = prevOverflow;
    };
  }, [threadOpen, active]);

  // Publish the open thread so the site-wide new-message popup
  // never announces a message in the conversation already on
  // screen (see open-chat.ts / App.tsx).
  useEffect(() => {
    openChatState.conversationId = threadOpen ? active : null;
    return () => {
      openChatState.conversationId = null;
    };
  }, [threadOpen, active]);

  // Keep the latest message (and the composer right under it) in view
  // when the keyboard opens or closes and the thread resizes.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [threadH]);

  // ---- AFK privacy lock ----
  // One full minute without pointer or keyboard activity seals the
  // thread: the messages blur shut behind a lock notice until the
  // user moves the cursor, touches the screen or types again.
  const [afk, setAfk] = useState(false);
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    if (!threadOpen) return;
    lastActivity.current = Date.now();
    setAfk(false);
    const bump = () => {
      lastActivity.current = Date.now();
      setAfk(false);
    };
    const evs = ["pointermove", "pointerdown", "keydown", "touchstart", "wheel"] as const;
    evs.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));
    const iv = window.setInterval(() => {
      if (Date.now() - lastActivity.current > 60_000) setAfk(true);
    }, 3000);
    return () => {
      evs.forEach((ev) => window.removeEventListener(ev, bump));
      window.clearInterval(iv);
    };
  }, [threadOpen, active]);

  type ThreadData = ApiResponse<typeof api, "getMessages">;
  const invalidateThread = () => {
    qc.invalidateQueries({ queryKey: ["messages", active, userId] });
    qc.invalidateQueries({ queryKey: ["conversations", userId] });
  };

  const send = useMutation({
    mutationFn: async (text: string) => {
      // Encrypt BEFORE anything leaves the device: the server only
      // ever receives and stores the AES-GCM ciphertext.
      const cipher = await encryptBody(convKey!, text);
      return await api.sendMessage({ conversationId: active!, senderId: userId, body: cipher });
    },
    // Optimistic send: the bubble appears the instant the user hits
    // send (marked "Enviado"), the composer clears immediately, and if
    // the server rejects it the thread rolls back and the text returns
    // to the composer — the conversation feels live, never laggy.
    onMutate: async (text: string) => {
      const key = ["messages", active, userId];
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<ThreadData>(key);
      const body = text;
      setDraft("");
      if (prev && active !== null) {
        qc.setQueryData<ThreadData>(key, {
          ...prev,
          messages: [
            ...prev.messages,
            {
              id: -Date.now(), senderId: userId, body, mine: true, read: false,
              createdAt: new Date().toISOString(), kind: "text", imageUrl: "", audioUrl: "", voiceDurationSec: 0, fileUrl: "", fileName: "", fileSize: 0, fileMime: "", edited: false, deletedForAll: false,
              serviceId: 0, serviceTitle: "", servicePrice: 0, contractId: 0, chargeAmount: 0, chargeStatus: "",
              chargeScope: "", chargeDeliverables: "", chargeDeliveryDate: "",
              callId: 0, callKind: "", callOutcome: "", callDurationSec: 0, conferenceId: 0,
              locationLabel: "", locationAddress: "", locationMapsUrl: "",
              locationLat: 0, locationLng: 0, locationAccuracyM: 0, locationCapturedAt: "",
            },
          ],
        });
      }
      return { prev, key, body };
    },
    onError: (e, _vars, context) => {
      if (context?.prev) qc.setQueryData(context.key, context.prev);
      if (context?.body) setDraft(context.body);
      setNotice(e instanceof Error ? e.message : t("chat.sendError"));
    },
    onSettled: invalidateThread,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || active === null || !convKey) return;
    setNotice("");
    send.mutate(draft.trim());
  };

  // ---- Edit a sent message (both sides converge on the next poll) ----
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const editMut = useMutation({
    mutationFn: async (args: { messageId: number; text: string }) => {
      const cipher = await encryptBody(convKey!, args.text);
      return await api.editMessage({ messageId: args.messageId, userId, body: cipher });
    },
    onSuccess: () => {
      setEditingId(null);
      setEditDraft("");
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });

  // ---- Delete / archive / delete-chat (server-enforced, 0038) ----
  // Delete a message: own messages offer "for everyone" (text /
  // image / document / voice / location only — charge / offer / call cards are
  // the contract record and can only be hidden for self) and "for
  // me"; the other's messages only "for me". Archive moves the chat
  // to "Archivados" without deleting anything; delete removes it for
  // this user only (the other side keeps everything), and the server
  // downgrades the delete to a hide when the pair has an active
  // contract or pending payments/escrow. Every destructive choice
  // asks first — the dialogs below are the confirmation.
  const [menuConv, setMenuConv] = useState<{ id: number; name: string; archived: boolean } | null>(null);
  const [deleteMsg, setDeleteMsg] = useState<{ id: number; mine: boolean; kind: string } | null>(null);
  const [deleteConv, setDeleteConv] = useState<{ id: number; name: string } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const deleteMsgMut = useMutation({
    mutationFn: (args: { messageId: number; scope: "me" | "everyone" }) =>
      api.deleteMessage({ messageId: args.messageId, userId, scope: args.scope }),
    onSuccess: () => {
      setDeleteMsg(null);
      invalidateThread();
    },
    onError: (e) => {
      setDeleteMsg(null);
      setNotice(e instanceof Error ? e.message : t("chat.sendError"));
    },
  });
  const archiveMut = useMutation({
    mutationFn: (id: number) => api.archiveChat({ conversationId: id, userId }),
    onSuccess: () => {
      setMenuConv(null);
      setNotice(t("chat.chatArchived"));
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });
  const unarchiveMut = useMutation({
    mutationFn: (id: number) => api.unarchiveChat({ conversationId: id, userId }),
    onSuccess: () => {
      setMenuConv(null);
      setNotice(t("chat.chatUnarchived"));
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });
  const deleteChatMut = useMutation({
    mutationFn: (id: number) => api.deleteChat({ conversationId: id, userId }),
    onSuccess: (data) => {
      setDeleteConv(null);
      setMenuConv(null);
      setNotice(data.protected ? t("chat.chatHiddenProtected") : t("chat.chatDeleted"));
      setActiveId(null);
      setThreadOpen(false);
      invalidateThread();
    },
    onError: (e) => {
      setDeleteConv(null);
      setNotice(e instanceof Error ? e.message : t("chat.sendError"));
    },
  });
  const restoreMut = useMutation({
    mutationFn: (id: number) => api.restoreChat({ conversationId: id, userId }),
    onSuccess: () => {
      setNotice(t("chat.chatRestored"));
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });

  // ---- Photos: pick → crop → send (caption rides along encrypted) ----
  const [chatCrop, setChatCrop] = useState<File | null>(null);
  const imageMut = useMutation({
    mutationFn: async (img: { dataBase64: string; mimeType: string }) => {
      const caption = draft.trim();
      const cipher = caption && convKey ? await encryptBody(convKey, caption) : "";
      return await api.sendChatImage({ conversationId: active!, senderId: userId, body: cipher, dataBase64: img.dataBase64, mimeType: img.mimeType });
    },
    onSuccess: () => {
      setDraft("");
      setChatCrop(null);
      invalidateThread();
    },
    onError: (e) => {
      setChatCrop(null);
      setNotice(e instanceof Error ? e.message : t("chat.sendError"));
    },
  });

  // ---- Documents: pick → validate (type + 10 MB) → send ----
  // The MIME type is derived from the file EXTENSION, not the
  // browser's guess (browsers report application/octet-stream for
  // .doc/.xls and friends): the server re-checks the extension AND
  // the file's magic bytes, so a renamed .exe is rejected twice.
  // The file NAME travels E2EE-encrypted in the body, like a card
  // label; the bytes go to the same owned-blob storage as photos.
  const DOC_MIME_BY_EXT: Record<string, string> = {
    pdf: "application/pdf",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    txt: "text/plain",
    zip: "application/zip",
  };
  const MAX_DOC_BYTES = 10_000_000;
  const docRef = useRef<HTMLInputElement>(null);
  const docMut = useMutation({
    mutationFn: async (file: File) => {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const mimeType = DOC_MIME_BY_EXT[ext];
      if (!mimeType) throw new Error(t("chat.documentBadType"));
      if (file.size > MAX_DOC_BYTES) throw new Error(t("chat.documentTooBig"));
      const encoded = await fileToBase64(file);
      const label = convKey ? await encryptBody(convKey, file.name) : "";
      return await api.sendChatDocument({ conversationId: active!, senderId: userId, body: label, dataBase64: encoded.dataBase64, mimeType, fileName: file.name });
    },
    onSuccess: () => {
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });

  // ---- Voice notes: record → live transcript → send ----
  // The CLIP is recorded entirely on this device (MediaRecorder) and
  // only ever reaches the two participants, as an owned blob. The
  // LIVE TRANSCRIPT is different: SpeechRecognition is the BROWSER's
  // speech service (in Chrome, Google's cloud recognizer), so the
  // sender's audio would leave the device before any E2EE applies.
  // It is therefore OPT-IN PER NOTE: tapping the mic first opens a
  // consent panel that names the browser's speech service as the
  // recipient of the audio, and recognition only starts when the
  // sender explicitly picks "Record with transcription". Without
  // that choice the note records voice-only. When the sender does
  // opt in, they watch their words appear live in the recorder
  // panel; on send, the transcript is E2EE-encrypted as the message
  // body and the other side decrypts it locally, exactly like a
  // text message. Max 2 minutes per note.
  const MAX_VOICE_SEC = 120;
  type RecPhase = "idle" | "recording" | "sending";
  const [recPhase, setRecPhase] = useState<RecPhase>("idle");
  const [voiceAsk, setVoiceAsk] = useState(false);
  const [recTranscriptOn, setRecTranscriptOn] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recFinal, setRecFinal] = useState("");
  const [recInterim, setRecInterim] = useState("");
  const [recLevel, setRecLevel] = useState(0);
  const [recogUnsupported, setRecogUnsupported] = useState(false);
  const recStreamRef = useRef<MediaStream | null>(null);
  const recRecorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recMimeRef = useRef("audio/webm");
  const recStartedRef = useRef(0);
  const recDiscardRef = useRef(false);
  const recTimerRef = useRef<number | undefined>(undefined);
  const recRafRef = useRef<number | undefined>(undefined);
  const recAudioCtxRef = useRef<AudioContext | null>(null);
  const recogRef = useRef<{ stop: () => void } | null>(null);
  const recogWantedRef = useRef(false);
  const recFinalRef = useRef("");
  const recSecondsRef = useRef(0);

  const resetRecording = () => {
    recogWantedRef.current = false;
    try { recogRef.current?.stop(); } catch { /* noop */ }
    recogRef.current = null;
    window.clearInterval(recTimerRef.current);
    if (recRafRef.current) cancelAnimationFrame(recRafRef.current);
    recStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    recStreamRef.current = null;
    void recAudioCtxRef.current?.close().catch(() => { /* already closed */ });
    recAudioCtxRef.current = null;
    recRecorderRef.current = null;
    setRecPhase("idle");
    setVoiceAsk(false);
    setRecTranscriptOn(false);
    setRecSeconds(0);
    setRecFinal("");
    setRecInterim("");
    setRecLevel(0);
    recFinalRef.current = "";
    recSecondsRef.current = 0;
  };

  const voiceMut = useMutation({
    mutationFn: async (args: { dataBase64: string; mimeType: string; durationSec: number; transcript: string }) => {
      const cipher = args.transcript && convKey ? await encryptBody(convKey, args.transcript) : "";
      return await api.sendChatVoice({
        conversationId: active!, senderId: userId, body: cipher,
        dataBase64: args.dataBase64, mimeType: args.mimeType, durationSec: args.durationSec,
      });
    },
    onSuccess: () => {
      resetRecording();
      invalidateThread();
    },
    onError: (e) => {
      resetRecording();
      setNotice(e instanceof Error ? e.message : t("chat.sendError"));
    },
  });

  // ---- On-demand transcription of a sent voice note ----
  // Dilan's rule (2026-12-10): transcription happens ONLY when a
  // participant taps "Transcribir" on that note and confirms the
  // notice. This device downloads the clip, sends its bytes to the
  // transcribeVoiceAudio action (participant-checked server-side,
  // fail-closed when the deployment has no inference key), receives
  // the plain text, encrypts it HERE with the conversation key and
  // stores only the ciphertext via saveVoiceTranscript — so the
  // stored transcript is E2EE like every other message body, and
  // both participants read it under the audio.
  const transcribeVoiceNote = async (m: DisplayMsg): Promise<"ok" | "unavailable" | "error"> => {
    if (!convKey || !m.audioUrl || m.id <= 0) return "error";
    try {
      const res = await fetch(m.audioUrl);
      if (!res.ok) return "error";
      const blob = await res.blob();
      const mimeType = ((blob.type || "audio/mp4").split(";")[0] ?? "audio/mp4").trim() || "audio/mp4";
      const file = new File([blob], "voice-note", { type: mimeType });
      const encoded = await fileToBase64(file);
      const out = await api.transcribeVoiceAudio({
        userId,
        messageId: m.id,
        dataBase64: encoded.dataBase64,
        mimeType,
      });
      if (out.status === "unavailable") return "unavailable";
      if (out.status !== "ok") return "error";
      // An empty transcript is a failure the bubble reports with its
      // visible error + retry state — never a silent success.
      const text = out.text.trim();
      if (text.length === 0) return "error";
      const cipher = await encryptBody(convKey, text);
      await api.saveVoiceTranscript({ userId, messageId: m.id, body: cipher });
      invalidateThread();
      return "ok";
    } catch {
      return "error";
    }
  };

  const startVoiceRecognition = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string; continuous: boolean; interimResults: boolean;
        onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
        onerror: ((ev: { error: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void; stop: () => void;
      };
      webkitSpeechRecognition?: unknown;
    };
    const Ctor = w.SpeechRecognition ?? (w.webkitSpeechRecognition as typeof w.SpeechRecognition);
    if (!Ctor) {
      setRecogUnsupported(true);
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = locale();
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (!r) continue;
          const text = r[0]?.transcript?.trim() ?? "";
          if (!text) continue;
          if (r.isFinal) {
            recFinalRef.current = `${recFinalRef.current} ${text}`.trim();
            setRecFinal(recFinalRef.current);
          } else {
            interim = `${interim} ${text}`.trim();
          }
        }
        setRecInterim(interim);
      };
      rec.onerror = (ev) => {
        if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
          recogWantedRef.current = false;
          setRecogUnsupported(true);
        }
      };
      rec.onend = () => {
        if (recogWantedRef.current) {
          try { rec.start(); } catch { /* restart race */ }
        }
      };
      recogRef.current = rec;
      recogWantedRef.current = true;
      rec.start();
    } catch {
      setRecogUnsupported(true);
    }
  };

  const speechRecogAvailable = () => {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    return !!(w.SpeechRecognition ?? w.webkitSpeechRecognition);
  };

  const startVoice = async (withTranscript: boolean) => {
    if (active === null || recPhase !== "idle") return;
    setVoiceAsk(false);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setNotice(t("chat.voiceUnsupported"));
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setNotice(t("chat.voiceMicDenied"));
      return;
    }
    setNotice("");
    setPanel("none");
    setRecTranscriptOn(withTranscript);
    recStreamRef.current = stream;
    const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"];
    const mime = candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? "";
    recMimeRef.current = (mime.split(";")[0] || "audio/webm") as string;
    recChunksRef.current = [];
    recDiscardRef.current = false;
    recFinalRef.current = "";
    recSecondsRef.current = 0;
    setRecFinal("");
    setRecInterim("");
    setRecogUnsupported(false);
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    recRecorderRef.current = recorder;
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) recChunksRef.current.push(e.data);
    };
    recorder.onstop = () => {
      const discard = recDiscardRef.current;
      const chunks = recChunksRef.current;
      const baseMime = recMimeRef.current;
      const seconds = Math.max(1, recSecondsRef.current);
      const transcript = recFinalRef.current.trim();
      if (discard) {
        resetRecording();
        return;
      }
      const blob = new Blob(chunks, { type: baseMime });
      if (blob.size < 400) {
        resetRecording();
        setNotice(t("chat.sendError"));
        return;
      }
      setRecPhase("sending");
      recogWantedRef.current = false;
      try { recogRef.current?.stop(); } catch { /* noop */ }
      recogRef.current = null;
      window.clearInterval(recTimerRef.current);
      if (recRafRef.current) cancelAnimationFrame(recRafRef.current);
      stream.getTracks().forEach((tr) => tr.stop());
      recStreamRef.current = null;
      void recAudioCtxRef.current?.close().catch(() => { /* already closed */ });
      recAudioCtxRef.current = null;
      void (async () => {
        try {
          const file = new File([blob], "voice-note", { type: baseMime });
          const encoded = await fileToBase64(file);
          voiceMut.mutate({ dataBase64: encoded.dataBase64, mimeType: baseMime, durationSec: seconds, transcript });
        } catch {
          resetRecording();
          setNotice(t("chat.sendError"));
        }
      })();
    };
    recStartedRef.current = Date.now();
    recorder.start(250);
    setRecPhase("recording");
    setRecSeconds(0);
    // Live mic level for the wave: an analyser feeds a throttled
    // state update (~12 fps) so the bars dance without re-rendering
    // the whole thread on every audio frame.
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const actx = new Ctx();
        recAudioCtxRef.current = actx;
        const analyser = actx.createAnalyser();
        analyser.fftSize = 256;
        actx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let last = 0;
        const loop = (ts: number) => {
          analyser.getByteTimeDomainData(data);
          if (ts - last > 80) {
            last = ts;
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const v = ((data[i] ?? 128) - 128) / 128;
              sum += v * v;
            }
            setRecLevel(Math.min(1, Math.sqrt(sum / data.length) * 3.2));
          }
          recRafRef.current = requestAnimationFrame(loop);
        };
        recRafRef.current = requestAnimationFrame(loop);
      }
    } catch { /* the wave is decorative; recording continues without it */ }
    // Recognition starts ONLY on the sender's explicit opt-in from
    // the consent panel: it is the one path where voice audio leaves
    // this device (to the browser's own speech service).
    if (withTranscript) startVoiceRecognition();
    recTimerRef.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - recStartedRef.current) / 1000);
      recSecondsRef.current = s;
      setRecSeconds(s);
      if (s >= MAX_VOICE_SEC) stopVoice(true);
    }, 250);
  };

  const stopVoice = (sendIt: boolean) => {
    if (recPhase !== "recording") return;
    recDiscardRef.current = !sendIt;
    recogWantedRef.current = false;
    try { recogRef.current?.stop(); } catch { /* noop */ }
    try { recRecorderRef.current?.stop(); } catch { resetRecording(); }
  };

  // Leaving the thread (or the screen) mid-recording discards the
  // take and releases the mic — a recording never outlives its thread.
  useEffect(() => {
    return () => {
      // Marked as a discard FIRST: the recorder's onstop fires after
      // this cleanup and must never send a half-take into whichever
      // conversation is open by then.
      recDiscardRef.current = true;
      recogWantedRef.current = false;
      try { recogRef.current?.stop(); } catch { /* noop */ }
      try { recRecorderRef.current?.stop(); } catch { /* noop */ }
      window.clearInterval(recTimerRef.current);
      if (recRafRef.current) cancelAnimationFrame(recRafRef.current);
      recStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      void recAudioCtxRef.current?.close().catch(() => { /* already closed */ });
      setRecPhase("idle");
      setRecSeconds(0);
      setRecFinal("");
      setRecInterim("");
      setRecLevel(0);
    };
  }, [active]);

  // ---- In-chat panels: offer a service / charge the client ----
  const [panel, setPanel] = useState<"none" | "offer" | "charge" | "location">("none");
  const myServices = useQuery({
    queryKey: ["myServices", userId],
    queryFn: () => api.myServices({ userId }),
    enabled: panel === "offer",
  });
  const offerMut = useMutation({
    mutationFn: async (svc: { id: number; title: string }) => {
      const cipher = await encryptBody(convKey!, svc.title);
      return await api.sendChatOffer({ conversationId: active!, senderId: userId, serviceId: svc.id, body: cipher });
    },
    onSuccess: () => {
      setPanel("none");
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });
  const [chargeForm, setChargeForm] = useState({ title: "", amount: "", scope: "", deliverables: "", deliveryDate: "" });
  const chargeMut = useMutation({
    mutationFn: async () => {
      const label = `${t("chat.chargeCard")}: ${chargeForm.title} — ${money(Number(chargeForm.amount))}`;
      const cipher = await encryptBody(convKey!, label);
      return await api.sendChatCharge({
        conversationId: active!,
        senderId: userId,
        title: chargeForm.title.trim(),
        amount: Number(chargeForm.amount),
        scope: chargeForm.scope.trim(),
        deliverables: chargeForm.deliverables.trim(),
        deliveryDate: chargeForm.deliveryDate,
        body: cipher,
      });
    },
    onSuccess: () => {
      setPanel("none");
      setChargeForm({ title: "", amount: "", scope: "", deliverables: "", deliveryDate: "" });
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });
  // ---- Share location: the provider's sucursal / despacho, or a
  // Google Maps link when they have no physical place. The label is
  // E2EE-encrypted into the body like every other card; the place
  // data (address + Maps URL, or live coordinates) rides the payload.
  const [locForm, setLocForm] = useState({ label: "", address: "", mapsUrl: "" });
  // A live GPS fix: the exact point, its accuracy in metres and the
  // moment it was captured — all three travel to the location card
  // so the other side can see the point is from right now.
  const [locCoords, setLocCoords] = useState<{ lat: number; lng: number; accuracy: number; at: number } | null>(null);
  const [locBusy, setLocBusy] = useState(false);
  const [locError, setLocError] = useState("");
  const locationMut = useMutation({
    mutationFn: async () => {
      const label = locForm.label.trim() || t("chat.locationCard");
      const cipher = await encryptBody(convKey!, label);
      return await api.sendChatLocation({
        conversationId: active!,
        senderId: userId,
        body: cipher,
        label,
        address: locForm.address.trim(),
        mapsUrl: locCoords ? "" : locForm.mapsUrl.trim(),
        ...(locCoords
          ? {
              lat: locCoords.lat,
              lng: locCoords.lng,
              accuracyM: Math.max(0, Math.round(locCoords.accuracy)),
              capturedAt: new Date(locCoords.at).toISOString(),
            }
          : {}),
      });
    },
    onSuccess: () => {
      setPanel("none");
      setLocForm({ label: "", address: "", mapsUrl: "" });
      setLocCoords(null);
      setLocError("");
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });
  const useMyLocation = () => {
    if (!("geolocation" in navigator)) { setLocError(t("chat.locationUnavailable")); return; }
    setLocBusy(true);
    setLocError("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocBusy(false);
        // maximumAge: 0 below means this fix is from THIS moment —
        // never a cached point dressed up as current (bug 4).
        setLocCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          at: pos.timestamp || Date.now(),
        });
        // Name the card for the sender when they left the label
        // empty, so sending is one more tap, never a dead end.
        setLocForm((f) => (f.label.trim() ? f : { ...f, label: t("chat.locationCurrentLabel") }));
        setNotice("");
      },
      (err) => {
        setLocBusy(false);
        // Never silent: the panel itself explains what happened and
        // how to fix it (the old code wrote this to a notice line
        // rendered off-screen under the broken layout).
        setLocError(
          err.code === err.PERMISSION_DENIED
            ? t("chat.locationDenied")
            : err.code === err.TIMEOUT
              ? t("chat.locationTimeout")
              : t("chat.locationUnavailable"),
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  };
  const hireMut = useMutation({
    mutationFn: async (svc: { serviceId: number; title: string; price: number }) =>
      await api.hireService({ clientId: userId, serviceId: svc.serviceId }),
    onSuccess: (r, svc) => {
      shell.go({ name: "checkout", kind: "contract", contractId: r.contractId, title: svc.title, amount: svc.price });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });

  // ---- Calls: start one from the thread header, answer one from
  // the incoming banner. The call card's label body is E2EE-encrypted
  // on this device like every other card in the thread. ----
  const startCallMut = useMutation({
    mutationFn: async (kind: CallKind) => {
      const cipher = await encryptBody(convKey!, kind === "video" ? t("call.video") : t("call.audio"));
      return await api.startCall({ conversationId: active!, userId, kind, body: cipher });
    },
    onSuccess: (r, kind) => {
      setCallSession({
        callId: r.callId,
        conversationId: active!,
        contractId: r.contractId,
        kind,
        isCaller: true,
        otherName: thread.data?.otherName ?? "",
        otherAvatarUrl: thread.data?.otherAvatarUrl ?? "",
      });
      invalidateThread();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });
  const respondMut = useMutation({
    mutationFn: async (args: { callId: number; accept: boolean }) =>
      await api.respondCall({ callId: args.callId, userId, accept: args.accept }),
    onSuccess: (r, args) => {
      qc.invalidateQueries({ queryKey: ["incomingCall", userId] });
      invalidateThread();
      const inc = incoming.data?.call;
      if (args.accept && r.status === "active" && inc) {
        setCallSession({
          callId: inc.callId,
          conversationId: inc.conversationId,
          contractId: inc.contractId,
          kind: inc.kind === "audio" ? "audio" : "video",
          isCaller: false,
          otherName: inc.otherName,
          otherAvatarUrl: inc.otherAvatarUrl,
        });
      }
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : t("chat.sendError")),
  });

  const openThread = (id: number) => {
    setActiveId(id);
    setThreadOpen(true);
    setPanel("none");
    setEditingId(null);
  };

  const activeConv = convs.data?.conversations.find((c) => c.id === active);
  // Only the conversation's professional side can send charges; the
  // server enforces the same rule in sendChatCharge.
  const canCharge = thread.data?.myRole === "professional";

  // ---- Composer availability ----
  // The composer is ALWAYS rendered at the foot of the thread. When
  // sending is not possible yet it stays on screen in a disabled
  // state with the reason explained inside the composer itself —
  // it never disappears and leaves the user without a text field.
  // `purchase`: a direct conversation still waiting for the client's
  // first purchase with this provider — read-only, and the dock
  // shows the provider's shop so the client can unlock it here.
  // `plan`: writing requires an active KYVA membership (fallback for
  // closed contract/proposal channels).
  // `e2ee`: the other person has not opened KYVA CONNECT yet, so
  // their encryption key does not exist and nothing may be sent.
  // `suspended`: the other party's account is suspended — the thread
  // is read-only (carved out of plan/purchase so it never shows the
  // membership upsell instead of the suspension message).
  const suspendedBlocked = !!thread.data?.otherSuspended;
  const purchaseBlocked = !!thread.data && !thread.data.canSend && thread.data.needsPurchase && !suspendedBlocked;
  const planBlocked = !!thread.data && !thread.data.canSend && !thread.data.needsPurchase && !suspendedBlocked;
  const e2eeBlocked = !suspendedBlocked && !planBlocked && !purchaseBlocked && !!thread.data && keyReady && !convKey;
  const composerBlocked = suspendedBlocked || planBlocked || purchaseBlocked || e2eeBlocked;

  const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });

  // One inbox row (shared by the inbox list and the archived
  // section): tap opens the thread, "⋯" opens the chat menu
  // (archive / unarchive / delete). The menu button is a sibling of
  // the open button — never nested inside it — so tapping it never
  // opens the thread by accident. The menu itself is a dialog (the
  // inbox scrolls, so an inline popover would clip).
  const convRow = (c: (typeof inboxConvs)[number]) => (
    <li key={c.id}>
      <div className={`flex items-stretch ${active === c.id ? "bg-[var(--accent-soft)]" : ""}`}>
        <button
          type="button"
          onClick={() => openThread(c.id)}
          aria-pressed={active === c.id}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 text-left transition active:bg-[var(--surface-2)] hover:bg-[var(--surface-2)]"
        >
          <span className="relative shrink-0">
            <Avatar name={c.otherName} size={46} src={c.otherAvatarUrl} />
            {c.unread > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-extrabold text-white ring-2 ring-[var(--surface)]">{c.unread}</span>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-sm font-extrabold text-[var(--text)]"><span className="truncate">{c.otherName}</span>{c.otherSuspended && <span className="shrink-0 rounded-full bg-[var(--red-soft)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--red)]">{t("chat.suspendedChip")}</span>}</span>
              <span className="shrink-0 text-[10px] font-semibold text-[var(--faint)]">{new Date(c.lastAt).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}</span>
            </span>
            {/* Real presence, refreshed with the inbox every 3 s. */}
            <span className={`mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold ${c.otherOnline ? "text-[#1d9e6c]" : "text-[var(--faint)]"}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${c.otherOnline ? "bg-[#3ddc97] animate-pulse" : "bg-[var(--faint)]"}`} aria-hidden="true" />
              {presenceLabel(c.otherOnline, c.otherLastSeenAt)}
            </span>
            <span className={`block truncate text-xs ${c.unread > 0 ? "font-bold text-[var(--text)]" : "text-[var(--dim)]"}`}>
              {c.lastDeletedForAll ? (
                <span className="inline-flex items-center gap-1"><Trash2 size={11} aria-hidden="true" /> {t("chat.deletedMessage")}</span>
              ) : c.lastKind === "call" ? (
                <span className="inline-flex items-center gap-1"><Phone size={11} aria-hidden="true" /> {t("call.label")}</span>
              ) : c.lastKind === "voice" ? (
                <span className="inline-flex items-center gap-1"><Mic size={11} aria-hidden="true" /> {t("chat.voiceNote")}</span>
              ) : c.lastKind === "location" ? (
                <span className="inline-flex items-center gap-1"><MapPin size={11} aria-hidden="true" /> {t("chat.locationShared")}</span>
              ) : c.lastKind === "document" ? (
                <span className="inline-flex items-center gap-1"><Paperclip size={11} aria-hidden="true" /> {t("chat.document")}</span>
              ) : c.lastKind === "image" && !c.lastMessage ? (
                <span className="inline-flex items-center gap-1"><Camera size={11} aria-hidden="true" /> {t("chat.photoPreview")}</span>
              ) : c.lastEncrypted ? (
                <span className="inline-flex items-center gap-1"><Lock size={11} aria-hidden="true" /> {t("chat.encryptedPreview")}</span>
              ) : (c.lastMessage || c.otherHeadline || "Conversación iniciada")}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMenuConv({ id: c.id, name: c.otherName, archived: c.archived })}
          aria-label={`${c.otherName} — ${t("chat.deleteMessage")}`}
          className="grid w-11 shrink-0 place-items-center text-[var(--dim)] transition hover:text-[var(--text)] active:scale-90"
        >
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>
      </div>
    </li>
  );

  return (
    <div className="mx-auto max-w-6xl px-0 sm:px-4 sm:py-8">
      <div className={`px-4 pt-5 sm:px-0 sm:pt-0 ${threadOpen ? "hidden lg:block" : ""}`}>
        <PageTitle title="KYVA CONNECT" sub="Mensajería privada entre clientes y profesionales, con cifrado de extremo a extremo: solo los dos participantes pueden leer los mensajes. Desde aquí también llaman y hacen videollamadas en vivo, y al colgar KYVA guarda el resumen de lo hablado en el contrato, en su sección Conferencias. Y pueden enviarse mensajes de voz: su transcripción es opcional y solo se genera cuando alguien la pide con el botón «Transcribir» de cada nota." />
      </div>
      {convs.data && convs.data.conversations.length === 0 && (
        <div className="mt-6 px-4 sm:px-0"><EmptyState title="Sin conversaciones todavía" body="Abre un perfil y toca «Iniciar conversación», o acepta una propuesta: la conversación se crea automáticamente con la contratación.">
          <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Explorar profesionales</button>
        </EmptyState></div>
      )}
      {convs.data && convs.data.conversations.length > 0 && (
        <div className="grid overflow-hidden border-[var(--border)] bg-[var(--surface)] sm:mt-6 sm:rounded-[28px] sm:border lg:grid-cols-[330px_1fr] lg:shadow-[0_24px_60px_rgba(16,24,32,0.10)]">
          {/* INBOX — full screen on mobile, rail on desktop. The inbox
              lists active chats; archived chats live in their own
              collapsible section below it. Deleted chats never appear
              here at all (the server excludes them per user). */}
          <div
            className={`max-h-[calc(100dvh-11rem)] overflow-y-auto lg:max-h-[600px] lg:border-r lg:border-[var(--border)] ${threadOpen ? "hidden lg:block" : ""}`}
          >
            <ul className="divide-y divide-[var(--border)]" aria-label="Conversaciones">
              {inboxConvs.map((c) => convRow(c))}
            </ul>
            {inboxConvs.length === 0 && archivedConvs.length > 0 && (
              <p className="px-4 py-6 text-center text-sm leading-relaxed text-[var(--faint)]">{t("chat.emptyInboxArchived")}</p>
            )}
            {archivedConvs.length > 0 && (
              <div className="border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setShowArchived((v) => !v)}
                  aria-expanded={showArchived}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-extrabold text-[var(--dim)] transition hover:bg-[var(--surface-2)]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Archive size={15} aria-hidden="true" /> {t("chat.archivedChats")} ({archivedConvs.length})
                  </span>
                  <ChevronDown size={15} className={`transition ${showArchived ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
                {showArchived && (
                  <ul className="divide-y divide-[var(--border)]" aria-label={t("chat.archivedChats")}>
                    {archivedConvs.map((c) => convRow(c))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {/* THREAD — on mobile an immersive full-screen sheet
              (WhatsApp-style): fixed over the whole visual viewport,
              full width and height, its height/top glued to
              visualViewport by the effect above so the keyboard
              shrinks the sheet instead of stranding the composer.
              On lg it is the split view's right column. Solid colors
              only: no gradients anywhere in the chat. */}
          <div
            className={`thread-in flex-col lg:flex lg:h-[600px] ${threadOpen ? "flex max-lg:fixed max-lg:inset-x-0 max-lg:top-0 max-lg:z-[66] max-lg:h-[100dvh] max-lg:bg-[var(--surface)] max-lg:shadow-[0_0_60px_rgba(9,13,19,0.35)]" : "hidden"}`}
            style={threadH !== null ? { height: `${threadH}px`, top: `${threadTop}px` } : undefined}
          >
            <div className="flex items-center gap-2.5 bg-[var(--navy)] px-3 py-3 text-white max-lg:pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5">
              <button
                type="button"
                onClick={() => setThreadOpen(false)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/12 text-white transition hover:bg-white/20 active:scale-90 lg:hidden"
                aria-label="Volver a conversaciones"
              >
                <ArrowLeft size={19} aria-hidden="true" />
              </button>
              <Avatar name={thread.data?.otherName ?? activeConv?.otherName ?? "?"} size={40} src={thread.data?.otherAvatarUrl ?? activeConv?.otherAvatarUrl ?? ""} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-extrabold leading-tight">{thread.data?.otherName ?? activeConv?.otherName ?? "Conversación"}</p>
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-white/75">
                  <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                    {thread.data?.otherOnline ? (
                      <>
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#3ddc97] opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-[#3ddc97]" />
                      </>
                    ) : (
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-white/40" />
                    )}
                  </span>
                  {/* Real presence from the server (heartbeat, 120 s):
                      En línea / Últ. vez HH:MM / Ausente — never a
                      static "En vivo" dot. */}
                  {thread.data ? presenceLabel(thread.data.otherOnline, thread.data.otherLastSeenAt) : "KYVA CONNECT"}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-[#9fe8c9]">
                  <Lock size={11} aria-hidden="true" /> {t("chat.e2ee")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setNotice(""); startCallMut.mutate("audio"); }}
                disabled={!thread.data?.canSend || !convKey || startCallMut.isPending}
                aria-label={t("call.startAudio")}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/12 text-white transition hover:bg-white/22 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Phone size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => { setNotice(""); startCallMut.mutate("video"); }}
                disabled={!thread.data?.canSend || !convKey || startCallMut.isPending}
                aria-label={t("call.startVideo")}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white shadow-[0_8px_20px_rgba(36,107,253,0.45)] transition hover:opacity-90 active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Video size={17} aria-hidden="true" />
              </button>
              {thread.data?.contractId && (
                <button type="button" onClick={() => shell.go({ name: "contracts" })} className="hidden shrink-0 rounded-full bg-white/15 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-white/25 sm:block">Ver contratación</button>
              )}
            </div>
            {suspendedBlocked && (
              <div className="border-b border-[var(--border)] bg-[var(--red-soft)] px-4 py-2.5" role="alert">
                <p className="text-[13px] font-extrabold text-[var(--red)]">{t("chat.suspendedBanner")}</p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--dim)]">{t("chat.suspendedBody")}</p>
              </div>
            )}
            {thread.data?.archived && (
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5">
                <p className="flex items-center gap-2 text-[13px] font-bold text-[var(--dim)]">
                  <Archive size={14} className="shrink-0" aria-hidden="true" /> {t("chat.archivedBanner")}
                </p>
                <button
                  type="button"
                  onClick={() => active !== null && unarchiveMut.mutate(active)}
                  disabled={unarchiveMut.isPending}
                  className="shrink-0 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-50"
                >
                  {t("chat.unarchiveChat")}
                </button>
              </div>
            )}
            {thread.data?.deleted && (
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5">
                <p className="flex items-center gap-2 text-[13px] font-bold text-[var(--dim)]">
                  <Trash2 size={14} className="shrink-0" aria-hidden="true" /> {t("chat.deletedBanner")}
                </p>
                <button
                  type="button"
                  onClick={() => active !== null && restoreMut.mutate(active)}
                  disabled={restoreMut.isPending}
                  className="shrink-0 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-50"
                >
                  {t("chat.restoreChat")}
                </button>
              </div>
            )}

            <div className="relative min-h-0 flex-1 overflow-hidden">
              <div
                ref={scrollRef}
                className={`h-full space-y-2 overflow-y-auto overscroll-contain bg-[var(--bg)] px-3.5 py-4 sm:px-5 ${afk ? "afk-blur" : "afk-clear"}`}
                aria-hidden={afk}
              >
                <div className="mx-auto flex max-w-md items-start gap-2 rounded-2xl bg-[var(--accent-soft)] px-3.5 py-2.5" role="note">
                  <Lock size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <p className="text-[11px] font-semibold leading-relaxed text-[var(--accent-strong)]">{t("chat.e2eeNote")}</p>
                </div>
                {thread.isPending && <p className="text-sm text-[var(--dim)]">Cargando mensajes…</p>}
                {thread.data && displayMessages.length === 0 && (
                  <div className="grid h-full place-items-center">
                    <p className="max-w-[240px] text-center text-sm leading-relaxed text-[var(--faint)]">Todavía no hay mensajes. Escribe el primero y la otra parte recibirá una notificación al instante.</p>
                  </div>
                )}
                {displayMessages.map((m) => (
                  <div key={m.id} className={`${m.mine ? "msg-in-mine" : "msg-in"} msg-row flex items-end gap-1.5 ${m.mine ? "flex-row-reverse" : "flex-row"}`}>
                    <div
                      className={`max-w-[82%] shadow-[0_4px_14px_rgba(16,24,32,0.08)] sm:max-w-[75%] ${
                        m.deletedForAll
                          ? "rounded-[20px] border border-dashed border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-[var(--dim)]"
                          : m.kind === "image" || m.kind === "document" || m.kind === "service" || m.kind === "charge" || m.kind === "call" || m.kind === "voice" || m.kind === "location"
                          ? "overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                          : m.mine
                            ? "rounded-[20px] rounded-br-md bg-[var(--accent)] px-3.5 py-2.5 text-white"
                            : "rounded-[20px] rounded-bl-md border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[var(--text)]"
                      }`}
                    >
                      {m.deletedForAll ? (
                        <>
                          <p className="flex items-center gap-1.5 text-sm italic leading-relaxed">
                            <Trash2 size={13} className="shrink-0" aria-hidden="true" /> {t("chat.deletedMessage")}
                          </p>
                          <p className="mt-1 text-right text-[10px] font-semibold text-[var(--faint)]">
                            {timeOf(m.createdAt)}
                          </p>
                        </>
                      ) : editingId === m.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (editDraft.trim() && convKey) editMut.mutate({ messageId: m.id, text: editDraft.trim() });
                          }}
                          className="w-[min(70vw,340px)] rounded-[20px] border border-[var(--accent)] bg-[var(--surface)] p-3 text-[var(--text)]"
                        >
                          <label htmlFor={`edit-msg-${m.id}`} className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent)]">{t("chat.editing")}</label>
                          <textarea
                            id={`edit-msg-${m.id}`}
                            {...FIELDS.editMessage.body}
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            rows={3}
                            className="mt-1.5 w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                          <span className="mt-2 flex gap-2">
                            <button type="submit" disabled={editMut.isPending || !editDraft.trim()} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-50">
                              <Check size={13} aria-hidden="true" /> {t("chat.edit")}
                            </button>
                            <button type="button" onClick={() => setEditingId(null)} className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-extrabold text-[var(--dim)] transition hover:bg-[var(--surface-2)]">
                              {t("crop.cancel")}
                            </button>
                          </span>
                        </form>
                      ) : m.kind === "image" ? (
                        <figure>
                          {m.imageUrl ? (
                            <img src={m.imageUrl} alt={m.plain || t("chat.photoPreview")} className="max-h-72 w-full object-cover" loading="lazy" />
                          ) : (
                            <span className="grid h-40 w-56 place-items-center bg-[var(--surface-2)] text-[var(--faint)]"><Camera size={26} aria-hidden="true" /></span>
                          )}
                          <figcaption className="px-3.5 py-2.5">
                            {m.undecryptable ? (
                              <span className="flex items-center gap-1.5 text-sm italic text-[var(--dim)]"><Lock size={13} aria-hidden="true" /> {t("chat.undecryptable")}</span>
                            ) : m.plain ? (
                              <span className="whitespace-pre-line text-sm leading-relaxed">{m.plain}</span>
                            ) : null}
                            <span className="mt-1 block text-right text-[10px] font-semibold text-[var(--faint)]">
                              {timeOf(m.createdAt)}{m.mine && (m.read ? " · Leído" : " · Enviado")}
                            </span>
                          </figcaption>
                        </figure>
                      ) : m.kind === "document" ? (
                        <div className="w-[min(72vw,320px)] px-3.5 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                              <DocTypeIcon mime={m.fileMime} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-extrabold leading-snug text-[var(--text)]" title={m.fileName || t("chat.document")}>{m.fileName || t("chat.document")}</span>
                              <span className="block text-[11px] font-semibold text-[var(--faint)]">
                                {[fmtFileSize(m.fileSize), docTypeLabel(m.fileMime)].filter(Boolean).join(" · ") || t("chat.document")}
                              </span>
                            </span>
                          </div>
                          {m.fileUrl ? (
                            <a
                              href={m.fileUrl}
                              download={m.fileName || undefined}
                              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
                            >
                              <Download size={14} aria-hidden="true" /> {t("chat.documentDownload")}
                            </a>
                          ) : (
                            <p className="mt-2.5 text-center text-xs font-semibold text-[var(--faint)]">{t("chat.document")}</p>
                          )}
                          <p className="mt-1.5 text-right text-[10px] font-semibold text-[var(--faint)]">
                            {timeOf(m.createdAt)}{m.mine && (m.read ? " · Leído" : " · Enviado")}
                          </p>
                        </div>
                      ) : m.kind === "service" ? (
                        <div className="w-[min(72vw,320px)]">
                          <div className="flex items-center gap-2 bg-[var(--accent-soft)] px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">
                            <Briefcase size={13} aria-hidden="true" /> {t("chat.offerCard")}
                          </div>
                          <div className="px-3.5 py-3">
                            <p className="text-sm font-extrabold leading-snug text-[var(--text)]">{m.serviceTitle || m.plain}</p>
                            <p className="mt-1 text-lg font-extrabold text-[var(--text)]">{money(m.servicePrice)}</p>
                            <p className="mt-0.5 text-[10px] font-semibold text-[var(--faint)]">
                              {timeOf(m.createdAt)}{m.mine && (m.read ? " · Leído" : " · Enviado")}
                            </p>
                            {!m.mine && m.serviceId > 0 && (
                              <button
                                type="button"
                                disabled={hireMut.isPending}
                                onClick={() => hireMut.mutate({ serviceId: m.serviceId, title: m.serviceTitle, price: m.servicePrice })}
                                className="mt-2.5 w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
                              >
                                {t("chat.hireNow")}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : m.kind === "charge" ? (
                        <div className="w-[min(72vw,320px)]">
                          <div className="flex items-center gap-2 bg-[var(--navy)] px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wide text-white">
                            <CircleDollarSign size={13} aria-hidden="true" /> {t("chat.chargeCard")}
                          </div>
                          <div className="px-3.5 py-3">
                            <p className="text-sm font-extrabold leading-snug text-[var(--text)]">{m.serviceTitle}</p>
                            <p className="mt-1 text-lg font-extrabold text-[var(--text)]">{money(m.chargeAmount)}</p>
                            {(m.chargeScope || m.chargeDeliverables || m.chargeDeliveryDate) && (
                              <dl className="mt-2 space-y-1.5 border-t border-[var(--border)] pt-2 text-left">
                                {m.chargeScope && (
                                  <div>
                                    <dt className="text-[10px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("chat.chargeScopeLabel")}</dt>
                                    <dd className="whitespace-pre-line text-[13px] leading-snug text-[var(--dim)]">{m.chargeScope}</dd>
                                  </div>
                                )}
                                {m.chargeDeliverables && (
                                  <div>
                                    <dt className="text-[10px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("chat.chargeDeliverablesLabel")}</dt>
                                    <dd className="whitespace-pre-line text-[13px] leading-snug text-[var(--dim)]">{m.chargeDeliverables}</dd>
                                  </div>
                                )}
                                {m.chargeDeliveryDate && (
                                  <div className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--text)]">
                                    <CalendarClock size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                                    {t("chat.chargeDeliveryLabel")}: {fmtDate(`${m.chargeDeliveryDate}T00:00:00`)}
                                  </div>
                                )}
                              </dl>
                            )}
                            <p className="mt-1 flex items-center justify-between gap-2">
                              <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-extrabold ${m.chargeStatus === "pending_payment" ? "bg-[var(--chat-blue-soft)] text-[var(--chat-blue)]" : "bg-[var(--green-soft)] text-[var(--green)]"}`}>
                                {m.chargeStatus === "pending_payment" ? t("chat.pendingPay") : m.chargeStatus ? contractStatus(m.chargeStatus).label : ""}
                              </span>
                              <span className="text-[10px] font-semibold text-[var(--faint)]">{timeOf(m.createdAt)}</span>
                            </p>
                            {!m.mine && m.chargeStatus === "pending_payment" && m.contractId > 0 && (
                              <button
                                type="button"
                                onClick={() => shell.go({ name: "checkout", kind: "contract", contractId: m.contractId, title: m.serviceTitle, amount: m.chargeAmount })}
                                className="mt-2.5 w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
                              >
                                {t("chat.payNow")}
                              </button>
                            )}
                            {m.chargeStatus && m.chargeStatus !== "pending_payment" && (
                              <button type="button" onClick={() => shell.go({ name: "contracts" })} className="mt-2.5 w-full rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)]">
                                {t("chat.viewInContracts")}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : m.kind === "location" ? (
                        <div className="w-[min(72vw,320px)]">
                          <div className="flex items-center gap-2 bg-[var(--green)] px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wide text-white">
                            <MapPin size={13} aria-hidden="true" /> {t("chat.locationCard")}
                          </div>
                          <div className="px-3.5 py-3">
                            <p className="text-sm font-extrabold leading-snug text-[var(--text)]">{m.locationLabel || m.plain || t("chat.locationCard")}</p>
                            {m.locationAddress && <p className="mt-0.5 text-[13px] leading-snug text-[var(--dim)]">{m.locationAddress}</p>}
                            {m.locationCapturedAt && (
                              <p className="mt-1 text-[11px] font-semibold leading-relaxed tabular-nums text-[var(--dim)]">
                                <span className="font-extrabold text-[var(--green)]">{t("chat.locationLive")}</span>
                                {" · "}{m.locationLat.toFixed(6)}, {m.locationLng.toFixed(6)}
                                {m.locationAccuracyM > 0 && <> · {t("chat.locationAccuracy")} ±{Math.round(m.locationAccuracyM)} m</>}
                                {" · "}{timeOf(m.locationCapturedAt)}
                              </p>
                            )}
                            <p className="mt-0.5 text-[10px] font-semibold text-[var(--faint)]">
                              {timeOf(m.createdAt)}{m.mine && (m.read ? " · Leído" : " · Enviado")}
                            </p>
                            {m.locationMapsUrl && (
                              <a
                                href={m.locationMapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
                              >
                                <MapPin size={14} aria-hidden="true" /> {t("chat.openMaps")}
                              </a>
                            )}
                          </div>
                        </div>
                      ) : m.kind === "call" ? (
                        <div className="w-[min(72vw,320px)]">
                          <div className="flex items-center gap-2 bg-[var(--navy)] px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-wide text-white">
                            {m.callKind === "video" ? <Video size={13} aria-hidden="true" /> : <Phone size={13} aria-hidden="true" />}
                            {m.callKind === "video" ? t("call.video") : t("call.audio")}
                          </div>
                          <div className="px-3.5 py-3">
                            <p className="flex items-center gap-1.5 text-sm font-bold leading-snug text-[var(--text)]">
                              {m.callOutcome === "missed" ? (
                                <PhoneMissed size={14} className="shrink-0 text-[var(--red)]" aria-hidden="true" />
                              ) : (
                                <PhoneOff size={14} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />
                              )}
                              {m.callOutcome === "ringing"
                                ? t("call.ringingLabel")
                                : m.callOutcome === "active"
                                  ? t("call.activeLabel")
                                  : m.callOutcome === "missed"
                                    ? t("call.missed")
                                    : m.callOutcome === "rejected"
                                      ? t("call.rejectedLabel")
                                      : m.callOutcome === "cancelled"
                                        ? t("call.cancelledLabel")
                                        : t("call.ended")}
                              {m.callOutcome === "ended" && m.callDurationSec > 0 && (
                                <span className="font-extrabold text-[var(--accent)]">· {fmtCallDuration(m.callDurationSec)}</span>
                              )}
                            </p>
                            <p className="mt-0.5 text-[10px] font-semibold text-[var(--faint)]">{timeOf(m.createdAt)}</p>
                            {m.conferenceId > 0 && (
                              <button
                                type="button"
                                onClick={() => shell.go({ name: "contracts" })}
                                className="mt-2.5 w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
                              >
                                {t("call.cardViewSummary")}
                              </button>
                            )}
                          </div>
                        </div>
                      ) : m.kind === "voice" ? (
                        <VoiceBubble
                          id={m.id}
                          url={m.audioUrl}
                          durationSec={m.voiceDurationSec}
                          transcript={m.plain}
                          undecryptable={m.undecryptable}
                          timeLabel={`${timeOf(m.createdAt)}${m.mine ? (m.read ? " · Leído" : " · Enviado") : ""}`}
                          canTranscribe={!m.undecryptable && !!convKey && m.id > 0 && !!m.audioUrl}
                          onTranscribe={() => transcribeVoiceNote(m)}
                        />
                      ) : m.undecryptable ? (
                        <p className="flex items-center gap-1.5 text-sm italic leading-relaxed opacity-80">
                          <Lock size={13} className="shrink-0" aria-hidden="true" /> {t("chat.undecryptable")}
                        </p>
                      ) : (
                        <>
                          <p className="whitespace-pre-line text-sm leading-relaxed">{m.plain}</p>
                          <p className={`mt-1 text-right text-[10px] font-semibold ${m.mine ? "text-white/70" : "text-[var(--faint)]"}`}>
                            {timeOf(m.createdAt)}
                            {m.edited && ` · ${t("chat.edited")}`}
                            {m.mine && (m.read ? " · Leído" : " · Enviado")}
                          </p>
                        </>
                      )}
                    </div>
                    {m.mine && editingId !== m.id && m.kind !== "image" && m.kind !== "document" && m.kind !== "call" && m.kind !== "voice" && m.kind !== "location" && m.id > 0 && (
                      <button
                        type="button"
                        onClick={() => { setEditingId(m.id); setEditDraft(m.plain); setNotice(""); }}
                        aria-label={`${t("chat.edit")} — ${timeOf(m.createdAt)}`}
                        className="msg-actions grid h-[45px] w-[45px] shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] shadow-sm transition hover:text-[var(--accent)] active:scale-90"
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                    )}
                    {editingId !== m.id && m.id > 0 && !m.deletedForAll && (
                      <button
                        type="button"
                        onClick={() => { setDeleteMsg({ id: m.id, mine: m.mine, kind: m.kind }); setNotice(""); }}
                        aria-label={`${t("chat.deleteMessage")} — ${timeOf(m.createdAt)}`}
                        className="msg-actions grid h-[45px] w-[45px] shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] shadow-sm transition hover:text-[var(--red)] active:scale-90"
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* AFK lock notice — pointer-events off so the very
                  movement that wakes the user passes through. */}
              {afk && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center px-6" role="status">
                  <div className="menu-in max-w-xs rounded-[24px] border border-[var(--border)] bg-[var(--surface)] px-5 py-5 text-center shadow-[0_24px_60px_rgba(9,13,19,0.35)]">
                    <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-[var(--navy)] text-white">
                      <Lock size={20} aria-hidden="true" />
                    </span>
                    <p className="mt-3 text-sm font-extrabold text-[var(--text)]">{t("chat.afkTitle")}</p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">{t("chat.afkBody")}</p>
                  </div>
                </div>
              )}
            </div>

            {/* COMPOSER DOCK — always mounted at the foot of the
                thread: above the mobile bottom navigation, clear of
                the safe area, and still on screen (disabled, with the
                reason explained inside it) when sending is blocked.
                It is never swapped out for a bare notice. */}
            <div className="relative z-10 max-h-[88%] shrink-0 overflow-y-auto overscroll-contain border-t border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 pb-safe sm:px-5">
                <div>
                  {/* BUY PANEL — a direct conversation locked for lack
                      of a purchase shows the provider's shop right in
                      the dock: the default consultation first, then
                      the rest of the portfolio, each with its buy
                      button (the regular hire → checkout flow). */}
                  {purchaseBlocked && thread.data?.myRole === "client" && (
                    <div className="panel-in mb-3 rounded-3xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
                      <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">
                        <Lock size={13} aria-hidden="true" /> {t("gate.unlockTitle")}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">{t("gate.unlockHint")}</p>
                      {thread.data.shopServices.length === 0 ? (
                        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("gate.noServices")}</p>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {thread.data.shopServices.map((s, i) => (
                            <li key={s.id} className={`w-full rounded-2xl border bg-[var(--surface)] px-3.5 py-2.5 ${i === 0 ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
                              {/* Same fix as the public gate modal: the
                                  default marker is a small single-line
                                  soft pill on its own row, never inside
                                  the title column. */}
                              {i === 0 && (
                                <span className="mb-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-2 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent)]">
                                  <Sparkles size={10} aria-hidden="true" /> {t("gate.default")}
                                </span>
                              )}
                              <span className="flex w-full items-center justify-between gap-3">
                                <span className="min-w-0">
                                  <span className={`block text-sm font-bold text-[var(--text)] ${i === 0 ? "line-clamp-2 leading-snug" : "truncate"}`}>{s.title}</span>
                                  {s.deliveryTime && <span className="block text-[11px] font-medium text-[var(--faint)]">{s.deliveryTime}</span>}
                                </span>
                                <span className="flex shrink-0 items-center gap-2.5">
                                  <span className="text-sm font-extrabold text-[var(--accent)]">{moneyShort(s.price)}</span>
                                  <button
                                    type="button"
                                    disabled={hireMut.isPending}
                                    onClick={() => hireMut.mutate({ serviceId: s.id, title: s.title, price: s.price })}
                                    className="whitespace-nowrap rounded-full bg-[var(--accent)] px-3.5 py-2 text-[13px] font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-50"
                                  >
                                    {t("chat.hireNow")}
                                  </button>
                                </span>
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {thread.data.shopProfileId > 0 && (
                        <button type="button" onClick={() => shell.go({ name: "professional", profileId: thread.data!.shopProfileId })} className="mt-2.5 text-[13px] font-bold text-[var(--accent)] transition hover:underline">
                          {t("gate.viewProfile")}
                        </button>
                      )}
                    </div>
                  )}
                  {!composerBlocked && panel === "offer" && (
                    <div className="panel-in mb-3 rounded-3xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
                      <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">
                        <Briefcase size={13} aria-hidden="true" /> {t("chat.yourServices")}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">{t("chat.offerHint")}</p>
                      {myServices.isPending && <p className="mt-2 text-sm text-[var(--dim)]">Cargando…</p>}
                      {myServices.data && myServices.data.services.filter((s) => s.active).length === 0 && (
                        <p className="mt-2 text-sm text-[var(--dim)]">{t("chat.noServices")}</p>
                      )}
                      <ul className="mt-2 space-y-1.5">
                        {myServices.data?.services.filter((s) => s.active).map((s) => (
                          <li key={s.id}>
                            <button
                              type="button"
                              disabled={offerMut.isPending || !convKey}
                              onClick={() => offerMut.mutate({ id: s.id, title: s.title })}
                              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-left transition hover:border-[var(--accent)] active:scale-[0.99] disabled:opacity-50"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-bold text-[var(--text)]">{s.title}</span>
                                {s.deliveryTime && <span className="block text-[11px] font-medium text-[var(--faint)]">{s.deliveryTime}</span>}
                              </span>
                              <span className="shrink-0 text-sm font-extrabold text-[var(--accent)]">{moneyShort(s.price)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {!composerBlocked && panel === "charge" && (
                    <form
                      className="panel-in mb-3 rounded-3xl border border-[var(--border)] bg-[var(--bg)] p-3.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (chargeForm.title.trim().length >= 3 && Number(chargeForm.amount) > 0 && convKey) chargeMut.mutate();
                      }}
                    >
                      <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">
                        <CircleDollarSign size={13} aria-hidden="true" /> {t("chat.chargeProject")}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">{t("chat.chargeOptionalHint")}</p>
                      <div className="mt-2.5 grid gap-2 sm:grid-cols-[1fr_130px]">
                        <div>
                          <label htmlFor="charge-title" className="sr-only">{t("chat.chargeTitlePh")}</label>
                          <input
                            id="charge-title"
                            {...FIELDS.sendChatCharge.title}
                            value={chargeForm.title}
                            onChange={(e) => setChargeForm({ ...chargeForm, title: e.target.value })}
                            placeholder={t("chat.chargeTitlePh")}
                            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                        <div>
                          <label htmlFor="charge-amount" className="sr-only">{t("chat.chargeAmountPh")}</label>
                          <input
                            id="charge-amount"
                            {...FIELDS.sendChatCharge.amount}
                            type="number"
                            inputMode="numeric"
                            value={chargeForm.amount}
                            onChange={(e) => setChargeForm({ ...chargeForm, amount: e.target.value })}
                            placeholder={t("chat.chargeAmountPh")}
                            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                      </div>
                      <div className="mt-2">
                        <label htmlFor="charge-scope" className="sr-only">{t("chat.chargeScopePh")}</label>
                        <textarea
                          id="charge-scope"
                          {...FIELDS.sendChatCharge.scope}
                          value={chargeForm.scope}
                          onChange={(e) => setChargeForm({ ...chargeForm, scope: e.target.value })}
                          placeholder={t("chat.chargeScopePh")}
                          rows={2}
                          className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                      <div className="mt-2">
                        <label htmlFor="charge-deliverables" className="sr-only">{t("chat.chargeDeliverablesPh")}</label>
                        <textarea
                          id="charge-deliverables"
                          {...FIELDS.sendChatCharge.deliverables}
                          value={chargeForm.deliverables}
                          onChange={(e) => setChargeForm({ ...chargeForm, deliverables: e.target.value })}
                          placeholder={t("chat.chargeDeliverablesPh")}
                          rows={2}
                          className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                      <div className="mt-2">
                        <label htmlFor="charge-delivery-date" className="block text-xs font-bold text-[var(--dim)]">{t("chat.chargeDeliveryDate")}</label>
                        <input
                          id="charge-delivery-date"
                          {...FIELDS.sendChatCharge.deliveryDate}
                          type="date"
                          value={chargeForm.deliveryDate}
                          onChange={(e) => setChargeForm({ ...chargeForm, deliveryDate: e.target.value })}
                          className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={chargeMut.isPending || !convKey || chargeForm.title.trim().length < 3 || !(Number(chargeForm.amount) > 0)}
                        className="mt-2.5 w-full rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
                      >
                        {t("chat.chargeSend")}
                      </button>
                    </form>
                  )}
                  {!composerBlocked && panel === "location" && (
                    <form
                      className="panel-in mb-3 rounded-3xl border border-[var(--border)] bg-[var(--bg)] p-3.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!convKey) return;
                        if (!locCoords && !locForm.mapsUrl.trim()) { setNotice(t("chat.locationNeedUrl")); return; }
                        setNotice("");
                        locationMut.mutate();
                      }}
                    >
                      <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">
                        <MapPin size={13} aria-hidden="true" /> {t("chat.locationTitle")}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">{t("chat.locationHint")}</p>
                      {shell.profile?.mapsUrl && (
                        <button
                          type="button"
                          disabled={locationMut.isPending || !convKey}
                          onClick={() => {
                            setLocForm({
                              label: shell.profile!.businessName || shell.profile!.headline || t("chat.locationCard"),
                              address: shell.profile!.officeAddress || shell.profile!.location || "",
                              mapsUrl: shell.profile!.mapsUrl,
                            });
                            setLocCoords(null);
                            setLocError("");
                          }}
                          className="mt-2.5 w-full rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-left text-[13px] font-extrabold text-[var(--accent-strong)] transition hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
                        >
                          {t("chat.locationFromProfile")} · {shell.profile.officeAddress || shell.profile.location}
                        </button>
                      )}
                      <div className="mt-2.5 grid gap-2">
                        <div>
                          <label htmlFor="loc-label" className="sr-only">{t("chat.locationLabelPh")}</label>
                          <input
                            id="loc-label"
                            {...FIELDS.sendChatLocation.label}
                            value={locForm.label}
                            onChange={(e) => setLocForm({ ...locForm, label: e.target.value })}
                            placeholder={t("chat.locationLabelPh")}
                            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                        <div>
                          <label htmlFor="loc-address" className="sr-only">{t("chat.locationAddressPh")}</label>
                          <input
                            id="loc-address"
                            {...FIELDS.sendChatLocation.address}
                            value={locForm.address}
                            onChange={(e) => setLocForm({ ...locForm, address: e.target.value })}
                            placeholder={t("chat.locationAddressPh")}
                            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                        <div>
                          <label htmlFor="loc-url" className="sr-only">{t("chat.locationUrlPh")}</label>
                          <input
                            id="loc-url"
                            {...FIELDS.sendChatLocation.mapsUrl}
                            value={locCoords ? `${locCoords.lat.toFixed(6)}, ${locCoords.lng.toFixed(6)}` : locForm.mapsUrl}
                            onChange={(e) => { setLocCoords(null); setLocForm({ ...locForm, mapsUrl: e.target.value }); }}
                            placeholder={t("chat.locationUrlPh")}
                            inputMode="url"
                            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                          />
                        </div>
                      </div>
                      {/* LIVE GPS STATE — while searching, the panel
                          says so; with a fix, it shows the exact point,
                          its accuracy and the capture time that will
                          be sent; on failure it explains, right here,
                          what happened and how to fix it. */}
                      {locBusy && (
                        <p className="mt-2.5 flex items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-[13px] font-bold text-[var(--accent-strong)]" role="status">
                          <span className="dot-ring h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden="true" />
                          {t("chat.locationSearching")}
                        </p>
                      )}
                      {!locBusy && locCoords && (
                        <div className="panel-in mt-2.5 rounded-xl border border-[var(--green)] bg-[var(--green-soft)] px-3.5 py-2.5" role="status">
                          <p className="flex items-center gap-1.5 text-[13px] font-extrabold text-[var(--text)]">
                            <MapPin size={14} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> {t("chat.locationReady")}
                          </p>
                          <p className="mt-1 text-xs font-semibold tabular-nums text-[var(--dim)]">
                            {locCoords.lat.toFixed(6)}, {locCoords.lng.toFixed(6)} · {t("chat.locationAccuracy")} ±{Math.max(1, Math.round(locCoords.accuracy))} m · {new Date(locCoords.at).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" })}
                          </p>
                        </div>
                      )}
                      {locError && (
                        <p className="mt-2.5 rounded-xl bg-[var(--red-soft)] px-3.5 py-2.5 text-[13px] font-semibold leading-relaxed text-[var(--red)]" role="alert">{locError}</p>
                      )}
                      <button
                        type="button"
                        disabled={locBusy}
                        onClick={useMyLocation}
                        className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-[13px] font-extrabold text-[var(--text)] transition hover:border-[var(--accent)] active:scale-95 disabled:opacity-50"
                      >
                        <MapPin size={14} className="text-[var(--accent)]" aria-hidden="true" />
                        {locBusy ? t("chat.locationSearching") : locCoords ? t("chat.locationRefresh") : t("chat.locationUseMine")}
                      </button>
                      <button
                        type="submit"
                        disabled={locationMut.isPending || !convKey}
                        className="mt-2.5 w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
                      >
                        {t("chat.locationSend")}
                      </button>
                    </form>
                  )}

                  {/* COMPOSER — roomy, solid, with the chat's tools
                      built in: photo (with crop), service offers and
                      charges live one tap away from the text field.
                      When sending is blocked the whole card stays
                      visible in a disabled state and the reason is
                      explained in a strip INSIDE the composer. */}
                  {/* VOICE CONSENT — tapping the mic opens this panel
                      BEFORE anything records: live transcription is
                      done by the browser's own speech service (in
                      Chrome, Google), so the sender chooses, with the
                      recipient named, whether this note's audio goes
                      there or the note records voice-only. Nothing is
                      captured while this panel is up. */}
                  {voiceAsk && recPhase === "idle" && (
                    <div className="panel-in rounded-[26px] border border-[var(--accent)] bg-[var(--bg)] p-4 shadow-[0_14px_36px_rgba(36,107,253,0.16)]" role="dialog" aria-label={t("chat.voiceConsentTitle")}>
                      <p className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white">
                          <Mic size={16} aria-hidden="true" />
                        </span>
                        {t("chat.voiceConsentTitle")}
                      </p>
                      <p className="mt-2 text-[13px] leading-relaxed text-[var(--dim)]">{t("chat.voiceConsentBody")}</p>
                      <div className="mt-3 grid gap-2">
                        <button
                          type="button"
                          onClick={() => void startVoice(true)}
                          className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99]"
                        >
                          {t("chat.voiceWithTranscript")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void startVoice(false)}
                          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] transition hover:border-[var(--accent)] active:scale-[0.99]"
                        >
                          {t("chat.voiceWithoutTranscript")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setVoiceAsk(false)}
                          className="w-full rounded-xl px-4 py-2 text-sm font-bold text-[var(--dim)] transition hover:text-[var(--text)] active:scale-[0.99]"
                        >
                          {t("chat.voiceCancel")}
                        </button>
                      </div>
                    </div>
                  )}
                  {/* VOICE RECORDER — while a note is being recorded
                      (or sent) this panel takes the composer's place:
                      a live mic wave that dances with the sender's
                      voice, the running timer, and the LIVE transcript
                      writing itself word by word under a green live
                      dot. Discard throws the take away; send uploads
                      the clip with its transcript encrypted. */}
                  {recPhase !== "idle" && (
                    <div className="panel-in rounded-[26px] border border-[var(--accent)] bg-[var(--bg)] p-3 shadow-[0_14px_36px_rgba(36,107,253,0.16)]" role="status" aria-label={t("chat.recording")}>
                      <div className="flex items-center gap-3">
                        <span className="voice-ring relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--red)] text-white">
                          <Mic size={19} aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                            <span className="rec-dot h-2 w-2 shrink-0 rounded-full bg-[var(--red)]" aria-hidden="true" />
                            {recPhase === "sending" ? t("chat.voiceSending") : t("chat.recording")}
                            <span className="tabular-nums text-[var(--accent)]">{fmtVoiceTime(recSeconds)} / {fmtVoiceTime(MAX_VOICE_SEC)}</span>
                          </p>
                          <div className="mt-1 flex h-6 items-center gap-[3px]" aria-hidden="true">
                            {voiceWave(7, 28).map((p, i) => (
                              <span
                                key={i}
                                className="voice-live-bar w-[3px] rounded-full bg-[var(--accent)]"
                                style={{ height: "22px", transform: `scaleY(${Math.max(0.08, Math.min(1, recLevel * (0.35 + p)))}` }}
                              />
                            ))}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => stopVoice(false)}
                          disabled={recPhase === "sending"}
                          aria-label={t("chat.voiceDiscard")}
                          className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--red)] transition hover:bg-[var(--red-soft)] active:scale-90 disabled:opacity-40"
                        >
                          <Trash2 size={17} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => stopVoice(true)}
                          disabled={recPhase === "sending"}
                          aria-label={t("chat.voiceSend")}
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white shadow-[0_10px_22px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-90 disabled:opacity-40"
                        >
                          <Send size={18} aria-hidden="true" />
                        </button>
                      </div>
                      <div className="mt-3 rounded-2xl bg-[var(--surface)] px-3.5 py-2.5">
                        <p className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wide text-[var(--accent)]">
                          {recTranscriptOn && <span className="dot-ring h-1.5 w-1.5 rounded-full bg-[var(--green)]" aria-hidden="true" />}
                          {recTranscriptOn ? t("chat.liveTranscript") : t("chat.voiceTranscript")}
                        </p>
                        {!recTranscriptOn ? (
                          <p className="mt-1 text-[13px] italic leading-relaxed text-[var(--faint)]">{t("chat.voiceTranscriptOff")}</p>
                        ) : recogUnsupported ? (
                          <p className="mt-1 text-[13px] italic leading-relaxed text-[var(--faint)]">{t("chat.voiceNoTranscript")}</p>
                        ) : recFinal || recInterim ? (
                          <p className="mt-1 text-sm leading-relaxed text-[var(--text)]" aria-live="polite">
                            {recFinal}
                            {recInterim && <span className="italic text-[var(--faint)]">{recFinal ? " " : ""}{recInterim}</span>}
                            <span className="type-caret ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 bg-[var(--accent)]" aria-hidden="true" />
                          </p>
                        ) : (
                          <p className="mt-1 text-[13px] leading-relaxed text-[var(--faint)]">{t("chat.voiceHint")}</p>
                        )}
                      </div>
                    </div>
                  )}
                  <form onSubmit={submit} aria-disabled={composerBlocked || undefined} className={`${recPhase !== "idle" || voiceAsk ? "hidden" : ""} rounded-[26px] border border-[var(--border)] bg-[var(--bg)] p-2 shadow-[0_10px_30px_rgba(16,24,32,0.07)] transition-[border-color,box-shadow] duration-300 ${composerBlocked ? "" : "focus-within:border-[var(--accent)] focus-within:shadow-[0_14px_38px_rgba(36,107,253,0.20)]"}`}>
                    {composerBlocked && (
                      <div className={`mb-1.5 flex items-start gap-2.5 rounded-[20px] px-3.5 py-3 ${planBlocked || purchaseBlocked ? "bg-[var(--chat-blue-soft)]" : suspendedBlocked ? "bg-[var(--red-soft)]" : "bg-[var(--accent-soft)]"}`} role="status">
                        <Lock size={16} className={`mt-0.5 shrink-0 ${planBlocked || purchaseBlocked ? "text-[var(--chat-blue)]" : suspendedBlocked ? "text-[var(--red)]" : "text-[var(--accent)]"}`} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          {suspendedBlocked ? (
                            <>
                              <p className="text-[13px] font-extrabold leading-snug text-[var(--text)]">{t("chat.suspendedBanner")}</p>
                              <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--dim)]">{t("chat.suspendedBody")}</p>
                            </>
                          ) : purchaseBlocked ? (
                            <>
                              <p className="text-[13px] font-extrabold leading-snug text-[var(--text)]">{t("gate.chatTitle")}</p>
                              <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--dim)]">
                                {thread.data?.myRole === "client" ? t("gate.chatBodyClient") : t("gate.chatBodyPro")}
                              </p>
                            </>
                          ) : planBlocked ? (
                            <>
                              <p className="text-[13px] font-extrabold leading-snug text-[var(--text)]">La mensajería privada requiere {thread.data?.needsPlan} activo</p>
                              <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--dim)]">$75 MXN al mes (precio final con IVA incluido). Leer la conversación siempre es gratis; la membresía desbloquea escribir y responder.</p>
                              <button type="button" onClick={() => shell.go({ name: "plans" })} className="mt-2 rounded-lg bg-[var(--navy)] px-3.5 py-2 text-[13px] font-bold text-white transition hover:opacity-90 active:scale-[0.98]">Activar mi membresía</button>
                            </>
                          ) : (
                            <>
                              <p className="text-[13px] font-extrabold leading-snug text-[var(--text)]">{t("chat.e2ee")}</p>
                              <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--dim)]">{t("chat.e2eePending")}</p>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                    <label htmlFor="chat-input" className="sr-only">Escribe un mensaje</label>
                    <textarea
                      id="chat-input"
                      disabled={composerBlocked}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onFocus={() => {
                        // Re-anchor once the keyboard has settled:
                        // the sheet shrinks with the visual viewport
                        // and the newest message (with the composer
                        // right under it) must stay in view.
                        window.setTimeout(() => {
                          const el = scrollRef.current;
                          if (el) el.scrollTop = el.scrollHeight;
                        }, 380);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          if (draft.trim() && convKey) {
                            setNotice("");
                            send.mutate(draft.trim());
                          }
                        }
                      }}
                      placeholder="Escribe un mensaje…"
                      rows={1}
                      {...FIELDS.sendMessage.body}
                      className="max-h-32 min-h-[44px] w-full resize-none bg-transparent px-3 pt-2.5 text-sm leading-relaxed text-[var(--text)] outline-none placeholder:text-[var(--faint)] disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <div className="flex items-center gap-1.5 px-1 pb-0.5">
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={composerBlocked}
                        className="sr-only"
                        aria-label={t("chat.attachPhoto")}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f) setChatCrop(f);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        disabled={composerBlocked}
                        aria-label={t("chat.attachPhoto")}
                        className="grid h-10 w-10 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--accent)] active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--dim)]"
                      >
                        <ImagePlus size={19} aria-hidden="true" />
                      </button>
                      <input
                        ref={docRef}
                        type="file"
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip"
                        disabled={composerBlocked}
                        className="sr-only"
                        aria-label={t("chat.attachDocument")}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (f && !docMut.isPending) docMut.mutate(f);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => docRef.current?.click()}
                        disabled={composerBlocked || docMut.isPending}
                        aria-label={t("chat.attachDocument")}
                        className="grid h-10 w-10 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--accent)] active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--dim)]"
                      >
                        <Paperclip size={19} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPanel(panel === "offer" ? "none" : "offer")}
                        disabled={composerBlocked}
                        aria-label={t("chat.offerService")}
                        aria-pressed={panel === "offer"}
                        className={`grid h-10 w-10 place-items-center rounded-full transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${panel === "offer" ? "bg-[var(--accent)] text-white" : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]"}`}
                      >
                        <Briefcase size={19} aria-hidden="true" />
                      </button>
                      {canCharge && (
                        <button
                          type="button"
                          onClick={() => setPanel(panel === "charge" ? "none" : "charge")}
                          disabled={composerBlocked}
                          aria-label={t("chat.charge")}
                          aria-pressed={panel === "charge"}
                          className={`grid h-10 w-10 place-items-center rounded-full transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${panel === "charge" ? "bg-[var(--navy)] text-white" : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]"}`}
                        >
                          <CircleDollarSign size={19} aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPanel(panel === "location" ? "none" : "location")}
                        disabled={composerBlocked}
                        aria-label={t("chat.shareLocation")}
                        aria-pressed={panel === "location"}
                        className={`grid h-10 w-10 place-items-center rounded-full transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 ${panel === "location" ? "bg-[var(--accent)] text-white" : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--accent)]"}`}
                      >
                        <MapPin size={19} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          // With a speech service available, the tap
                          // only OPENS the consent choice — recording
                          // (and any audio leaving the device) waits
                          // for the sender's explicit pick. Without
                          // one, the note simply records voice-only.
                          if (speechRecogAvailable()) {
                            setNotice("");
                            setPanel("none");
                            setVoiceAsk(true);
                          } else {
                            void startVoice(false);
                          }
                        }}
                        disabled={composerBlocked || recPhase !== "idle"}
                        aria-label={t("chat.recordVoice")}
                        className="grid h-10 w-10 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--accent)] active:scale-90 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-[var(--dim)]"
                      >
                        <Mic size={19} aria-hidden="true" />
                      </button>
                      <span className="flex-1" />
                      <button
                        type="submit"
                        disabled={send.isPending || !draft.trim() || !convKey || composerBlocked}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white shadow-[0_10px_22px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-90 disabled:opacity-40"
                        aria-label="Enviar mensaje"
                      >
                        <Send size={18} aria-hidden="true" />
                      </button>
                    </div>
                  </form>
                </div>
              {notice && <p className="mt-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{notice}</p>}
            </div>

          </div>
        </div>
      )}

      {/* PHOTO CROPPER — rendered at the Chat root, NOT inside the
          thread: the thread carries the thread-in transform
          animation, and a transformed ancestor becomes the containing
          block for position:fixed descendants, which squeezed this
          dialog into the thread's box instead of the viewport
          (part of the crop distortion bug, 2026-12-10). */}
      {chatCrop && (
        <ImageCropper
          file={chatCrop}
          aspect={4 / 3}
          outW={1200}
          outH={900}
          title={t("crop.chatTitle")}
          hint={t("crop.hint")}
          confirmLabel={t("crop.confirm")}
          cancelLabel={t("crop.cancel")}
          onCancel={() => setChatCrop(null)}
          onDone={(img) => imageMut.mutate(img)}
        />
      )}

      {/* INCOMING CALL — rings over the inbox/thread until answered,
          rejected or missed (75 s server-side). Sits above the mobile
          bottom navigation and respects the safe area. */}
      {incomingCall && !callSession && (
        <div className="fixed inset-x-0 bottom-24 z-[80] flex justify-center px-4 pb-safe sm:bottom-8" role="alertdialog" aria-label={incomingCall.kind === "video" ? t("call.incomingVideo") : t("call.incomingAudio")}>
          <div className="call-ring menu-in w-full max-w-sm rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[0_24px_60px_rgba(9,13,19,0.35)]">
            <div className="flex items-center gap-3">
              <Avatar name={incomingCall.otherName} size={48} src={incomingCall.otherAvatarUrl} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-extrabold text-[var(--text)]">{incomingCall.otherName}</p>
                <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--accent)]">
                  {incomingCall.kind === "video" ? <Video size={13} aria-hidden="true" /> : <Phone size={13} aria-hidden="true" />}
                  {incomingCall.kind === "video" ? t("call.incomingVideo") : t("call.incomingAudio")}
                </p>
              </div>
            </div>
            <div className="mt-3.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={respondMut.isPending}
                onClick={() => respondMut.mutate({ callId: incomingCall.callId, accept: false })}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-extrabold text-[var(--red)] transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
              >
                <PhoneOff size={16} aria-hidden="true" /> {t("call.reject")}
              </button>
              <button
                type="button"
                disabled={respondMut.isPending}
                onClick={() => respondMut.mutate({ callId: incomingCall.callId, accept: true })}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--green)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
              >
                {incomingCall.kind === "video" ? <Video size={16} aria-hidden="true" /> : <Phone size={16} aria-hidden="true" />} {t("call.accept")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* THE CALL ITSELF — full-screen WebRTC stage with the
          post-call conference summary at the end. */}
      {callSession && (
        <CallOverlay
          userId={userId}
          session={callSession}
          onClose={() => {
            setCallSession(null);
            invalidateThread();
            qc.invalidateQueries({ queryKey: ["incomingCall", userId] });
            qc.invalidateQueries({ queryKey: ["contracts", userId] });
          }}
          onOpenContract={() => {
            setCallSession(null);
            shell.go({ name: "contracts" });
          }}
        />
      )}

      {/* CHAT MENU — archive / unarchive / delete, per conversation.
          The inbox scrolls, so the menu is a dialog, never an inline
          popover that would clip. */}
      {menuConv && (
        <div className="fixed inset-0 z-[80] grid place-items-center px-3 py-6" role="dialog" aria-modal="true" aria-label={menuConv.name}>
          <button type="button" aria-label={t("crop.cancel")} onClick={() => setMenuConv(null)} className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/50 backdrop-blur-[3px]" />
          <div className="menu-in relative w-full max-w-sm rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_32px_80px_rgba(9,13,19,0.4)]">
            <p className="truncate text-[17px] font-extrabold text-[var(--text)]">{menuConv.name}</p>
            <div className="mt-4 space-y-2">
              {menuConv.archived ? (
                <button
                  type="button"
                  disabled={unarchiveMut.isPending}
                  onClick={() => { setMenuConv(null); unarchiveMut.mutate(menuConv.id); }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
                >
                  <Archive size={16} aria-hidden="true" /> {t("chat.unarchiveChat")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={archiveMut.isPending}
                  onClick={() => { setMenuConv(null); archiveMut.mutate(menuConv.id); }}
                  className="flex w-full items-center gap-2.5 rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
                >
                  <Archive size={16} aria-hidden="true" /> {t("chat.archiveChat")}
                </button>
              )}
              <button
                type="button"
                onClick={() => { setDeleteConv({ id: menuConv.id, name: menuConv.name }); setMenuConv(null); }}
                className="flex w-full items-center gap-2.5 rounded-2xl bg-[var(--red-soft)] px-4 py-3 text-sm font-extrabold text-[var(--red)] transition hover:opacity-90"
              >
                <Trash2 size={16} aria-hidden="true" /> {t("chat.deleteChat")}
              </button>
              <button
                type="button"
                onClick={() => setMenuConv(null)}
                className="w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--dim)] transition hover:bg-[var(--surface-2)]"
              >
                {t("crop.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE MESSAGE — the confirmation. Own text / image / voice /
          location messages offer both scopes, with what each one
          means spelled out; charge / offer / call cards and the
          other party's messages only ever offer "for me". */}
      {deleteMsg && (
        <div className="fixed inset-0 z-[80] grid place-items-center px-3 py-6" role="alertdialog" aria-modal="true" aria-label={t("chat.deleteMessageTitle")}>
          <button type="button" aria-label={t("crop.cancel")} onClick={() => setDeleteMsg(null)} className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/50 backdrop-blur-[3px]" />
          <div className="menu-in relative w-full max-w-sm rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_32px_80px_rgba(9,13,19,0.4)]">
            <p className="flex items-center gap-2 text-[17px] font-extrabold text-[var(--text)]">
              <Trash2 size={18} className="shrink-0 text-[var(--red)]" aria-hidden="true" /> {t("chat.deleteMessageTitle")}
            </p>
            {deleteMsg.mine && ["text", "image", "document", "voice", "location"].includes(deleteMsg.kind) ? (
              <>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("chat.deleteMessageForAllBody")}</p>
                <div className="mt-4 space-y-2">
                  <button
                    type="button"
                    disabled={deleteMsgMut.isPending}
                    onClick={() => deleteMsgMut.mutate({ messageId: deleteMsg.id, scope: "everyone" })}
                    className="w-full rounded-2xl bg-[var(--red)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
                  >
                    {t("chat.deleteForEveryone")}
                  </button>
                  <button
                    type="button"
                    disabled={deleteMsgMut.isPending}
                    onClick={() => deleteMsgMut.mutate({ messageId: deleteMsg.id, scope: "me" })}
                    className="w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
                  >
                    {t("chat.deleteForMe")}
                  </button>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[var(--faint)]">{t("chat.deleteMessageForMeBody")}</p>
              </>
            ) : (
              <>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("chat.deleteMessageForMeBody")}</p>
                {(deleteMsg.kind === "charge" || deleteMsg.kind === "service" || deleteMsg.kind === "call") && (
                  <p className="mt-2 text-xs leading-relaxed text-[var(--faint)]">{t("chat.cardDeleteNote")}</p>
                )}
                <div className="mt-4 space-y-2">
                  <button
                    type="button"
                    disabled={deleteMsgMut.isPending}
                    onClick={() => deleteMsgMut.mutate({ messageId: deleteMsg.id, scope: "me" })}
                    className="w-full rounded-2xl bg-[var(--red)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
                  >
                    {t("chat.deleteForMe")}
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => setDeleteMsg(null)}
              className="mt-2 w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--dim)] transition hover:bg-[var(--surface-2)]"
            >
              {t("crop.cancel")}
            </button>
          </div>
        </div>
      )}

      {/* DELETE CHAT — the confirmation. The body says plainly that
          the history is deleted only for this user, and that an
          active contract or pending payments downgrade the delete to
          a hide (the server decides and reports it back). */}
      {deleteConv && (
        <div className="fixed inset-0 z-[80] grid place-items-center px-3 py-6" role="alertdialog" aria-modal="true" aria-label={t("chat.deleteChatTitle")}>
          <button type="button" aria-label={t("crop.cancel")} onClick={() => setDeleteConv(null)} className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/50 backdrop-blur-[3px]" />
          <div className="menu-in relative w-full max-w-sm rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_32px_80px_rgba(9,13,19,0.4)]">
            <p className="flex items-center gap-2 text-[17px] font-extrabold text-[var(--text)]">
              <Trash2 size={18} className="shrink-0 text-[var(--red)]" aria-hidden="true" /> {t("chat.deleteChatTitle")}
            </p>
            <p className="mt-2 truncate text-sm font-extrabold text-[var(--text)]">{deleteConv.name}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{t("chat.deleteChatBody")}</p>
            <div className="mt-4 space-y-2">
              <button
                type="button"
                disabled={deleteChatMut.isPending}
                onClick={() => deleteChatMut.mutate(deleteConv.id)}
                className="w-full rounded-2xl bg-[var(--red)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99] disabled:opacity-50"
              >
                {t("chat.deleteChat")}
              </button>
              <button
                type="button"
                onClick={() => setDeleteConv(null)}
                className="w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--dim)] transition hover:bg-[var(--surface-2)]"
              >
                {t("crop.cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Payments / Wallet ----------------

export function MyPayments({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const payments = useQuery({ queryKey: ["myPayments", userId], queryFn: () => api.myPayments({ userId }) });
  const mpMine = useQuery({ queryKey: ["myMpPayments", userId], queryFn: () => api.myMpPayments({ userId }) });
  const myVerifs = useQuery({ queryKey: ["myPaymentVerifications", userId], queryFn: () => api.myPaymentVerifications({ userId }) });
  const [slipId, setSlipId] = useState<number | null>(null);
  const rows = payments.data?.payments ?? [];
  const mpRows = mpMine.data?.payments ?? [];
  const mpPending = mpRows.filter((p) => p.status === "pending");
  const mpHistory = mpRows.filter((p) => p.status !== "pending");
  const mpConcept = (p: (typeof mpRows)[number]) =>
    p.purpose === "contract" ? p.contractTitle || t("payments.contract") : p.purpose === "subscription" ? `Membresía KYVA ${p.plan === "professional" ? "PROFESSIONAL" : "CLIENT"}` : t("payments.walletDeposit");
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <PageTitle title={t("menu.payments")} sub={t("payments.sub")} />
      <p className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold text-[var(--amber)]">
        {t("payments.testNote")}
      </p>
      {(myVerifs.data?.verifications.length ?? 0) > 0 && (
        <section aria-labelledby="pay-verif-h" className="mt-6">
          <h2 id="pay-verif-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
            <ShieldCheck size={19} className="text-[var(--accent)]" aria-hidden="true" /> {t("payments.verifications")} ({myVerifs.data?.verifications.length})
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("payments.verifHelp")}</p>
          <ul className="mt-3 space-y-3">
            {(myVerifs.data?.verifications ?? []).map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <span className={`grid h-11 w-11 place-items-center rounded-xl ${v.status === "verificado" ? "bg-[var(--green-soft)] text-[#14704f]" : v.status === "rechazado" ? "bg-[var(--red-soft)] text-[var(--red)]" : "pay-scan bg-[var(--accent-soft)] text-[var(--accent)]"}`}>
                  {v.status === "verificado" ? <span className="verify-pop inline-flex"><BadgeCheck size={20} aria-hidden="true" /></span> : v.status === "rechazado" ? <TriangleAlert size={20} aria-hidden="true" /> : <Clock size={20} aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold text-[var(--text)]">
                    {v.kind === "contract" ? v.contractTitle || t("payments.contract") : v.kind === "subscription" ? `Membresía KYVA ${v.plan === "professional" ? "PROFESSIONAL" : "CLIENT"}` : t("payments.walletDeposit")} · {money(v.amountMxn)}
                  </span>
                  <span className="block text-xs text-[var(--faint)]">{v.channel === "oxxo" ? "OXXO" : "SPEI"} · {t("payments.paidBy")} {v.payerName} · Ref. {v.reference} · {fmtDateTime(v.createdAt)}</span>
                  {v.status === "rechazado" && v.reviewNote && <span className="mt-0.5 block text-xs font-semibold text-[var(--red)]">{t("payments.reason")}: {v.reviewNote}</span>}
                </span>
                {v.status === "verificado" ? <Chip tone="green">{t("payments.verified")}</Chip> : v.status === "rechazado" ? <Chip tone="red">{t("payments.rejected")}</Chip> : <Chip tone="amber">{t("payments.inReview")}</Chip>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {mpPending.length > 0 && (
        <section aria-labelledby="mp-pending-h" className="mt-6">
          <h2 id="mp-pending-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
            <Clock size={19} className="text-[var(--amber)]" aria-hidden="true" /> {t("payments.oxxoPending")} ({mpPending.length})
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{t("payments.oxxoPendingHelp")}</p>
          <ul className="mt-3 space-y-3">
            {mpPending.map((p) => (
              <li key={p.id} className="rounded-[var(--radius)] border border-[var(--amber)] bg-[var(--surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-extrabold text-[var(--text)]">{mpConcept(p)} · {money(p.amountMxn)}</p>
                  <Chip tone="amber">{t("payments.pendingExpires")} {p.expiresAt ? fmtDateTime(p.expiresAt) : "—"}</Chip>
                </div>
                {slipId === p.id ? (
                  <div className="mt-3 grid gap-3">
                    <OxxoSlip ticket={p.oxxoTicket} amount={p.amountMxn} expiresAt={p.expiresAt} reference={p.reference} concept={mpConcept(p)} />
                    <OxxoProofForm userId={userId} shell={shell} mpPaymentId={p.id} onSubmitted={() => { setSlipId(null); qc.invalidateQueries({ queryKey: ["myMpPayments", userId] }); qc.invalidateQueries({ queryKey: ["myPaymentVerifications", userId] }); }} />
                    <button type="button" onClick={() => setSlipId(null)} className="justify-self-start rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">{t("payments.hideSlip")}</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setSlipId(p.id)} className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-2)] px-3 py-2 text-xs font-extrabold text-[var(--text)]">
                    <Barcode size={14} aria-hidden="true" /> {t("payments.viewSlip")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {mpHistory.length > 0 && (
        <section aria-labelledby="mp-history-h" className="mt-6">
          <h2 id="mp-history-h" className="text-lg font-extrabold text-[var(--text)]">Mercado Pago</h2>
          <ul className="mt-3 space-y-3">
            {mpHistory.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]"><Store size={20} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold text-[var(--text)]">{mpConcept(p)}</span>
                  <span className="block text-xs text-[var(--faint)]">{fmtDateTime(p.createdAt)} · {p.mpMethod === "oxxo" ? t("pay.mpOxxo") : p.mpMethod === "account" ? t("pay.mpAccount") : t("pay.mpCard")} · Ref. {p.reference}</span>
                </span>
                <span className="text-right">
                  <span className="block font-extrabold text-[var(--text)]">{money(p.amountMxn)}</span>
                  {p.status === "confirmed_test" ? <Chip tone="green">{t("payments.confirmedTest")}</Chip> : p.status === "en_verificacion" ? <Chip tone="amber">{t("payments.inReview")}</Chip> : p.status === "expired" ? <Chip tone="red">{t("payments.slipExpired")}</Chip> : <Chip tone="red">{t("payments.cancelled")}</Chip>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {payments.data && rows.length === 0 && (
        <div className="mt-6"><EmptyState title={t("payments.emptyTitle")} body={t("payments.emptyBody")} /></div>
      )}
      <ul className="mt-6 space-y-3">
        {rows.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              {p.kind === "service" ? <Briefcase size={20} aria-hidden="true" /> : <BadgeCheck size={20} aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-extrabold text-[var(--text)]">
                {p.kind === "service" ? p.contractTitle || t("payments.servicePayment") : p.plan === "client" ? "Membresía KYVA CLIENT" : "Membresía KYVA PROFESSIONAL"}
              </span>
              <span className="block text-xs text-[var(--faint)]">
                {p.counterpartyName && `${t("payments.for")} ${p.counterpartyName} · `}{fmtDateTime(p.createdAt)} · {payMethodLabel(p.method)} · Ref. {p.reference}
              </span>
              {p.kind === "service" && (
                <span className="block text-xs text-[var(--faint)]">
                  Base {money2(p.baseMxn > 0 ? p.baseMxn : p.amount)} + {t("iva.iva")} {money2(p.ivaMxn ?? 0)} = total {money2(p.amount)} · {t("payments.splitPrefix")} {money(p.proNetMxn > 0 ? p.proNetMxn : (p.baseMxn > 0 ? p.baseMxn : p.amount) - Math.round((p.baseMxn > 0 ? p.baseMxn : p.amount) * 0.05))} (95%) · {t("iva.kyvaFee")} {money(p.commissionMxn > 0 ? p.commissionMxn : Math.round((p.baseMxn > 0 ? p.baseMxn : p.amount) * 0.05))}
                </span>
              )}
              {p.kind === "subscription" && (p.ivaMxn ?? 0) > 0 && (
                <span className="block text-xs text-[var(--faint)]">
                  {t("iva.finalPrice")}: base {money2(p.baseMxn)} + {t("iva.iva")} {money2(p.ivaMxn)} = total {money2(p.amount)}
                </span>
              )}
            </span>
            <span className="text-right">
              <span className="block font-extrabold text-[var(--text)]">{money2(p.amount)}</span>
              <Chip tone="green">{t("payments.confirmedTest")}</Chip>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WalletView({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const wallet = useQuery({ queryKey: ["wallet", userId], queryFn: () => api.wallet({ userId }) });
  const [notice, setNotice] = useState("");
  const requestPayout = useMutation({
    mutationFn: async () => await api.createStripeOnboardingLink({ userId }),
    onSuccess: (r) => {
      if (r.url) {
        setNotice(t("payouts.onboardingTestNote"));
        window.open(r.url, "_blank", "noopener,noreferrer");
      } else {
        setNotice(t("payouts.stripeNotConfigured"));
      }
      qc.invalidateQueries({ queryKey: ["wallet", userId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo registrar la solicitud."),
  });
  // FASE 3: retiros wallet -> banco + correo de PayPal.
  const [wdAmount, setWdAmount] = useState("");
  const [wdMethod, setWdMethod] = useState<"stripe" | "paypal">("stripe");
  const [wdNotice, setWdNotice] = useState("");
  const [wdKey, setWdKey] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `kyva-ret-${Date.now()}`));
  const [paypalEmail, setPaypalEmail] = useState("");
  const [paypalNotice, setPaypalNotice] = useState("");
  const requestWithdrawal = useMutation({
    mutationFn: async () => await api.requestWithdrawal({ userId, amountMxn: Number(wdAmount || 0), method: wdMethod, idempotencyKey: wdKey }),
    onSuccess: (r) => {
      setWdNotice(`Solicitud de retiro registrada: ${money(r.amountMxn)} por ${r.method === "stripe" ? "Stripe Connect" : "PayPal"}. Folio ${r.reference}. Tu dinero sigue en tu wallet mientras KYVA ADMIN lo revisa.`);
      setWdAmount("");
      setWdKey(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `kyva-ret-${Date.now()}`);
      qc.invalidateQueries({ queryKey: ["wallet", userId] });
    },
    onError: (e) => setWdNotice(e instanceof Error ? e.message : "No se pudo pedir el retiro."),
  });
  const claimPayouts = useMutation({
    mutationFn: async () => await api.claimPayoutsToWallet({ userId }),
    onSuccess: (r) => {
      setWdNotice(r.claimedCount > 0 ? `Pasaste ${money(r.claimedMxn)} de liquidaciones garantizadas a tu wallet. Ya puedes retirarlas a tu banco.` : "No tienes liquidaciones garantizadas por reclamar.");
      qc.invalidateQueries({ queryKey: ["wallet", userId] });
    },
    onError: (e) => setWdNotice(e instanceof Error ? e.message : "No se pudieron pasar las liquidaciones a tu wallet."),
  });
  const savePaypal = useMutation({
    mutationFn: async () => await api.savePaypalEmail({ userId, paypalEmail: paypalEmail.trim() }),
    onSuccess: () => { setPaypalNotice("Correo de PayPal guardado: tus retiros por PayPal llegarán a ese correo."); qc.invalidateQueries({ queryKey: ["wallet", userId] }); },
    onError: (e) => setPaypalNotice(e instanceof Error ? e.message : "No se pudo guardar el correo."),
  });
  const [depAmount, setDepAmount] = useState("");
  const [depMethod, setDepMethod] = useState<"card" | "spei" | "mercadopago" | "oxxo">("card");
  const [depNotice, setDepNotice] = useState("");
  const [depSlip, setDepSlip] = useState<{ mpPaymentId: number; reference: string; oxxoTicket: string; expiresAt: string; amountMxn: number } | null>(null);
  // SPEI deposit proof (antifraud): sender name, tracking key, receipt.
  const [depPayerName, setDepPayerName] = useState("");
  const [depTransferKey, setDepTransferKey] = useState("");
  const [depProof, setDepProof] = useState<ProofImageState | null>(null);
  const mpMine = useQuery({ queryKey: ["myMpPayments", userId], queryFn: () => api.myMpPayments({ userId }) });
  const deposit = useMutation({
    mutationFn: async () => {
      const amount = Number(depAmount || 0);
      if (depMethod === "mercadopago" || depMethod === "oxxo") {
        return await api.createMpPayment({ userId, purpose: "wallet_deposit", amount, mpMethod: depMethod === "oxxo" ? "oxxo" : "card" });
      }
      return await api.depositWallet({
        userId,
        amount,
        method: depMethod,
        payerName: depPayerName,
        transferKey: depTransferKey,
        proofImage: depProof ? { dataBase64: depProof.dataBase64, mimeType: depProof.mimeType } : undefined,
      });
    },
    onSuccess: (r) => {
      if ("oxxoTicket" in r && r.status === "pending") {
        setDepSlip({ mpPaymentId: r.mpPaymentId, reference: r.reference, oxxoTicket: r.oxxoTicket, expiresAt: r.expiresAt, amountMxn: r.amountMxn });
        setDepNotice("");
      } else if ("netMxn" in r && r.pendingVerification) {
        setDepAmount("");
        setDepProof(null);
        setDepNotice(`Comprobante SPEI enviado: tu depósito de ${money(r.grossMxn)} está EN VERIFICACIÓN. Se acreditarán ${money(r.netMxn)} (neto del 2%) en cuanto KYVA confirme que la transferencia llegó. Referencia ${r.reference}.`);
      } else if ("netMxn" in r) {
        setDepAmount("");
        setDepNotice(`Depósito registrado: se acreditaron ${money(r.netMxn)} a tu wallet. Comprobante ${r.reference}.`);
      } else {
        setDepAmount("");
        setDepNotice(`Depósito con Mercado Pago registrado: tu saldo se acreditó neto del cargo del 2%. Comprobante ${r.reference}.`);
      }
      qc.invalidateQueries({ queryKey: ["wallet", userId] });
      qc.invalidateQueries({ queryKey: ["session", userId] });
      qc.invalidateQueries({ queryKey: ["myMpPayments", userId] });
      qc.invalidateQueries({ queryKey: ["myPaymentVerifications", userId] });
    },
    onError: (e) => setDepNotice(e instanceof Error ? e.message : "No se pudo registrar el depósito."),
  });
  const pendingWalletSlips = (mpMine.data?.payments ?? []).filter((p) => p.purpose === "wallet_deposit" && p.status === "pending");
  // IVA (migración 0046): 16% IVA on the 2% deposit fee — the net is
  // gross minus fee minus IVA (ej. $1,000 → $20 + $3.20 = $976.80).
  const depGross = Number(depAmount || 0);
  const depFee = Math.round(depGross * 0.02);
  const depFeeIva = Math.round(depFee * 0.16 * 100) / 100;
  const depTotalFee = Math.round((depFee + depFeeIva) * 100) / 100;
  const depNet = Math.round((depGross - depTotalFee) * 100) / 100;
  const rows = wallet.data?.received ?? [];
  const payout = wallet.data?.payout;
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <PageTitle title="KYVA WALLET" sub="Para qué sirve: aquí vive tu dinero en KYVA — el saldo con el que pagas, las liquidaciones del 95% que recibes como profesional y el historial completo de cada movimiento." />
      <p className="mt-4 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[#14704f]">
        Garantía KYVA: en el momento en que un cliente paga tu contratación, tu liquidación del 95% queda registrada a tu nombre con folio propio (KYVA-LIQ). Con historial verificado queda garantizada desde ese segundo; en relaciones nuevas queda retenida con KYVA ESCROW y se libera al aprobarse la entrega o 48 horas después. KYVA retiene únicamente su comisión del 5%. KYVA no custodia fondos: con el cobro en vivo, Stripe Connect transfiere cada liquidación a tu cuenta bancaria.
      </p>
      {(wallet.data?.totalHeld ?? 0) > 0 && (
        <p className="mt-3 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]" role="status">
          Tienes {money(wallet.data?.totalHeld ?? 0)} retenidos en KYVA ESCROW ({wallet.data?.heldCount ?? 0} contrataciones nuevas): se liberan cuando el cliente apruebe la entrega o 48 horas después de que la marques entregada.
        </p>
      )}
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-[var(--radius)] bg-[var(--navy)] p-5 text-white">
          <p className="text-xs font-bold text-white/60">Tu dinero garantizado · 95%</p>
          <p className="mt-1 text-3xl font-extrabold">{money(wallet.data?.totalGuaranteed ?? 0)}</p>
          <p className="mt-1 text-[11px] font-semibold text-white/60">{wallet.data?.guaranteedCount ?? 0} liquidaciones garantizadas con folio</p>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-xs font-bold text-[var(--faint)]">Bruto contratado</p>
          <p className="mt-1 text-3xl font-extrabold text-[var(--text)]">{money(wallet.data?.totalGross ?? 0)}</p>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-xs font-bold text-[var(--faint)]">Comisión KYVA · 5%</p>
          <p className="mt-1 text-3xl font-extrabold text-[var(--text)]">{money(wallet.data?.totalCommission ?? 0)}</p>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-xs font-bold text-[var(--faint)]">Contrataciones por cobrar</p>
          <p className="mt-1 text-3xl font-extrabold text-[var(--text)]">{wallet.data?.pendingContracts ?? 0}</p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        <p className="text-sm font-semibold text-[var(--dim)]"><span className="font-extrabold text-[var(--text)]">Mi contabilidad:</span> ingresos, comisiones, depósitos y retiros por mes, listos para tu contador y exportables.</p>
        <button type="button" onClick={() => shell.go({ name: "accounting" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">Abrir mi contabilidad</button>
      </div>

      <section aria-labelledby="wallet-payout-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="wallet-payout-h" className="text-base font-extrabold text-[var(--text)]">Liquidaciones con Stripe Connect</h2>
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-[var(--dim)]">Proveedor de pagos</dt><dd className="font-bold text-[var(--text)]">{payout?.provider ?? "Stripe Connect"}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-[var(--dim)]">Cuenta de la plataforma</dt><dd className="font-bold text-[var(--text)]">{payout?.providerConnected ? "Conectada" : "Sin conectar"}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-[var(--dim)]">Cobro real</dt><dd className="font-bold text-[var(--text)]">{payout?.liveCharges ? "Activo" : "No configurado: los pagos con tarjeta se rechazan hasta conectar las llaves en vivo"}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="text-[var(--dim)]">Tu cuenta de liquidación</dt><dd className="font-bold text-[var(--text)]">{payout?.payoutsEnabled ? "Vinculada y activa" : payout?.requested ? "Solicitud registrada" : "Pendiente de vincular"}</dd></div>
        </dl>
        <p className="mt-3 text-xs leading-relaxed text-[var(--faint)]">
          Tu dinero se liquida a tu propia cuenta mediante Stripe Connect. El registro y tus datos bancarios se capturan siempre en páginas seguras de Stripe: KYVA nunca te pedirá tu tarjeta o tu cuenta bancaria por chat o correo.
        </p>
        {!payout?.payoutsEnabled && (
          <button type="button" disabled={requestPayout.isPending} onClick={() => requestPayout.mutate()} className="mt-3 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
            {payout?.requested ? t("payouts.onboardingOpen") : "Solicitar conexión de cobros"}
          </button>
        )}
        {notice && <p className="mt-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      </section>

      <section aria-labelledby="wallet-withdraw-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="wallet-withdraw-h" className="text-base font-extrabold text-[var(--text)]">{t("withdrawals.title")}</h2>
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">{t("withdrawals.body")}</p>
        {(wallet.data?.claimableGuaranteed ?? 0) > 0 && (
          <p className="mt-3 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[#14704f]">
            <span>{t("withdrawals.claimBannerPrefix")} {money(wallet.data?.claimableGuaranteed ?? 0)} {t("withdrawals.claimBannerSuffix")}</span>
            <button type="button" disabled={claimPayouts.isPending} onClick={() => claimPayouts.mutate()} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-xs font-extrabold text-white disabled:opacity-50">
              {claimPayouts.isPending ? t("withdrawals.claiming") : t("withdrawals.claim")}
            </button>
          </p>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <label htmlFor="paypal-email" className={labelCls}>{t("withdrawals.paypalEmail")}</label>
            <input id="paypal-email" type="email" value={paypalEmail} onChange={(e) => setPaypalEmail(e.target.value)} placeholder={payout?.paypalEmail || "tu-correo@paypal.com"} className={inputCls} autoComplete="email" />
            <p className="mt-1 text-xs leading-relaxed text-[var(--faint)]">{t("withdrawals.paypalEmailHelp")}{payout?.paypalEmail ? ` ${t("withdrawals.saved")} ${payout.paypalEmail}.` : ""}</p>
          </div>
          <div className="flex items-end">
            <button type="button" disabled={savePaypal.isPending || paypalEmail.trim().length < 5} onClick={() => savePaypal.mutate()} className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)] disabled:opacity-50">{t("withdrawals.paypalSave")}</button>
          </div>
        </div>
        {paypalNotice && <p className="mt-2 text-sm font-semibold text-[var(--accent-strong)]" role="status">{paypalNotice}</p>}
        <form
          className="mt-4 grid gap-3 sm:grid-cols-[1fr_190px_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            setWdNotice("");
            const amount = Number(wdAmount || 0);
            if (amount < 100) { setWdNotice(t("withdrawals.minAmount")); return; }
            if (amount > (wallet.data?.balance ?? 0)) { setWdNotice(`${t("withdrawals.insufficientPrefix")} ${money(wallet.data?.balance ?? 0)}.`); return; }
            if (wdMethod === "stripe" && !payout?.hasAccount) { setWdNotice(t("withdrawals.stripeNeeded")); return; }
            if (wdMethod === "paypal" && !payout?.paypalEmail && paypalEmail.trim().length < 5) { setWdNotice(t("withdrawals.paypalNeeded")); return; }
            requestWithdrawal.mutate();
          }}
        >
          <div>
            <label htmlFor="wd-amount" className={labelCls}>{t("withdrawals.amount")}</label>
            <input id="wd-amount" type="number" inputMode="numeric" min={100} value={wdAmount} onChange={(e) => setWdAmount(e.target.value)} placeholder="Ej. 1000" className={inputCls} />
          </div>
          <div>
            <label htmlFor="wd-method" className={labelCls}>{t("withdrawals.method")}</label>
            <select id="wd-method" value={wdMethod} onChange={(e) => setWdMethod(e.target.value as "stripe" | "paypal")} className={inputCls}>
              <option value="stripe">{t("withdrawals.stripe")}</option>
              <option value="paypal">{t("withdrawals.paypal")}</option>
            </select>
          </div>
          <div className="flex items-end">
            <button type="submit" disabled={requestWithdrawal.isPending || Number(wdAmount || 0) < 100} className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">{requestWithdrawal.isPending ? "Enviando…" : t("withdrawals.request")}</button>
          </div>
        </form>
        {wdNotice && <p className="mt-2 text-sm font-semibold text-[var(--accent-strong)]" role="status">{wdNotice}</p>}
        <h3 className="mt-5 text-sm font-extrabold text-[var(--text)]">{t("withdrawals.historyTitle")}</h3>
        {(wallet.data?.withdrawals ?? []).length === 0 && <p className="mt-1 text-sm text-[var(--dim)]">{t("withdrawals.empty")}</p>}
        <ul className="mt-2 space-y-2">
          {(wallet.data?.withdrawals ?? []).map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 text-sm">
              <span className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{money(w.amountMxn)}</span> · {w.method === "stripe" ? "Stripe Connect" : "PayPal"} · Folio {w.reference}{w.externalReference ? ` · Ref. externa ${w.externalReference}` : ""}</span>
              <Chip tone={w.status === "paid" ? "green" : w.status === "failed" || w.status === "rejected" ? "red" : "amber"}>
                {w.status === "requested" ? t("withdrawals.statusRequested") : w.status === "approved" ? t("withdrawals.statusApproved") : w.status === "processing" ? t("withdrawals.statusProcessing") : w.status === "paid" ? t("withdrawals.statusPaid") : w.status === "failed" ? t("withdrawals.statusFailed") : w.status === "rejected" ? t("withdrawals.statusRejected") : t("withdrawals.statusCancelled")}
              </Chip>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="wallet-balance-h" className="mt-6 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-wrap items-center gap-4 px-5 py-5 text-white" style={{ background: "linear-gradient(120deg, var(--navy), #1d4e79 65%, var(--accent))" }}>
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/15"><Wallet size={22} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <h2 id="wallet-balance-h" className="text-xs font-bold uppercase tracking-wide text-white/70">Saldo en tu KYVA WALLET</h2>
            <p className="mt-0.5 text-3xl font-extrabold">{money(wallet.data?.balance ?? 0)}</p>
          </div>
          <p className="max-w-[240px] text-[11px] font-medium leading-relaxed text-white/70">KYVA no custodia fondos: las liquidaciones las procesa Stripe Connect.</p>
        </div>
        <form
          className="grid gap-4 p-5 sm:grid-cols-[1fr_170px]"
          onSubmit={(e) => {
            e.preventDefault();
            if (depGross < 50) { setDepNotice("El depósito mínimo es de $50 MXN."); return; }
            if (depMethod === "spei") {
              if (depPayerName.trim().length < 5) { setDepNotice("Escribe el nombre completo de quien transfirió, como aparece en su cuenta bancaria."); return; }
              if (!depProof) { setDepNotice("Sube el comprobante de tu transferencia SPEI: sin comprobante el depósito no puede verificarse."); return; }
            }
            setDepNotice("");
            deposit.mutate();
          }}
        >
          <div>
            <label htmlFor="dep-amount" className={labelCls}>Meter dinero a mi wallet (MXN)</label>
            <input id="dep-amount" {...FIELDS.depositWallet.amount} type="number" inputMode="numeric" value={depAmount} onChange={(e) => setDepAmount(e.target.value)} placeholder="Ej. 1000" className={inputCls} />
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--faint)]">Para qué sirve: con saldo en tu wallet pagas contrataciones y penalizaciones sin volver a pasar por el banco. Al depositar se cobra un cargo por depósito del 2% para KYVA más el IVA del 16% sobre ese cargo; el resto se acredita a tu saldo.</p>
            <span className="mt-2 flex flex-wrap items-center gap-2" aria-hidden="true">
              <span className="logo-drift inline-flex"><CardLogos height={17} /></span>
              <span className="logo-drift-2 inline-flex"><SpeiLogo height={17} /></span>
              <span className="logo-drift-3 inline-flex"><MercadoPagoLogo height={17} /></span>
              <span className="logo-drift inline-flex"><OxxoLogo height={17} /></span>
            </span>
          </div>
          <div>
            <label htmlFor="dep-method" className={labelCls}>Método</label>
            <select id="dep-method" value={depMethod} onChange={(e) => setDepMethod(e.target.value as "card" | "spei" | "mercadopago" | "oxxo")} className={inputCls}>
              <option value="card">{t("pay.card")}</option>
              <option value="spei">{t("pay.spei")}</option>
              <option value="mercadopago">{t("pay.mercadopago")}</option>
              <option value="oxxo">{t("pay.oxxoCash")}</option>
            </select>
            {depMethod === "oxxo" && <p className="mt-1.5 text-xs leading-relaxed text-[var(--faint)]">Se genera una ficha OXXO: pagas en tienda, envías tu comprobante y el depósito se acredita cuando KYVA lo verifica, antes de su vencimiento (72 horas).</p>}
            {depMethod === "spei" && <p className="mt-1.5 text-xs leading-relaxed text-[var(--faint)]">Transfiere desde tu banco y sube el comprobante aquí abajo: el depósito se acredita cuando KYVA verifica que el dinero llegó.</p>}
          </div>
          {depMethod !== "card" && (
            <div className="sm:col-span-2">
              <IdentityGateNotice userId={userId} shell={shell} />
            </div>
          )}
          {depMethod === "spei" && (
            <div className="sm:col-span-2">
              <ProofFields idPrefix="wallet-spei" channel="spei" payerName={depPayerName} setPayerName={setDepPayerName} transferKey={depTransferKey} setTransferKey={setDepTransferKey} proof={depProof} setProof={setDepProof} />
            </div>
          )}
          {depGross > 0 && (
            <dl className="space-y-1.5 rounded-2xl bg-[var(--surface-2)] p-4 text-sm sm:col-span-2">
              <div className="flex justify-between gap-2"><dt className="text-[var(--dim)]">Depósito</dt><dd className="font-bold text-[var(--text)]">{money(depGross)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-[var(--dim)]">Cargo por depósito KYVA · 2%</dt><dd className="font-bold text-[var(--text)]">−{money(depFee)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="text-[var(--dim)]">{t("iva.iva")} sobre el cargo</dt><dd className="font-bold text-[var(--text)]">−{money2(depFeeIva)}</dd></div>
              <div className="flex justify-between gap-2 border-t border-[var(--border)] pt-1.5"><dt className="font-bold text-[var(--text)]">Se acredita a tu wallet</dt><dd className="font-extrabold text-[var(--accent-strong)]">{money2(depNet)}</dd></div>
            </dl>
          )}
          <div className="sm:col-span-2">
            <button type="submit" disabled={deposit.isPending || depGross < 50} className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40">{deposit.isPending ? "Registrando…" : depMethod === "oxxo" ? "Generar ficha OXXO" : depMethod === "spei" ? "Enviar comprobante SPEI a verificación" : "Depositar a mi wallet"}</button>
            {depNotice && <p className="mt-2.5 text-sm font-semibold text-[var(--accent-strong)]" role="status">{depNotice}</p>}
          </div>
        </form>
        {depSlip && (
          <div className="border-t border-[var(--border)] px-5 py-4">
            <OxxoSlip ticket={depSlip.oxxoTicket} amount={depSlip.amountMxn} expiresAt={depSlip.expiresAt} reference={depSlip.reference} concept="Depósito a KYVA WALLET" />
            <div className="mt-3">
              <OxxoProofForm userId={userId} shell={shell} mpPaymentId={depSlip.mpPaymentId} onSubmitted={() => { setDepSlip(null); qc.invalidateQueries({ queryKey: ["myMpPayments", userId] }); qc.invalidateQueries({ queryKey: ["myPaymentVerifications", userId] }); }} />
            </div>
          </div>
        )}
        {pendingWalletSlips.length > 0 && (
          <div className="border-t border-[var(--border)] px-5 py-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]"><Clock size={15} className="text-[var(--amber)]" aria-hidden="true" /> Fichas OXXO de depósito pendientes ({pendingWalletSlips.length})</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--faint)]">Paga en tienda y envía tu comprobante desde Mis pagos: el depósito se acredita cuando KYVA verifica que el efectivo llegó.</p>
            <ul className="mt-3 space-y-2">
              {pendingWalletSlips.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--amber-soft)] px-3.5 py-2.5 text-sm">
                  <span className="font-semibold text-[var(--amber)]">{money(p.amountMxn)} · Ref. {p.oxxoTicket} · vence {p.expiresAt ? fmtDateTime(p.expiresAt) : "—"}</span>
                  <button type="button" onClick={() => shell.go({ name: "payments" })} className="rounded-lg bg-[var(--green)] px-3 py-1.5 text-xs font-extrabold text-white">Enviar comprobante en Mis pagos</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(wallet.data?.deposits.length ?? 0) > 0 && (
          <div className="border-t border-[var(--border)] px-5 py-4">
            <h3 className="text-sm font-extrabold text-[var(--text)]">Mis depósitos {wallet.data && wallet.data.totalDepositFees > 0 ? `· cargos 2% acumulados: ${money(wallet.data.totalDepositFees)}` : ""}</h3>
            <ul className="mt-3 space-y-2">
              {wallet.data?.deposits.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm">
                  <span className="text-[var(--dim)]">{fmtDateTime(d.createdAt)} · {payMethodLabel(d.method)} · Ref. {d.reference}</span>
                  <span className="font-bold text-[var(--text)]">+{money2(d.netMxn)} <span className="font-semibold text-[var(--faint)]">(depósito {money(d.grossMxn)} − 2% {money(d.feeMxn)} − {t("iva.iva")} {money2(d.feeIvaMxn ?? 0)})</span></span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <h2 className="mt-8 text-lg font-extrabold text-[var(--text)]">Pagos recibidos y liquidaciones</h2>
      {wallet.data && rows.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Aún no recibes pagos. Cuando un cliente pague una contratación tuya con KYVA PAY, la liquidación aparecerá aquí.</p>}
      <ul className="mt-4 space-y-3">
        {rows.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-[var(--green-soft)] text-[#14704f]"><TrendingUp size={20} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold text-[var(--text)]">{p.contractTitle || "Servicio"}</span>
              <span className="block text-xs text-[var(--faint)]">Cliente: {p.clientName} · {fmtDateTime(p.createdAt)} · {payMethodLabel(p.method)} · Ref. {p.reference}</span>
              <span className="block text-xs text-[var(--faint)]">{t("iva.base")} {money2(p.baseMxn ?? p.amount)} + {t("iva.iva")} {money2(p.ivaMxn ?? 0)} = total {money2(p.amount)} · Comisión KYVA 5% (sobre la base): −{money(p.commissionMxn)}{p.payoutReference ? ` · Liquidación ${p.payoutReference}` : ""}</span>
            </span>
            <span className="text-right">
              <span className="block font-extrabold text-[var(--text)]">+{money(p.proNetMxn)}</span>
              {p.payoutStatus === "guaranteed" ? (
                <Chip tone="green">Liquidación garantizada</Chip>
              ) : p.payoutStatus === "held" ? (
                <Chip tone="amber">Retenida · KYVA ESCROW</Chip>
              ) : p.payoutStatus === "reversed" ? (
                <Chip tone="red">Revertida por reembolso</Chip>
              ) : (
                <Chip tone="green">Neto 95% (prueba)</Chip>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- Facturación CFDI ----------------
// One home for everything fiscal: the user's own fiscal profile
// (receptor data to RECEIVE invoices + emisor data and CSD files to
// ISSUE them), and every invoice tied to their contracts with the
// 5%/95% breakdown. Honest test-mode framing throughout: real CFDI
// stamping starts when the owner connects a PAC and the emisor's CSD
// is loaded — KYVA never invents fiscal data or folios.

export function Billing({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const fiscal = useQuery({ queryKey: ["fiscalProfile", userId], queryFn: () => api.getFiscalProfile({ userId }) });
  const mine = useQuery({ queryKey: ["myInvoices", userId], queryFn: () => api.myInvoices({ userId }) });
  const [form, setForm] = useState({ rfc: "", razonSocial: "", regimenFiscal: "", codigoPostal: "", usoCfdiDefault: "G03" });
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState("");
  const [csdMsg, setCsdMsg] = useState("");
  const [keyPassword, setKeyPassword] = useState("");
  const [cancelFor, setCancelFor] = useState<number | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  useEffect(() => {
    const p = fiscal.data?.profile;
    if (p && !loaded) {
      setForm({ rfc: p.rfc, razonSocial: p.razonSocial, regimenFiscal: p.regimenFiscal, codigoPostal: p.codigoPostal, usoCfdiDefault: p.usoCfdiDefault || "G03" });
      setLoaded(true);
    }
  }, [fiscal.data, loaded]);

  const save = useMutation({
    mutationFn: async () => await api.saveFiscalProfile({ userId, ...form }),
    onSuccess: () => { setMsg("Datos fiscales guardados. Se usarán para llenar tus solicitudes y, si prestas servicios, como datos de emisor al facturar."); qc.invalidateQueries({ queryKey: ["fiscalProfile", userId] }); qc.invalidateQueries({ queryKey: ["myInvoices", userId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudieron guardar los datos fiscales."),
  });
  const uploadCsd = useMutation({
    mutationFn: async (args: { kind: "cer" | "key"; file: File }) => {
      const f = await fileToBase64(args.file);
      return await api.uploadCsd({ userId, kind: args.kind, fileName: args.file.name, dataBase64: f.dataBase64, password: args.kind === "key" && keyPassword ? keyPassword : undefined });
    },
    onSuccess: (_r, vars) => {
      setCsdMsg(vars.kind === "cer" ? "Certificado .cer guardado." : "Llave privada .key guardada (su contraseña nunca se muestra).");
      setKeyPassword("");
      qc.invalidateQueries({ queryKey: ["fiscalProfile", userId] });
    },
    onError: (e) => setCsdMsg(e instanceof Error ? e.message : "No se pudo subir el archivo."),
  });
  const issue = useMutation({
    mutationFn: async (invoiceId: number) => await api.issueInvoice({ userId, invoiceId }),
    onSuccess: (r) => { setMsg(`Factura emitida con el folio de prueba ${r.folio}.`); qc.invalidateQueries({ queryKey: ["myInvoices", userId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo emitir la factura."),
  });
  const cancel = useMutation({
    mutationFn: async (invoiceId: number) => await api.cancelInvoice({ userId, invoiceId, reason: cancelReason }),
    onSuccess: () => { setMsg("Factura cancelada y la otra parte notificada."); setCancelFor(null); setCancelReason(""); qc.invalidateQueries({ queryKey: ["myInvoices", userId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo cancelar la factura."),
  });

  const profile = fiscal.data?.profile;
  const asClient = (mine.data?.invoices ?? []).filter((i) => i.role === "client");
  const asPro = (mine.data?.invoices ?? []).filter((i) => i.role === "professional");
  const regimenLabel = (code: string) => fiscal.data?.regimenes.find((r) => r.code === code)?.label ?? "";

  const invoiceCard = (inv: InvoiceData) => (
    <article key={inv.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-extrabold text-[var(--text)]">{inv.contractTitle}</p>
          <p className="mt-0.5 text-xs text-[var(--faint)]">
            {inv.role === "client" ? `Profesional: ${inv.professionalName}` : `Cliente: ${inv.clientName}`} · Solicitada el {fmtDate(inv.requestedAt)}
            {inv.issuedAt ? ` · Emitida el ${fmtDate(inv.issuedAt)}` : ""}
          </p>
        </div>
        {invoiceStatusChip(inv.status)}
      </div>
      <div className="mt-3 rounded-xl bg-[var(--surface-2)] p-3.5">
        <InvoiceBreakdown inv={inv} />
      </div>
      {inv.status === "requested" && inv.role === "professional" && (
        <div className="mt-3">
          {profile?.complete ? (
            <button type="button" disabled={issue.isPending} onClick={() => issue.mutate(inv.id)} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
              {issue.isPending ? "Emitiendo…" : "Emitir factura (CFDI)"}
            </button>
          ) : (
            <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--amber)]">Completa tus datos fiscales de emisor en el formulario de arriba para poder emitir esta factura.</p>
          )}
        </div>
      )}
      {inv.status !== "cancelled" && !(inv.status === "issued" && inv.role === "client") && (
        <div className="mt-3">
          {cancelFor === inv.id ? (
            <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (cancelReason.trim().length >= 3) cancel.mutate(inv.id); }}>
              <label htmlFor={`bill-cancel-${inv.id}`} className="text-xs font-bold text-[var(--text)]">Motivo de la cancelación</label>
              <input id={`bill-cancel-${inv.id}`} {...FIELDS.cancelInvoice.reason} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={inputCls} placeholder="Motivo (queda registrado en la factura)" />
              <div className="flex gap-2">
                <button type="submit" disabled={cancel.isPending || cancelReason.trim().length < 3} className="rounded-lg bg-[var(--red)] px-3.5 py-2 text-xs font-extrabold text-white disabled:opacity-50">Confirmar cancelación</button>
                <button type="button" onClick={() => setCancelFor(null)} className="rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold text-[var(--text)]">Volver</button>
              </div>
            </form>
          ) : (
            <button type="button" onClick={() => setCancelFor(inv.id)} className="text-xs font-bold text-[var(--red)]">Cancelar {inv.status === "issued" ? "factura" : "solicitud"}</button>
          )}
        </div>
      )}
    </article>
  );

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <PageTitle title="Facturación (CFDI)" sub="Tus datos fiscales, tus certificados y las facturas de tus contrataciones, con el desglose completo." />
      <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]">
        <ShieldCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          La facturación está en <strong>modo de pruebas</strong>: las facturas se solicitan, emiten y cancelan con folio KYVA de prueba. El timbrado real ante el SAT se activa solo cuando el propietario conecte un PAC (proveedor autorizado de certificación) en KYVA ADMIN y cada emisor tenga cargado su certificado CSD. KYVA nunca inventa datos fiscales: todo lo que ves aquí lo escribiste tú.
        </span>
      </p>
      {fiscal.data && (
        <p className={`mt-3 rounded-xl px-4 py-3 text-xs font-semibold leading-relaxed ${fiscal.data.pacConfigured ? "bg-[var(--green-soft)] text-[#14704f]" : "bg-[var(--surface-2)] text-[var(--dim)]"}`} role="status">
          {fiscal.data.pacConfigured
            ? "Un PAC ya está configurado por KYVA ADMIN: con tu CSD cargado, tus facturas podrán timbrarse de verdad en cuanto el propietario active la facturación en vivo."
            : "Todavía no hay un PAC conectado por KYVA ADMIN: por eso las facturas llevan folio de prueba y no folio fiscal del SAT."}
        </p>
      )}
      {msg && <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{msg}</p>}

      <section aria-labelledby="bill-fiscal-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="bill-fiscal-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]"><Receipt size={19} className="text-[var(--accent)]" aria-hidden="true" /> Mis datos fiscales</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
          Son los datos de tu constancia de situación fiscal. Como <strong className="text-[var(--text)]">cliente</strong> llenan tus solicitudes de factura; como <strong className="text-[var(--text)]">profesional o empresa</strong> son tus datos de emisor: sin ellos completos no puedes emitir CFDI.
        </p>
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => { e.preventDefault(); setMsg(""); save.mutate(); }}
        >
          <div>
            <label htmlFor="bill-rfc" className={labelCls}>RFC</label>
            <input id="bill-rfc" {...FIELDS.saveFiscalProfile.rfc} value={form.rfc} onChange={(e) => setForm({ ...form, rfc: e.target.value.toUpperCase() })} className={inputCls} placeholder="Ej. ABCD010101XY1" autoComplete="off" />
          </div>
          <div>
            <label htmlFor="bill-rs" className={labelCls}>Razón social</label>
            <input id="bill-rs" {...FIELDS.saveFiscalProfile.razonSocial} value={form.razonSocial} onChange={(e) => setForm({ ...form, razonSocial: e.target.value })} className={inputCls} placeholder="Exactamente como está en el SAT (sin régimen de capital)" />
          </div>
          <div>
            <label htmlFor="bill-reg" className={labelCls}>Régimen fiscal</label>
            <select id="bill-reg" value={form.regimenFiscal} onChange={(e) => setForm({ ...form, regimenFiscal: e.target.value })} className={inputCls}>
              <option value="">Elige tu régimen…</option>
              {(fiscal.data?.regimenes ?? []).map((r) => <option key={r.code} value={r.code}>{r.code} · {r.label}</option>)}
            </select>
            {form.regimenFiscal && <p className="mt-1 text-xs text-[var(--faint)]">{form.regimenFiscal} · {regimenLabel(form.regimenFiscal)}</p>}
          </div>
          <div>
            <label htmlFor="bill-cp" className={labelCls}>Código postal fiscal</label>
            <input id="bill-cp" {...FIELDS.saveFiscalProfile.codigoPostal} value={form.codigoPostal} onChange={(e) => setForm({ ...form, codigoPostal: e.target.value })} inputMode="numeric" className={inputCls} placeholder="5 dígitos" />
          </div>
          <div>
            <label htmlFor="bill-uso" className={labelCls}>Uso de CFDI por defecto (al recibir)</label>
            <select id="bill-uso" value={form.usoCfdiDefault} onChange={(e) => setForm({ ...form, usoCfdiDefault: e.target.value })} className={inputCls}>
              {(fiscal.data?.usosCfdi ?? []).map((u) => <option key={u.code} value={u.code}>{u.code} · {u.label}</option>)}
            </select>
          </div>
          <div className="flex items-end">
            <button type="submit" disabled={save.isPending} className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{save.isPending ? "Guardando…" : "Guardar datos fiscales"}</button>
          </div>
        </form>

        <div className="mt-6 border-t border-[var(--border)] pt-5">
          <h3 className="text-sm font-extrabold text-[var(--text)]">Certificado de sello digital (CSD) — solo para emitir</h3>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            Si prestas servicios y vas a facturar, el SAT te entregó un archivo <strong className="text-[var(--text)]">.cer</strong> y una llave <strong className="text-[var(--text)]">.key</strong> con su contraseña. Súbelos aquí: quedan guardados de forma privada en tu cuenta y la contraseña nunca se muestra. Sin PAC conectado todavía no timbran nada — son el requisito que el PAC usará cuando el propietario active la facturación real.
          </p>
          <ul className="mt-3 space-y-2 text-sm font-semibold text-[var(--text)]">
            <li className="flex items-center gap-2">
              {profile?.csdCerName ? <Check size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> : <TriangleAlert size={15} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />}
              {profile?.csdCerName ? `Certificado .cer: ${profile.csdCerName}` : "Certificado .cer: sin subir"}
            </li>
            <li className="flex items-center gap-2">
              {profile?.csdKeyName ? <Check size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> : <TriangleAlert size={15} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />}
              {profile?.csdKeyName ? `Llave .key: ${profile.csdKeyName}${profile.csdPasswordSet ? " · contraseña guardada" : " · falta la contraseña"}` : "Llave .key: sin subir"}
            </li>
          </ul>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] px-4 py-3 text-sm font-bold text-[var(--accent)] transition hover:border-[var(--accent)]">
              <KeyRound size={16} aria-hidden="true" /> Subir certificado .cer
              <input type="file" accept=".cer" className="sr-only" aria-label="Subir certificado CSD .cer" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadCsd.mutate({ kind: "cer", file: f }); e.target.value = ""; }} />
            </label>
            <div className="grid gap-2">
              <label htmlFor="bill-csd-pw" className="text-xs font-bold text-[var(--text)]">Contraseña de la llave privada (se guarda al subir el .key)</label>
              <input id="bill-csd-pw" type="password" {...FIELDS.uploadCsd.password} value={keyPassword} onChange={(e) => setKeyPassword(e.target.value)} className={inputCls} placeholder="Contraseña de tu .key" autoComplete="off" />
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] px-4 py-3 text-sm font-bold text-[var(--accent)] transition hover:border-[var(--accent)]">
                <KeyRound size={16} aria-hidden="true" /> Subir llave privada .key
                <input type="file" accept=".key" className="sr-only" aria-label="Subir llave privada CSD .key" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadCsd.mutate({ kind: "key", file: f }); e.target.value = ""; }} />
              </label>
            </div>
          </div>
          {csdMsg && <p className="mt-2.5 text-sm font-semibold text-[var(--accent-strong)]" role="status">{csdMsg}</p>}
        </div>
      </section>

      {(mine.data?.eligible.length ?? 0) > 0 && (
        <section aria-labelledby="bill-elig-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 id="bill-elig-h" className="text-lg font-extrabold text-[var(--text)]">Contrataciones listas para facturar ({mine.data!.eligible.length})</h2>
          <ul className="mt-3 space-y-2">
            {mine.data!.eligible.map((c) => (
              <li key={c.contractId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm">
                <span className="font-semibold text-[var(--text)]">{c.title} <span className="font-medium text-[var(--dim)]">· {c.professionalName} · {money(c.amount)}</span></span>
                <button type="button" onClick={() => shell.go({ name: "contracts" })} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-extrabold text-white">Solicitar en la contratación</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="bill-pro-h" className="mt-8">
        <h2 id="bill-pro-h" className="text-lg font-extrabold text-[var(--text)]">Facturas que me solicitaron ({asPro.length})</h2>
        {mine.data && asPro.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Ningún cliente te ha pedido factura todavía. Cuando completen una contratación contigo y la soliciten, aparecerá aquí para emitirla.</p>}
        <div className="mt-3 grid gap-3">{asPro.map(invoiceCard)}</div>
      </section>

      <section aria-labelledby="bill-cli-h" className="mt-8">
        <h2 id="bill-cli-h" className="text-lg font-extrabold text-[var(--text)]">Facturas que solicité ({asClient.length})</h2>
        {mine.data && asClient.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Aún no pides ninguna factura. Al completar una contratación, el botón «Solicitar factura (CFDI)» aparece en su detalle.</p>}
        <div className="mt-3 grid gap-3">{asClient.map(invoiceCard)}</div>
      </section>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        <p className="text-sm font-semibold text-[var(--dim)]"><span className="font-extrabold text-[var(--text)]">¿Llevas tu contabilidad en KYVA?</span> Ingresos, comisiones y depósitos por mes, listos para tu contador.</p>
        <button type="button" onClick={() => shell.go({ name: "accounting" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">Abrir mi contabilidad</button>
      </div>
    </div>
  );
}

// ---------------- Mi contabilidad (panel fiscal) ----------------

export function Accounting({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const acc = useQuery({ queryKey: ["accounting", userId], queryFn: () => api.accounting({ userId }) });
  const [month, setMonth] = useState("");
  const months = acc.data?.months ?? [];
  const selected = months.find((m) => m.month === month) ?? months[0];
  const entries = (acc.data?.entries ?? []).filter((e) => !selected || e.date.startsWith(selected.month));
  const monthLabel = (key: string) => {
    const [y = "", m = ""] = key.split("-");
    const d = new Date(Number(y), Number(m) - 1, 1);
    return d.toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  };
  const download = (filename: string, content: string, type: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  const exportCsv = () => {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      ["Fecha", "Tipo", "Concepto", "Bruto base sin IVA (MXN)", "IVA 16% (MXN)", "Comisión KYVA (MXN)", "Neto (MXN)", "Folio"].map(esc).join(","),
      ...entries.map((e) => [fmtDate(e.date), e.kind, e.concept, e.gross, e.iva ?? 0, e.commission, e.net, e.reference].map(esc).join(",")),
    ];
    download(`kyva-contabilidad-${selected?.month ?? "periodo"}.csv`, lines.join("\n"), "text/csv;charset=utf-8");
  };
  const exportReport = () => {
    if (!selected) return;
    const rows = entries.map((e) => `<tr><td>${fmtDate(e.date)}</td><td>${e.kind}</td><td>${e.concept}</td><td style="text-align:right">${money(e.gross)}</td><td style="text-align:right">${money2(e.iva ?? 0)}</td><td style="text-align:right">${money(e.commission)}</td><td style="text-align:right">${money(e.net)}</td><td>${e.reference}</td></tr>`).join("");
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>KYVA · Mi contabilidad · ${monthLabel(selected.month)}</title><style>body{font-family:Arial,sans-serif;color:#111318;margin:32px}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin-top:16px}th,td{border:1px solid #ccc;padding:6px 8px;font-size:12px;text-align:left}th{background:#eef0f3}.tot{margin-top:16px;font-size:13px;line-height:1.7}</style></head><body><h1>KYVA AGENCY — Mi contabilidad</h1><p>Profesional: ${shell.user!.name} · Periodo: ${monthLabel(selected.month)} · Generado: ${fmtDate(new Date().toISOString())}</p><div class="tot">Ingresos brutos (base, sin IVA): <b>${money(selected.grossIncome)}</b> · IVA 16% cobrado en tus contrataciones (impuesto, no es ingreso): <b>${money2(selected.ivaMxn ?? 0)}</b> · Comisión KYVA (5% sobre la base): <b>${money(selected.commission)}</b> · Ingreso neto garantizado: <b>${money(selected.netIncome)}</b> · Retenido en KYVA ESCROW: <b>${money(selected.heldIncome)}</b> · Depósitos a wallet: <b>${money(selected.depositsGross)}</b> (cargo 2%: ${money(selected.depositsFee)} + IVA sobre el cargo: ${money2(selected.depositsFeeIva ?? 0)}, acreditado: ${money2(selected.depositsNet)}) · Créditos por referidos: <b>${money(selected.referralCredits)}</b> · Membresías pagadas: <b>${money(selected.subscriptionsPaid)}</b></div><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Concepto</th><th>Bruto (base)</th><th>IVA 16%</th><th>Comisión</th><th>Neto</th><th>Folio</th></tr></thead><tbody>${rows || '<tr><td colspan="8">Sin movimientos en este mes.</td></tr>'}</tbody></table><p style="font-size:11px;color:#666">Documento generado desde los registros reales de KYVA (entorno de pruebas de KYVA PAY: ningún cargo es real todavía). Entrégalo a tu contador junto con tus CFDI.</p></body></html>`;
    download(`kyva-contabilidad-${selected.month}.html`, html, "text/html;charset=utf-8");
  };
  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <PageTitle title="Mi contabilidad" sub="Tus ingresos, comisiones, depósitos y retiros por mes, calculados de los registros reales de KYVA. Listo para tu contador." />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-4">
        <p className="text-sm font-semibold text-[var(--dim)]"><span className="font-extrabold text-[var(--text)]">Facturación CFDI:</span> tus datos fiscales, tu CSD y las facturas de tus contrataciones con el desglose 5% / 95%.</p>
        <button type="button" onClick={() => shell.go({ name: "billing" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">Abrir facturación</button>
      </div>
      {acc.isPending && <p className="mt-6 text-sm text-[var(--dim)]">Cargando tu contabilidad…</p>}
      {acc.data && selected && (
        <>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <div>
              <label htmlFor="acc-month" className={`${labelCls} block`}>Mes</label>
              <select id="acc-month" value={selected.month} onChange={(e) => setMonth(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-bold text-[var(--text)]">
                {months.map((m) => <option key={m.month} value={m.month}>{monthLabel(m.month)}</option>)}
              </select>
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              <button type="button" onClick={exportCsv} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">Descargar Excel (CSV)</button>
              <button type="button" onClick={exportReport} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Descargar reporte para PDF</button>
            </div>
          </div>
          <p className="mt-2 text-xs text-[var(--faint)]">El reporte se descarga como página imprimible: ábrelo en tu navegador y elige “Guardar como PDF” al imprimir. El CSV se abre directo en Excel.</p>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Ingresos brutos del mes (base, sin IVA)", value: money(selected.grossIncome) },
              { label: "IVA 16% cobrado en el mes (impuesto)", value: money2(selected.ivaMxn ?? 0) },
              { label: "Comisión KYVA (5% sobre la base)", value: money(selected.commission) },
              { label: "Tu ingreso neto garantizado", value: money(selected.netIncome) },
              { label: "Retenido en KYVA ESCROW", value: money(selected.heldIncome) },
              { label: "Depósitos a tu wallet", value: `${money2(selected.depositsNet)} acreditados` },
              { label: "Cargo por depósitos (2%)", value: money(selected.depositsFee) },
              { label: "IVA sobre el cargo por depósitos", value: money2(selected.depositsFeeIva ?? 0) },
              { label: "Créditos por referidos", value: money(selected.referralCredits) },
              { label: "Membresías que pagaste", value: money(selected.subscriptionsPaid) },
            ].map((c) => (
              <div key={c.label} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <p className="text-xl font-extrabold text-[var(--text)]">{c.value}</p>
                <p className="mt-0.5 text-xs font-semibold text-[var(--faint)]">{c.label}</p>
              </div>
            ))}
          </div>
          <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs uppercase tracking-wide text-[var(--faint)]">
                  <th className="px-4 py-3 font-extrabold">Fecha</th>
                  <th className="hidden px-4 py-3 font-extrabold md:table-cell">Tipo</th>
                  <th className="px-4 py-3 font-extrabold">Concepto</th>
                  <th className="hidden px-4 py-3 text-right font-extrabold sm:table-cell">Bruto (base)</th>
                  <th className="hidden px-4 py-3 text-right font-extrabold lg:table-cell">IVA 16%</th>
                  <th className="hidden px-4 py-3 text-right font-extrabold lg:table-cell">Comisión</th>
                  <th className="px-4 py-3 text-right font-extrabold">Neto</th>
                  <th className="hidden px-4 py-3 font-extrabold lg:table-cell">Folio</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr key={i} className="border-b border-[var(--border)] last:border-0">
                    <td className="whitespace-nowrap px-4 py-2.5 text-[var(--dim)]">{fmtDate(e.date)}</td>
                    <td className="hidden px-4 py-2.5 font-semibold text-[var(--text)] md:table-cell">{e.kind}</td>
                    <td className="px-4 py-2.5 text-[var(--dim)]">{e.concept}<span className="block text-xs text-[var(--faint)] md:hidden">{e.kind} · {e.reference}</span></td>
                    <td className="hidden px-4 py-2.5 text-right font-semibold text-[var(--text)] sm:table-cell">{money(e.gross)}</td>
                    <td className="hidden px-4 py-2.5 text-right text-[var(--dim)] lg:table-cell">{(e.iva ?? 0) ? money2(e.iva ?? 0) : "—"}</td>
                    <td className="hidden px-4 py-2.5 text-right text-[var(--dim)] lg:table-cell">{e.commission ? `−${money(e.commission)}` : "—"}</td>
                    <td className="px-4 py-2.5 text-right font-extrabold text-[var(--text)]">{money(e.net)}</td>
                    <td className="hidden px-4 py-2.5 text-xs text-[var(--faint)] lg:table-cell">{e.reference}</td>
                  </tr>
                ))}
                {entries.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-6 text-center text-[var(--dim)]">Sin movimientos en {monthLabel(selected.month)}. Cuando cobres contrataciones o fondees tu wallet, aparecerán aquí con su folio.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-[var(--faint)]">
            Últimos 12 meses en total: bruto (base, sin IVA) {money(acc.data.totals.grossIncome)} · IVA 16% cobrado {money2(acc.data.totals.ivaMxn ?? 0)} (impuesto, no es ingreso) · comisión KYVA {money(acc.data.totals.commission)} · tu neto garantizado {money(acc.data.totals.netIncome)} · retenido en escrow {money(acc.data.totals.heldIncome)} · referidos {money(acc.data.totals.referralCredits)}. KYVA PAY opera en entorno de pruebas: los importes son registros con folio, ningún cargo es real todavía.
          </p>
        </>
      )}
    </div>
  );
}

// ---------------- Favorites / Notifications ----------------

// Parses a notification link token (story:12, professional:5, chat:3,
// explore:) into the in-app route. Unknown tokens fall back to the
// notifications list itself — never a dead end.
function goNotificationLink(shell: Shell, link: string) {
  const [kind, id] = link.split(":");
  const num = Number(id ?? 0);
  // Compact route tokens written by notify() on the server. A bare
  // word is a screen; "kind:id" opens one record. Anything
  // unrecognized — including the "" of pre-fix rows, whose ids were
  // never stored — falls back to the notification center itself,
  // never to an invented destination.
  if (kind === "story" && num > 0) shell.go({ name: "story", storyId: num });
  else if (kind === "professional" && num > 0) shell.go({ name: "professional", profileId: num });
  else if (kind === "chat" && num > 0) shell.go({ name: "chat", conversationId: num });
  else if (kind === "request" && num > 0) shell.go({ name: "request", requestId: num });
  else if (kind === "contest" && num > 0) shell.go({ name: "contest", contestId: num });
  else if (kind === "contract" && num > 0) shell.go({ name: "contracts", contractId: num });
  else if (kind === "explore") shell.go({ name: "explore", category: id ? id : undefined });
  else if (kind === "payments") shell.go({ name: "payments" });
  else if (kind === "wallet") shell.go({ name: "wallet" });
  else if (kind === "membership") shell.go({ name: "membership" });
  else if (kind === "verification") shell.go({ name: "verification" });
  else if (kind === "admin") shell.go({ name: "admin" });
  else if (kind === "bookings") shell.go({ name: "bookings" });
  else if (kind === "account") shell.go({ name: "account" });
  else if (kind === "contracts") shell.go({ name: "contracts" });
  else shell.go({ name: "notifications" });
}

export function Favorites({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const favs = useQuery({ queryKey: ["favorites", userId], queryFn: () => api.listFavorites({ userId }) });
  const remove = useMutation({
    mutationFn: async (profileId: number) => await api.toggleFavorite({ userId, profileId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["favorites", userId] }),
  });
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title="Favoritos" sub="Profesionales que guardaste para contratarlos cuando los necesites." />
      {favs.data && favs.data.hiddenCount > 0 && (
        <p className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold text-[var(--amber)]" role="status">
          {favs.data.hiddenCount} {t("fav.hiddenNote")}
        </p>
      )}
      {/* Suspended favorites stay visible as "under review" rows — never
          silently vanished — with a remove option. */}
      {(favs.data?.underReview?.length ?? 0) > 0 && (
        <ul className="mt-4 space-y-2">
          {favs.data!.underReview.map((u) => (
            <li key={u.profileId} className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--amber)]/50 bg-[var(--amber-soft)] px-4 py-3">
              <span className="min-w-0">
                <span className="block truncate text-sm font-extrabold text-[var(--text)]">{u.name}</span>
                <span className="block text-xs leading-relaxed text-[var(--dim)]">{t("fav.underReview")}</span>
              </span>
              <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(u.profileId)} className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]">
                {t("common.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {favs.data && favs.data.professionals.length === 0 && (
        <div className="mt-6"><EmptyState title="Sin favoritos todavía" body="Toca «Guardar favorito» en cualquier perfil profesional y aparecerá aquí.">
          <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Explorar profesionales</button>
        </EmptyState></div>
      )}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {favs.data?.professionals.map((p) => (
          <button key={p.id} type="button" onClick={() => shell.go({ name: "professional", profileId: p.id })} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition hover:border-[var(--accent)]" aria-label={`Ver perfil de ${p.businessName || p.ownerName}`}>
            <span className="flex items-center gap-3">
              <Avatar name={p.businessName || p.ownerName} size={48} />
              <span className="min-w-0">
                <span className="block truncate font-extrabold text-[var(--text)]">{p.businessName || p.ownerName}</span>
                <span className="block truncate text-sm text-[var(--dim)]">{p.headline}</span>
              </span>
              <Heart size={18} className="ml-auto shrink-0 fill-[var(--red)] text-[var(--red)]" aria-hidden="true" />
            </span>
            <span className="mt-3 block"><RatingSummary profile={p} /></span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Notifications({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const notifs = useQuery({
    queryKey: ["notifications", userId],
    queryFn: () => api.listNotifications({ userId }),
    // Live notification center: new events appear without a reload.
    refetchInterval: 8000,
  });
  const [markNotice, setMarkNotice] = useState("");
  const mark = useMutation({
    mutationFn: async () => await api.markNotificationsRead({ userId }),
    onSuccess: () => { setMarkNotice("Todas las notificaciones marcadas como leídas."); qc.invalidateQueries(); },
  });
  // Tapping one row marks only that row as read (the old mark-all
  // stays for the header button) and navigates to its destination.
  // The mark is fire-and-forget: navigation must not wait for it.
  const markOne = useMutation({
    mutationFn: async (notificationId: number) => await api.markNotificationRead({ userId, notificationId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications", userId] }),
  });
  const iconFor = (kind: string) =>
    kind === "payment" ? <Wallet size={18} aria-hidden="true" /> :
    kind === "message" ? <MessageCircle size={18} aria-hidden="true" /> :
    kind === "verification" ? <ShieldCheck size={18} aria-hidden="true" /> :
    kind === "review" ? <Star size={18} aria-hidden="true" /> :
    <Bell size={18} aria-hidden="true" />;
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title="Notificaciones" sub="Propuestas, mensajes, pagos, verificaciones y tu membresía." />
        <button type="button" disabled={mark.isPending} onClick={() => mark.mutate()} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Marcar todo como leído</button>
      </div>
      {markNotice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{markNotice}</p>}
      <AppInstallCard userId={userId} compact />
      {notifs.data && notifs.data.notifications.length === 0 && (
        <div className="mt-6"><EmptyState title="Sin notificaciones" body="Aquí verás nuevas propuestas, mensajes, pagos confirmados y avisos de tu membresía." /></div>
      )}
      <ul className="mt-6 space-y-2.5">
        {notifs.data?.notifications.map((n) => {
          // The whole row is the tap target when it has a
          // destination; rows written before links existed (link "")
          // stay static — their ids were never stored, so no
          // destination can be invented for them.
          const body = (
            <>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent)]">{iconFor(n.kind)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-relaxed text-[var(--text)]">{n.text}</span>
                <span className="mt-0.5 block text-xs text-[var(--faint)]">{fmtDateTime(n.createdAt)}</span>
              </span>
              {n.link && (
                <span className="shrink-0 rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-extrabold text-white">Ver</span>
              )}
              {!n.read && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--accent)]" aria-label="No leída" />}
            </>
          );
          const rowCls = `flex w-full items-start gap-3 rounded-[var(--radius)] border p-4 text-left ${n.read ? "border-[var(--border)] bg-[var(--surface)]" : "border-[var(--accent)] bg-[var(--accent-soft)]"} ${n.link ? "cursor-pointer transition hover:border-[var(--accent)] active:scale-[0.99]" : ""}`;
          return (
            <li key={n.id}>
              {n.link ? (
                <button
                  type="button"
                  onClick={() => { void markOne.mutateAsync(n.id).catch(() => { /* best-effort */ }); goNotificationLink(shell, n.link); }}
                  className={rowCls}
                  aria-label={`Ver: ${n.text}`}
                >
                  {body}
                </button>
              ) : (
                <div className={rowCls}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------- Membership ----------------

export function Membership({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const payments = useQuery({ queryKey: ["myPayments", userId], queryFn: () => api.myPayments({ userId }) });
  const [notice, setNotice] = useState("");
  // Membership expiry reminders: opening Mi membresía fires the
  // reminder sweep, so a membership ending within 7 days (or already
  // expired) warns the user in-app + by email exactly once per period
  // — the server dedups on the email row, so re-opening the page
  // never double-sends.
  const subReminders = useMutation({
    mutationFn: async () => await api.runSubscriptionReminders({ userId }),
  });
  useEffect(() => {
    subReminders.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const cancel = useMutation({
    mutationFn: async (subscriptionId: number) => await api.cancelSubscription({ userId, subscriptionId }),
    onSuccess: () => { setNotice("Membresía cancelada. Seguirá activa hasta el fin del periodo pagado."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo cancelar."),
  });
  const subPayments = (payments.data?.payments ?? []).filter((p) => p.kind === "subscription");
  const isCompany = shell.user?.accountType === "company";
  const planName = (plan: string) => (plan === "client" ? "KYVA CLIENT" : plan === "professional" ? "KYVA PROFESSIONAL" : "KYVA BUSINESS");
  // Companies manage KYVA BUSINESS ($120, both sides); a legacy $50
  // role plan only shows when one already exists on the account, and
  // it keeps its own stored price (never repriced). Personal accounts
  // manage the two $75 role plans (final prices with IVA included).
  const planDefs = (
    [
      { key: "client", name: "KYVA CLIENT", price: 75 },
      { key: "professional", name: "KYVA PROFESSIONAL", price: 75 },
      { key: "company", name: "KYVA BUSINESS", price: 120 },
    ] as const
  ).filter((p) => {
    if (p.key === "company") return isCompany || shell.subscriptions.some((s) => s.plan === "company");
    if (isCompany) return shell.subscriptions.some((s) => s.plan === p.key);
    return true;
  });
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <PageTitle title="Mi membresía" sub={isCompany ? "Administra KYVA BUSINESS: vigencia, renovación y cancelación. Con una sola membresía solicitas y ofreces." : "Administra KYVA CLIENT y KYVA PROFESSIONAL: vigencia, renovación y cancelación."} />
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <div className="mt-6 space-y-4">
        {planDefs.map(({ key: plan, name, price }) => {
          const sub = shell.subscriptions.find((s) => s.plan === plan);
          return (
            <div key={plan} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-extrabold tracking-[0.18em] text-[var(--accent)]">{name}</p>
                {sub ? (
                  <Chip tone={sub.status === "active" ? "green" : "amber"}>{sub.status === "active" ? "Activa" : sub.status === "cancelled" ? "Cancelada (vigente hasta el fin del periodo)" : "Pago pendiente"}</Chip>
                ) : (
                  <Chip>Sin membresía</Chip>
                )}
              </div>
              {sub ? (
                <>
                  <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
                    <div><dt className="font-bold text-[var(--faint)]">Precio</dt><dd className="font-extrabold text-[var(--text)]">${sub.priceMxn} MXN / mes</dd><dd className="mt-0.5 text-xs font-semibold text-[var(--dim)]">{t("iva.base")} {money2(sub.baseMxn)} + {t("iva.iva")} {money2(sub.ivaMxn)} · {t("iva.included")}</dd></div>
                    <div><dt className="font-bold text-[var(--faint)]">Inicio</dt><dd className="font-semibold text-[var(--text)]">{fmtDate(sub.startedAt)}</dd></div>
                    <div><dt className="font-bold text-[var(--faint)]">Vigente hasta</dt><dd className="font-semibold text-[var(--text)]">{fmtDate(sub.currentPeriodEnd)}</dd></div>
                  </dl>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {sub.status === "active" && (
                      <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate(sub.id)} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--red)]">Cancelar membresía</button>
                    )}
                    {sub.status === "cancelled" && (
                      <button type="button" onClick={() => shell.go({ name: "checkout", kind: "plan", plan, title: name, amount: price })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Reactivar</button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-3 text-sm text-[var(--dim)]">Actívala por ${price} MXN al mes ({t("iva.finalPrice")}: base {money2(Math.round((price / 1.16) * 100) / 100)} + IVA {money2(Math.round((price - price / 1.16) * 100) / 100)}) y desbloquea la mensajería privada y tus herramientas de gestión.</p>
                  <button type="button" onClick={() => shell.go({ name: "checkout", kind: "plan", plan, title: name, amount: price })} className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("plans.activate")} {name}</button>
                </>
              )}
            </div>
          );
        })}
      </div>
      {/* Role switching — the rule, stated where the memberships live.
          The button goes through the same gated switch as the header:
          with a paid membership on the current role only, the dialog
          with the two options opens before anything changes.
          Companies never see this: their account IS both sides
          (KYVA BUSINESS) and the server rejects switchRole for them,
          so they get both publish entries instead. */}
      {isCompany ? (
        <div className="mt-8 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
            <Building2 size={19} className="text-[var(--accent)]" aria-hidden="true" /> Cuenta de empresa
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Tu cuenta es de empresa: con KYVA BUSINESS usas ambos lados — solicitar y ofrecer — sin cambiar de rol y sin pagar dos membresías.
            Publica solicitudes y proyectos desde tu panel, con el mismo 5% por proyecto.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("myreq.publishCta")}</button>
            <button type="button" onClick={() => shell.go({ name: "publishProject" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">{t("projects.publishCta")}</button>
          </div>
        </div>
      ) : (
      <div className="mt-8 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
          <ArrowLeftRight size={19} className="text-[var(--accent)]" aria-hidden="true" /> Cambiar de rol
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Tu membresía es por rol y <strong className="font-bold text-[var(--text)]">no se transfiere</strong>. Si tienes pagada
          la membresía de tu rol actual y quieres usar el otro rol, KYVA te mostrará dos opciones antes de cambiar:
          pagar también la membresía del otro rol y conservar todo, o cambiar gratis borrando de forma permanente
          los datos de tu rol anterior (perfil y servicios de proveedor, o tus solicitudes abiertas como cliente),
          que <strong className="font-bold text-[var(--text)]">no podrán recuperarse</strong>. Si tienes ambas membresías — o ninguna — el cambio es libre e inmediato.
        </p>
        <button
          type="button"
          onClick={() => shell.setMode(shell.mode === "professional" ? "client" : "professional")}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99]"
        >
          <ArrowLeftRight size={16} aria-hidden="true" />
          {shell.mode === "professional" ? "Usar KYVA como cliente" : "Usar KYVA como profesional"}
        </button>
      </div>
      )}
      <h2 className="mt-8 text-lg font-extrabold text-[var(--text)]">Historial de membresías</h2>
      {subPayments.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin cargos de membresía registrados.</p>}
      <ul className="mt-3 space-y-2.5">
        {subPayments.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm">
            <span className="font-semibold text-[var(--text)]">{planName(p.plan)} · {fmtDate(p.createdAt)} · Ref. {p.reference}</span>
            <span className="font-extrabold text-[var(--text)]">{money(p.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- Antifraud: identity gate + payment proof ----------------
// The owner's anti-fraud rule, surfaced everywhere money moves outside
// the card rails: SPEI, OXXO and Mercado Pago require a VERIFIED legal
// identity, and SPEI/OXXO payments are only settled after the payer
// uploads the receipt and KYVA verifies it. These components are the
// shared UI for that rule: the gate notice, the proof fields (sender
// name, tracking key, receipt image with the scanning treatment) and
// the OXXO "ya pagué" form that replaced the old self-confirm button.

export type ProofImageState = { dataBase64: string; mimeType: string; preview: string };

export function useIdentity(userId: number) {
  return useQuery({ queryKey: ["myIdentity", userId], queryFn: () => api.myIdentityVerification({ userId }) });
}

export async function readProofFile(file: File | undefined): Promise<ProofImageState | null> {
  if (!file) return null;
  const f = await fileToBase64(file);
  return { dataBase64: f.dataBase64, mimeType: file.type || f.mimeType, preview: URL.createObjectURL(file) };
}

/** Explains, right where the user is paying, whether their identity lets them use SPEI / OXXO / Mercado Pago — and takes them to fix it when it does not. */
export function IdentityGateNotice({ userId, shell }: { userId: number; shell: Shell }) {
  const identity = useIdentity(userId);
  const idv = identity.data?.identity;
  if (identity.isPending) return null;
  if (idv?.status === "verificada") {
    return (
      <p className="flex items-start gap-2 rounded-xl bg-[var(--green-soft)] px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-[#14704f]">
        <span className="verify-pop mt-0.5 shrink-0"><BadgeCheck size={15} aria-hidden="true" /></span>
        Identidad verificada a nombre de {idv.legalName}: puedes pagar por SPEI, OXXO y Mercado Pago. Cada pago queda ligado a tu identidad como evidencia antifraude.
      </p>
    );
  }
  return (
    <div className="rounded-xl bg-[var(--amber-soft)] px-3.5 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]">
      <p className="flex items-start gap-2">
        <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
        {idv?.status === "pendiente"
          ? "Tu identidad está EN REVISIÓN: en cuanto KYVA la apruebe podrás pagar por SPEI, OXXO y Mercado Pago. La revisión es manual: ningún pago por esos canales se mueve sin una persona real identificada detrás."
          : idv?.status === "rechazada"
            ? `Tu verificación de identidad fue rechazada${idv.reviewNote ? `: ${idv.reviewNote}` : ""}. Para pagar por SPEI, OXXO o Mercado Pago, vuelve a subir tu documento oficial.`
            : "Para pagar por SPEI, OXXO o Mercado Pago primero verifica tu identidad: sube tu credencial de elector (INE) u otro documento oficial. Es la regla antifraude y contra lavado de dinero de KYVA: sin identidad verificada no se mueve dinero por esos canales, y tu documento queda como evidencia legal de tus pagos."}
      </p>
      <button type="button" onClick={() => shell.go({ name: "account" })} className="mt-2 rounded-lg bg-[var(--amber)] px-3.5 py-2 text-xs font-extrabold text-white">
        {idv ? "Corregir mi verificación de identidad" : "Verificar mi identidad ahora"}
      </button>
    </div>
  );
}

/** The receipt-proof fields every SPEI / OXXO payment now requires: who sent the money, the tracking key and the receipt image itself. */
export function ProofFields({ idPrefix, channel, payerName, setPayerName, transferKey, setTransferKey, proof, setProof }: {
  idPrefix: string;
  channel: "spei" | "oxxo";
  payerName: string;
  setPayerName: (v: string) => void;
  transferKey: string;
  setTransferKey: (v: string) => void;
  proof: ProofImageState | null;
  setProof: (p: ProofImageState | null) => void;
}) {
  const [fileError, setFileError] = useState("");
  return (
    <div className="grid gap-3">
      <div>
        <label htmlFor={`${idPrefix}-payer`} className={labelCls}>{channel === "spei" ? "Nombre de quien transfirió" : "Nombre de quien pagó en tienda"}</label>
        <input id={`${idPrefix}-payer`} {...FIELDS.payContract.payerName} value={payerName} onChange={(e) => setPayerName(e.target.value)} className={inputCls} placeholder={channel === "spei" ? "Como aparece en la cuenta bancaria de origen" : "Como aparece en el comprobante de OXXO"} autoComplete="name" />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-key`} className={labelCls}>{channel === "spei" ? "Clave de rastreo SPEI (opcional)" : "Folio del comprobante OXXO (opcional)"}</label>
        <input id={`${idPrefix}-key`} {...FIELDS.payContract.transferKey} value={transferKey} onChange={(e) => setTransferKey(e.target.value)} className={inputCls} placeholder={channel === "spei" ? "La clave que te dio tu banco" : "El folio impreso en tu ticket"} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-proof`} className={labelCls}>Comprobante de pago (foto o captura)</label>
        <input
          id={`${idPrefix}-proof`}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="mt-1 w-full rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--dim)]"
          onChange={async (e) => {
            setFileError("");
            try {
              const p = await readProofFile(e.target.files?.[0]);
              if (p) setProof(p);
            } catch {
              setFileError("No se pudo leer la imagen. Inténtalo de nuevo.");
            }
          }}
        />
        {fileError && <p className="mt-1 text-xs font-semibold text-[var(--red)]" role="alert">{fileError}</p>}
        {proof && (
          <div className="pay-scan mt-2 overflow-hidden rounded-xl border border-[var(--border)]">
            <img src={proof.preview} alt="Comprobante de pago que KYVA va a verificar" className="max-h-44 w-full object-cover" />
          </div>
        )}
        <p className="mt-1 text-xs leading-relaxed text-[var(--faint)]">KYVA compara el comprobante con el monto, la referencia y tu identidad verificada antes de aplicar el pago. Un comprobante falso o alterado queda registrado como intento de fraude con tu identidad completa.</p>
      </div>
    </div>
  );
}

/** The OXXO "ya pagué" flow: no longer a self-confirm button — the payer submits the store receipt and KYVA verifies it before anything settles. */
export function OxxoProofForm({ userId, shell, mpPaymentId, onSubmitted }: {
  userId: number;
  shell: Shell;
  mpPaymentId: number;
  onSubmitted?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [payerName, setPayerName] = useState("");
  const [transferKey, setTransferKey] = useState("");
  const [proof, setProof] = useState<ProofImageState | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const confirm = useMutation({
    mutationFn: async () =>
      await api.confirmMpPayment({
        userId,
        mpPaymentId,
        payerName,
        transferKey,
        proofImage: proof ? { dataBase64: proof.dataBase64, mimeType: proof.mimeType } : undefined,
      }),
    onSuccess: () => { setSent(true); onSubmitted?.(); },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo enviar el comprobante."),
  });
  if (sent) {
    return (
      <p className="flex items-start gap-2 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold leading-relaxed text-[var(--accent-strong)]">
        <Clock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        Comprobante enviado: tu pago está EN VERIFICACIÓN. KYVA confirmará que el efectivo llegó (monto, referencia e identidad) antes de aplicarlo; te avisaremos en cuanto se apruebe.
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full rounded-xl bg-[var(--green)] py-3.5 text-sm font-extrabold text-white transition hover:opacity-90">
        Ya pagué en OXXO · Enviar mi comprobante
      </button>
    );
  }
  return (
    <form
      className="grid gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        if (payerName.trim().length < 5) { setError("Escribe el nombre completo de quien pagó, como aparece en el comprobante."); return; }
        if (!proof) { setError("Sube la foto o captura de tu comprobante de OXXO: sin comprobante el pago no puede verificarse."); return; }
        confirm.mutate();
      }}
    >
      <p className="flex items-start gap-2 text-sm font-bold leading-relaxed text-[var(--text)]">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        Verifica tu pago en OXXO: sube el comprobante de la tienda y KYVA lo confirma contra tu ficha antes de aplicar el dinero. Ya no basta decir “ya pagué”: así nadie puede fingir un pago.
      </p>
      <IdentityGateNotice userId={userId} shell={shell} />
      <ProofFields idPrefix={`oxxo-${mpPaymentId}`} channel="oxxo" payerName={payerName} setPayerName={setPayerName} transferKey={transferKey} setTransferKey={setTransferKey} proof={proof} setProof={setProof} />
      {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={confirm.isPending} className="flex-1 rounded-xl bg-[var(--green)] px-4 py-3 text-sm font-extrabold text-white disabled:opacity-50">
          {confirm.isPending ? "Enviando…" : "Enviar comprobante a verificación"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-xl border border-[var(--border)] px-4 py-3 text-sm font-bold text-[var(--text)]">Cancelar</button>
      </div>
    </form>
  );
}

// ---------------- KYVA PAY checkout ----------------

// ---------------- Mercado Pago · ficha de pago OXXO ----------------
// The cash-payment slip: amount, the numeric payment reference and a
// barcode rendered from those same digits, with the expiry stated in
// plain words. The payment stays PENDING until the cash is confirmed —
// nothing is settled, activated or credited before that moment.

export function payMethodLabel(method: string): string {
  switch (method) {
    case "card": return t("pay.card");
    case "spei": return t("pay.spei");
    case "mercadopago": return t("pay.mercadopago");
    case "oxxo": return t("pay.oxxo");
    default: return method;
  }
}

export function barcodeBars(ticket: string): number[] {
  // Deterministic bar widths derived from the ticket digits (a visual
  // rendering of the reference, in the spirit of the store barcode).
  const widths: number[] = [];
  for (const ch of ticket.replace(/\D/g, "")) {
    const d = ch.charCodeAt(0) - 48;
    widths.push(1 + (d % 3), 1 + ((d * 7) % 2), 1 + ((d * 3) % 4));
  }
  return widths;
}

export function OxxoSlip({ ticket, amount, expiresAt, reference, concept }: {
  ticket: string;
  amount: number;
  expiresAt: string;
  reference: string;
  concept: string;
}) {
  const grouped = ticket.replace(/(\d{4})(?=\d)/g, "$1 ");
  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-white text-[#111318]">
      <div className="flex items-center justify-between gap-3 bg-[#ffe600] px-4 py-3">
        <span className="flex items-center gap-2.5">
          <OxxoLogo height={26} />
          <MercadoPagoLogo height={20} />
        </span>
        <p className="text-lg font-extrabold">{money(amount)}</p>
      </div>
      <div className="px-4 py-4">
        <p className="text-xs font-semibold text-[#5b6470]">{concept}</p>
        <p className="mt-1 text-[11px] font-bold uppercase tracking-wide text-[#8a919c]">Referencia de pago</p>
        <p className="mt-0.5 font-mono text-xl font-extrabold tracking-[0.08em]">{grouped}</p>
        <div className="mt-2"><CopyButton text={ticket} label={t("planflow.copyRef")} /></div>
        <div className="barcode-shimmer mt-3">
          <div className="flex h-14 items-stretch gap-[2px]" role="img" aria-label={`Código de barras de la referencia ${grouped}`}>
            {barcodeBars(ticket).map((w, i) => (
              <span key={i} className={i % 2 === 0 ? "bg-[#111318]" : "bg-transparent"} style={{ width: `${w * 2}px` }} />
            ))}
          </div>
        </div>
        <p className="mt-1 text-center font-mono text-[11px] tracking-[0.3em]">{ticket}</p>
        <dl className="mt-3 space-y-1 border-t border-dashed border-[#d7dbe0] pt-3 text-xs font-semibold text-[#3c434d]">
          <div className="flex justify-between gap-2"><dt>Vence</dt><dd className="font-extrabold text-[#b3261e]">{expiresAt ? fmtDateTime(expiresAt) : "—"}</dd></div>
          <div className="flex justify-between gap-2"><dt>Operación KYVA</dt><dd>{reference}</dd></div>
          <div className="flex justify-between gap-2"><dt>Estado</dt><dd className="font-extrabold text-[#b97a1e]">Pendiente de pago en tienda</dd></div>
        </dl>
        <p className="mt-3 text-[11px] leading-relaxed text-[#5b6470]">
          Acude a cualquier OXXO, dicta o muestra esta referencia y paga en efectivo. Al pagar, <strong>envía tu comprobante desde KYVA</strong>: tu pago entra a verificación y solo se aplica cuando KYVA confirma que el efectivo llegó — así nadie puede fingir un pago en efectivo. Si la ficha vence, no se aplica ningún cargo y puedes generar otra. Ficha generada en el entorno de pruebas de KYVA: en producción la emite Mercado Pago con sus credenciales conectadas.
        </p>
      </div>
    </div>
  );
}

// ---------------- Stripe Payment Element (fase 3) ----------------
// La tarjeta se escribe SOLO en el elemento de Stripe: KYVA nunca ve
// ni guarda el número. Sin llaves en el servidor este componente no
// se monta y el checkout usa el camino simulado de siempre en modo
// de pruebas (sin pedir el número de tarjeta); en vivo, sin llaves
// live, el pago con tarjeta se rechaza.
function StripePaymentElement({ clientSecret, publishableKey, amountLabel, disabled, onConfirmed, onError }: {
  clientSecret: string;
  publishableKey: string;
  amountLabel: string;
  disabled: boolean;
  onConfirmed: (paymentIntentId: string) => void;
  onError: (message: string) => void;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stripeRef = useRef<Stripe | null>(null);
  const elementsRef = useRef<StripeElements | null>(null);
  const elementRef = useRef<StripeElement | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { loadStripe } = await import("@stripe/stripe-js");
      const s = await loadStripe(publishableKey);
      if (cancelled || !s || !mountRef.current) return;
      stripeRef.current = s;
      const elements = s.elements({ clientSecret });
      elementsRef.current = elements;
      const el = elements.create("payment");
      elementRef.current = el;
      el.mount(mountRef.current);
      el.on("ready", () => { if (!cancelled) setReady(true); });
    })();
    return () => {
      cancelled = true;
      try { elementRef.current?.unmount(); } catch { /* already gone */ }
      elementRef.current = null;
      elementsRef.current = null;
      stripeRef.current = null;
    };
  }, [clientSecret, publishableKey]);
  return (
    <div>
      <p className="flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <span>{t("stripe.secureBody")}</span>
      </p>
      <div ref={mountRef} className="mt-3 min-h-[180px] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3" aria-label={t("stripe.secureTitle")} />
      {!ready && <p className="mt-2 text-xs font-semibold text-[var(--faint)]">Cargando el formulario seguro de Stripe…</p>}
      <button
        type="button"
        disabled={disabled || busy || !ready}
        onClick={async () => {
          const stripe = stripeRef.current;
          const elements = elementsRef.current;
          if (!stripe || !elements) return;
          setBusy(true);
          const { error, paymentIntent } = await stripe.confirmPayment({ elements, confirmParams: { return_url: window.location.href }, redirect: "if_required" });
          setBusy(false);
          if (error) { onError(error.message ?? "El pago no pudo confirmarse en Stripe."); return; }
          if (paymentIntent?.status === "succeeded") onConfirmed(paymentIntent.id);
          else onError("El pago no quedó confirmado en Stripe: no se hizo ningún cargo en KYVA.");
        }}
        className="mt-3 w-full rounded-xl bg-[var(--green)] py-3.5 text-sm font-extrabold text-white transition hover:opacity-90 disabled:opacity-50"
      >
        {busy ? "Confirmando pago seguro…" : `${t("stripe.payNow")} ${amountLabel}`}
      </button>
    </div>
  );
}

export function Checkout({ shell, kind, contractId, plan, title, amount }: {
  shell: Shell;
  kind: "contract" | "plan";
  contractId?: number;
  plan?: "client" | "professional" | "company";
  title: string;
  amount: number;
}) {
  const userId = shell.user!.id;
  const contracts = useQuery({ queryKey: ["contracts", userId], queryFn: () => api.listContracts({ userId }), enabled: kind === "contract" });
  const contract = contracts.data?.contracts.find((c) => c.id === contractId);
  const total = kind === "contract" ? (contract?.amount ?? 0) : amount;
  // IVA (migración 0046): a contract's price is the BASE and the client
  // pays base × 1.16; a membership price is FINAL with IVA included
  // (base = total / 1.16). The 95/5 split is always on the base.
  // money2 keeps the centavos visible ($64.66 + $10.34 = $75.00).
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const base = kind === "contract" ? total : round2(total / 1.16);
  const iva = kind === "contract" ? round2(total * 0.16) : round2(total - base);
  const totalPay = kind === "contract" ? round2(total + iva) : total;
  const commission = Math.round(base * 0.05);
  const proNet = base - commission;
  const displayTitle = kind === "contract" ? (contract?.title ?? title) : title;
  const referral = useQuery({ queryKey: ["referralInfo", userId], queryFn: () => api.referralInfo({ userId }), enabled: kind === "contract" });
  const discountPending = kind === "contract" && (referral.data?.myDiscountPending ?? false) && total > (referral.data?.discountMxn ?? 100);
  const [method, setMethod] = useState<"card" | "spei">("card");
  const [card, setCard] = useState({ number: "", name: "", expiry: "", cvc: "" });
  const [done, setDone] = useState<{ reference: string; mode?: string; discountApplied?: number } | null>(null);
  const [pendingVerif, setPendingVerif] = useState<{ reference: string } | null>(null);
  const [error, setError] = useState("");
  // SPEI antifraud proof: sender name, tracking key and receipt image.
  const [payerName, setPayerName] = useState("");
  const [transferKey, setTransferKey] = useState("");
  const [proof, setProof] = useState<ProofImageState | null>(null);
  // Mercado Pago rail: card, MP account or OXXO cash slip.
  const [channel, setChannel] = useState<"kyva" | "mp">("kyva");
  const [mpMethod, setMpMethod] = useState<"card" | "account" | "oxxo">("card");
  const [mpTicket, setMpTicket] = useState<{ mpPaymentId: number; reference: string; oxxoTicket: string; expiresAt: string; amountMxn: number } | null>(null);
  const mpStatus = useQuery({ queryKey: ["mpStatus"], queryFn: () => api.mpStatus({}) });
  // Anti-fraud gate, enforced BEFORE the tap: SPEI / OXXO / Mercado
  // Pago need a verified legal identity (the server rejects them
  // after the tap otherwise). While the check loads we do not block;
  // the card rail never needs the gate.
  const identity = useIdentity(userId);
  const idGate = identity.data ? identity.data.identity?.status !== "verificada" : false;
  useTopOnSwap(shell.top, [done, pendingVerif, mpTicket]);

  // Stripe en vivo. Con llaves en el servidor, la tarjeta se cobra
  // con el Payment Element y el PaymentIntent confirmado se liquida
  // con payContract (el servidor verifica el cobro en Stripe antes
  // de liquidar). Sin llaves, en modo de pruebas el checkout usa el
  // camino simulado de siempre; en vivo se rechaza.
  const providerStatus = useQuery({ queryKey: ["paymentProviderStatus"], queryFn: () => api.paymentProviderStatus({}) });
  const [stripeIntent, setStripeIntent] = useState<{ paymentIntentId: string; clientSecret: string; publishableKey: string } | null>(null);
  const [stripeIntentError, setStripeIntentError] = useState("");
  const stripeIntentTried = useRef(false);
  const createIntent = useMutation({
    mutationFn: async () => await api.createContractPaymentIntent({ contractId: contractId!, userId }),
    onSuccess: (r) => {
      if (r.simulated) { setStripeIntentError(t("stripe.notConfigured")); return; }
      setStripeIntent({ paymentIntentId: r.paymentIntentId, clientSecret: r.clientSecret, publishableKey: r.publishableKey });
    },
    onError: (e) => setStripeIntentError(e instanceof Error ? e.message : "No se pudo preparar el pago seguro."),
  });
  useEffect(() => {
    if (kind !== "contract" || method !== "card" || !contract || !providerStatus.data?.stripeConfigured) return;
    if (stripeIntent || stripeIntentTried.current || createIntent.isPending) return;
    stripeIntentTried.current = true;
    createIntent.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, method, contract?.id, providerStatus.data?.stripeConfigured]);

  const payContract = useMutation({
    mutationFn: async (paymentIntentId?: string) =>
      await api.payContract({
        contractId: contractId!,
        userId,
        method,
        payerName,
        transferKey,
        paymentIntentId: paymentIntentId ?? "",
        proofImage: proof ? { dataBase64: proof.dataBase64, mimeType: proof.mimeType } : undefined,
      }),
    onSuccess: (r) => {
      if (r.pendingVerification) setPendingVerif({ reference: r.reference });
      else setDone({ reference: r.reference, mode: r.mode, discountApplied: r.discountApplied });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "El pago no pudo procesarse."),
  });
  const subscribe = useMutation({
    mutationFn: async () =>
      await api.subscribe({
        userId,
        plan: plan!,
        method,
        payerName,
        transferKey,
        proofImage: proof ? { dataBase64: proof.dataBase64, mimeType: proof.mimeType } : undefined,
      }),
    onSuccess: (r) => {
      if (r.pendingVerification) setPendingVerif({ reference: r.reference });
      else setDone({ reference: r.reference });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "La activación no pudo procesarse."),
  });
  const mpPay = useMutation({
    mutationFn: async () =>
      await api.createMpPayment({
        userId,
        purpose: kind === "contract" ? "contract" : "subscription",
        contractId: kind === "contract" ? contractId : undefined,
        plan: kind === "plan" ? plan : undefined,
        mpMethod,
      }),
    onSuccess: (r) => {
      if (r.status === "confirmed_test") {
        setDone({ reference: r.reference });
      } else {
        setMpTicket({ mpPaymentId: r.mpPaymentId, reference: r.reference, oxxoTicket: r.oxxoTicket, expiresAt: r.expiresAt, amountMxn: r.amountMxn });
      }
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Mercado Pago no pudo procesar el pago."),
  });
  if (mpTicket && !done) {
    return (
      <div className="mx-auto max-w-xl px-4 py-8">
        <PageTitle title="Paga en OXXO" sub="Tu ficha quedó generada. Sirve para pagar en efectivo en tienda; después envías tu comprobante y KYVA verifica que el dinero llegó antes de aplicar tu pago." />
        {kind === "plan" && <div className="mt-4"><PlanFlowStepper step={2} /></div>}
        <div className="mt-5">
          <OxxoSlip ticket={mpTicket.oxxoTicket} amount={mpTicket.amountMxn} expiresAt={mpTicket.expiresAt} reference={mpTicket.reference} concept={displayTitle} />
        </div>
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]">
          <Clock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          Mientras la ficha no se pague y se verifique, {kind === "contract" ? "la contratación sigue pendiente de pago y el profesional no recibe nada" : "la membresía no se activa"}. Si vence el {mpTicket.expiresAt ? fmtDateTime(mpTicket.expiresAt) : ""}, la ficha expira sin ningún cargo.
        </p>
        <div className="mt-4 grid gap-2.5">
          <OxxoProofForm userId={userId} shell={shell} mpPaymentId={mpTicket.mpPaymentId} />
          <p className="text-center text-xs leading-relaxed text-[var(--faint)]">En producción, Mercado Pago además confirma el pago en efectivo por webhook en cuanto la tienda lo registra; la verificación de KYVA con tu comprobante es la capa antifraude que protege a ambas partes. Tu ficha también queda guardada en Mis pagos.</p>
          <button type="button" onClick={() => shell.go({ name: "payments" })} className="rounded-xl border border-[var(--border)] py-3 text-sm font-bold text-[var(--text)]">Ver mi ficha en Mis pagos</button>
        </div>
      </div>
    );
  }

  if (pendingVerif) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        {kind === "plan" && <div className="mb-5"><PlanFlowStepper step={2} /></div>}
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <span className="pay-scan mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"><ShieldCheck size={28} aria-hidden="true" /></span>
          <h1 className="mt-4 text-2xl font-extrabold text-[var(--text)]">Pago en verificación</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            Recibimos tu comprobante SPEI. KYVA está confirmando que el dinero llegó de verdad — monto, referencia y que la cuenta de origen coincide con tu identidad verificada — antes de aplicar el pago. {kind === "contract" ? "La contratación se marcará pagada en cuanto se apruebe." : "Tu membresía se activará en cuanto se apruebe."} Te avisaremos con una notificación.
          </p>
          <p className="mt-3 text-sm font-bold text-[var(--text)]">Referencia: {pendingVerif.reference}</p>
          <p className="mt-1 text-xs text-[var(--faint)]">Puedes seguir el estado en Mis pagos → Verificaciones de pago.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            <button type="button" onClick={() => shell.go({ name: "payments" })} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white">Ver mis verificaciones</button>
            <button type="button" onClick={() => shell.go({ name: "dashboard" })} className="rounded-xl border border-[var(--border)] px-5 py-3 text-sm font-bold text-[var(--text)]">Ir a mi panel</button>
          </div>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        {kind === "plan" && <div className="mb-5"><PlanFlowStepper step={3} /></div>}
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--green-soft)] text-[var(--green)]"><Check size={28} aria-hidden="true" /></span>
          <h1 className="mt-4 text-2xl font-extrabold text-[var(--text)]">{kind === "contract" ? "Pago confirmado" : "Membresía activa"}</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            {kind === "contract"
              ? done.mode === "escrow"
                ? "Tu pago quedó protegido con KYVA ESCROW: el profesional recibe su 95% cuando apruebes la entrega, o automáticamente 48 horas después de la entrega si no respondes. El detalle está en tu contratación."
                : "El pago quedó registrado con KYVA PAY y la liquidación del profesional quedó garantizada al instante (historial verificado). Tu comprobante está en Mis pagos."
              : "Tu membresía quedó activa por 30 días. El comprobante está en Mis pagos y la vigencia en Mi membresía."}
            {kind === "contract" && (done.discountApplied ?? 0) > 0 && ` Se aplicó tu descuento de referido de ${money(done.discountApplied ?? 0)}, cubierto por KYVA: tu total a pagar fue ${money(totalPay - (done.discountApplied ?? 0))}.`}
          </p>
          <p className="mt-3 text-sm font-bold text-[var(--text)]">Referencia: {done.reference}</p>
          {kind === "plan" && (
            <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4 text-left">
              <p className="text-sm font-extrabold text-[var(--text)]">{t("planflow.nextTitle")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">{t("planflow.nextBody")}</p>
              <div className="mt-3 grid gap-2">
                <button type="button" onClick={() => shell.go({ name: "chat" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 active:scale-95">{t("planflow.toMessages")}</button>
                <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition hover:border-[var(--accent)] active:scale-95">{t("planflow.toExplore")}</button>
                <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition hover:border-[var(--accent)] active:scale-95">{t("planflow.toPublish")}</button>
              </div>
            </div>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-2.5">
            {kind === "contract" ? (
              <button type="button" onClick={() => shell.go({ name: "contracts" })} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white">Ver mi contratación</button>
            ) : (
              <button type="button" onClick={() => shell.go({ name: "dashboard" })} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white">Ir a mi panel</button>
            )}
            <button type="button" onClick={() => shell.go({ name: "payments" })} className="rounded-xl border border-[var(--border)] px-5 py-3 text-sm font-bold text-[var(--text)]">Ver comprobante</button>
          </div>
        </div>
      </div>
    );
  }

  const busy = payContract.isPending || subscribe.isPending || mpPay.isPending;
  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <PageTitle title="KYVA PAY" sub="Pago seguro dentro de KYVA, sin salir de la plataforma." />
      {kind === "plan" && <div className="mt-4"><PlanFlowStepper step={2} /></div>}
      <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]">
        <ShieldCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        KYVA PAY procesa este pago con Stripe Connect. La activación del cobro en vivo es el paso final del despliegue y depende de las llaves de producción de la cuenta del propietario: hasta ese momento la operación se registra con su comprobante y ningún cargo es real. KYVA nunca guarda números de tarjeta ni de cuenta bancaria.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Proveedor de pago">
        <button type="button" onClick={() => setChannel("kyva")} aria-pressed={channel === "kyva"} className={`${channel === "kyva" ? "pay-shine" : ""} rounded-xl border px-3 py-3 text-left ${channel === "kyva" ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
          <span className="block text-sm font-extrabold text-[var(--text)]">KYVA PAY</span>
          <span className="mt-0.5 block text-xs font-semibold text-[var(--dim)]">Tarjeta o SPEI · Stripe Connect</span>
          <span className="mt-2 flex items-center gap-2">
            <span className="logo-drift inline-flex"><CardLogos height={18} /></span>
            <span className="logo-drift-2 inline-flex"><SpeiLogo height={18} /></span>
          </span>
        </button>
        <button type="button" onClick={() => setChannel("mp")} aria-pressed={channel === "mp"} className={`${channel === "mp" ? "pay-shine" : ""} rounded-xl border px-3 py-3 text-left ${channel === "mp" ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
          <span className="block text-sm font-extrabold text-[var(--text)]">Mercado Pago</span>
          <span className="mt-0.5 block text-xs font-semibold text-[var(--dim)]">Tarjeta, cuenta MP o efectivo en OXXO</span>
          <span className="mt-2 flex items-center gap-2">
            <span className="logo-drift inline-flex"><MercadoPagoLogo height={18} /></span>
            <span className="logo-drift-2 inline-flex"><OxxoLogo height={18} /></span>
          </span>
        </button>
      </div>
      {channel === "mp" && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--dim)]">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          {mpStatus.data?.credentialsConnected
            ? "Las credenciales de Mercado Pago del propietario están conectadas. Mercado Pago aún no cobra en vivo: los pagos por ese canal se rechazan."
            : "Mercado Pago aún no está activado para cobros en vivo: ningún cargo por ese canal es real. Paga con tarjeta o por SPEI."}
        </p>
      )}
      <div className="mt-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{kind === "contract" ? "Servicio contratado" : "Membresía"}</p>
            <p className="mt-1 font-extrabold text-[var(--text)]">{displayTitle}</p>
            {kind === "contract" && contract && <p className="text-sm text-[var(--dim)]">Profesional: {contract.professionalName}</p>}
            {kind === "plan" && <p className="text-sm text-[var(--dim)]">Renovación mensual · Cancela cuando quieras</p>}
          </div>
          <p className="text-2xl font-extrabold text-[var(--text)]">{money2(totalPay)}</p>
        </div>
        <dl className="space-y-1.5 py-4 text-sm">
          <div className="flex justify-between"><dt className="text-[var(--dim)]">{kind === "contract" ? "Precio del servicio (base)" : "Membresía mensual (precio final)"}</dt><dd className="font-bold text-[var(--text)]">{money2(kind === "contract" ? base : total)}</dd></div>
          {kind === "plan" && (
            <div className="flex justify-between"><dt className="text-[var(--dim)]">{t("iva.base")}</dt><dd className="font-bold text-[var(--text)]">{money2(base)}</dd></div>
          )}
          <div className="flex justify-between"><dt className="text-[var(--dim)]">{t("iva.iva")}</dt><dd className="font-bold text-[var(--text)]">{money2(iva)}</dd></div>
          {kind === "contract" ? (
            <>
              <div className="flex justify-between"><dt className="text-[var(--dim)]">{t("iva.proNet")}</dt><dd className="font-bold text-[var(--text)]">{money2(proNet)}</dd></div>
              <div className="flex justify-between"><dt className="text-[var(--dim)]">{t("iva.kyvaFee")} (vía Stripe Connect)</dt><dd className="font-bold text-[var(--text)]">{money2(commission)}</dd></div>
            </>
          ) : (
            <div className="flex justify-between"><dt className="text-[var(--dim)]">Destino</dt><dd className="font-bold text-[var(--text)]">{t("iva.toKyva")}, sin reparto</dd></div>
          )}
          <div className="flex justify-between border-t border-[var(--border)] pt-2"><dt className="font-extrabold text-[var(--text)]">{t("iva.total")}</dt><dd className="font-extrabold text-[var(--text)]">{money2(totalPay)}</dd></div>
        </dl>
        <p className="mb-4 text-xs leading-relaxed text-[var(--dim)]">{kind === "contract" ? t("iva.contractNote") : t("iva.membershipNote")}</p>
        {kind === "contract" && (
          <p className="mb-4 flex items-start gap-2 rounded-xl bg-[var(--green-soft)] px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-[#14704f]">
            <ShieldCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            Garantía KYVA con doble vía: si el profesional tiene historial verificado, su 95% queda garantizado al instante con folio propio. Si es una relación nueva, tu pago queda retenido con KYVA ESCROW y solo se libera cuando apruebes la entrega — o automáticamente 48 horas después de la entrega si no respondes. KYVA retiene únicamente su comisión del 5%.
          </p>
        )}
        {discountPending && (
          <p className="mb-4 flex items-start gap-2 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-[var(--accent-strong)]">
            <BadgeCheck size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            Tienes un descuento de referido de {money(referral.data?.discountMxn ?? 100)} para esta, tu primera contratación: se aplica al pagar y KYVA cubre la diferencia — el profesional recibe su 95% completo. Tu total a pagar será {money(totalPay - (referral.data?.discountMxn ?? 100))}.
          </p>
        )}

        {channel === "mp" ? (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError("");
              mpPay.mutate();
            }}
          >
            <IdentityGateNotice userId={userId} shell={shell} />
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Método de pago con Mercado Pago">
              <button type="button" onClick={() => setMpMethod("card")} aria-pressed={mpMethod === "card"} className={`inline-flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-bold ${mpMethod === "card" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--text)]"}`}>
                <CreditCard size={17} aria-hidden="true" /> Tarjeta
              </button>
              <button type="button" onClick={() => setMpMethod("account")} aria-pressed={mpMethod === "account"} className={`inline-flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-bold ${mpMethod === "account" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--text)]"}`}>
                <MercadoPagoLogo height={16} /> Cuenta MP
              </button>
              <button type="button" onClick={() => setMpMethod("oxxo")} aria-pressed={mpMethod === "oxxo"} className={`inline-flex flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-bold ${mpMethod === "oxxo" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--text)]"}`}>
                <OxxoLogo height={16} /> OXXO
              </button>
            </div>
            {mpMethod === "oxxo" ? (
              <p className="rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
                Generaremos tu <strong className="text-[var(--text)]">ficha de pago OXXO</strong> con referencia y código de barras por {money(total)}. Paga en efectivo en cualquier tienda antes del vencimiento ({mpStatus.data?.oxxoExpiryHours ?? 72} horas) y después <strong className="text-[var(--text)]">envía tu comprobante</strong>: tu pago solo se aplica cuando KYVA verifica que el efectivo llegó.
              </p>
            ) : (
              <p className="rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
                {mpMethod === "card"
                  ? "Mercado Pago captura tu tarjeta en su página segura (KYVA nunca ve el número). En vivo, este canal aún no está activado: usa tarjeta (Stripe) o SPEI."
                  : "Pagas con el saldo de tu cuenta de Mercado Pago. En vivo, este canal aún no está activado: usa tarjeta (Stripe) o SPEI."}
              </p>
            )}
            {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
            <button type="submit" disabled={busy || (kind === "contract" && !contract) || idGate} className="mt-1 rounded-xl bg-[var(--green)] py-3.5 text-sm font-extrabold text-white transition hover:opacity-90 disabled:opacity-50">
              {busy ? "Procesando…" : mpMethod === "oxxo" ? `Generar ficha OXXO por ${money(total)}` : `Pagar ${money(total)} con Mercado Pago`}
            </button>
            {idGate && <p className="text-center text-xs font-semibold text-[var(--amber)]" role="status">{t("planflow.idNeeded")}</p>}
            <p className="text-center text-xs text-[var(--faint)]">El reparto no cambia: el profesional recibe su 95% y KYVA su 5% en contrataciones; las membresías van íntegras a KYVA.</p>
          </form>
        ) : (
        <>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Método de pago">
          <button type="button" onClick={() => setMethod("card")} aria-pressed={method === "card"} className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-bold ${method === "card" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--text)]"}`}>
            <CreditCard size={17} aria-hidden="true" /> Tarjeta <CardLogos height={15} />
          </button>
          <button type="button" onClick={() => setMethod("spei")} aria-pressed={method === "spei"} className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-bold ${method === "spei" ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "border-[var(--border)] text-[var(--text)]"}`}>
            <SpeiLogo height={17} /> SPEI
          </button>
        </div>

        <form
          className="mt-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (method === "card" && (card.number.replace(/\s/g, "").length < 12 || !card.name.trim())) {
              setError("Revisa los datos de la tarjeta.");
              return;
            }
            if (method === "spei") {
              if (payerName.trim().length < 5) { setError("Escribe el nombre completo de quien transfirió, como aparece en su cuenta bancaria."); return; }
              if (!proof) { setError("Sube el comprobante de tu transferencia SPEI: sin comprobante el pago no puede verificarse."); return; }
            }
            if (kind === "contract") payContract.mutate(undefined); else subscribe.mutate();
          }}
        >
          {method === "card" ? (
            kind === "contract" && stripeIntent ? (
              <StripePaymentElement
                clientSecret={stripeIntent.clientSecret}
                publishableKey={stripeIntent.publishableKey}
                amountLabel={money(totalPay)}
                disabled={busy || !contract}
                onConfirmed={(piId) => { setError(""); payContract.mutate(piId); }}
                onError={(msg) => setError(msg)}
              />
            ) : (
            <>
              {kind === "contract" && providerStatus.data?.stripeConfigured && createIntent.isPending && (
                <p className="rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm font-semibold text-[var(--dim)]">Preparando tu pago seguro con Stripe…</p>
              )}
              {kind === "contract" && stripeIntentError && (
                <p className="rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]">{stripeIntentError}</p>
              )}
              <div>
                <label htmlFor="cc-number" className={labelCls}>Número de tarjeta</label>
                <input id="cc-number" value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} maxLength={23} inputMode="numeric" className={inputCls} autoComplete="cc-number" placeholder="1234 5678 9012 3456" />
              </div>
              <div>
                <label htmlFor="cc-name" className={labelCls}>Nombre en la tarjeta</label>
                <input id="cc-name" value={card.name} onChange={(e) => setCard({ ...card, name: e.target.value })} maxLength={60} className={inputCls} autoComplete="cc-name" placeholder="Como aparece en el plástico" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cc-exp" className={labelCls}>Vencimiento</label>
                  <input id="cc-exp" value={card.expiry} onChange={(e) => setCard({ ...card, expiry: e.target.value })} maxLength={5} className={inputCls} autoComplete="cc-exp" placeholder="MM/AA" />
                </div>
                <div>
                  <label htmlFor="cc-cvc" className={labelCls}>CVC</label>
                  <input id="cc-cvc" value={card.cvc} onChange={(e) => setCard({ ...card, cvc: e.target.value })} maxLength={4} inputMode="numeric" className={inputCls} autoComplete="cc-csc" placeholder="123" />
                </div>
              </div>
            </>
            )
          ) : (
            <>
              <p className="flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
                <SpeiLogo height={20} className="mt-0.5 shrink-0" />
                <span>Transfiere {money(total)} desde tu banco con la referencia que te damos al enviar, y <strong className="text-[var(--text)]">sube aquí el comprobante</strong>: tu pago entra a <strong className="text-[var(--text)]">verificación antifraude</strong> y solo se aplica cuando KYVA confirma que el dinero llegó y que la cuenta de origen es de tu identidad verificada. Nada se liquida con un “ya transferí” sin comprobante.</span>
              </p>
              <IdentityGateNotice userId={userId} shell={shell} />
              <ProofFields idPrefix="checkout-spei" channel="spei" payerName={payerName} setPayerName={setPayerName} transferKey={transferKey} setTransferKey={setTransferKey} proof={proof} setProof={setProof} />
            </>
          )}
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          {!(kind === "contract" && stripeIntent) && (
          <button type="submit" disabled={busy || (kind === "contract" && !contract) || (method === "spei" && idGate)} className="mt-1 rounded-xl bg-[var(--green)] py-3.5 text-sm font-extrabold text-white transition hover:opacity-90 disabled:opacity-50">
            {busy ? "Procesando…" : method === "spei" ? `Enviar comprobante SPEI de ${money(total)}` : `Pagar ${money(total)}`}
          </button>
          )}
          {method === "spei" && idGate && <p className="text-center text-xs font-semibold text-[var(--amber)]" role="status">{t("planflow.idNeeded")}</p>}
          {method === "card" && <p className="text-center text-xs font-semibold text-[var(--dim)]">{t("planflow.cardNoId")}</p>}
          <p className="text-center text-xs text-[var(--faint)]">Identificador único por operación y validación en servidor contra pagos duplicados.</p>
        </form>
        </>
        )}
      </div>
    </div>
  );
}

// ---------------- Service tiers & extras editor ----------------

type TierDraft = { name: string; price: string; deliveryTime: string; features: string };
type ExtraDraft = { name: string; price: string };

function TierExtraEditor({ tiers, setTiers, extras, setExtras, idPrefix }: {
  tiers: TierDraft[];
  setTiers: (t: TierDraft[]) => void;
  extras: ExtraDraft[];
  setExtras: (e: ExtraDraft[]) => void;
  idPrefix: string;
}) {
  const updTier = (i: number, patch: Partial<TierDraft>) => setTiers(tiers.map((t, x) => (x === i ? { ...t, ...patch } : t)));
  const updExtra = (i: number, patch: Partial<ExtraDraft>) => setExtras(extras.map((t, x) => (x === i ? { ...t, ...patch } : t)));
  return (
    <div className="grid gap-4">
      <fieldset className="rounded-2xl border border-[var(--border)] p-4">
        <legend className="px-1 text-sm font-extrabold text-[var(--text)]">Paquetes del proyecto por nivel (opcional, hasta 3)</legend>
        <p className="text-xs leading-relaxed text-[var(--faint)]">Ejemplo: Básico / Estándar / Premium. El cliente elige el nivel al contratar y paga ese precio.</p>
        <div className="mt-3 grid gap-3">
          {tiers.map((tier, i) => (
            <div key={i} className="grid gap-2 rounded-xl bg-[var(--surface-2)] p-3">
              <div className="grid gap-2 sm:grid-cols-[1fr_130px_1fr]">
                <div>
                  <label htmlFor={`${idPrefix}-tier-name-${i}`} className="sr-only">Nombre del paquete {i + 1}</label>
                  <input id={`${idPrefix}-tier-name-${i}`} {...FIELDS.createService.tiers.name} value={tier.name} onChange={(e) => updTier(i, { name: e.target.value })} placeholder="Nombre (Ej. Premium)" className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
                </div>
                <div>
                  <label htmlFor={`${idPrefix}-tier-price-${i}`} className="sr-only">Precio del paquete {i + 1} (MXN)</label>
                  <input id={`${idPrefix}-tier-price-${i}`} type="number" inputMode="numeric" value={tier.price} onChange={(e) => updTier(i, { price: e.target.value })} placeholder="Precio MXN" className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
                </div>
                <div>
                  <label htmlFor={`${idPrefix}-tier-time-${i}`} className="sr-only">Entrega del paquete {i + 1}</label>
                  <input id={`${idPrefix}-tier-time-${i}`} {...FIELDS.createService.tiers.deliveryTime} value={tier.deliveryTime} onChange={(e) => updTier(i, { deliveryTime: e.target.value })} placeholder="Entrega (Ej. 48 h)" className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
                </div>
              </div>
              <div>
                <label htmlFor={`${idPrefix}-tier-feat-${i}`} className="sr-only">Qué incluye el paquete {i + 1}</label>
                <input id={`${idPrefix}-tier-feat-${i}`} {...FIELDS.createService.tiers.features} value={tier.features} onChange={(e) => updTier(i, { features: e.target.value })} placeholder="Qué incluye este nivel…" className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" />
              </div>
              <button type="button" onClick={() => setTiers(tiers.filter((_, x) => x !== i))} className="justify-self-start text-xs font-bold text-[var(--red)]">Quitar paquete</button>
            </div>
          ))}
          {tiers.length < 3 && (
            <button type="button" onClick={() => setTiers([...tiers, { name: "", price: "", deliveryTime: "", features: "" }])} className="justify-self-start rounded-lg border border-dashed border-[var(--border)] px-3.5 py-2 text-sm font-bold text-[var(--accent)]">
              + Agregar nivel
            </button>
          )}
        </div>
      </fieldset>
      <fieldset className="rounded-2xl border border-[var(--border)] p-4">
        <legend className="px-1 text-sm font-extrabold text-[var(--text)]">Extras del proyecto que el cliente puede agregar (opcional, hasta 6)</legend>
        <p className="text-xs leading-relaxed text-[var(--faint)]">Ejemplo: entrega rápida, revisiones extra, archivos fuente. Se suman al precio al contratar.</p>
        <div className="mt-3 grid gap-2">
          {extras.map((extra, i) => (
            <div key={i} className="flex gap-2">
              <div className="min-w-0 flex-1">
                <label htmlFor={`${idPrefix}-extra-name-${i}`} className="sr-only">Nombre del extra {i + 1}</label>
                <input id={`${idPrefix}-extra-name-${i}`} {...FIELDS.createService.extras.name} value={extra.name} onChange={(e) => updExtra(i, { name: e.target.value })} placeholder="Nombre del extra (Ej. Entrega rápida 24 h)" className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
              </div>
              <div className="w-32 shrink-0">
                <label htmlFor={`${idPrefix}-extra-price-${i}`} className="sr-only">Precio del extra {i + 1} (MXN)</label>
                <input id={`${idPrefix}-extra-price-${i}`} type="number" inputMode="numeric" value={extra.price} onChange={(e) => updExtra(i, { price: e.target.value })} placeholder="Precio MXN" className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
              </div>
              <button type="button" onClick={() => setExtras(extras.filter((_, x) => x !== i))} className="shrink-0 px-1 text-xs font-bold text-[var(--red)]" aria-label={`Quitar extra ${i + 1}`}>Quitar</button>
            </div>
          ))}
          {extras.length < 6 && (
            <button type="button" onClick={() => setExtras([...extras, { name: "", price: "" }])} className="justify-self-start rounded-lg border border-dashed border-[var(--border)] px-3.5 py-2 text-sm font-bold text-[var(--accent)]">
              + Agregar extra
            </button>
          )}
        </div>
      </fieldset>
    </div>
  );
}

const tiersToApi = (tiers: TierDraft[]) =>
  tiers.filter((t) => t.name.trim() && Number(t.price || 0) > 0).map((t) => ({ name: t.name.trim(), price: Number(t.price || 0), deliveryTime: t.deliveryTime.trim(), features: t.features.trim() }));
const extrasToApi = (extras: ExtraDraft[]) =>
  extras.filter((e) => e.name.trim() && Number(e.price || 0) > 0).map((e) => ({ name: e.name.trim(), price: Number(e.price || 0) }));

// ---------------- Professional profile editor ----------------

export function ProfileEdit({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const myServices = useQuery({ queryKey: ["myServices", userId], queryFn: () => api.myServices({ userId }) });
  const myReviews = useQuery({ queryKey: ["myReviews", userId], queryFn: () => api.myReviews({ userId }) });
  const p = shell.profile;
  const [form, setForm] = useState({
    businessName: p?.businessName ?? "",
    headline: p?.headline ?? "",
    category: p?.category ?? "",
    specialties: p?.specialties.join(", ") ?? "",
    bio: p?.bio ?? "",
    location: p?.location ?? shell.user!.location ?? "",
    modality: (p?.modality ?? "ambos") as "presencial" | "remoto" | "ambos",
    priceFrom: p ? String(p.priceFrom) : "",
    yearsExperience: p ? String(p.yearsExperience) : "",
    availableToday: p?.availableToday ?? false,
    availabilityStatus: (p?.availabilityStatus ?? "disponible") as "disponible" | "ocupado" | "no_disponible" | "pronto",
    responseTime: p?.responseTime ?? "",
    socialLinks: p?.socialLinks ?? "",
    country: p?.country ?? "México",
    officeAddress: p?.officeAddress ?? "",
    mapsUrl: p?.mapsUrl ?? "",
  });
  // KYVA AGENDA availability: the provider's weekly appointment
  // hours, edited as seven day rows and saved on their own action so
  // a change is live for clients the moment it is saved.
  const [hours, setHours] = useState(() =>
    [0, 1, 2, 3, 4, 5, 6].map((day) => {
      const found = p?.weeklyHours.find((d) => d.day === day);
      return { day, open: found?.open ?? (day >= 1 && day <= 5), from: found?.from ?? "09:00", to: found?.to ?? "18:00" };
    }),
  );
  const saveHours = useMutation({
    mutationFn: async () => await api.saveWeeklyHours({ userId, hours }),
    onSuccess: () => { setNotice("Horario de agenda guardado: ya rige para las nuevas citas."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar el horario."),
  });
  const [editSvcId, setEditSvcId] = useState<number | null>(null);
  const [editSvc, setEditSvc] = useState({ title: "", description: "", price: "", deliveryTime: "", billingType: "fixed" as "fixed" | "hourly" });
  const [editTiers, setEditTiers] = useState<TierDraft[]>([]);
  const [editExtras, setEditExtras] = useState<ExtraDraft[]>([]);
  const [notice, setNotice] = useState("");
  const [responseDraft, setResponseDraft] = useState<Record<number, string>>({});

  const save = useMutation({
    mutationFn: async () =>
      await api.saveProfile({
        userId,
        businessName: form.businessName,
        headline: form.headline,
        category: form.category,
        specialties: form.specialties,
        bio: form.bio,
        location: form.location,
        modality: form.modality,
        priceFrom: Number(form.priceFrom || 0),
        yearsExperience: Number(form.yearsExperience || 0),
        availableToday: form.availableToday,
        availabilityStatus: form.availabilityStatus,
        responseTime: form.responseTime,
        socialLinks: form.socialLinks,
        country: form.country,
        officeAddress: form.officeAddress,
        mapsUrl: form.mapsUrl,
      }),
    onSuccess: () => { setNotice("Perfil guardado. Ya aparece actualizado en el marketplace."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar el perfil."),
  });
  const updateService = useMutation({
    mutationFn: async () => await api.updateService({ userId, serviceId: editSvcId!, title: editSvc.title, description: editSvc.description, price: Number(editSvc.price || 0), billingType: editSvc.billingType, deliveryTime: editSvc.deliveryTime, tiers: editSvc.billingType === "hourly" ? [] : tiersToApi(editTiers), extras: editSvc.billingType === "hourly" ? [] : extrasToApi(editExtras) }),
    onSuccess: () => { setEditSvcId(null); setNotice("Proyecto actualizado: ya se ve con sus paquetes y extras en tu perfil."); qc.invalidateQueries({ queryKey: ["myServices", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar el servicio."),
  });
  const startEditSvc = (s: NonNullable<typeof myServices.data>["services"][number]) => {
    setEditSvcId(s.id);
    setEditSvc({ title: s.title, description: s.description, price: String(s.price), deliveryTime: s.deliveryTime, billingType: s.billingType === "hourly" ? "hourly" : "fixed" });
    setEditTiers(s.tiers.map((t) => ({ name: t.name, price: String(t.price), deliveryTime: t.deliveryTime, features: t.features })));
    setEditExtras(s.extras.map((e) => ({ name: e.name, price: String(e.price) })));
  };
  const toggleService = useMutation({
    mutationFn: async (args: { serviceId: number; active: boolean }) => await api.setServiceActive({ userId, serviceId: args.serviceId, active: args.active }),
    onSuccess: (_d, v) => { setNotice(v.active ? "Proyecto publicado de nuevo en tu perfil." : "Proyecto en pausa: ya no aparece en el marketplace."); qc.invalidateQueries({ queryKey: ["myServices", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar el servicio."),
  });
  // Delete is two steps (admin-delete pattern): first tap arms the
  // row, second tap deletes. Blocked server-side while the project
  // has live contracts — the error box offers Mis contrataciones.
  const [confirmDeleteSvcId, setConfirmDeleteSvcId] = useState(0);
  const [svcDeleteError, setSvcDeleteError] = useState("");
  const deleteService = useMutation({
    mutationFn: async (serviceId: number) => await api.deleteService({ userId, serviceId }),
    onSuccess: () => { setConfirmDeleteSvcId(0); setSvcDeleteError(""); setNotice(t("projects.deleted")); qc.invalidateQueries({ queryKey: ["myServices", userId] }); },
    onError: (e) => { setConfirmDeleteSvcId(0); setSvcDeleteError(e instanceof Error ? e.message : t("projects.deleteError")); },
  });
  const respond = useMutation({
    mutationFn: async (args: { reviewId: number; response: string }) => await api.respondReview({ reviewId: args.reviewId, userId, response: args.response }),
    onSuccess: () => { setNotice("Respuesta publicada en la reseña."); qc.invalidateQueries({ queryKey: ["myReviews", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo responder."),
  });
  const uploadAvatarMut = useMutation({
    mutationFn: async (img: { dataBase64: string; mimeType: string }) => await api.uploadAvatar({ userId, dataBase64: img.dataBase64, mimeType: img.mimeType }),
    onSuccess: () => { setNotice("Foto de perfil actualizada. Ya aparece en tu cuenta, tus tarjetas y el chat."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo subir la foto."),
  });
  const uploadBannerMut = useMutation({
    mutationFn: async (img: { dataBase64: string; mimeType: string }) => await api.uploadBanner({ userId, dataBase64: img.dataBase64, mimeType: img.mimeType }),
    onSuccess: () => { setNotice("Banner actualizado. Es la portada de tu perfil público."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo subir el banner."),
  });
  // Every upload passes through the cropper first: the user frames
  // the photo (square) or the banner (panoramic) by dragging and
  // zooming, and only the framed result is uploaded.
  const [crop, setCrop] = useState<{ file: File; target: "avatar" | "banner" } | null>(null);
  const pickImage = (file: File | undefined, target: "avatar" | "banner") => {
    if (!file) return;
    if (!/image\/(jpeg|png|webp)/.test(file.type)) {
      setNotice("No se pudo leer la imagen. Prueba con un JPG, PNG o WebP.");
      return;
    }
    setCrop({ file, target });
  };

  const isCompany = shell.user!.accountType === "company";
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <PageTitle title={isCompany ? (p ? "Perfil de empresa" : "Crea el perfil de tu empresa") : (p ? "Mi perfil profesional" : "Crea tu perfil profesional")} sub="Así te verán los clientes en el marketplace. La información pública siempre es visible gratis." />
      {p && <div className="mt-4"><VerifiedBadges profile={p} /></div>}
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}

      <section aria-labelledby="pe-media-h" className="mt-6 overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="relative h-36 sm:h-44">
          {p?.bannerUrl ? (
            <img src={p.bannerUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <div className="absolute inset-0" style={{ background: "linear-gradient(120deg, var(--navy), #1d4e79 60%, var(--accent))" }} aria-hidden="true" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" aria-hidden="true" />
          <span className="absolute bottom-3 left-5 rounded-full ring-4 ring-white/70">
            <Avatar name={shell.user!.name} size={56} src={shell.user!.avatarUrl} />
          </span>
          <span className="absolute bottom-3.5 left-24 min-w-0 pr-4">
            <span id="pe-media-h" className="block truncate text-base font-extrabold text-white">{shell.user!.name}</span>
            <span className="block text-xs font-medium text-white/75">Tu foto y tu banner se ven en todo KYVA</span>
          </span>
        </div>
        <div className="flex flex-wrap gap-2.5 p-5">
          <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 ${uploadAvatarMut.isPending ? "pointer-events-none opacity-50" : ""}`}>
            <Camera size={16} aria-hidden="true" /> {uploadAvatarMut.isPending ? "Subiendo foto…" : "Cambiar foto de perfil"}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Subir foto de perfil" onChange={(e) => { pickImage(e.target.files?.[0], "avatar"); e.target.value = ""; }} />
          </label>
          {p ? (
            <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)] ${uploadBannerMut.isPending ? "pointer-events-none opacity-50" : ""}`}>
              <ImagePlus size={16} aria-hidden="true" /> {uploadBannerMut.isPending ? "Subiendo banner…" : p.bannerUrl ? "Cambiar banner" : "Agregar banner"}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Subir banner del perfil" onChange={(e) => { pickImage(e.target.files?.[0], "banner"); e.target.value = ""; }} />
            </label>
          ) : (
            <p className="self-center text-xs font-medium text-[var(--faint)]">Guarda primero tu perfil profesional para poder agregar un banner.</p>
          )}
          <p className="w-full text-xs text-[var(--faint)]">Imágenes JPG, PNG o WebP de hasta 6 MB. Al elegir una imagen se abre el recortador: arrastra y acerca hasta dejarla perfecta antes de subirla. La foto aparece en tu cuenta, tus tarjetas y KYVA CONNECT; el banner es la portada de tu perfil público.</p>
        </div>
      </section>

      {crop && (
        <ImageCropper
          file={crop.file}
          aspect={crop.target === "avatar" ? 1 : 16 / 9}
          outW={crop.target === "avatar" ? 800 : 1600}
          outH={crop.target === "avatar" ? 800 : 900}
          title={crop.target === "avatar" ? t("crop.avatarTitle") : t("crop.bannerTitle")}
          hint={t("crop.hint")}
          confirmLabel={t("crop.confirm")}
          cancelLabel={t("crop.cancel")}
          onCancel={() => setCrop(null)}
          onDone={(img) => {
            if (crop.target === "avatar") uploadAvatarMut.mutate(img);
            else uploadBannerMut.mutate(img);
            setCrop(null);
          }}
        />
      )}

      <form
        className="mt-6 grid gap-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (isCompany && !form.businessName.trim()) { setNotice("Indica el nombre de tu empresa: es el nombre que verán los clientes en el marketplace."); return; }
          if (form.headline.trim().length < 5 || !form.category) { setNotice("Completa tu titular profesional (mínimo 5 caracteres) y elige una categoría."); return; }
          save.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pe-business" className={labelCls}>{isCompany ? "Nombre de la empresa" : "Nombre comercial"}</label>
            <input id="pe-business" {...FIELDS.saveProfile.businessName} value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} placeholder="Ej. Robles & Asociados" className={inputCls} />
            {isCompany && <p className="mt-1 text-xs text-[var(--faint)]">Es el nombre que verán los clientes en el marketplace, con el distintivo de Empresa.</p>}
          </div>
          <div>
            <label htmlFor="pe-category" className={labelCls}>Categoría</label>
            <select id="pe-category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputCls}>
              <option value="">Elige una categoría…</option>
              {boot.data?.categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="pe-headline" className={labelCls}>Titular profesional</label>
          <input id="pe-headline" {...FIELDS.saveProfile.headline} value={form.headline} onChange={(e) => setForm({ ...form, headline: e.target.value })} placeholder="Ej. Abogada familiar y de arrendamiento" className={inputCls} />
        </div>
        <div>
          <label htmlFor="pe-specialties" className={labelCls}>Especialidades (separadas por comas)</label>
          <input id="pe-specialties" {...FIELDS.saveProfile.specialties} value={form.specialties} onChange={(e) => setForm({ ...form, specialties: e.target.value })} placeholder="Ej. Derecho familiar, Arrendamiento, Contratos" className={inputCls} />
          {(boot.data?.categories.find((c) => c.name === form.category)?.subcategories.length ?? 0) > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {boot.data?.categories.find((c) => c.name === form.category)?.subcategories.map((s) => {
                const active = form.specialties.split(",").map((x) => x.trim().toLowerCase()).includes(s.toLowerCase());
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      const parts = form.specialties.split(",").map((x) => x.trim()).filter(Boolean);
                      const next = active ? parts.filter((x) => x.toLowerCase() !== s.toLowerCase()) : [...parts, s];
                      setForm({ ...form, specialties: next.join(", ") });
                    }}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition active:scale-95 ${active ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div>
          <label htmlFor="pe-bio" className={labelCls}>Descripción</label>
          <textarea id="pe-bio" {...FIELDS.saveProfile.bio} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} rows={4} className={inputCls} placeholder="Tu experiencia, tu forma de trabajar y qué pueden esperar tus clientes…" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pe-location" className={labelCls}>Ubicación</label>
            <input id="pe-location" {...FIELDS.saveProfile.location} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Ciudad, Estado" className={inputCls} />
          </div>
          <div>
            <label htmlFor="pe-country" className={labelCls}>País</label>
            <select id="pe-country" {...FIELDS.saveProfile.country} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inputCls}>
              {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <p className="mt-1 text-xs text-[var(--faint)]">KYVA es internacional: puedes ofrecer tus servicios desde cualquier país.</p>
          </div>
          <div>
            <label htmlFor="pe-office" className={labelCls}>Dirección de tu sucursal o despacho (opcional)</label>
            <input id="pe-office" {...FIELDS.saveProfile.officeAddress} value={form.officeAddress} onChange={(e) => setForm({ ...form, officeAddress: e.target.value })} placeholder="Ej. Av. Insurgentes Sur 1234, CDMX" className={inputCls} />
          </div>
          <div>
            <label htmlFor="pe-maps" className={labelCls}>Enlace de Google Maps de tu ubicación (opcional)</label>
            <input id="pe-maps" {...FIELDS.saveProfile.mapsUrl} value={form.mapsUrl} onChange={(e) => setForm({ ...form, mapsUrl: e.target.value })} placeholder="https://maps.app.goo.gl/…" className={inputCls} />
            <p className="mt-1 text-xs text-[var(--faint)]">Si tienes sucursal o despacho se muestra en tu perfil con el botón «Abrir en Google Maps», y también puedes compartirla por el chat.</p>
          </div>
          <div>
            <label htmlFor="pe-modality" className={labelCls}>Modalidad de atención</label>
            <select id="pe-modality" value={form.modality} onChange={(e) => setForm({ ...form, modality: e.target.value as typeof form.modality })} className={inputCls}>
              <option value="ambos">Presencial y remoto</option>
              <option value="presencial">Presencial</option>
              <option value="remoto">Remoto / en línea</option>
            </select>
          </div>
          <div>
            <label htmlFor="pe-price" className={labelCls}>Precio desde (MXN)</label>
            <input id="pe-price" {...FIELDS.saveProfile.priceFrom} type="number" inputMode="numeric" value={form.priceFrom} onChange={(e) => setForm({ ...form, priceFrom: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pe-years" className={labelCls}>Años de experiencia</label>
            <input id="pe-years" {...FIELDS.saveProfile.yearsExperience} type="number" inputMode="numeric" value={form.yearsExperience} onChange={(e) => setForm({ ...form, yearsExperience: e.target.value })} className={inputCls} />
          </div>
        </div>
        <div>
          <label htmlFor="pe-social" className={labelCls}>Redes y contacto público (opcional)</label>
          <input id="pe-social" {...FIELDS.saveProfile.socialLinks} value={form.socialLinks} onChange={(e) => setForm({ ...form, socialLinks: e.target.value })} placeholder="Ej. instagram.com/tunegocio · WhatsApp 55 1234 5678" className={inputCls} />
          <p className="mt-1 text-xs text-[var(--faint)]">Tú decides si muestras medios de contacto externos en tu perfil público.</p>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-[var(--text)]">
          <input type="checkbox" checked={form.availableToday} onChange={(e) => setForm({ ...form, availableToday: e.target.checked })} className="h-5 w-5 accent-[#246bfd]" />
          Tengo disponibilidad hoy (solo actívalo si realmente puedes atender hoy)
        </label>
        <fieldset className="rounded-2xl border border-[var(--border)] p-4">
          <legend className="px-1 text-sm font-extrabold text-[var(--text)]">KYVA LIVE · {t("live.title")}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="pe-avail" className={labelCls}>{t("live.status")}</label>
              <select id="pe-avail" value={form.availabilityStatus} onChange={(e) => setForm({ ...form, availabilityStatus: e.target.value as typeof form.availabilityStatus })} className={inputCls}>
                <option value="disponible">{t("live.available")}</option>
                <option value="ocupado">{t("live.busy")}</option>
                <option value="no_disponible">{t("live.unavailable")}</option>
                <option value="pronto">{t("live.soon")}</option>
              </select>
            </div>
            <div>
              <label htmlFor="pe-response" className={labelCls}>{t("live.responseTime")}</label>
              <input id="pe-response" {...FIELDS.saveProfile.responseTime} value={form.responseTime} onChange={(e) => setForm({ ...form, responseTime: e.target.value })} placeholder="Ej. 1 h" className={inputCls} />
              <p className="mt-1 text-xs text-[var(--faint)]">{t("live.responseHint")}</p>
            </div>
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-2.5">
          <button type="submit" disabled={save.isPending} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white">{save.isPending ? "Guardando…" : "Guardar perfil"}</button>
          {p && (
            <button type="button" onClick={() => shell.go({ name: "professional", profileId: p.id })} className="rounded-xl border border-[var(--border)] px-5 py-3 text-sm font-bold text-[var(--text)]">Ver mi perfil público</button>
          )}
        </div>
      </form>

      {p && (
        <section aria-labelledby="pe-hours-h" className="mt-9 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 id="pe-hours-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
            <CalendarClock size={20} className="text-[var(--accent)]" aria-hidden="true" /> Mi agenda · días y horarios de atención
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
            Elige qué días atiendes citas: los clientes que ya pagaron su asesoría solo podrán agendar dentro de estos días y horarios, y cada cambio rige al momento para las citas nuevas. Recuerda: cancelar una cita cuesta $100 MXN ($80 a la otra parte y $20 a KYVA), y lo mismo paga el cliente si cancela él.
          </p>
          <div className="mt-4 space-y-2">
            {[1, 2, 3, 4, 5, 6, 0].map((day) => {
              const row = hours.find((h) => h.day === day)!;
              const names = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
              return (
                <div key={day} className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3">
                  <label className="flex min-w-32 cursor-pointer items-center gap-2.5 text-sm font-extrabold text-[var(--text)]">
                    <input
                      type="checkbox"
                      checked={row.open}
                      onChange={(e) => setHours(hours.map((h) => (h.day === day ? { ...h, open: e.target.checked } : h)))}
                      className="h-5 w-5 accent-[#246bfd]"
                      aria-label={`Atiendo los ${names[day]}`}
                    />
                    {names[day]}
                  </label>
                  {row.open ? (
                    <span className="flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">
                      <input type="time" aria-label={`Hora de inicio del ${names[day]}`} value={row.from} onChange={(e) => setHours(hours.map((h) => (h.day === day ? { ...h, from: e.target.value } : h)))} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]" />
                      –
                      <input type="time" aria-label={`Hora de fin del ${names[day]}`} value={row.to} onChange={(e) => setHours(hours.map((h) => (h.day === day ? { ...h, to: e.target.value } : h)))} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm text-[var(--text)]" />
                    </span>
                  ) : (
                    <span className="text-sm font-semibold text-[var(--faint)]">No atiendo</span>
                  )}
                </div>
              );
            })}
          </div>
          <button type="button" disabled={saveHours.isPending} onClick={() => saveHours.mutate()} className="mt-4 rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">
            {saveHours.isPending ? "Guardando…" : "Guardar horario de agenda"}
          </button>
        </section>
      )}

      {p && (
        <>
          <section aria-labelledby="svc-h" className="mt-9">
            <h2 id="svc-h" className="text-xl font-extrabold text-[var(--text)]">{t("projects.title")}{myServices.data ? ` (${myServices.data.services.length})` : ""}</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">Aquí publicas tus proyectos nuevos, los editas, los pausas y los eliminas. Lo que publiques aparece en tu perfil para que los clientes lo contraten.</p>
            {svcDeleteError && (
              <div className="mt-4 rounded-xl border border-[var(--amber)]/50 bg-[var(--amber-soft)] px-4 py-3" role="alert">
                <p className="text-sm font-semibold text-[var(--text)]">{svcDeleteError}</p>
                <button type="button" onClick={() => shell.go({ name: "contracts" })} className="mt-2 rounded-xl bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white">{t("projects.viewContracts")}</button>
              </div>
            )}
            {myServices.data && myServices.data.services.length === 0 && (
              <div className="mt-4"><EmptyState title={t("projects.emptyTitle")} body={t("projects.emptyBody")}>
                <button type="button" onClick={() => shell.go({ name: "publishProject" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("projects.publishFirst")}</button>
              </EmptyState></div>
            )}
            <button type="button" onClick={() => shell.go({ name: "publishProject" })} className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">{t("projects.publishCta")}</button>            <ul className="mt-4 space-y-3">
              {myServices.data?.services.map((s) => (
                <li key={s.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="min-w-0 flex-1">
                      <span className="block font-extrabold text-[var(--text)]">{s.title}</span>
                      <span className="block text-sm text-[var(--dim)]">{s.billingType === "hourly" ? `${money(s.price)}/h · ${t("publish.hourlyTag")}` : `${money(s.price)} · ${s.deliveryTime || "Tiempo por definir"}`} · {s.active ? "Publicado" : "En pausa"}</span>
                      {(s.tiers.length > 0 || s.extras.length > 0) && (
                        <span className="block text-xs font-semibold text-[var(--accent)]">
                          {s.tiers.map((tier) => `${tier.name} ${money(tier.price)}`).join(" · ")}{s.tiers.length > 0 && s.extras.length > 0 ? " · " : ""}{s.extras.map((e) => `${e.name} +${money(e.price)}`).join(" · ")}
                        </span>
                      )}
                    </span>
                    {s.active && (
                      <ShareButtons text={`${t("share.serviceText")}: "${s.title}" — ${money(s.price)} · ${shell.user!.name} en KYVA AGENCY`} />
                    )}
                    <button type="button" onClick={() => (editSvcId === s.id ? setEditSvcId(null) : startEditSvc(s))} aria-expanded={editSvcId === s.id} className="min-h-[45px] rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold text-[var(--text)]">
                      {editSvcId === s.id ? "Cerrar" : t("projects.edit")}
                    </button>
                    <button type="button" disabled={toggleService.isPending} onClick={() => toggleService.mutate({ serviceId: s.id, active: !s.active })} className="min-h-[45px] rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold text-[var(--text)]">
                      {s.active ? t("publishProject.pause") : t("publishProject.publish")}
                    </button>
                    {confirmDeleteSvcId === s.id ? (
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[var(--red)]">{t("projects.deleteConfirm")}</span>
                        <button
                          type="button"
                          disabled={deleteService.isPending}
                          onClick={() => deleteService.mutate(s.id)}
                          className="min-h-[45px] rounded-lg bg-[var(--red)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-60"
                        >
                          {t("projects.deleteYes")}
                        </button>
                        <button type="button" onClick={() => setConfirmDeleteSvcId(0)} className="min-h-[45px] rounded-lg bg-[var(--surface-2)] px-3 py-2 text-sm font-bold text-[var(--text)]">
                          {t("projects.deleteCancel")}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSvcId(s.id)}
                        className="min-h-[45px] rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)] transition active:scale-95"
                      >
                        {t("projects.delete")}
                      </button>
                    )}
                  </div>
                  {editSvcId === s.id && (
                    <form
                      className="mt-4 grid gap-3 border-t border-[var(--border)] pt-4"
                      onSubmit={(e) => { e.preventDefault(); if (editSvc.title.trim().length < 5) { setNotice("El servicio necesita un título de al menos 5 caracteres."); return; } updateService.mutate(); }}
                    >
                      <p className="font-extrabold text-[var(--text)]">{t("publishProject.editTitle")}</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor={`es-title-${s.id}`} className={labelCls}>{t("publishProject.titleLabel")}</label>
                          <input id={`es-title-${s.id}`} {...FIELDS.updateService.title} value={editSvc.title} onChange={(e) => setEditSvc({ ...editSvc, title: e.target.value })} className={inputCls} />
                        </div>
                        <div>
                          <label htmlFor={`es-price-${s.id}`} className={labelCls}>{editSvc.billingType === "hourly" ? t("publishProject.hourlyLabel") : t("publishProject.priceLabel")}</label>
                          <input id={`es-price-${s.id}`} {...FIELDS.updateService.price} type="number" inputMode="numeric" value={editSvc.price} onChange={(e) => setEditSvc({ ...editSvc, price: e.target.value })} className={inputCls} />
                        </div>
                      </div>
                      <fieldset>
                        <legend className={labelCls}>{t("publishProject.billingLabel")}</legend>
                        <div className="mt-1.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de cobro del servicio">
                          {([["fixed", t("publish.fixed")], ["hourly", t("publish.hourly")]] as const).map(([v, label]) => (
                            <button key={v} type="button" role="radio" aria-checked={editSvc.billingType === v} onClick={() => setEditSvc({ ...editSvc, billingType: v })} className={`rounded-xl border px-3.5 py-2.5 text-left text-sm font-extrabold transition ${editSvc.billingType === v ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text)]" : "border-[var(--border)] text-[var(--text)]"}`}>
                              {label}
                            </button>
                          ))}
                        </div>
                      </fieldset>
                      <div>
                        <label htmlFor={`es-desc-${s.id}`} className={labelCls}>{t("publishProject.descLabel")}</label>
                        <textarea id={`es-desc-${s.id}`} {...FIELDS.updateService.description} value={editSvc.description} onChange={(e) => setEditSvc({ ...editSvc, description: e.target.value })} rows={2} className={inputCls} />
                      </div>
                      <div>
                        <label htmlFor={`es-time-${s.id}`} className={labelCls}>{t("publishProject.timeLabel")}</label>
                        <input id={`es-time-${s.id}`} {...FIELDS.updateService.deliveryTime} value={editSvc.deliveryTime} onChange={(e) => setEditSvc({ ...editSvc, deliveryTime: e.target.value })} className={inputCls} />
                      </div>
                      {editSvc.billingType !== "hourly" && <TierExtraEditor tiers={editTiers} setTiers={setEditTiers} extras={editExtras} setExtras={setEditExtras} idPrefix={`es-${s.id}`} />}
                      <button type="submit" disabled={updateService.isPending} className="justify-self-start rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{updateService.isPending ? "Guardando…" : "Guardar cambios"}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="rev-h" className="mt-9">
            <h2 id="rev-h" className="text-xl font-extrabold text-[var(--text)]">Mis reseñas {myReviews.data?.rating ? `· ${myReviews.data.rating.toFixed(1)} ★` : ""}</h2>
            {myReviews.data && myReviews.data.reviews.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">Aún no tienes reseñas. Aparecerán cuando completes contrataciones y tus clientes te califiquen.</p>}
            <ul className="mt-4 space-y-3">
              {myReviews.data?.reviews.map((r) => (
                <li key={r.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[var(--text)]">{r.clientName} · {r.contractTitle}</span>
                    <Stars value={r.average} />
                  </div>
                  {r.comment && <p className="mt-1.5 text-sm text-[var(--dim)]">{r.comment}</p>}
                  {r.imageUrls.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {r.imageUrls.map((u, j) => (
                        <a key={u} href={u} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl ring-1 ring-[var(--border)] transition hover:opacity-90" aria-label={`Foto ${j + 1} de la reseña de ${r.clientName} (abrir en grande)`}>
                          <img src={u} alt={`Foto ${j + 1} adjunta a la reseña de ${r.clientName}`} className="h-20 w-20 object-cover" loading="lazy" />
                        </a>
                      ))}
                    </div>
                  )}
                  {r.response ? (
                    <p className="mt-2 rounded-lg bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--dim)]"><span className="font-bold text-[var(--text)]">Tu respuesta: </span>{r.response}</p>
                  ) : (
                    <form
                      className="mt-2.5 flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const draft = responseDraft[r.id] ?? "";
                        if (draft.trim().length >= 2) respond.mutate({ reviewId: r.id, response: draft });
                      }}
                    >
                      <label htmlFor={`resp-${r.id}`} className="sr-only">Responder a esta reseña</label>
                      <input id={`resp-${r.id}`} {...FIELDS.respondReview.response} value={responseDraft[r.id] ?? ""} onChange={(e) => setResponseDraft({ ...responseDraft, [r.id]: e.target.value })} placeholder="Responder públicamente…" className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                      <button type="submit" disabled={respond.isPending} className="rounded-lg bg-[var(--navy)] px-3.5 py-2 text-sm font-bold text-white">Responder</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

// ---------------- Verification center ----------------

// ---------------- Prueba de habilidad + triple verificación ----------------

function SkillTestPanel({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const mine = useQuery({ queryKey: ["mySkillTests", userId], queryFn: () => api.mySkillTests({ userId }) });
  const categories = boot.data?.categories ?? [];
  const [category, setCategory] = useState("");
  const activeCategory = category || shell.profile?.category || categories[0]?.name || "";
  const [started, setStarted] = useState(false);
  const test = useQuery({ queryKey: ["skillTest", activeCategory], queryFn: () => api.getSkillTest({ category: activeCategory }), enabled: started && !!activeCategory });
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<{ score: number; passed: boolean; level: string; correct: boolean[] } | null>(null);
  const [notice, setNotice] = useState("");
  const submitTest = useMutation({
    mutationFn: async () => await api.submitSkillTest({ userId, category: activeCategory, answers }),
    onSuccess: (r) => { setResult({ score: r.score, passed: r.passed, level: r.level, correct: r.correct }); qc.invalidateQueries({ queryKey: ["mySkillTests", userId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo calificar la prueba."),
  });
  const steps = [
    { label: "Cédula profesional comprobada", done: !!shell.profile?.credentialsReviewed },
    { label: "Prueba de habilidad aprobada", done: !!shell.profile?.skillTestPassed },
    { label: "Desempeño real en KYVA", done: (shell.profile?.completedContracts ?? 0) > 0 },
  ];
  return (
    <section aria-labelledby="skill-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <h2 id="skill-h" className="flex flex-wrap items-center gap-2 font-extrabold text-[var(--text)]">
        <GraduationCap size={19} className="text-[var(--accent)]" aria-hidden="true" /> Triple verificación y prueba de habilidad
        {shell.profile && <LevelBadge profile={shell.profile} />}
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        Tu nivel en KYVA se calcula de tres pruebas reales e independientes: tu cédula profesional comprobada, una prueba de habilidad de tu categoría y tu desempeño real (contrataciones completadas y calificaciones de clientes). Nadie puede comprarlo ni subirlo a mano.
      </p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-3">
        {steps.map((s) => (
          <li key={s.label} className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold ${s.done ? "bg-[var(--green-soft)] text-[#14704f]" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}>
            {s.done ? <CheckCircle2 size={16} aria-hidden="true" /> : <CircleDashed size={16} aria-hidden="true" />}
            {s.label}{s.label.startsWith("Desempeño") && shell.profile ? ` (${shell.profile.completedContracts} completadas)` : ""}
          </li>
        ))}
      </ul>
      {mine.data && mine.data.attempts.length > 0 && (
        <p className="mt-3 text-xs font-semibold text-[var(--faint)]">
          Tus intentos: {mine.data.attempts.map((a) => `${a.category}: ${a.score}%${a.passed ? " (aprobada)" : ""}`).join(" · ")}
        </p>
      )}
      {notice && <p className="mt-3 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{notice}</p>}
      {!started ? (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="skill-cat" className={labelCls}>Categoría de la prueba</label>
            <select id="skill-cat" value={activeCategory} onChange={(e) => setCategory(e.target.value)} className={inputCls}>
              {categories.map((c) => <option key={c.slug} value={c.name}>{c.name}</option>)}
            </select>
          </div>
          <button type="button" disabled={!activeCategory} onClick={() => { setStarted(true); setResult(null); setAnswers([]); setNotice(""); }} className="rounded-xl bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">
            Iniciar prueba de habilidad
          </button>
          <p className="w-full text-xs text-[var(--faint)]">5 preguntas de tu categoría. Apruebas con 80% o más. Puedes repetirla cuando quieras; cuenta tu mejor resultado.</p>
        </div>
      ) : test.isPending ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Cargando tu prueba…</p>
      ) : test.data ? (
        <form
          className="mt-4 grid gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (answers.length !== test.data.questions.length || answers.some((a) => typeof a !== "number")) { setNotice("Responde todas las preguntas para calificar tu prueba."); return; }
            setNotice("");
            submitTest.mutate();
          }}
        >
          <p className="text-sm font-bold text-[var(--text)]">Prueba de {test.data.category} · {test.data.questions.length} preguntas · apruebas con 80%</p>
          {test.data.questions.map((q, qi) => (
            <fieldset key={qi} className="rounded-2xl border border-[var(--border)] p-4">
              <legend className="px-1 text-sm font-extrabold text-[var(--text)]">{qi + 1}. {q.q}</legend>
              <div className="mt-2 grid gap-1.5">
                {q.options.map((opt, oi) => {
                  const correctMark = result ? result.correct[qi] && oi === answers[qi] : false;
                  const wrongMark = result ? !result.correct[qi] && oi === answers[qi] : false;
                  return (
                    <label key={oi} className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${result ? (correctMark ? "bg-[var(--green-soft)] text-[#14704f]" : wrongMark ? "bg-[var(--red-soft)] text-[var(--red)]" : "text-[var(--dim)]") : "bg-[var(--surface-2)] text-[var(--text)] hover:bg-[var(--accent-soft)]"}`}>
                      <input type="radio" name={`skill-q-${qi}`} checked={answers[qi] === oi} disabled={!!result} onChange={() => setAnswers((prev) => { const next = [...prev]; next[qi] = oi; return next; })} className="h-4 w-4 shrink-0 accent-[var(--accent)]" />
                      {opt}
                    </label>
                  );
                })}
              </div>
              {result && <p className="mt-2 text-xs font-bold">{result.correct[qi] ? <span className="text-[#14704f]">Correcta</span> : <span className="text-[var(--red)]">Incorrecta</span>}</p>}
            </fieldset>
          ))}
          {result ? (
            <div className="rounded-2xl bg-[var(--accent-soft)] px-4 py-3.5" role="status">
              <p className="text-sm font-extrabold text-[var(--accent-strong)]">
                {result.passed ? `¡Aprobaste con ${result.score}%! Tu insignia de habilidad ya suma a tu nivel.` : `Obtuviste ${result.score}%: necesitas 80% para aprobar. Puedes intentarlo de nuevo cuando quieras.`}
              </p>
              <button type="button" onClick={() => { setStarted(false); setResult(null); setAnswers([]); }} className="mt-2 rounded-lg bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white">Terminar</button>
            </div>
          ) : (
            <button type="submit" disabled={submitTest.isPending} className="justify-self-start rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{submitTest.isPending ? "Calificando…" : "Calificar mi prueba"}</button>
          )}
        </form>
      ) : (
        <p className="mt-4 text-sm text-[var(--dim)]">No hay prueba disponible para esta categoría todavía.</p>
      )}
    </section>
  );
}

export function Verification({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ["myVerifications", userId], queryFn: () => api.myVerifications({ userId }) });
  const [kind, setKind] = useState<"identity" | "credentials" | "documents">("identity");
  const [detail, setDetail] = useState("");
  const [cedulaNumber, setCedulaNumber] = useState("");
  const [cedulaImg, setCedulaImg] = useState<{ dataBase64: string; mimeType: string; name: string } | null>(null);
  const [notice, setNotice] = useState("");
  const submit = useMutation({
    mutationFn: async () =>
      await api.submitVerification({
        userId,
        kind,
        detail,
        cedulaNumber: kind === "credentials" ? cedulaNumber : "",
        ...(kind === "credentials" && cedulaImg ? { cedulaImage: { dataBase64: cedulaImg.dataBase64, mimeType: cedulaImg.mimeType } } : {}),
      }),
    onSuccess: (r) => {
      setDetail("");
      setCedulaImg(null);
      setNotice(r.autoRejected
        ? "Tu verificación de credenciales fue rechazada automáticamente: no adjuntaste tu cédula profesional. Adjunta la imagen de tu cédula y vuelve a enviarla."
        : "Documentación enviada. Un administrador de KYVA la revisará y te notificaremos el resultado.");
      qc.invalidateQueries({ queryKey: ["myVerifications", userId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo enviar."),
  });
  const pickCedula = async (file: File | undefined) => {
    if (!file) return;
    try {
      const img = await fileToBase64(file);
      setCedulaImg({ dataBase64: img.dataBase64, mimeType: img.mimeType, name: file.name });
    } catch {
      setNotice("No se pudo leer la imagen de la cédula. Prueba con un JPG, PNG o WebP.");
    }
  };
  const verifyBasic = useMutation({
    mutationFn: async (k: "email" | "phone") => await api.verifyContact({ userId, kind: k }),
    onSuccess: () => { setNotice("Contacto verificado."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo verificar."),
  });
  const u = shell.user!;
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <PageTitle title="KYVA VERIFIED" sub="Comprobaciones independientes: cada insignia significa exactamente lo que dice." />
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="font-extrabold text-[var(--text)]">Correo verificado</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{u.email}</p>
          {u.emailVerified ? <Chip tone="green">Verificado</Chip> : (
            <button type="button" disabled={verifyBasic.isPending} onClick={() => verifyBasic.mutate("email")} className="mt-3 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-bold text-white">Verificar correo</button>
          )}
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="font-extrabold text-[var(--text)]">Teléfono verificado</p>
          <p className="mt-1 text-sm text-[var(--dim)]">{u.phone || "Agrega tu teléfono en Mi cuenta"}</p>
          {u.phoneVerified ? <Chip tone="green">Verificado</Chip> : (
            <button type="button" disabled={verifyBasic.isPending || !u.phone} onClick={() => verifyBasic.mutate("phone")} className="mt-3 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-40">Verificar teléfono</button>
          )}
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="font-extrabold text-[var(--text)]">Identidad verificada</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Confirma que eres quien dice tu perfil. No certifica tu capacidad profesional.</p>
          <p className="mt-2">{shell.profile?.identityVerified ? <Chip tone="green">Verificada</Chip> : <Chip>Sin verificar</Chip>}</p>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="font-extrabold text-[var(--text)]">Credenciales revisadas</p>
          <p className="mt-1 text-sm text-[var(--dim)]">KYVA revisó tus documentos profesionales (cédula, título, certificaciones).</p>
          <p className="mt-2">{shell.profile?.credentialsReviewed ? <Chip tone="green">Revisadas</Chip> : <Chip>Sin revisar</Chip>}</p>
        </div>
      </div>

      <SkillTestPanel shell={shell} />

      <form
        className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (detail.trim().length < 5) { setNotice("Describe el documento que envías (mínimo 5 caracteres)."); return; }
          submit.mutate();
        }}
      >
        <h2 className="flex items-center gap-2 font-extrabold text-[var(--text)]"><FileCheck2 size={19} className="text-[var(--accent)]" aria-hidden="true" /> Enviar documentación a revisión</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-[220px_1fr]">
          <div>
            <label htmlFor="ver-kind" className={labelCls}>Tipo de verificación</label>
            <select id="ver-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={inputCls}>
              <option value="identity">Identidad oficial</option>
              <option value="credentials">Credenciales profesionales</option>
              <option value="documents">Documentos de empresa</option>
            </select>
          </div>
          <div>
            <label htmlFor="ver-detail" className={labelCls}>Detalle del documento</label>
            <input id="ver-detail" {...FIELDS.submitVerification.detail} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Ej. INE vigente y cédula profesional 12345678" className={inputCls} />
          </div>
        </div>
        {kind === "credentials" && (
          <div className="mt-4 rounded-2xl border border-[#e8a33d]/50 bg-[var(--amber-soft)] p-4">
            <p className="flex items-start gap-2 text-sm font-bold text-[var(--text)]">
              <TriangleAlert size={17} className="mt-0.5 shrink-0 text-[var(--amber)]" aria-hidden="true" />
              La verificación de credenciales exige tu cédula profesional
            </p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              Una cuenta verificada en KYVA significa cédula profesional comprobada. Adjunta la imagen de tu cédula: <strong>sin ella, la verificación se rechaza automáticamente</strong> y ningún administrador podrá aprobarla. Sin cédula igual puedes publicar y ofrecer tus servicios; tu perfil solo no mostrará la insignia de credenciales.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="ver-ced-num" className={labelCls}>Número de cédula profesional</label>
                <input id="ver-ced-num" {...FIELDS.submitVerification.cedulaNumber} value={cedulaNumber} onChange={(e) => setCedulaNumber(e.target.value)} placeholder="Ej. 12345678" className={inputCls} />
              </div>
              <div>
                <span className={labelCls} id="ver-ced-file-label">Imagen de tu cédula (JPG, PNG o WebP)</span>
                <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)]" aria-labelledby="ver-ced-file-label">
                  <ImagePlus size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                  <span className="min-w-0 truncate">{cedulaImg ? cedulaImg.name : "Adjuntar imagen de la cédula"}</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Adjuntar imagen de la cédula profesional" onChange={(e) => { void pickCedula(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
              </div>
            </div>
            {cedulaImg && <p className="mt-2 text-xs font-semibold text-[#14704f]">Cédula adjunta lista para enviar. Solo KYVA ADMIN podrá verla durante la revisión.</p>}
          </div>
        )}
        <p className="mt-2 text-xs text-[var(--faint)]">Tus documentos solo los revisa KYVA ADMIN dentro de este proceso. Nunca compartas documentos oficiales en publicaciones o chats públicos.</p>
        <button type="submit" disabled={submit.isPending} className="mt-4 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white">{submit.isPending ? "Enviando…" : "Enviar a revisión"}</button>
      </form>

      <h2 className="mt-8 text-lg font-extrabold text-[var(--text)]">Mis envíos</h2>
      {mine.data && mine.data.verifications.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin envíos todavía.</p>}
      <ul className="mt-3 space-y-2.5">
        {mine.data?.verifications.map((v) => (
          <li key={v.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">
                <span className="font-bold text-[var(--text)]">{v.kind === "identity" ? "Identidad" : v.kind === "credentials" ? "Credenciales" : "Documentos"}</span>
                <span className="text-[var(--dim)]"> · {v.detail} · {fmtDate(v.createdAt)}</span>
                {v.kind === "credentials" && (
                  <span className={`ml-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${v.hasCedula ? "bg-[var(--green-soft)] text-[#14704f]" : "bg-[var(--red-soft)] text-[var(--red)]"}`}>
                    {v.hasCedula ? `Cédula adjunta${v.cedulaNumber ? ` · ${v.cedulaNumber}` : ""}` : "Sin cédula adjunta"}
                  </span>
                )}
              </span>
              <Chip tone={v.status === "approved" ? "green" : v.status === "rejected" ? "red" : "amber"}>{v.status === "approved" ? "Aprobada" : v.status === "rejected" ? "Rechazada" : "En revisión"}</Chip>
            </div>
            {v.reviewNote && <p className="mt-1.5 text-xs font-semibold leading-relaxed text-[var(--red)]">{v.reviewNote}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- Account settings ----------------

/** Verificación de identidad legal (KYC antifraude): the document upload + review state every account needs before paying through SPEI, OXXO or Mercado Pago. */
export function IdentityVerificationSection({ userId }: { userId: number }) {
  const qc = useQueryClient();
  const identity = useIdentity(userId);
  const idv = identity.data?.identity;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ docType: "ine" as "ine" | "pasaporte" | "licencia" | "otro", legalName: "", docNumber: "", curp: "", address: "" });
  const [front, setFront] = useState<ProofImageState | null>(null);
  const [back, setBack] = useState<ProofImageState | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submit = useMutation({
    mutationFn: async () =>
      await api.submitIdentityVerification({
        userId,
        docType: form.docType,
        legalName: form.legalName,
        docNumber: form.docNumber,
        curp: form.curp,
        address: form.address,
        frontImage: { dataBase64: front!.dataBase64, mimeType: front!.mimeType },
        backImage: back ? { dataBase64: back.dataBase64, mimeType: back.mimeType } : undefined,
      }),
    onSuccess: () => {
      setEditing(false);
      setFront(null);
      setBack(null);
      setNotice("Documento enviado: tu identidad quedó EN REVISIÓN. Te avisaremos cuando KYVA la apruebe.");
      qc.invalidateQueries({ queryKey: ["myIdentity", userId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo enviar el documento."),
  });
  const showForm = editing || !idv || idv.status === "rechazada";
  return (
    <section aria-labelledby="identity-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <h2 id="identity-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
        <ShieldCheck size={19} className="text-[var(--accent)]" aria-hidden="true" /> Verificación de identidad (antifraude)
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        Para qué sirve: es tu identificación legal en KYVA. Sin identidad verificada <strong className="text-[var(--text)]">no puedes pagar por SPEI, OXXO ni Mercado Pago</strong> — ni como cliente ni como profesional — porque esos canales no dejan rastro bancario automático. Tu documento queda resguardado como evidencia legal de tus pagos: si alguien intenta un fraude o un lavado de dinero, KYVA tiene los datos reales para actuar y demandar. Nunca se publica ni se vende.
      </p>
      {notice && <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {idv?.status === "verificada" && !editing && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--green-soft)] px-4 py-3.5">
          <span className="verify-pop grid h-11 w-11 place-items-center rounded-full bg-[var(--green)] text-white">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path className="check-draw" d="M4 12.5 9.5 18 20 6.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-extrabold text-[#14704f]">Identidad verificada</p>
            <p className="text-sm text-[#14704f]">{idv.legalName} · {idv.docType === "ine" ? "Credencial de elector (INE)" : idv.docType === "pasaporte" ? "Pasaporte" : idv.docType === "licencia" ? "Licencia de conducir" : "Documento oficial"} {idv.docNumber}</p>
          </div>
          <Chip tone="green">Puedes pagar por SPEI · OXXO · Mercado Pago</Chip>
        </div>
      )}
      {idv?.status === "pendiente" && !editing && (
        <div className="mt-4 grid gap-3">
          <p className="flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold leading-relaxed text-[var(--amber)]">
            <Clock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            Tu documento está EN REVISIÓN ({idv.legalName}). La revisión es manual para que sea real: en cuanto se apruebe podrás pagar por SPEI, OXXO y Mercado Pago.
          </p>
          {idv.frontUrl && (
            <div className="pay-scan overflow-hidden rounded-xl border border-[var(--border)]">
              <img src={idv.frontUrl} alt="Frente de tu documento de identidad en revisión" className="max-h-44 w-full object-cover" />
            </div>
          )}
        </div>
      )}
      {idv?.status === "rechazada" && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold leading-relaxed text-[var(--red)]">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          Tu verificación fue rechazada{idv.reviewNote ? `: ${idv.reviewNote}` : ""}. Corrige los datos o sube un documento legible y vuelve a enviarlo.
        </p>
      )}
      {showForm ? (
        <form
          className="mt-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (form.legalName.trim().length < 5) { setError("Escribe tu nombre completo exactamente como aparece en el documento."); return; }
            if (form.docNumber.trim().length < 4) { setError("Escribe el número de tu documento (clave de elector, número de pasaporte o de licencia)."); return; }
            if (form.address.trim().length < 10) { setError("Escribe tu domicilio completo como aparece en el documento."); return; }
            if (!front) { setError("Sube la foto del frente de tu documento oficial."); return; }
            submit.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="idv-type" className={labelCls}>Documento oficial</label>
              <select id="idv-type" value={form.docType} onChange={(e) => setForm({ ...form, docType: e.target.value as typeof form.docType })} className={inputCls}>
                <option value="ine">Credencial de elector (INE)</option>
                <option value="pasaporte">Pasaporte</option>
                <option value="licencia">Licencia de conducir</option>
                <option value="otro">Otro documento oficial con foto</option>
              </select>
            </div>
            <div>
              <label htmlFor="idv-name" className={labelCls}>Nombre completo (como en el documento)</label>
              <input id="idv-name" {...FIELDS.submitIdentityVerification.legalName} value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} className={inputCls} autoComplete="name" placeholder="Ej. María Fernanda López García" />
            </div>
            <div>
              <label htmlFor="idv-number" className={labelCls}>Número del documento</label>
              <input id="idv-number" {...FIELDS.submitIdentityVerification.docNumber} value={form.docNumber} onChange={(e) => setForm({ ...form, docNumber: e.target.value })} className={inputCls} placeholder="Clave de elector / número de pasaporte" />
            </div>
            <div>
              <label htmlFor="idv-curp" className={labelCls}>CURP (opcional)</label>
              <input id="idv-curp" {...FIELDS.submitIdentityVerification.curp} value={form.curp} onChange={(e) => setForm({ ...form, curp: e.target.value.toUpperCase() })} className={inputCls} placeholder="18 caracteres" />
            </div>
          </div>
          <div>
            <label htmlFor="idv-address" className={labelCls}>Domicilio (como en el documento)</label>
            <input id="idv-address" {...FIELDS.submitIdentityVerification.address} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputCls} autoComplete="street-address" placeholder="Calle, número, colonia, ciudad, estado, CP" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="idv-front" className={labelCls}>Foto del frente</label>
              <input id="idv-front" type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 w-full rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--dim)]" onChange={async (e) => { const p = await readProofFile(e.target.files?.[0]).catch(() => null); if (p) setFront(p); }} />
              {front && <img src={front.preview} alt="Vista previa del frente de tu documento" className="mt-2 max-h-36 w-full rounded-xl border border-[var(--border)] object-cover" />}
            </div>
            <div>
              <label htmlFor="idv-back" className={labelCls}>Foto del reverso (recomendado)</label>
              <input id="idv-back" type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 w-full rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--dim)]" onChange={async (e) => { const p = await readProofFile(e.target.files?.[0]).catch(() => null); if (p) setBack(p); }} />
              {back && <img src={back.preview} alt="Vista previa del reverso de tu documento" className="mt-2 max-h-36 w-full rounded-xl border border-[var(--border)] object-cover" />}
            </div>
          </div>
          <p className="text-xs leading-relaxed text-[var(--faint)]">Foto legible, sin reflejos y con las cuatro esquinas visibles. KYVA guarda el documento cifrado en su almacenamiento propio y solo lo ve el equipo de verificación; queda asociado a tus pagos como evidencia legal en caso de fraude, conforme al aviso de privacidad.</p>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={submit.isPending} className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{submit.isPending ? "Enviando…" : idv ? "Volver a enviar mi documento" : "Enviar mi documento a revisión"}</button>
            {editing && <button type="button" onClick={() => setEditing(false)} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">Cancelar</button>}
          </div>
        </form>
      ) : (
        idv?.status === "verificada" && (
          <button type="button" onClick={() => setEditing(true)} className="mt-3 text-sm font-bold text-[var(--accent)]">Actualizar mi documento</button>
        )
      )}
    </section>
  );
}

// ---------------- Mis likes y guardados ----------------
// Liked stories, saved stories, saved services and favorite profiles,
// each with a link to its destination and a remove button that takes
// it out of the list instantly (the query refetches on success).
function LikesAndSavesSection({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["likesAndSaves", userId], queryFn: () => api.listMyLikesAndSaves({ userId }) });
  const inv = () => qc.invalidateQueries({ queryKey: ["likesAndSaves", userId] });
  const unlike = useMutation({ mutationFn: async (storyId: number) => await api.toggleStoryLike({ userId, storyId }), onSuccess: inv });
  const unsave = useMutation({ mutationFn: async (args: { kind: "story" | "service"; targetId: number }) => await api.toggleSaveItem({ userId, kind: args.kind, targetId: args.targetId }), onSuccess: inv });
  const unfav = useMutation({ mutationFn: async (profileId: number) => await api.toggleFavorite({ userId, profileId }), onSuccess: inv });
  const d = data.data;
  const total = (d?.likedStories.length ?? 0) + (d?.savedStories.length ?? 0) + (d?.savedServices.length ?? 0) + (d?.favoriteProfiles.length ?? 0);
  return (
    <section aria-labelledby="likes-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <h2 id="likes-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
        <Heart size={18} className="text-[var(--red)]" aria-hidden="true" /> {t("likes.title")}
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">{t("likes.body")}</p>
      {data.isPending && <p className="mt-4 text-sm text-[var(--dim)]">{t("common.loading")}</p>}
      {d && total === 0 && <p className="mt-4 text-sm text-[var(--dim)]" role="status">{t("likes.empty")}</p>}
      {d && total > 0 && (
        <ul className="mt-4 space-y-2">
          {d.likedStories.map((s) => (
            <li key={`like-${s.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
              <button type="button" onClick={() => shell.go({ name: "story", storyId: s.id })} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-[var(--text)]"><Heart size={13} className="mr-1 inline fill-[var(--red)] text-[var(--red)]" aria-hidden="true" />{s.title}</span>
                <span className="block truncate text-xs text-[var(--dim)]">{s.category} · {s.providerName}</span>
              </button>
              <button type="button" disabled={unlike.isPending} onClick={() => unlike.mutate(s.id)} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]">{t("common.remove")}</button>
            </li>
          ))}
          {d.savedStories.map((s) => (
            <li key={`save-story-${s.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
              <button type="button" onClick={() => shell.go({ name: "story", storyId: s.id })} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-[var(--text)]"><Bookmark size={13} className="mr-1 inline text-[var(--accent)]" aria-hidden="true" />{s.title}</span>
                <span className="block truncate text-xs text-[var(--dim)]">{s.category} · {s.providerName}</span>
              </button>
              <button type="button" disabled={unsave.isPending} onClick={() => unsave.mutate({ kind: "story", targetId: s.id })} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]">{t("common.remove")}</button>
            </li>
          ))}
          {d.savedServices.map((s) => (
            <li key={`save-svc-${s.service.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
              <button type="button" onClick={() => shell.go({ name: "professional", profileId: s.profileId })} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-[var(--text)]"><Bookmark size={13} className="mr-1 inline text-[var(--accent)]" aria-hidden="true" />{s.service.title}</span>
                <span className="block truncate text-xs text-[var(--dim)]">{s.category} · {s.professionalName} · {money(s.service.price)}</span>
              </button>
              <button type="button" disabled={unsave.isPending} onClick={() => unsave.mutate({ kind: "service", targetId: s.service.id })} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]">{t("common.remove")}</button>
            </li>
          ))}
          {d.favoriteProfiles.map((p) => (
            <li key={`fav-${p.id}`} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5">
              <button type="button" onClick={() => shell.go({ name: "professional", profileId: p.id })} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-[var(--text)]"><Heart size={13} className="mr-1 inline fill-[var(--red)] text-[var(--red)]" aria-hidden="true" />{p.businessName || p.ownerName}</span>
                <span className="block truncate text-xs text-[var(--dim)]">{p.category} · {p.headline}</span>
              </button>
              <button type="button" disabled={unfav.isPending} onClick={() => unfav.mutate(p.id)} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]">{t("common.remove")}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Account({ shell }: { shell: Shell }) {
  const userId = shell.user!.id;
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: shell.user!.name, phone: shell.user!.phone, location: shell.user!.location });
  const [notice, setNotice] = useState("");
  const save = useMutation({
    mutationFn: async () => await api.updateAccount({ userId, name: form.name, phone: form.phone, location: form.location }),
    onSuccess: () => { setNotice("Datos actualizados."); qc.invalidateQueries(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar."),
  });
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwNotice, setPwNotice] = useState("");
  const [pwError, setPwError] = useState("");
  const changePw = useMutation({
    mutationFn: async () => await api.changePassword({ userId, currentPassword: pw.current, newPassword: pw.next }),
    onSuccess: (_r, _vars) => {
      // Keep the chat key backup openable with the NEW password.
      void rewrapChatKeyBackup(userId, pw.next);
      setPw({ current: "", next: "", confirm: "" });
      setPwError("");
      setPwNotice(t("account.pwChanged"));
    },
    onError: (e) => {
      setPwNotice("");
      setPwError(e instanceof Error ? e.message : "No se pudo cambiar la contraseña.");
    },
  });
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <PageTitle title="Mi cuenta" sub="Para qué sirve: aquí controlas tus datos de contacto, tu identidad legal verificada (la llave para pagar por SPEI, OXXO y Mercado Pago), tus preferencias y tu contraseña." />
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <form
        className="mt-6 grid gap-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6"
        onSubmit={(e) => { e.preventDefault(); if (form.name.trim().length >= 2) save.mutate(); else setNotice("El nombre necesita al menos 2 caracteres."); }}
      >
        <div>
          <span className={labelCls} id="acc-email-label">Correo electrónico</span>
          <p className={`${inputCls} opacity-60`} role="note" aria-labelledby="acc-email-label">{shell.user!.email}</p>
          <p className="mt-1 text-xs text-[var(--faint)]">El correo es tu identificador de acceso y no se puede cambiar aquí.</p>
        </div>
        <div>
          <label htmlFor="acc-name" className={labelCls}>Nombre</label>
          <input id="acc-name" {...FIELDS.updateAccount.name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="acc-phone" className={labelCls}>Teléfono</label>
            <input id="acc-phone" {...FIELDS.updateAccount.phone} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label htmlFor="acc-loc" className={labelCls}>Ubicación</label>
            <input id="acc-loc" {...FIELDS.updateAccount.location} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputCls} />
          </div>
        </div>
        <p className="text-sm text-[var(--dim)]">Tipo de cuenta: <span className="font-bold text-[var(--text)]">{shell.user!.accountType === "company" ? "Empresa" : shell.user!.accountType === "professional" ? "Profesional" : shell.user!.accountType === "admin" ? "Administración KYVA" : "Cliente"}</span> · Recuerda: una misma cuenta funciona como cliente y como profesional con el selector de modo.</p>
        <button type="submit" disabled={save.isPending} className="justify-self-start rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white">{save.isPending ? "Guardando…" : "Guardar cambios"}</button>
      </form>

      <IdentityVerificationSection userId={userId} />

      <section aria-labelledby="prefs-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="prefs-h" className="text-lg font-extrabold text-[var(--text)]">{t("account.prefsTitle")}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("account.prefsBody")}</p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-bold text-[var(--text)]">{t("theme.label")}</span>
          <ThemeToggle value={shell.theme} onChange={shell.setTheme} />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-bold text-[var(--text)]">{t("lang.label")}</span>
          <LanguageToggle value={shell.lang} onChange={shell.setLang} />
        </div>
      </section>

      <AppInstallCard userId={userId} />

      <LikesAndSavesSection shell={shell} />

      <section aria-labelledby="changepw-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="changepw-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
          <Lock size={18} className="text-[var(--accent)]" aria-hidden="true" /> {t("account.changePwTitle")}
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("account.changePwBody")}</p>
        <form
          className="mt-4 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPwNotice("");
            if (!passwordMeetsPolicy(pw.next, 8)) { setPwError(t("pw.notMet")); return; }
            if (pw.next !== pw.confirm) { setPwError(t("account.pwMismatch")); return; }
            setPwError("");
            changePw.mutate();
          }}
        >
          <div>
            <label htmlFor="acc-pw-current" className={labelCls}>{t("account.currentPw")}</label>
            <PasswordField id="acc-pw-current" fieldProps={FIELDS.changePassword.currentPassword} autoComplete="current-password" value={pw.current} onChange={(v) => setPw({ ...pw, current: v })} className={inputCls} />
          </div>
          <div>
            <label htmlFor="acc-pw-new" className={labelCls}>{t("account.newPw")}</label>
            <PasswordField id="acc-pw-new" fieldProps={FIELDS.changePassword.newPassword} autoComplete="new-password" value={pw.next} onChange={(v) => setPw({ ...pw, next: v })} className={inputCls} />
          </div>
          <PasswordChecklist password={pw.next} minLength={8} />
          <div>
            <label htmlFor="acc-pw-confirm" className={labelCls}>{t("account.confirmPw")}</label>
            <PasswordField id="acc-pw-confirm" autoComplete="new-password" value={pw.confirm} onChange={(v) => setPw({ ...pw, confirm: v })} className={inputCls} />
          </div>
          {pwError && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{pwError}</p>}
          {pwNotice && <p className="rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--green)]" role="status">{pwNotice}</p>}
          <button type="submit" disabled={changePw.isPending || !pw.current} className="justify-self-start rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">
            {changePw.isPending ? t("account.changePwSaving") : t("account.changePwBtn")}
          </button>
        </form>
      </section>

      <section aria-labelledby="api-keys-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 id="api-keys-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
          <KeyRound size={18} className="text-[var(--accent)]" aria-hidden="true" /> {t("api.title")}
        </h2>
        <p className="mt-1 text-sm text-[var(--dim)]">{t("api.sub")}</p>
        <button
          type="button"
          onClick={() => shell.go({ name: "apiKeys" })}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
        >
          <KeyRound size={16} aria-hidden="true" /> {t("api.goKeys")}
        </button>
      </section>
    </div>
  );
}

// ---------------- KYVA ADMIN ----------------

// ---------------- KYVA ADMIN · Google sign-in configuration ----------------
// The owner pastes his Google Cloud OAuth client here; the server stores
// it (the secret is write-only and never comes back) and Google sign-in
// turns on everywhere. The redirect URI the owner must authorize in
// Google Cloud is this site's own public address.

function AdminDiagnosticsPanel({ adminId }: { adminId: number }) {
  const diag = useQuery({ queryKey: ["adminDiagnostics", adminId], queryFn: () => api.adminDiagnostics({ adminId }) });
  const d = diag.data;
  const seedDate = (iso: string) => {
    if (!iso) return "";
    const dt = new Date(iso);
    return Number.isNaN(dt.getTime()) ? iso : dt.toLocaleString();
  };
  return (
    <section aria-labelledby="adm-diag-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-diag-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <CheckCircle2 size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("diag.title")}
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("diag.body")}</p>
      {diag.isPending && <p className="mt-3 text-sm font-semibold text-[var(--dim)]">{t("diag.loading")}</p>}
      {d && d.moderation && !d.moderation.inferenceConfigured && (
        <p className="mt-4 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-bold text-[var(--amber)]" role="alert">{t("diag.moderationNotConfigured")}</p>
      )}
      {d && (
        <>
          <p className="mt-4 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("diag.counts")}</p>
          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {([
              [String(d.counts.users), t("diag.users")],
              [String(d.counts.profiles), t("diag.profiles")],
              [String(d.counts.categories), t("diag.categories")],
              [String(d.counts.services), t("diag.services")],
              [String(d.counts.openRequests), t("diag.openRequests")],
              [String(d.counts.contracts), t("diag.contracts")],
            ] as Array<[string, string]>).map(([value, label]) => (
              <div key={label} className="rounded-xl bg-[var(--surface-2)] px-3.5 py-3">
                <p className="text-xl font-extrabold leading-none text-[var(--text)]">{value}</p>
                <p className="mt-1.5 text-[11px] font-semibold leading-snug text-[var(--faint)]">{label}</p>
              </div>
            ))}
          </div>

          <p className="mt-5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("diag.catalog")}</p>
          <p className={`mt-2 rounded-lg px-3 py-2.5 text-xs font-bold ${d.missingCatalogProfiles === 0 ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`} role="status">
            {d.missingCatalogProfiles === 0 ? t("diag.catalogOk") : t("diag.catalogMissing")}
          </p>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {d.catalog.map((c) => (
              <li key={c.email} className="flex items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold text-[var(--text)]">
                {c.profileExists
                  ? <Check size={14} className="shrink-0 text-[var(--green)]" aria-hidden="true" />
                  : <TriangleAlert size={14} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 text-[var(--faint)]">
                  {t("diag.account")}: {c.userExists ? "✓" : "✗"} · {t("diag.profile")}: {c.profileExists ? "✓" : "✗"} · {c.serviceCount} {t("diag.servicesCount")}
                </span>
              </li>
            ))}
          </ul>

          <p className="mt-5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("diag.schema")}</p>
          {!d.schema.available ? (
            <p className="mt-2 rounded-lg bg-[var(--surface-2)] px-3 py-2.5 text-xs font-bold text-[var(--dim)]" role="status">{t("diag.schemaUnavailable")}</p>
          ) : d.schema.missingTables.length === 0 && d.schema.missingColumns.length === 0 ? (
            <p className="mt-2 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{t("diag.schemaOk")}</p>
          ) : (
            <div className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--amber)]" role="status">
              <p>{t("diag.schemaMissing")}</p>
              <p className="mt-1 break-words font-mono font-semibold">
                {[...d.schema.missingTables, ...d.schema.missingColumns].join(" · ")}
              </p>
            </div>
          )}

          <p className="mt-5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("diag.seed")}</p>
          <div className="mt-2 space-y-1.5 text-sm font-semibold text-[var(--text)]">
            <p>
              {t("diag.seedLastOk")}:{" "}
              <span className="text-[var(--dim)]">{d.seed.lastOkAt ? seedDate(d.seed.lastOkAt) : t("diag.seedNever")}</span>
            </p>
            {d.seed.lastCounts && (
              <p>
                {t("diag.seedCounts")}: <span className="break-all font-mono text-xs text-[var(--dim)]">{d.seed.lastCounts}</span>
              </p>
            )}
          </div>
          {d.seed.lastError ? (
            <div className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--amber)]" role="alert">
              <p>{t("diag.seedLastError")}{d.seed.lastErrorAt ? ` · ${seedDate(d.seed.lastErrorAt)}` : ""}</p>
              <p className="mt-1 break-words font-mono font-semibold">{d.seed.lastError}</p>
            </div>
          ) : (
            <p className="mt-2 rounded-lg bg-[var(--surface-2)] px-3 py-2.5 text-xs font-bold text-[var(--dim)]" role="status">{t("diag.seedNoError")}</p>
          )}
        </>
      )}
    </section>
  );
}

function AdminGooglePanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["adminGoogle", adminId], queryFn: () => api.adminGetGoogleAuth({ adminId }) });
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: async (args: { clientId: string; clientSecret: string }) => await api.adminSetGoogleAuth({ adminId, clientId: args.clientId, clientSecret: args.clientSecret }),
    onSuccess: () => {
      setMsg(t("google.saved"));
      setErr("");
      setClientSecret("");
      qc.invalidateQueries({ queryKey: ["adminGoogle", adminId] });
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : t("google.saveError"));
      setMsg("");
    },
  });
  const test = useMutation({
    mutationFn: async () =>
      await api.googleAuthStart({ redirectUri: `${window.location.origin}${window.location.pathname}` }),
    onSuccess: (r) => {
      if (r.configured && r.url) {
        window.location.assign(r.url);
      } else {
        setErr(t("google.notConfigured"));
        setMsg("");
      }
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : t("google.saveError"));
      setMsg("");
    },
  });
  const configured = cfg.data?.configured ?? false;
  return (
    <section aria-labelledby="adm-google-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-google-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <ShieldCheck size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("google.adminTitle")}
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("google.adminBody")}</p>
      <p className={`mt-3 rounded-lg px-3 py-2.5 text-xs font-bold ${configured ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`} role="status">
        {cfg.isPending ? t("google.loading") : configured ? t("google.configured") : t("google.notConfigured")}
      </p>
      {cfg.data && (
        <div className="mt-3 rounded-xl border border-[var(--border)] px-4 py-3">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("google.checklistTitle")}</p>
          <ul className="mt-2 space-y-1.5 text-sm font-semibold text-[var(--text)]">
            <li className="flex items-center gap-2">
              {cfg.data.clientId
                ? <Check size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" />
                : <TriangleAlert size={15} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />}
              {cfg.data.clientId ? t("google.idSaved") : t("google.idMissing")}
            </li>
            <li className="flex items-center gap-2">
              {cfg.data.secretSet
                ? <Check size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" />
                : <TriangleAlert size={15} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />}
              {cfg.data.secretSet ? t("google.secretSaved") : t("google.secretMissing")}
            </li>
          </ul>
          {configured && (
            <p className="mt-2 break-all text-xs font-semibold text-[var(--dim)]">
              Client ID: <span className="text-[var(--text)]">{cfg.data.clientId}</span>
            </p>
          )}
        </div>
      )}
      <div className="mt-3 rounded-xl bg-[var(--surface-2)] px-4 py-3">
        <p className="text-xs font-extrabold text-[var(--text)]">{t("google.whereTitle")}</p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">{t("google.whereBody")}</p>
      </div>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          setMsg("");
          setErr("");
          save.mutate({ clientId: clientId.trim(), clientSecret: clientSecret.trim() });
        }}
      >
        <div>
          <label className={labelCls} htmlFor="google-client-id">{t("google.clientId")}</label>
          <input
            id="google-client-id"
            className={inputCls}
            {...FIELDS.adminSetGoogleAuth.clientId}
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="….apps.googleusercontent.com"
            autoComplete="off"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="google-client-secret">{t("google.clientSecret")}</label>
          <PasswordField
            id="google-client-secret"
            className={inputCls}
            fieldProps={FIELDS.adminSetGoogleAuth.clientSecret}
            value={clientSecret}
            onChange={setClientSecret}
            placeholder="GOCSPX-…"
            autoComplete="off"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5 sm:col-span-2">
          <button
            type="submit"
            disabled={save.isPending || !clientId.trim() || !clientSecret.trim()}
            className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {t("google.save")}
          </button>
          {configured && (
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => { setMsg(""); setErr(""); save.mutate({ clientId: "", clientSecret: "" }); }}
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              {t("google.clear")}
            </button>
          )}
        </div>
      </form>
      <p className="mt-3 text-xs leading-relaxed text-[var(--faint)]">{t("google.redirectHint")}</p>
      {configured && (
        <button
          type="button"
          disabled={test.isPending}
          onClick={() => { setMsg(""); setErr(""); test.mutate(); }}
          className="mt-3 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {t("google.test")}
        </button>
      )}
      {msg && <p className="mt-2.5 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{msg}</p>}
      {err && <p className="mt-2.5 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}
    </section>
  );
}

function AdminEmailPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["adminEmail", adminId], queryFn: () => api.adminGetEmailConfig({ adminId }) });
  const [apiKey, setApiKey] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: async (args: { apiKey: string; fromEmail: string }) => await api.adminSetEmailConfig({ adminId, apiKey: args.apiKey, fromEmail: args.fromEmail }),
    onSuccess: () => {
      setMsg(t("resend.saved"));
      setErr("");
      setApiKey("");
      qc.invalidateQueries({ queryKey: ["adminEmail", adminId] });
      qc.invalidateQueries({ queryKey: ["passwordRecoveryStatus"] });
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : t("resend.saveError"));
      setMsg("");
    },
  });
  const configured = cfg.data?.configured ?? false;
  const fromEnv = cfg.data?.source === "env";
  return (
    <section aria-labelledby="adm-resend-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-resend-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Mail size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("resend.adminTitle")}
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("resend.adminBody")}</p>
      <p className={`mt-3 rounded-lg px-3 py-2.5 text-xs font-bold ${configured ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`} role="status">
        {cfg.isPending ? t("resend.loading") : configured ? (fromEnv ? t("resend.configuredEnv") : t("resend.configuredPanel")) : t("resend.notConfigured")}
      </p>
      {cfg.data && (
        <div className="mt-3 rounded-xl border border-[var(--border)] px-4 py-3">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("resend.checklistTitle")}</p>
          <ul className="mt-2 space-y-1.5 text-sm font-semibold text-[var(--text)]">
            <li className="flex items-center gap-2">
              {cfg.data.keySet
                ? <Check size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" />
                : <TriangleAlert size={15} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />}
              {cfg.data.keySet ? t("resend.keySaved") : t("resend.keyMissing")}
            </li>
            <li className="flex items-center gap-2">
              {cfg.data.fromEmail
                ? <Check size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" />
                : <CircleDashed size={15} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />}
              {cfg.data.fromEmail ? `${t("resend.fromSaved")}: ${cfg.data.fromEmail}` : t("resend.fromDefault")}
            </li>
          </ul>
        </div>
      )}
      <div className="mt-3 rounded-xl bg-[var(--surface-2)] px-4 py-3">
        <p className="text-xs font-extrabold text-[var(--text)]">{t("resend.whereTitle")}</p>
        <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">{t("resend.whereBody")}</p>
      </div>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          setMsg("");
          setErr("");
          save.mutate({ apiKey: apiKey.trim(), fromEmail: fromEmail.trim() });
        }}
      >
        <div>
          <label className={labelCls} htmlFor="resend-api-key">{t("resend.apiKey")}</label>
          <PasswordField
            id="resend-api-key"
            className={inputCls}
            fieldProps={FIELDS.adminSetEmailConfig.apiKey}
            value={apiKey}
            onChange={setApiKey}
            placeholder="re_…"
            autoComplete="off"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="resend-from-email">{t("resend.fromEmail")}</label>
          <input
            id="resend-from-email"
            className={inputCls}
            {...FIELDS.adminSetEmailConfig.fromEmail}
            type="email"
            value={fromEmail}
            onChange={(e) => setFromEmail(e.target.value)}
            placeholder="hola@tudominio.com"
            autoComplete="off"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5 sm:col-span-2">
          <button
            type="submit"
            disabled={save.isPending || !apiKey.trim()}
            className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {t("resend.save")}
          </button>
          {configured && !fromEnv && (
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => { setMsg(""); setErr(""); save.mutate({ apiKey: "", fromEmail: "" }); }}
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              {t("resend.clear")}
            </button>
          )}
        </div>
      </form>
      {msg && <p className="mt-2.5 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{msg}</p>}
      {err && <p className="mt-2.5 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}
    </section>
  );
}

// ---------------- KYVA ADMIN · contact inbox ----------------
// Supervision for the public «Contáctanos» form: the dedicated contact
// mailbox (changeable here), the delivery state of every message the
// form has produced, and a re-send for the ones still queued or failed
// (email unconfigured, or Resend rejecting the free-plan sender). The
// messages themselves are the same rows the form stored — nothing is
// only-in-email, so nothing can be lost.

function AdminContactPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const inbox = useQuery({ queryKey: ["adminContact", adminId], queryFn: () => api.adminContact({ adminId }) });
  const [dest, setDest] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    if (inbox.data) setDest(inbox.data.destinationEmail);
  }, [inbox.data?.destinationEmail]);
  const saveDest = useMutation({
    mutationFn: async (email: string) => await api.adminSetContactEmail({ adminId, email }),
    onSuccess: () => {
      setMsg(t("admincontact.saved"));
      setErr("");
      qc.invalidateQueries({ queryKey: ["adminContact", adminId] });
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : "No se pudo guardar el buzón.");
      setMsg("");
    },
  });
  const retry = useMutation({
    mutationFn: async () => await api.adminRetryContactDelivery({ adminId }),
    onSuccess: (r) => {
      setMsg(`Reenvío terminado: ${r.sent} de ${r.attempted} mensajes pendientes llegaron al buzón de contacto.`);
      setErr("");
      qc.invalidateQueries({ queryKey: ["adminContact", adminId] });
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : "No se pudo reenviar.");
      setMsg("");
    },
  });
  const d = inbox.data;
  const pendingCount = d ? d.totals.queued + d.totals.failed : 0;
  const statusChip = (s: string) =>
    s === "sent"
      ? { label: t("admincontact.statusSent"), cls: "bg-[var(--green-soft)] text-[var(--green)]" }
      : s === "failed"
        ? { label: t("admincontact.statusFailed"), cls: "bg-[var(--red-soft)] text-[var(--red)]" }
        : { label: t("admincontact.statusQueued"), cls: "bg-[var(--amber-soft)] text-[var(--amber)]" };
  return (
    <section aria-labelledby="adm-contact-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-contact-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Mail size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("admincontact.title")}
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("admincontact.body")}</p>
      <p className={`mt-3 rounded-lg px-3 py-2.5 text-xs font-bold ${d?.emailConfigured ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`} role="status">
        {inbox.isPending ? t("resend.loading") : d?.emailConfigured ? t("admincontact.emailOn") : t("admincontact.emailOff")}
      </p>

      <form
        className="mt-4 flex flex-wrap items-end gap-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          setMsg("");
          setErr("");
          saveDest.mutate(dest.trim());
        }}
      >
        <div className="min-w-[16rem] flex-1">
          <label className={labelCls} htmlFor="contact-dest-email">{t("admincontact.destination")}</label>
          <input
            id="contact-dest-email"
            className={inputCls}
            {...FIELDS.adminSetContactEmail.email}
            type="email"
            value={dest}
            onChange={(e) => setDest(e.target.value)}
            autoComplete="off"
          />
          {d?.destinationIsDefault && <p className="mt-1.5 text-xs font-medium text-[var(--dim)]">{t("admincontact.destinationDefault")}</p>}
        </div>
        <button
          type="submit"
          disabled={saveDest.isPending || !dest.trim()}
          className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {t("admincontact.save")}
        </button>
        {d && !d.destinationIsDefault && (
          <button
            type="button"
            disabled={saveDest.isPending}
            onClick={() => { setMsg(""); setErr(""); saveDest.mutate(""); }}
            className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
          >
            {t("admincontact.reset")}
          </button>
        )}
      </form>
      {msg && <p className="mt-2.5 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{msg}</p>}
      {err && <p className="mt-2.5 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}

      {d && (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            [String(d.totals.total), t("admincontact.total")],
            [String(d.totals.sent), t("admincontact.sent")],
            [String(d.totals.queued), t("admincontact.queued")],
            [String(d.totals.failed), t("admincontact.failed")],
          ] as Array<[string, string]>).map(([value, label]) => (
            <div key={label} className="rounded-xl bg-[var(--surface-2)] p-3.5">
              <p className="text-lg font-extrabold text-[var(--text)]">{value}</p>
              <p className="mt-0.5 text-[11px] font-semibold leading-snug text-[var(--faint)]">{label}</p>
            </div>
          ))}
        </div>
      )}
      {pendingCount > 0 && (
        <button
          type="button"
          disabled={retry.isPending}
          onClick={() => { setMsg(""); setErr(""); retry.mutate(); }}
          className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2.5 text-xs font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-60"
        >
          <Send size={13} aria-hidden="true" /> {t("admincontact.retry")} ({pendingCount})
        </button>
      )}

      <div className="mt-4 space-y-2.5">
        {d && d.messages.length === 0 && (
          <p className="text-sm font-medium text-[var(--dim)]">{t("admincontact.empty")}</p>
        )}
        {d?.messages.map((m) => {
          const chip = statusChip(m.deliveryStatus);
          return (
            <article key={m.id} className="rounded-xl border border-[var(--border)] p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                {m.name}
                <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--accent)]">{t(`contact.subject.${m.subject as "general" | "soporte" | "ventas" | "prensa" | "otro"}`)}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${chip.cls}`}>{chip.label}</span>
              </p>
              <p className="mt-1 text-xs font-medium text-[var(--dim)]">{m.email} · {fmtDateTime(m.createdAt)}</p>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-[var(--dim)]">{m.message}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// ---------------- KYVA ADMIN · form-submission emails (KYVA + CEO) ----------------
// Every form on the platform notifies BOTH the KYVA mailbox and the
// CEO's copy, one row per recipient with its own delivery state. The
// free Resend sender can only deliver to the account owner's address
// until a domain is verified, so the KYVA-mailbox rows are EXPECTED to
// stay queued/failed until then — the panel says so honestly and the
// retry button re-sends them once the domain is verified.
const FORM_LABELS: Record<string, string> = {
  contact: "Contacto",
  registration: "Registro",
  request: "Solicitud",
  proposal: "Propuesta",
  verification: "Verificación",
  identity_verification: "Verificación de identidad",
  report: "Reporte",
  dispute: "Disputa",
  skill_test: "Prueba de habilidad",
  invoice: "Factura (CFDI)",
  success_story: "Caso de éxito",
  booking: "Reserva (KYVA AGENDA)",
  support: "Patrocinio / colaboración / donación",
};

function AdminFormEmailsPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const inbox = useQuery({ queryKey: ["adminFormEmails", adminId], queryFn: () => api.adminFormEmails({ adminId }) });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const retry = useMutation({
    mutationFn: async () => await api.adminRetryFormEmails({ adminId }),
    onSuccess: (r) => {
      setMsg(`Reenvío terminado: ${r.sent} de ${r.attempted} avisos pendientes llegaron.`);
      setErr("");
      qc.invalidateQueries({ queryKey: ["adminFormEmails", adminId] });
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : "No se pudo reenviar.");
      setMsg("");
    },
  });
  const d = inbox.data;
  const pendingCount = d ? d.totals.queued + d.totals.failed : 0;
  const statusChip = (s: string) =>
    s === "sent"
      ? { label: "Enviado", cls: "bg-[var(--green-soft)] text-[var(--green)]" }
      : s === "failed"
        ? { label: "Fallido", cls: "bg-[var(--red-soft)] text-[var(--red)]" }
        : { label: "En cola", cls: "bg-[var(--amber-soft)] text-[var(--amber)]" };
  return (
    <section aria-labelledby="adm-formemails-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-formemails-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Mail size={20} className="text-[var(--accent)]" aria-hidden="true" /> Correos de formularios: KYVA + CEO
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
        Cada formulario de la plataforma avisa por correo al buzón de KYVA ({d?.kyvaEmail ?? "kyvaagency@gmail.com"}) con copia al CEO ({d?.ceoEmail ?? "dilanduranmtz@gmail.com"}), además de guardarse en la base de datos. Cada destinatario tiene su propio estado: la copia al CEO se entrega hoy; la del buzón de KYVA queda en cola hasta que se verifique un dominio en Resend — eso no es un error, es el límite del plan gratuito, y se reenvía desde aquí cuando el dominio esté verificado. Los códigos de recuperación de contraseña nunca pasan por aquí: van solo al correo de cada cuenta.
      </p>
      {d && (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            [String(d.totals.total), "Avisos registrados"],
            [String(d.totals.sent), "Enviados"],
            [String(d.totals.queued), "En cola"],
            [String(d.totals.failed), "Fallidos"],
          ] as Array<[string, string]>).map(([v, label]) => (
            <div key={label} className="rounded-2xl bg-[var(--surface-2)] px-4 py-3">
              <p className="text-2xl font-extrabold text-[var(--text)]">{v}</p>
              <p className="text-xs font-bold text-[var(--dim)]">{label}</p>
            </div>
          ))}
        </div>
      )}
      {msg && <p className="mt-3 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{msg}</p>}
      {err && <p className="mt-3 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}
      {d && pendingCount > 0 && (
        <button
          type="button"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
          className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          Reintentar {pendingCount} aviso{pendingCount === 1 ? "" : "s"} en cola o fallidos
        </button>
      )}
      {inbox.isPending ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Cargando avisos…</p>
      ) : inbox.error || !d ? (
        <p className="mt-4 text-sm text-[var(--dim)]">No se pudieron cargar los avisos. Inténtalo de nuevo.</p>
      ) : d.rows.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Todavía no hay avisos de formularios: aparecerán aquí cuando alguien use un formulario.</p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--border)]">
          {d.rows.map((row) => {
            const chip = statusChip(row.status);
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${chip.cls}`}>{chip.label}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-bold text-[var(--text)]">{FORM_LABELS[row.form] ?? row.form}</span>
                  <span className="text-[var(--dim)]"> — {row.subject}</span>
                  <span className="block truncate text-xs text-[var(--faint)]">
                    Para: {row.recipientRole === "ceo" ? "CEO (copia)" : "Buzón KYVA"} · {row.recipientEmail} · {row.attempts} intento{row.attempts === 1 ? "" : "s"}
                    {row.error ? ` · ${row.error}` : ""}
                  </span>
                </span>
                <span className="text-xs font-semibold text-[var(--faint)]">{fmtDateTime(row.createdAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------- KYVA ADMIN · transparency emails to users ----------------
// Same pattern as the form-emails panel above: every event that
// notifies a user in-app also emails them, and each email lands here
// with its delivery state so KYVA ADMIN can re-send the queued or
// failed ones (e.g. after verifying a domain in Resend, when the
// user copies finally become deliverable).

const USER_EMAIL_KIND_LABELS: Record<string, string> = {
  proposal: "Propuesta",
  contract: "Contratación",
  payment: "Pago",
  subscription: "Membresía",
  subscription_expiry_7d: "Membresía por vencer",
  subscription_expired: "Membresía vencida",
  booking: "Cita",
  booking_reminder: "Recordatorio de cita",
  verification: "Verificación",
  dispute: "Disputa (KYVA RESOLVE)",
  review: "Reseña",
  review_response: "Respuesta a reseña",
  invoice: "Factura (CFDI)",
  workspace: "Espacio de trabajo",
  referral: "Referido",
  search_alert: "Alerta de búsqueda",
  security: "Seguridad",
  account: "Cuenta",
  suspension: "Suspensión",
  appeal: "Apelación",
  ban_appeal_resolved: "Apelación de veto",
  chat_unread: "Mensajes sin leer",
  request_published: "Solicitud publicada",
  request_match: "Nueva solicitud",
  report_received: "Reporte recibido",
  report_resolved: "Reporte resuelto",
  contact_confirmation: "Confirmación de contacto",
  support_confirmation: "Patrocinio / colaboración / donación",
  recommendation: "Recomendación",
  story_tag: "Etiqueta en caso de éxito",
  conference: "Llamada",
  moderation: "Caso de éxito",
};

function AdminUserEmailsPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const inbox = useQuery({ queryKey: ["adminUserEmails", adminId], queryFn: () => api.adminListUserEmails({ adminId }) });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const retry = useMutation({
    mutationFn: async () => await api.adminRetryUserEmails({ adminId }),
    onSuccess: (r) => {
      setMsg(`Reenvío terminado: ${r.sent} de ${r.attempted} correos pendientes llegaron.`);
      setErr("");
      qc.invalidateQueries({ queryKey: ["adminUserEmails", adminId] });
    },
    onError: (e) => {
      setErr(e instanceof Error ? e.message : "No se pudo reenviar.");
      setMsg("");
    },
  });
  const d = inbox.data;
  const pendingCount = d ? d.totals.queued + d.totals.failed : 0;
  const statusChip = (s: string) =>
    s === "sent"
      ? { label: "Enviado", cls: "bg-[var(--green-soft)] text-[var(--green)]" }
      : s === "failed"
        ? { label: "Fallido", cls: "bg-[var(--red-soft)] text-[var(--red)]" }
        : { label: "En cola", cls: "bg-[var(--amber-soft)] text-[var(--amber)]" };
  return (
    <section aria-labelledby="adm-useremails-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-useremails-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Mail size={20} className="text-[var(--accent)]" aria-hidden="true" /> Correos a usuarios: avisos de transparencia
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
        Cada evento que avisa a un usuario dentro de la app (propuesta, contratación, pago, membresía, cita, verificación, disputa, reseña…) también le escribe un correo con el mismo texto en lenguaje sencillo. Cada correo tiene su propio estado: con el remitente gratuito de Resend solo llega al correo del titular de la cuenta hasta que se verifique un dominio — eso no es un error, es el límite del plan gratuito, y se reenvía desde aquí cuando el dominio esté verificado. Un correo fallido nunca rompe la acción que lo originó.
      </p>
      {d && (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {([
            [String(d.totals.total), "Correos registrados"],
            [String(d.totals.sent), "Enviados"],
            [String(d.totals.queued), "En cola"],
            [String(d.totals.failed), "Fallidos"],
          ] as Array<[string, string]>).map(([v, label]) => (
            <div key={label} className="rounded-2xl bg-[var(--surface-2)] px-4 py-3">
              <p className="text-2xl font-extrabold text-[var(--text)]">{v}</p>
              <p className="text-xs font-bold text-[var(--dim)]">{label}</p>
            </div>
          ))}
        </div>
      )}
      {msg && <p className="mt-3 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{msg}</p>}
      {err && <p className="mt-3 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}
      {d && pendingCount > 0 && (
        <button
          type="button"
          disabled={retry.isPending}
          onClick={() => retry.mutate()}
          className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
        >
          Reintentar {pendingCount} correo{pendingCount === 1 ? "" : "s"} en cola o fallidos
        </button>
      )}
      {inbox.isPending ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Cargando correos…</p>
      ) : inbox.error || !d ? (
        <p className="mt-4 text-sm text-[var(--dim)]">No se pudieron cargar los correos. Inténtalo de nuevo.</p>
      ) : d.rows.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Todavía no hay correos a usuarios: aparecerán aquí cuando la plataforma avise a alguien por correo.</p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--border)]">
          {d.rows.map((row) => {
            const chip = statusChip(row.status);
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${chip.cls}`}>{chip.label}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-bold text-[var(--text)]">{USER_EMAIL_KIND_LABELS[row.kind] ?? row.kind}</span>
                  <span className="text-[var(--dim)]"> — {row.subject}</span>
                  <span className="block truncate text-xs text-[var(--faint)]">
                    Para: {row.recipientEmail || "sin correo registrado"}{row.userId > 0 ? ` · usuario #${row.userId}` : " · sin cuenta"} · {row.attempts} intento{row.attempts === 1 ? "" : "s"}
                    {row.error ? ` · ${row.error}` : ""}
                  </span>
                </span>
                <span className="text-xs font-semibold text-[var(--faint)]">{fmtDateTime(row.createdAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------- KYVA ADMIN · password recovery queue ----------------
// Backup queue for "¿Se te olvidó la contraseña?". With automatic
// email (Resend panel above) the code is emailed by the server and the
// request lands here already code-issued; the admin generates a code
// by hand only when email is unavailable, after verifying the person's
// identity through the account's contact channel: the server stores
// just its hash, and the plaintext comes back exactly once, in this
// panel, to be handed to the person. Codes expire 30 minutes after
// generation.

function AdminPasswordResetsPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["adminResets", adminId], queryFn: () => api.adminListPasswordResets({ adminId }) });
  const [issued, setIssued] = useState<{ resetId: number; code: string; expiresAt: string } | null>(null);
  const [err, setErr] = useState("");
  const issue = useMutation({
    mutationFn: async (resetId: number) => await api.adminIssueResetCode({ adminId, resetId }),
    onSuccess: (r, resetId) => {
      setErr("");
      setIssued({ resetId, code: r.code, expiresAt: r.expiresAt });
      qc.invalidateQueries({ queryKey: ["adminResets", adminId] });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : t("adminreset.empty")),
  });
  return (
    <section aria-labelledby="adm-reset-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-reset-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <KeyRound size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("adminreset.title")}
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("adminreset.body")}</p>
      {err && <p className="mt-3 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}
      <div className="mt-4 space-y-2.5">
        {list.data && list.data.resets.length === 0 && (
          <p className="text-sm font-medium text-[var(--dim)]">{t("adminreset.empty")}</p>
        )}
        {list.data?.resets.map((r) => (
          <article key={r.id} className="rounded-xl border border-[var(--border)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                  {r.name}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${r.status === "code_issued" ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`}>
                    {r.status === "code_issued" ? t("adminreset.statusCodeIssued") : t("adminreset.statusPending")}
                  </span>
                </p>
                <p className="mt-1 text-xs font-medium text-[var(--dim)]">
                  {r.email} · {fmtDateTime(r.createdAt)}
                  {r.status === "code_issued" && r.codeExpiresAt ? ` · ${t("adminreset.expires")}: ${fmtDateTime(r.codeExpiresAt)}` : ""}
                </p>
                {issued && issued.resetId === r.id && (
                  <div className="mt-3 rounded-lg bg-[var(--green-soft)] px-3.5 py-3" role="status">
                    <p className="text-xs font-bold text-[var(--green)]">{t("adminreset.issuedLabel")}</p>
                    <p className="mt-1 text-2xl font-extrabold tracking-[0.35em] text-[var(--text)]">{issued.code}</p>
                    <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{t("adminreset.issuedHint")}</p>
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={issue.isPending}
                onClick={() => issue.mutate(r.id)}
                className="shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
              >
                {r.status === "code_issued" ? t("adminreset.reissue") : t("adminreset.issue")}
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

// ---------------- KYVA ADMIN: Mercado Pago + PAC configuration ----------------

function AdminMpPacPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const mp = useQuery({ queryKey: ["adminMp", adminId], queryFn: () => api.adminGetMpConfig({ adminId }) });
  const pac = useQuery({ queryKey: ["adminPac", adminId], queryFn: () => api.adminGetPacConfig({ adminId }) });
  const [mpToken, setMpToken] = useState("");
  const [mpPub, setMpPub] = useState("");
  const [pacProvider, setPacProvider] = useState("");
  const [pacKey, setPacKey] = useState("");
  const [pacEnv, setPacEnv] = useState<"test" | "production">("test");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const saveMp = useMutation({
    mutationFn: async (args: { accessToken: string; publicKey: string }) => await api.adminSetMpConfig({ adminId, ...args }),
    onSuccess: () => { setMsg("Credenciales de Mercado Pago guardadas. Mercado Pago aún no cobra en vivo: los pagos por ese canal se rechazan hasta que se active expresamente el cobro en vivo."); setErr(""); setMpToken(""); qc.invalidateQueries({ queryKey: ["adminMp", adminId] }); qc.invalidateQueries({ queryKey: ["mpStatus"] }); },
    onError: (e) => { setErr(e instanceof Error ? e.message : "No se pudo guardar."); setMsg(""); },
  });
  const savePac = useMutation({
    mutationFn: async (args: { provider: string; apiKey: string; environment: "test" | "production" }) => await api.adminSetPacConfig({ adminId, ...args }),
    onSuccess: () => { setMsg("PAC configurado. El timbrado real requiere además que cada emisor tenga sus datos fiscales y su CSD cargados."); setErr(""); setPacKey(""); qc.invalidateQueries({ queryKey: ["adminPac", adminId] }); },
    onError: (e) => { setErr(e instanceof Error ? e.message : "No se pudo guardar."); setMsg(""); },
  });

  return (
    <section aria-labelledby="adm-mp-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-mp-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Store size={20} className="text-[var(--accent)]" aria-hidden="true" /> Mercado Pago · OXXO · Facturación CFDI (PAC)
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
        Aquí el propietario conecta las dos piezas que KYVA no puede inventar: sus credenciales de Mercado Pago (para cobrar con tarjeta, cuenta MP y efectivo en OXXO) y su PAC (para timbrar CFDIs reales ante el SAT). Guardar credenciales <strong className="text-[var(--text)]">no activa</strong> el cobro en vivo por Mercado Pago: ese canal aún no cobra en vivo y sus pagos se rechazan. La facturación real (CFDI) se activa con el PAC. El Access Token y la clave del PAC son de solo escritura: nunca se muestran.
      </p>
      {msg && <p className="mt-3 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-xs font-bold text-[var(--green)]" role="status">{msg}</p>}
      {err && <p className="mt-3 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-xs font-bold text-[var(--red)]" role="alert">{err}</p>}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[var(--border)] p-4">
          <h3 className="text-sm font-extrabold text-[var(--text)]">Mercado Pago</h3>
          <p className={`mt-2 rounded-lg px-3 py-2.5 text-xs font-bold ${mp.data?.configured ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`} role="status">
            {mp.isPending ? "Cargando…" : mp.data?.configured
              ? "Credenciales conectadas · Mercado Pago aún no cobra en vivo"
              : "Sin credenciales: Mercado Pago aún no cobra en vivo"}
          </p>
          {mp.data?.configured && <p className="mt-2 break-all text-xs font-semibold text-[var(--dim)]">Public Key: <span className="text-[var(--text)]">{mp.data.publicKey}</span></p>}
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">Dónde obtenerlas: Mercado Pago → Tu negocio → Configuración → Credenciales (o «Tus integraciones»). Usa primero las credenciales de prueba; las de producción solo cuando el propietario active el cobro en vivo.</p>
          <form
            className="mt-3 grid gap-3"
            onSubmit={(e) => { e.preventDefault(); setMsg(""); setErr(""); saveMp.mutate({ accessToken: mpToken.trim(), publicKey: mpPub.trim() }); }}
          >
            <div>
              <label className={labelCls} htmlFor="mp-public-key">Public Key</label>
              <input id="mp-public-key" className={inputCls} {...FIELDS.adminSetMpConfig.publicKey} value={mpPub} onChange={(e) => setMpPub(e.target.value)} placeholder="APP_USR-… o TEST-…" autoComplete="off" />
            </div>
            <div>
              <label className={labelCls} htmlFor="mp-access-token">Access Token (secreto)</label>
              <PasswordField id="mp-access-token" className={inputCls} fieldProps={FIELDS.adminSetMpConfig.accessToken} value={mpToken} onChange={setMpToken} placeholder="APP_USR-…" autoComplete="off" />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={saveMp.isPending || !mpToken.trim() || !mpPub.trim()} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">Guardar credenciales MP</button>
              {mp.data?.configured && (
                <button type="button" disabled={saveMp.isPending} onClick={() => { setMsg(""); setErr(""); saveMp.mutate({ accessToken: "", publicKey: "" }); }} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] disabled:opacity-50">Desconectar</button>
              )}
            </div>
          </form>
        </div>

        <div className="rounded-xl border border-[var(--border)] p-4">
          <h3 className="text-sm font-extrabold text-[var(--text)]">PAC · Timbrado CFDI</h3>
          <p className={`mt-2 rounded-lg px-3 py-2.5 text-xs font-bold ${pac.data?.configured ? "bg-[var(--green-soft)] text-[var(--green)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`} role="status">
            {pac.isPending ? "Cargando…" : pac.data?.configured
              ? `PAC conectado: ${pac.data.provider} (${pac.data.environment === "production" ? "producción" : "pruebas"})`
              : "Sin PAC: las facturas se emiten con folio KYVA de prueba, sin timbrado del SAT"}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">El PAC es el proveedor autorizado por el SAT que timbra los CFDI (Facturama, SW Sapien, Finkok…). KYVA guarda su nombre y su clave API; cada emisor además necesita sus datos fiscales y su CSD cargados en Facturación.</p>
          <form
            className="mt-3 grid gap-3"
            onSubmit={(e) => { e.preventDefault(); setMsg(""); setErr(""); savePac.mutate({ provider: pacProvider.trim(), apiKey: pacKey.trim(), environment: pacEnv }); }}
          >
            <div>
              <label className={labelCls} htmlFor="pac-provider">Proveedor PAC</label>
              <input id="pac-provider" className={inputCls} {...FIELDS.adminSetPacConfig.provider} value={pacProvider} onChange={(e) => setPacProvider(e.target.value)} placeholder={pac.data?.provider || "Ej. Facturama"} autoComplete="off" />
            </div>
            <div>
              <label className={labelCls} htmlFor="pac-key">Clave API del PAC (secreta)</label>
              <PasswordField id="pac-key" className={inputCls} fieldProps={FIELDS.adminSetPacConfig.apiKey} value={pacKey} onChange={setPacKey} placeholder="Clave de tu cuenta del PAC" autoComplete="off" />
            </div>
            <div>
              <label className={labelCls} htmlFor="pac-env">Ambiente</label>
              <select id="pac-env" value={pacEnv} onChange={(e) => setPacEnv(e.target.value as "test" | "production")} className={inputCls}>
                <option value="test">Pruebas (sandbox del PAC)</option>
                <option value="production">Producción (timbrado real)</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={savePac.isPending || !pacProvider.trim() || !pacKey.trim()} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">Guardar PAC</button>
              {pac.data?.configured && (
                <button type="button" disabled={savePac.isPending} onClick={() => { setMsg(""); setErr(""); savePac.mutate({ provider: "", apiKey: "", environment: "test" }); }} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--text)] disabled:opacity-50">Desconectar</button>
              )}
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

// ---------------- KYVA ADMIN: facturas + OXXO pendientes/vencidos ----------------

function AdminBillingPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["adminBilling", adminId], queryFn: () => api.adminBilling({ adminId }) });
  const [filter, setFilter] = useState<"all" | "requested" | "issued" | "cancelled">("all");
  const [msg, setMsg] = useState("");
  const [cancelFor, setCancelFor] = useState<number | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const issue = useMutation({
    mutationFn: async (invoiceId: number) => await api.issueInvoice({ userId: adminId, invoiceId }),
    onSuccess: (r) => { setMsg(`Factura emitida con el folio de prueba ${r.folio}.`); qc.invalidateQueries({ queryKey: ["adminBilling", adminId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo emitir la factura."),
  });
  const cancel = useMutation({
    mutationFn: async (invoiceId: number) => await api.cancelInvoice({ userId: adminId, invoiceId, reason: cancelReason }),
    onSuccess: () => { setMsg("Factura cancelada."); setCancelFor(null); setCancelReason(""); qc.invalidateQueries({ queryKey: ["adminBilling", adminId] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "No se pudo cancelar la factura."),
  });
  const invoices = (data.data?.invoices ?? []).filter((i) => filter === "all" || i.status === filter);
  const purposeLabel = (p: string, plan: string) => p === "contract" ? "Contratación" : p === "subscription" ? `Membresía KYVA ${plan === "professional" ? "PROFESSIONAL" : "CLIENT"}` : "Depósito a wallet";
  return (
    <section aria-labelledby="adm-billing-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 id="adm-billing-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
        <Receipt size={20} className="text-[var(--accent)]" aria-hidden="true" /> Facturación CFDI y pagos OXXO
      </h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
        Supervisión completa: facturas solicitadas, emitidas y canceladas con su desglose (total, comisión KYVA 5%, neto del profesional 95%), y las fichas OXXO pendientes y vencidas de Mercado Pago. El timbrado real se activa cuando el propietario conecte su PAC.
      </p>
      {msg && <p className="mt-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-xs font-bold text-[var(--accent-strong)]" role="status">{msg}</p>}
      {data.data && (
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          {([
            [String(data.data.counts.requested), "Facturas solicitadas"],
            [String(data.data.counts.issued), "Facturas emitidas"],
            [String(data.data.counts.cancelled), "Facturas canceladas"],
            [String(data.data.oxxoPending.length), "OXXO pendientes"],
            [money(data.data.oxxoPendingTotal), "Monto OXXO por confirmar"],
          ] as Array<[string, string]>).map(([value, label]) => (
            <div key={label} className="rounded-xl bg-[var(--surface-2)] p-3.5">
              <p className="text-lg font-extrabold text-[var(--text)]">{value}</p>
              <p className="mt-0.5 text-[11px] font-semibold leading-snug text-[var(--faint)]">{label}</p>
            </div>
          ))}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filtrar facturas por estado">
        {([["all", "Todas"], ["requested", "Solicitadas"], ["issued", "Emitidas"], ["cancelled", "Canceladas"]] as const).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key} className={`rounded-full px-3.5 py-2 text-xs font-extrabold ${filter === key ? "bg-[var(--accent)] text-white" : "border border-[var(--border)] text-[var(--text)]"}`}>{label}</button>
        ))}
      </div>
      <div className="mt-3 space-y-2.5">
        {data.data && invoices.length === 0 && <p className="text-sm font-medium text-[var(--dim)]">No hay facturas en este estado.</p>}
        {invoices.map((inv) => (
          <article key={inv.id} className="rounded-xl border border-[var(--border)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                  {inv.contractTitle}
                  {invoiceStatusChip(inv.status)}
                </p>
                <p className="mt-1 text-xs font-medium text-[var(--dim)]">
                  Cliente: {inv.clientName} · Profesional: {inv.professionalName} · Solicitada {fmtDate(inv.requestedAt)}
                  {inv.issuedAt ? ` · Emitida ${fmtDate(inv.issuedAt)}` : ""}{inv.folio ? ` · Folio ${inv.folio} (prueba)` : ""}
                </p>
                <div className="mt-2.5 max-w-xl rounded-lg bg-[var(--surface-2)] p-3">
                  <InvoiceBreakdown inv={inv} />
                </div>
              </div>
              {inv.status !== "cancelled" && (
                <div className="flex shrink-0 flex-col gap-2">
                  {inv.status === "requested" && (
                    <button type="button" disabled={issue.isPending} onClick={() => issue.mutate(inv.id)} className="rounded-full bg-[var(--green)] px-3.5 py-2 text-xs font-extrabold text-white transition hover:opacity-90 disabled:opacity-60">Emitir</button>
                  )}
                  {cancelFor === inv.id ? (
                    <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (cancelReason.trim().length >= 3) cancel.mutate(inv.id); }}>
                      <label htmlFor={`adm-cancel-${inv.id}`} className="sr-only">Motivo de cancelación</label>
                      <input id={`adm-cancel-${inv.id}`} {...FIELDS.cancelInvoice.reason} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={inputCls} placeholder="Motivo" />
                      <button type="submit" disabled={cancel.isPending || cancelReason.trim().length < 3} className="rounded-full bg-[var(--red)] px-3.5 py-2 text-xs font-extrabold text-white disabled:opacity-60">Confirmar cancelación</button>
                    </form>
                  ) : (
                    <button type="button" onClick={() => setCancelFor(inv.id)} className="rounded-full bg-[var(--red-soft)] px-3.5 py-2 text-xs font-extrabold text-[var(--red)]">Cancelar</button>
                  )}
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      <h3 className="mt-6 flex items-center gap-2 text-base font-extrabold text-[var(--text)]"><Clock size={17} className="text-[var(--amber)]" aria-hidden="true" /> Fichas OXXO pendientes ({data.data?.oxxoPending.length ?? 0})</h3>
      <div className="mt-2.5 space-y-2">
        {data.data && data.data.oxxoPending.length === 0 && <p className="text-sm font-medium text-[var(--dim)]">No hay fichas OXXO esperando pago en tienda.</p>}
        {data.data?.oxxoPending.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--amber-soft)] px-3.5 py-2.5 text-sm">
            <span className="font-semibold text-[var(--amber)]">{p.payerName} · {purposeLabel(p.purpose, p.plan)}{p.contractTitle ? ` · ${p.contractTitle}` : ""} · Ref. {p.oxxoTicket}</span>
            <span className="font-extrabold text-[var(--amber)]">{money(p.amountMxn)} · vence {p.expiresAt ? fmtDateTime(p.expiresAt) : "—"}</span>
          </div>
        ))}
      </div>
      <h3 className="mt-5 flex items-center gap-2 text-base font-extrabold text-[var(--text)]"><TriangleAlert size={17} className="text-[var(--red)]" aria-hidden="true" /> Fichas OXXO vencidas ({data.data?.oxxoExpired.length ?? 0})</h3>
      <div className="mt-2.5 space-y-2">
        {data.data && data.data.oxxoExpired.length === 0 && <p className="text-sm font-medium text-[var(--dim)]">Ninguna ficha ha vencido sin pagarse.</p>}
        {data.data?.oxxoExpired.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm">
            <span className="font-semibold text-[var(--dim)]">{p.payerName} · {purposeLabel(p.purpose, p.plan)}{p.contractTitle ? ` · ${p.contractTitle}` : ""} · Ref. {p.oxxoTicket} · generada {fmtDate(p.createdAt)}</span>
            <span className="font-extrabold text-[var(--red)]">{money(p.amountMxn)} · venció {p.expiresAt ? fmtDateTime(p.expiresAt) : "—"}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** KYVA ADMIN antifraud queues: legal identities (KYC) and manual payment verifications (SPEI / OXXO) — the two reviews that stand between a payer's claim and real money moving. */
export function AdminAntifraudQueues({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const identities = useQuery({ queryKey: ["adminIdentityQueue", adminId], queryFn: () => api.adminIdentityQueue({ adminId }) });
  const payQueue = useQuery({ queryKey: ["adminPaymentQueue", adminId], queryFn: () => api.adminPaymentQueue({ adminId }) });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const reviewIdentity = useMutation({
    mutationFn: async (args: { identityId: number; decision: "verificada" | "rechazada" }) =>
      await api.adminReviewIdentityVerification({ adminId, identityId: args.identityId, decision: args.decision, note: notes[`id-${args.identityId}`] ?? "" }),
    onSuccess: () => { setNotice("Identidad revisada y usuario notificado."); qc.invalidateQueries({ queryKey: ["adminIdentityQueue", adminId] }); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo revisar la identidad."),
  });
  const reviewPayment = useMutation({
    mutationFn: async (args: { verificationId: number; decision: "verificado" | "rechazado" }) =>
      await api.adminReviewPaymentVerification({ adminId, verificationId: args.verificationId, decision: args.decision, note: notes[`pay-${args.verificationId}`] ?? "" }),
    onSuccess: () => { setNotice("Verificación de pago resuelta: efectos aplicados (si se aprobó) y pagador notificado."); qc.invalidateQueries({ queryKey: ["adminPaymentQueue", adminId] }); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo resolver la verificación de pago."),
  });
  const pendingIdentities = (identities.data?.items ?? []).filter((i) => i.status === "pendiente");
  const pendingPayments = (payQueue.data?.items ?? []).filter((i) => i.status === "pendiente");
  const docLabel = (d: string) => (d === "ine" ? "Credencial de elector (INE)" : d === "pasaporte" ? "Pasaporte" : d === "licencia" ? "Licencia de conducir" : "Documento oficial");
  return (
    <>
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <section aria-labelledby="adm-kyc-h" className="mt-9">
        <h2 id="adm-kyc-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <ShieldCheck size={20} className="text-[var(--accent)]" aria-hidden="true" /> Identidades antifraude (KYC) · pendientes ({pendingIdentities.length})
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
          Para qué sirve: nadie paga por SPEI, OXXO o Mercado Pago sin una identidad legal verificada. Compara el documento contra el nombre, número y CURP capturados; si algo no coincide, rechaza con el motivo exacto. Estos datos son la evidencia legal de KYVA ante un fraude o lavado de dinero.
        </p>
        {pendingIdentities.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">No hay identidades en espera de revisión.</p>}
        <ul className="mt-3 space-y-3">
          {pendingIdentities.map((i) => (
            <li key={i.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex flex-wrap items-start gap-4">
                <div className="flex gap-2">
                  {i.frontUrl && <img src={i.frontUrl} alt={`Frente del documento de ${i.legalName}`} className="h-20 w-32 rounded-lg border border-[var(--border)] object-cover" />}
                  {i.backUrl && <img src={i.backUrl} alt={`Reverso del documento de ${i.legalName}`} className="h-20 w-32 rounded-lg border border-[var(--border)] object-cover" />}
                </div>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-extrabold text-[var(--text)]">{i.legalName}</p>
                  <p className="text-[var(--dim)]">{docLabel(i.docType)} · Núm. {i.docNumber}{i.curp ? ` · CURP ${i.curp}` : ""}</p>
                  <p className="text-[var(--dim)]">Domicilio: {i.address}</p>
                  <p className="text-xs text-[var(--faint)]">Cuenta: {i.userName} · {i.userEmail} · {i.accountType} · enviada {fmtDateTime(i.createdAt)}</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <label htmlFor={`idnote-${i.id}`} className="sr-only">Motivo del rechazo de la identidad de {i.legalName}</label>
                  <input id={`idnote-${i.id}`} {...FIELDS.adminReviewIdentityVerification.note} value={notes[`id-${i.id}`] ?? ""} onChange={(e) => setNotes({ ...notes, [`id-${i.id}`]: e.target.value })} placeholder="Motivo si rechazas (obligatorio al rechazar)" className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                </span>
                <button type="button" disabled={reviewIdentity.isPending} onClick={() => reviewIdentity.mutate({ identityId: i.id, decision: "verificada" })} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-40">Identidad verificada</button>
                <button type="button" disabled={reviewIdentity.isPending} onClick={() => reviewIdentity.mutate({ identityId: i.id, decision: "rechazada" })} className="rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)]">Rechazar</button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="adm-payver-h" className="mt-9">
        <h2 id="adm-payver-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <Receipt size={20} className="text-[var(--accent)]" aria-hidden="true" /> Verificación de pagos SPEI / OXXO · pendientes ({pendingPayments.length})
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
          Para qué sirve: un pago por SPEI u OXXO NO se aplica con la palabra del pagador. Compara el comprobante contra el monto, la referencia de la operación y la identidad verificada del pagador. Al aprobar se aplican los efectos reales (liquidación 95/5, abono a wallet o activación de membresía); al rechazar, la ficha OXXO vuelve a pendiente y el motivo queda registrado.
        </p>
        {pendingPayments.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">No hay pagos en espera de verificación.</p>}
        <ul className="mt-3 space-y-3">
          {pendingPayments.map((v) => (
            <li key={v.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex flex-wrap items-start gap-4">
                {v.proofUrl && <img src={v.proofUrl} alt={`Comprobante del pago ${v.reference}`} className="h-24 w-36 rounded-lg border border-[var(--border)] object-cover" />}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-extrabold text-[var(--text)]">{money(v.amountMxn)} · {v.channel === "oxxo" ? "OXXO" : "SPEI"} · {v.kind === "contract" ? v.contractTitle || "Contratación" : v.kind === "subscription" ? `Membresía KYVA ${v.plan === "professional" ? "PROFESSIONAL" : "CLIENT"}` : "Depósito a KYVA WALLET"}</p>
                  <p className="text-[var(--dim)]">Referencia de la operación: <span className="font-bold text-[var(--text)]">{v.reference}</span>{v.transferKey ? ` · Clave/folio del comprobante: ${v.transferKey}` : ""}</p>
                  <p className="text-[var(--dim)]">Pagó: <span className="font-bold text-[var(--text)]">{v.payerName}</span> · Cuenta: {v.userName} ({v.userEmail})</p>
                  <p className="text-xs text-[var(--faint)]">
                    Identidad del pagador: {v.identityStatus === "verificada" ? `VERIFICADA a nombre de ${v.identityLegalName}` : v.identityStatus === "pendiente" ? "EN REVISIÓN — no aprobar hasta verificarla" : v.identityStatus === "rechazada" ? "RECHAZADA — no aprobar" : "SIN DOCUMENTO — no aprobar"} · enviado {fmtDateTime(v.createdAt)}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <label htmlFor={`paynote-${v.id}`} className="sr-only">Motivo del rechazo del pago {v.reference}</label>
                  <input id={`paynote-${v.id}`} {...FIELDS.adminReviewPaymentVerification.note} value={notes[`pay-${v.id}`] ?? ""} onChange={(e) => setNotes({ ...notes, [`pay-${v.id}`]: e.target.value })} placeholder="Motivo si rechazas (obligatorio al rechazar)" className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                </span>
                <button type="button" disabled={reviewPayment.isPending || v.identityStatus !== "verificada"} title={v.identityStatus !== "verificada" ? "La identidad del pagador no está verificada: no se puede aprobar" : undefined} onClick={() => reviewPayment.mutate({ verificationId: v.id, decision: "verificado" })} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Pago verificado · aplicar</button>
                <button type="button" disabled={reviewPayment.isPending} onClick={() => reviewPayment.mutate({ verificationId: v.id, decision: "rechazado" })} className="rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)]">Rechazar</button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/**
 * Appeals queue + lifetime-ban list, shared by Admin (/admin) and
 * SuperAdmin (/ddadmin): BOTH roles see both queues (suspension and
 * veto) and can resolve appeals; every decision is logged in
 * admin_audit_log with WHO decided it, when and why.
 */
export function AdminAppeals({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const appeals = useQuery({ queryKey: ["appeals", adminId], queryFn: () => api.listAppeals({ adminId }) });
  const banned = useQuery({ queryKey: ["banned", adminId], queryFn: () => api.listBannedIdentities({ adminId }) });
  const [selectedId, setSelectedId] = useState(0);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState("");
  const detail = useQuery({
    queryKey: ["appealDetail", adminId, selectedId],
    queryFn: () => api.getAppealDetail({ adminId, appealId: selectedId }),
    enabled: selectedId > 0,
  });
  const resolve = useMutation({
    mutationFn: async (args: { appealId: number; decision: "approved" | "rejected" }) => await api.resolveAppeal({ adminId, appealId: args.appealId, decision: args.decision, note: note.trim() }),
    onSuccess: (r) => {
      setNotice(r.action === "ban_appeal_approved" ? t("appeal.banLifted") : r.action === "ban_appeal_rejected" ? t("appeal.banKept") : r.action === "appeal_approved" ? t("appeal.approved") : t("appeal.rejected"));
      setNote("");
      setSelectedId(0);
      qc.invalidateQueries({ queryKey: ["appeals", adminId] });
      qc.invalidateQueries({ queryKey: ["banned", adminId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo resolver."),
  });
  const statusLabel = (s: string) => (s === "pending" ? t("appeal.pending") : s === "approved" ? t("appeal.approved") : s === "rejected" ? t("appeal.rejected") : s);
  const who = (a: { userName: string; userEmail: string; contactName: string; contactEmail: string; contactUsername: string }) =>
    a.userName ? `${a.userName} (${a.userEmail})` : `${a.contactName || a.contactUsername} (${a.contactEmail})`;
  return (
    <section aria-labelledby="appeals-h" className="mt-9">
      <h2 id="appeals-h" className="text-xl font-extrabold text-[var(--text)]">{t("appeal.queueTitle")}</h2>
      <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("appeal.queueSub")}</p>
      {notice && <p className="mt-3 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-semibold text-[#14704f]" role="status">{notice}</p>}
      {appeals.isPending && <p className="mt-3 text-sm text-[var(--dim)]">Cargando apelaciones…</p>}
      {appeals.data && appeals.data.appeals.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">{t("appeal.noAppeals")}</p>}
      <ul className="mt-3 space-y-2.5">
        {(appeals.data?.appeals ?? []).map((a) => (
          <li key={a.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={a.kind === "ban" ? "red" : "blue"}>{a.kind === "ban" ? t("appeal.kindBan") : t("appeal.kindSuspension")}</Chip>
              <Chip tone={a.status === "pending" ? "amber" : a.status === "approved" ? "green" : "neutral"}>{statusLabel(a.status)}</Chip>
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-[var(--text)]">{who(a)}</span>
              <button type="button" onClick={() => setSelectedId(a.id)} className="rounded-lg bg-[var(--surface-2)] px-3 py-2 text-xs font-bold text-[var(--text)]">{t("appeal.viewDetail")}</button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{a.appealText}</p>
            <p className="mt-1.5 text-xs font-semibold text-[var(--faint)]">
              {a.kind === "suspension" && a.appealDeadlineAt ? `Fecha límite: ${fmtDate(a.appealDeadlineAt)} · ` : ""}
              Recibida: {fmtDate(a.createdAt)}
              {a.decidedByName ? ` · ${t("appeal.decidedBy")}: ${a.decidedByName}${a.decidedAt ? ` (${fmtDate(a.decidedAt)})` : ""}` : ""}
              {a.decisionNote ? ` · ${t("appeal.decisionNote")}: ${a.decisionNote}` : ""}
            </p>
            {a.evidenceUrls.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {a.evidenceUrls.map((u) => (
                  <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt={t("appeal.evidenceTitle")} className="h-16 w-16 rounded-lg border border-[var(--border)] object-cover" /></a>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
      {selectedId > 0 && detail.data && (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--accent)]/40 bg-[var(--surface)] p-5">
          <h3 className="font-extrabold text-[var(--text)]">{t("appeal.history")}</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {detail.data.banned ? `${t("appeal.linkedBan")}: ${fmtDate(detail.data.banned.bannedAt)} — ${detail.data.banned.reason}` : t("appeal.noLinkedBan")}
          </p>
          <div className="mt-3 grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <p className="font-bold text-[var(--text)]">Contrataciones ({detail.data.history.contracts.length})</p>
              <ul className="mt-1 space-y-1 text-[var(--dim)]">
                {detail.data.history.contracts.map((c) => <li key={c.id}>#{c.id} {c.title} · {money(c.amount)} · {c.status} · {c.otherName}</li>)}
              </ul>
            </div>
            <div>
              <p className="font-bold text-[var(--text)]">Pagos ({detail.data.history.payments.length})</p>
              <ul className="mt-1 space-y-1 text-[var(--dim)]">
                {detail.data.history.payments.map((p) => <li key={p.id}>#{p.id} {money(p.amount)} · {p.method} · {p.status}</li>)}
              </ul>
            </div>
            <div>
              <p className="font-bold text-[var(--text)]">Acciones de admin ({detail.data.history.adminActions.length})</p>
              <ul className="mt-1 space-y-1 text-[var(--dim)]">
                {detail.data.history.adminActions.map((r) => <li key={r.id}>{r.actorName}: {r.action}{r.detail ? ` — ${r.detail}` : ""}</li>)}
              </ul>
            </div>
          </div>
          {detail.data.appeal.status === "pending" && (
            <div className="mt-4 grid gap-2">
              <label htmlFor="appeal-note" className="text-sm font-bold text-[var(--text)]">{t("appeal.decision")} (obligatorio para rechazar)</label>
              <input id="appeal-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={resolve.isPending} onClick={() => resolve.mutate({ appealId: selectedId, decision: "approved" })} className="rounded-xl bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t("appeal.approve")}</button>
                <button type="button" disabled={resolve.isPending || note.trim().length < 3} onClick={() => resolve.mutate({ appealId: selectedId, decision: "rejected" })} className="rounded-xl bg-[var(--red)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{t("appeal.reject")}</button>
                <button type="button" onClick={() => setSelectedId(0)} className="rounded-xl px-3 py-2.5 text-sm font-semibold text-[var(--dim)]">Cerrar detalle</button>
              </div>
            </div>
          )}
        </div>
      )}
      <h3 className="mt-7 text-lg font-extrabold text-[var(--text)]">{t("appeal.bannedTitle")}</h3>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("appeal.bannedSub")}</p>
      {banned.data && banned.data.banned.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">{t("appeal.noBanned")}</p>}
      <ul className="mt-3 space-y-2">
        {(banned.data?.banned ?? []).map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm">
            <span className="font-bold text-[var(--text)]">Veto #{b.id}</span>
            <span className="text-[var(--dim)]">{fmtDate(b.bannedAt)} · {b.reason}</span>
            {b.appealContactName && <span className="text-[var(--dim)]">{b.appealContactName} ({b.appealContactEmail}) — {statusLabel(b.appealStatus)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AdminWithdrawalsPanel({ adminId }: { adminId: number }) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const [note, setNote] = useState<Record<number, string>>({});
  const list = useQuery({ queryKey: ["adminWithdrawals", adminId], queryFn: () => api.adminListWithdrawals({ adminId }) });
  const review = useMutation({
    mutationFn: async (args: { withdrawalId: number; decision: "approved" | "rejected"; note: string }) =>
      await api.adminReviewWithdrawal({ adminId, withdrawalId: args.withdrawalId, decision: args.decision, note: args.note }),
    onSuccess: (r) => {
      setNotice(r.status === "processing" ? `Retiro aprobado y enviado. Referencia externa ${r.externalReference}.` : "Retiro rechazado: el dinero sigue en la wallet del usuario.");
      qc.invalidateQueries({ queryKey: ["adminWithdrawals", adminId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo revisar el retiro."),
  });
  const rows = list.data?.withdrawals ?? [];
  return (
    <section aria-labelledby="adm-withdrawals-h" className="mt-9">
      <h2 id="adm-withdrawals-h" className="text-xl font-extrabold text-[var(--text)]">{t("admin.withdrawalsTitle")}</h2>
      <p className="mt-1.5 text-xs font-medium leading-relaxed text-[var(--dim)]">{t("admin.withdrawalsBody")}</p>
      {notice && <p className="mt-2 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {list.isPending && <p className="mt-2 text-sm text-[var(--dim)]">Cargando retiros…</p>}
      {rows.length === 0 && !list.isPending && <p className="mt-2 text-sm text-[var(--dim)]">{t("admin.withdrawalsEmpty")}</p>}
      <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        {rows.map((w) => (
          <li key={w.id} className="px-4 py-3 text-sm">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{w.userName}</span> · {money(w.amountMxn)} por {w.method === "stripe" ? "Stripe Connect" : "PayPal"} → {w.destination} · Folio {w.reference} · saldo en wallet {money(w.balance)} · {fmtDate(w.createdAt)}</span>
              <Chip tone={w.status === "paid" ? "green" : w.status === "failed" || w.status === "rejected" ? "red" : w.status === "requested" ? "amber" : "blue"}>
                {w.status === "requested" ? t("withdrawals.statusRequested") : w.status === "approved" ? t("withdrawals.statusApproved") : w.status === "processing" ? t("withdrawals.statusProcessing") : w.status === "paid" ? t("withdrawals.statusPaid") : w.status === "failed" ? t("withdrawals.statusFailed") : w.status === "rejected" ? t("withdrawals.statusRejected") : t("withdrawals.statusCancelled")}
              </Chip>
            </span>
            {w.externalReference && <span className="mt-1 block text-xs text-[var(--faint)]">Ref. externa: {w.externalReference}{w.failureReason ? ` · ${w.failureReason}` : ""}{w.reviewNote ? ` · Nota: ${w.reviewNote}` : ""}</span>}
            {w.status === "requested" && (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                <label htmlFor={`adm-wd-${w.id}`} className="sr-only">Nota de la revisión del retiro</label>
                <input id={`adm-wd-${w.id}`} value={note[w.id] ?? ""} onChange={(e) => setNote({ ...note, [w.id]: e.target.value })} placeholder="Nota (opcional, se envía al usuario)" className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                <button type="button" disabled={review.isPending} onClick={() => review.mutate({ withdrawalId: w.id, decision: "approved", note: note[w.id] ?? "" })} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-60">{t("admin.withdrawalApprove")}</button>
                <button type="button" disabled={review.isPending} onClick={() => review.mutate({ withdrawalId: w.id, decision: "rejected", note: note[w.id] ?? "" })} className="rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)] disabled:opacity-60">{t("admin.withdrawalReject")}</button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Admin({ shell }: { shell: Shell }) {
  const adminId = shell.user!.id;
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["admin", adminId], queryFn: () => api.adminOverview({ adminId }) });
  const [notice, setNotice] = useState("");
  const [suspendReason, setSuspendReason] = useState("");
  const review = useMutation({
    mutationFn: async (args: { verificationId: number; decision: "approved" | "rejected" }) => await api.adminReviewVerification({ adminId, verificationId: args.verificationId, decision: args.decision }),
    onSuccess: () => { setNotice("Verificación actualizada y usuario notificado."); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar."),
  });
  const setStatus = useMutation({
    mutationFn: async (args: { userId: number; status: "active" | "suspended" }) => await api.adminSetUserStatus({ adminId, userId: args.userId, status: args.status, reason: args.status === "suspended" ? suspendReason.trim() : undefined }),
    onSuccess: (_d, vars) => {
      setNotice(vars.status === "active"
        ? "Cuenta reactivada: el acceso se restauró de inmediato — ya puede iniciar sesión y usar la plataforma de nuevo."
        : "Cuenta suspendida: perdió el acceso de inmediato, incluso con una sesión abierta.");
      qc.invalidateQueries({ queryKey: ["admin", adminId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar."),
  });
  const resolve = useMutation({
    mutationFn: async (args: { reportId: number; status: "resolved" | "dismissed" }) => await api.adminResolveReport({ adminId, reportId: args.reportId, status: args.status }),
    onSuccess: () => { setNotice("Reporte actualizado."); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar."),
  });
  const setVip = useMutation({
    mutationFn: async (args: { profileId: number; vip: boolean }) => await api.adminSetVip({ adminId, profileId: args.profileId, vip: args.vip }),
    onSuccess: () => { setNotice("Distinción KYVA VIP actualizada y profesional notificado."); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar el VIP."),
  });
  const proCuration = useQuery({ queryKey: ["adminProCuration", adminId], queryFn: () => api.adminProCuration({ adminId }) });
  const setPro = useMutation({
    mutationFn: async (args: { profileId: number; isPro: boolean }) => await api.adminSetPro({ adminId, profileId: args.profileId, isPro: args.isPro }),
    onSuccess: () => { setNotice("Curaduría KYVA PRO actualizada y profesional notificado."); qc.invalidateQueries({ queryKey: ["adminProCuration", adminId] }); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar KYVA PRO."),
  });
  const [disputeText, setDisputeText] = useState<Record<number, string>>({});
  const resolveDispute = useMutation({
    mutationFn: async (args: { disputeId: number; resolution: string }) => await api.adminResolveDispute({ adminId, disputeId: args.disputeId, resolution: args.resolution }),
    onSuccess: () => { setNotice("Caso de KYVA RESOLVE actualizado y partes notificadas."); qc.invalidateQueries({ queryKey: ["admin", adminId] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo resolver el caso."),
  });
  const [refundNote, setRefundNote] = useState<Record<number, string>>({});
  const resolveRefund = useMutation({
    mutationFn: async (args: { contractId: number; decision: "approved" | "rejected"; note: string }) => await api.adminResolveRefund({ adminId, contractId: args.contractId, decision: args.decision, note: args.note }),
    onSuccess: (r) => {
      setNotice(r.decision === "approved"
        ? `Reembolso ejecutado: ${money(r.refundedAmount)} devueltos al cliente; neto del profesional revertido ${money(r.proNetReversed)} y comisión KYVA devuelta ${money(r.commissionReversed)}.`
        : "Reembolso no procedente: la contratación volvió a su estado anterior y no se movió dinero.");
      qc.invalidateQueries({ queryKey: ["admin", adminId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo resolver el reembolso."),
  });
  const support = useQuery({ queryKey: ["adminSupport", adminId], queryFn: () => api.adminSupport({ adminId }) });
  const setSupportStatus = useMutation({
    mutationFn: async (args: { entryId: number; status: "pending" | "active" | "declined" | "completed" }) => await api.adminSetSupportStatus({ adminId, entryId: args.entryId, status: args.status }),
    onSuccess: () => { setNotice("Registro de apoyo actualizado."); qc.invalidateQueries({ queryKey: ["adminSupport", adminId] }); qc.invalidateQueries({ queryKey: ["supportInfo"] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar el registro de apoyo."),
  });

  if (data.isPending) return <div className="mx-auto max-w-6xl px-4 py-10 text-sm text-[var(--dim)]">Cargando KYVA ADMIN…</div>;
  if (data.error || !data.data) return <div className="mx-auto max-w-3xl px-4 py-10"><EmptyState title="Acceso restringido" body="KYVA ADMIN solo está disponible para cuentas de administración de la plataforma." /></div>;
  const m = data.data.metrics;
  const metricCards: Array<[string, string]> = [
    ["Usuarios totales", String(m.users)],
    ["Clientes", String(m.clients)],
    ["Profesionales", String(m.professionals)],
    ["Empresas", String(m.companies)],
    ["Suscripciones activas", String(m.activeSubscriptions)],
    ["MRR (membresías)", money(m.mrr)],
    ["Solicitudes", String(m.requests)],
    ["Contrataciones", String(m.contracts)],
    ["Volumen KYVA PAY", money(m.paymentsTotal)],
    ["Ingresos KYVA · comisiones 5%", money(m.commissionRevenue)],
    ["Ingresos KYVA · membresías íntegras", money(m.subscriptionRevenue)],
    ["Ingreso total de la plataforma", money(m.platformRevenue)],
    ["Profesionales con identidad verificada", String(m.verifiedProfessionals)],
    ["Reportes abiertos", String(m.openReports)],
    ["Contrataciones en disputa", String(m.disputedContracts)],
  ];
  const pendingVer = data.data.verifications.filter((v) => v.status === "pending");
  const openReports = data.data.reports.filter((r) => r.status === "open");

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <PageTitle title="KYVA ADMIN" sub="Panel de administración de la plataforma: usuarios, verificaciones, moderación y finanzas." />
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {metricCards.map(([label, value]) => (
          <div key={label} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="text-xl font-extrabold text-[var(--text)]">{value}</p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--faint)]">{label}</p>
          </div>
        ))}
      </div>

      <section aria-labelledby="adm-sec-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="adm-sec-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <ShieldCheck size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("adminsec.title")}
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("adminsec.body")}</p>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {([
            [t("adminsec.failedLogins"), data.data.security.failedLogins24h],
            [t("adminsec.honeypot"), data.data.security.honeypotHits],
            [t("adminsec.registrations"), data.data.security.registrations24h],
            [t("adminsec.blocked"), data.data.security.abuseBlocked24h],
            [t("adminsec.events"), data.data.security.abuseEvents24h],
            [t("adminsec.suspended"), data.data.security.suspendedBlocked24h],
          ] as Array<[string, number]>).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-[var(--surface-2)] p-3.5">
              <p className="text-lg font-extrabold text-[var(--text)]">{value}</p>
              <p className="mt-0.5 text-[11px] font-semibold leading-snug text-[var(--faint)]">{label}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs font-semibold text-[var(--dim)]">
          {t("adminsec.pwScheme")}: <span className="text-[var(--text)]">{data.data.security.passwordScheme}</span>
        </p>
        <p className={`mt-2 rounded-lg px-3 py-2.5 text-xs font-bold ${data.data.security.adminPasswordPending ? "bg-[var(--amber-soft)] text-[var(--amber)]" : "bg-[var(--accent-soft)] text-[var(--accent-strong)]"}`} role="status">
          {data.data.security.adminPasswordPending ? t("adminsec.adminPwPending") : t("adminsec.adminPwOk")}
        </p>
      </section>

      <AdminDiagnosticsPanel adminId={adminId} />

      <AdminGooglePanel adminId={adminId} />

      <AdminEmailPanel adminId={adminId} />

      <AdminPasswordResetsPanel adminId={adminId} />

      <AdminContactPanel adminId={adminId} />

      <AdminFormEmailsPanel adminId={adminId} />
      <AdminUserEmailsPanel adminId={adminId} />

      <AdminMpPacPanel adminId={adminId} />

      <AdminBillingPanel adminId={adminId} />

      <AdminContests adminId={adminId} />

      {/* KYVA SUPPORT — sponsorships, collaborations and donations
          supervision: only entries the admin activates appear on the
          public sponsors wall; donations are read-only records. */}
      <section aria-labelledby="adm-support-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="adm-support-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <HandHeart size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("adminsupport.title")}
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("adminsupport.body")}</p>
        {support.data && (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            {([
              [String(support.data.totals.pending), t("adminsupport.pending")],
              [String(support.data.totals.activeSponsors), t("adminsupport.sponsorsActive")],
              [String(support.data.totals.activeCollaborators), t("adminsupport.collaboratorsActive")],
              [money(support.data.totals.donationsTotalMxn), t("adminsupport.donationsTotal")],
              [money(support.data.totals.sponsorshipMrrMxn), t("adminsupport.sponsorshipMrr")],
            ] as Array<[string, string]>).map(([value, label]) => (
              <div key={label} className="rounded-xl bg-[var(--surface-2)] p-3.5">
                <p className="text-lg font-extrabold text-[var(--text)]">{value}</p>
                <p className="mt-0.5 text-[11px] font-semibold leading-snug text-[var(--faint)]">{label}</p>
              </div>
            ))}
          </div>
        )}
        <div className="mt-4 space-y-2.5">
          {support.data && support.data.entries.length === 0 && (
            <p className="text-sm font-medium text-[var(--dim)]">{t("adminsupport.empty")}</p>
          )}
          {support.data?.entries.map((e) => {
            const kindLabel = e.kind === "sponsorship" ? t("adminsupport.kindSponsorship") : e.kind === "collaboration" ? t("adminsupport.kindCollaboration") : t("adminsupport.kindDonation");
            const statusLabel = e.status === "pending" ? t("adminsupport.statusPending") : e.status === "active" ? t("adminsupport.statusActive") : e.status === "declined" ? t("adminsupport.statusDeclined") : t("adminsupport.statusCompleted");
            return (
              <article key={e.id} className="rounded-xl border border-[var(--border)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                      {e.organization || e.name}
                      <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--accent)]">{kindLabel}{e.kind === "sponsorship" && e.tier ? ` · ${e.tier === "impulsor" ? t("support.tier.impulsor") : e.tier === "principal" ? t("support.tier.principal") : t("support.tier.aliado")}` : ""}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${e.status === "active" || e.status === "completed" ? "bg-[var(--green-soft)] text-[var(--green)]" : e.status === "declined" ? "bg-[var(--red-soft)] text-[var(--red)]" : "bg-[var(--amber-soft)] text-[var(--amber)]"}`}>{statusLabel}</span>
                    </p>
                    <p className="mt-1 text-xs font-medium text-[var(--dim)]">
                      {e.name} · {e.email} · {fmtDate(e.createdAt)}
                      {e.amountMxn > 0 ? ` · ${money(e.amountMxn)}${e.kind === "sponsorship" ? t("support.perMonth") : ""}` : ""}
                      {e.kind === "donation" ? ` · ${e.donorPublic ? t("adminsupport.publicDonor") : t("adminsupport.privateDonor")}${e.reference ? ` · ${e.reference}` : ""}` : ""}
                    </p>
                    {e.message && <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{e.message}</p>}
                  </div>
                  {e.kind !== "donation" && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      {e.status !== "active" && (
                        <button type="button" disabled={setSupportStatus.isPending} onClick={() => setSupportStatus.mutate({ entryId: e.id, status: "active" })} className="rounded-full bg-[var(--green)] px-3.5 py-2 text-xs font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-60">
                          {t("adminsupport.activate")}
                        </button>
                      )}
                      {e.status !== "declined" && (
                        <button type="button" disabled={setSupportStatus.isPending} onClick={() => setSupportStatus.mutate({ entryId: e.id, status: "declined" })} className="rounded-full bg-[var(--red-soft)] px-3.5 py-2 text-xs font-extrabold text-[var(--red)] transition hover:opacity-90 active:scale-95 disabled:opacity-60">
                          {t("adminsupport.decline")}
                        </button>
                      )}
                      {e.status !== "pending" && (
                        <button type="button" disabled={setSupportStatus.isPending} onClick={() => setSupportStatus.mutate({ entryId: e.id, status: "pending" })} className="rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95 disabled:opacity-60">
                          {t("adminsupport.reopen")}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="adm-deploy-h" className="mt-9 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 id="adm-deploy-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <Landmark size={20} className="text-[var(--accent)]" aria-hidden="true" /> {t("deploy.title")}
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{t("deploy.body")}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1 rounded-xl bg-[var(--surface-2)] p-3.5">
            <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--faint)]">{t("deploy.publicUrl")}</p>
            <p className="mt-0.5 truncate text-sm font-extrabold text-[var(--text)]">{data.data.deployment.publicUrl}</p>
            <p className="mt-0.5 text-xs text-[var(--dim)]">{data.data.deployment.ssl}</p>
          </div>
          <a href={data.data.deployment.publicUrl} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-bold text-white transition hover:opacity-90">
            {t("deploy.openSite")}
          </a>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {([
            [t("deploy.platform"), data.data.deployment.platform],
            [t("deploy.build"), data.data.deployment.buildCommand],
            [t("deploy.output"), data.data.deployment.outputDirectory],
            [t("deploy.payments"), t("deploy.paymentsTest")],
            [t("deploy.commission"), `${Math.round(data.data.deployment.commissionRate * 100)}% KYVA · 95% profesional · membresías $75/$120 (base, sin IVA) íntegras a KYVA`],
            [t("deploy.ssl"), data.data.deployment.ssl],
          ] as Array<[string, string]>).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-[var(--surface-2)] p-3.5">
              <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--faint)]">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold leading-snug text-[var(--text)]">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <div className="rounded-xl border border-[var(--border)] p-3.5">
            <p className="text-sm font-extrabold text-[var(--text)]">{t("deploy.database")}</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{data.data.deployment.database}</p>
            <p className="mt-2 text-sm font-extrabold text-[var(--text)]">{t("deploy.realtime")}</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{data.data.deployment.realtime}</p>
          </div>
          <div className="rounded-xl border border-[var(--border)] p-3.5">
            <p className="text-sm font-extrabold text-[var(--text)]">{t("deploy.envTitle")}</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("deploy.envBody")}</p>
            <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t("deploy.envTitle")}>
              {["PUBLIC_URL", "DATABASE_URL", "STRIPE_PUBLISHABLE_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "KYVA_PAY_MODE=test", "KYVA_COMMISSION_RATE=0.05"].map((v) => (
                <li key={v} className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--text)]">{v}</li>
              ))}
            </ul>
          </div>
        </div>
        <ul className="mt-4 space-y-1.5 text-sm font-semibold text-[var(--dim)]">
          <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {t("deploy.checkSeo")}</li>
          <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {t("deploy.checkHeaders")}</li>
          <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--amber)]" aria-hidden="true" /> {t("deploy.checkPending")}</li>
        </ul>
      </section>

      <AdminAntifraudQueues adminId={adminId} />

      <AdminAppeals adminId={adminId} />

      <section aria-labelledby="adm-ver-h" className="mt-9">
        <h2 id="adm-ver-h" className="text-xl font-extrabold text-[var(--text)]">Verificaciones pendientes ({pendingVer.length})</h2>
        {pendingVer.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">No hay verificaciones en espera de revisión.</p>}
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
          Regla KYVA VERIFIED: la verificación de credenciales solo se puede aprobar si el proveedor adjuntó su cédula profesional. Sin cédula, el envío se rechaza automáticamente al llegar y el botón de aprobación queda bloqueado; el servidor aplica la misma regla aunque se intente aprobar.
        </p>
        <ul className="mt-3 space-y-2.5">
          {pendingVer.map((v) => {
            const blocked = v.kind === "credentials" && !v.hasCedula;
            return (
              <li key={v.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-bold text-[var(--text)]">{v.userName}</span>
                  <span className="text-[var(--dim)]"> · {v.kind === "identity" ? "Identidad" : v.kind === "credentials" ? "Credenciales" : "Documentos"} · {v.detail}</span>
                  {v.kind === "credentials" && (
                    <span className={`ml-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${v.hasCedula ? "bg-[var(--green-soft)] text-[#14704f]" : "bg-[var(--red-soft)] text-[var(--red)]"}`}>
                      {v.hasCedula ? `Cédula adjunta${v.cedulaNumber ? ` · ${v.cedulaNumber}` : ""}` : "SIN cédula — no aprobable"}
                    </span>
                  )}
                </span>
                <button type="button" disabled={review.isPending || blocked} title={blocked ? "Sin cédula profesional adjunta no se puede aprobar" : undefined} onClick={() => review.mutate({ verificationId: v.id, decision: "approved" })} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Aprobar</button>
                <button type="button" disabled={review.isPending} onClick={() => review.mutate({ verificationId: v.id, decision: "rejected" })} className="rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)]">Rechazar</button>
              </li>
            );
          })}
        </ul>
        {data.data.verifications.some((v) => v.status === "rejected" && v.reviewNote.startsWith("Rechazo automático")) && (
          <p className="mt-3 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--dim)]">
            Rechazos automáticos por falta de cédula: {data.data.verifications.filter((v) => v.status === "rejected" && v.reviewNote.startsWith("Rechazo automático")).length}. Esos envíos nunca entraron a la cola: el sistema los rechazó al momento de enviarse.
          </p>
        )}
      </section>

      <section aria-labelledby="adm-vip-h" className="mt-9">
        <h2 id="adm-vip-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <Crown size={20} className="text-[#e8a33d]" aria-hidden="true" /> KYVA VIP · Proveedores de servicios
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
          Tú decides qué proveedores reciben la distinción VIP. Aparece como insignia dorada en su perfil y en sus tarjetas del marketplace; no cambia el orden de los resultados de búsqueda.
        </p>
        {data.data.professionals.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Todavía no hay perfiles profesionales.</p>}
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {data.data.professionals.map((pr) => (
            <li key={pr.profileId} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Avatar name={pr.businessName || pr.name} size={36} src={pr.avatarUrl} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-[var(--text)]">{pr.businessName || pr.name}{pr.businessName ? ` · ${pr.name}` : ""}</span>
                <span className="block truncate text-xs text-[var(--faint)]">
                  {pr.category}
                  {pr.credentialsReviewed ? " · Cédula verificada" : " · Sin cédula verificada"}
                  {pr.identityVerified ? " · Identidad verificada" : ""}
                </span>
              </span>
              {pr.isVip && <Chip tone="amber">VIP activo</Chip>}
              <button
                type="button"
                disabled={setVip.isPending}
                onClick={() => setVip.mutate({ profileId: pr.profileId, vip: !pr.isVip })}
                className={`rounded-lg px-3.5 py-2 text-xs font-bold ${pr.isVip ? "bg-[var(--surface-2)] text-[var(--text)]" : "bg-[#e8a33d] text-[#3a2703]"}`}
              >
                {pr.isVip ? "Quitar VIP" : "Dar VIP"}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="adm-pro-h" className="mt-9">
        <h2 id="adm-pro-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <GraduationCap size={20} className="text-[var(--accent)]" aria-hidden="true" /> KYVA PRO · Curaduría y niveles
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
          El nivel de cada profesional se calcula solo, de su cédula comprobada, su prueba de habilidad y su desempeño real. KYVA PRO es tu curaduría: solo puedes otorgarlo a quien ya cumple la triple verificación completa.
        </p>
        {proCuration.data && proCuration.data.profiles.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Todavía no hay perfiles profesionales.</p>}
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {proCuration.data?.profiles.map((pr) => {
            const eligible = pr.hasCedula && pr.testPassed;
            return (
              <li key={pr.profileId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Avatar name={pr.name} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-[var(--text)]">{pr.name}</span>
                  <span className="block truncate text-xs text-[var(--faint)]">
                    {pr.category} · {pr.hasCedula ? "Cédula comprobada" : "Sin cédula"} · {pr.testPassed ? "Prueba aprobada" : "Sin prueba aprobada"} · {pr.completedContracts} completadas{pr.rating !== null ? ` · ${pr.rating.toFixed(1)}★ (${pr.reviewCount} reseñas)` : ""}
                  </span>
                  {pr.possibleDuplicate && pr.duplicateNote && (
                    <span className="block truncate text-xs font-semibold text-[var(--red)]">{pr.duplicateNote}</span>
                  )}
                </span>
                {pr.possibleDuplicate && <Chip tone="red">Posible duplicado</Chip>}
                {pr.level === "pro" && <Chip tone="amber">KYVA PRO</Chip>}
                {pr.level === "experto" && <Chip tone="green">Triple verificación</Chip>}
                {pr.level === "habilidad" && <Chip>Habilidad verificada</Chip>}
                {pr.level === "cedula" && <Chip>Cédula comprobada</Chip>}
                {eligible ? (
                  <button
                    type="button"
                    disabled={setPro.isPending}
                    onClick={() => setPro.mutate({ profileId: pr.profileId, isPro: !pr.isPro })}
                    className={`rounded-lg px-3.5 py-2 text-xs font-bold ${pr.isPro ? "bg-[var(--surface-2)] text-[var(--text)]" : "bg-[#8a6d1f] text-white"}`}
                  >
                    {pr.isPro ? "Quitar PRO" : "Dar PRO"}
                  </button>
                ) : (
                  <span className="text-xs font-semibold text-[var(--faint)]">Aún no cumple la triple verificación</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="adm-rep-h" className="mt-9">
        <h2 id="adm-rep-h" className="text-xl font-extrabold text-[var(--text)]">Reportes de moderación ({openReports.length} abiertos)</h2>
        {data.data.reports.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin reportes registrados.</p>}
        <ul className="mt-3 space-y-2.5">
          {data.data.reports.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-bold text-[var(--text)]">{r.targetType} #{r.targetId}</span>
                <span className="text-[var(--dim)]"> · reportó {r.reporterName}: {r.reason}</span>
              </span>
              <Chip tone={r.status === "open" ? "amber" : "green"}>{r.status === "open" ? "Abierto" : r.status === "resolved" ? "Resuelto" : "Descartado"}</Chip>
              {r.status === "open" && (
                <>
                  <button type="button" disabled={resolve.isPending} onClick={() => resolve.mutate({ reportId: r.id, status: "resolved" })} className="rounded-lg bg-[var(--navy)] px-3.5 py-2 text-sm font-bold text-white">Resolver</button>
                  <button type="button" disabled={resolve.isPending} onClick={() => resolve.mutate({ reportId: r.id, status: "dismissed" })} className="rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold text-[var(--text)]">Descartar</button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="adm-disp-h" className="mt-9">
        <h2 id="adm-disp-h" className="text-xl font-extrabold text-[var(--text)]">KYVA RESOLVE · {t("resolve.adminTitle")} ({data.data.disputes.filter((d) => d.status !== "resolved").length})</h2>
        {data.data.disputes.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin casos registrados.</p>}
        <ul className="mt-3 space-y-2.5">
          {data.data.disputes.map((d) => (
            <li key={d.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-bold text-[var(--text)]">#{d.id} · {d.contractTitle}</span>
                <Chip tone={d.status === "resolved" ? "green" : "amber"}>{d.status === "open" ? t("dstatus.open") : d.status === "in_review" ? t("dstatus.in_review") : t("dstatus.resolved")}</Chip>
                <span className="text-[var(--dim)]">{fmtDate(d.createdAt)}</span>
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]"><span className="font-semibold text-[var(--text)]">{d.reporterName}:</span> {d.reason}</p>
              {d.evidence && <p className="mt-0.5 text-xs text-[var(--faint)]">{d.evidence}</p>}
              {d.status !== "resolved" ? (
                <form
                  className="mt-2.5 flex flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = (disputeText[d.id] ?? "").trim();
                    if (text.length >= 3) resolveDispute.mutate({ disputeId: d.id, resolution: text });
                    else setNotice("Escribe la resolución del caso (mínimo 3 caracteres).");
                  }}
                >
                  <label htmlFor={`adm-disp-${d.id}`} className="sr-only">{t("resolve.resolution")}</label>
                  <input id={`adm-disp-${d.id}`} {...FIELDS.adminResolveDispute.resolution} value={disputeText[d.id] ?? ""} onChange={(e) => setDisputeText({ ...disputeText, [d.id]: e.target.value })} placeholder={t("resolve.resolution")} className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                  <button type="submit" disabled={resolveDispute.isPending} className="rounded-lg bg-[var(--navy)] px-3.5 py-2 text-sm font-bold text-white">{t("resolve.resolveBtn")}</button>
                </form>
              ) : (
                d.resolution && <p className="mt-1.5 text-sm font-semibold text-[var(--green)]">{d.resolution}</p>
              )}
            </li>
          ))}
        </ul>
      </section>

      {/* REFUND QUEUE — every requested refund is decided here, with the
          full split in front of the admin. Approving reverses the charge
          in full: 100% back to the client, the professional's 95% net
          reversed and KYVA's 5% commission returned (KYVA only keeps
          its commission on completed contracts). Rejecting restores the
          contract's exact previous status and moves no money. */}
      <section aria-labelledby="adm-ref-h" className="mt-9">
        <h2 id="adm-ref-h" className="flex items-center gap-2 text-xl font-extrabold text-[var(--text)]">
          <RotateCcw size={20} className="text-[var(--amber)]" aria-hidden="true" /> Reembolsos solicitados ({data.data.refundRequests.length})
        </h2>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">
          Regla pública de KYVA: la comisión del 5% solo se conserva en contrataciones completadas. Si apruebas un reembolso, el cliente recibe el 100% de vuelta, se revierte el 95% del profesional y KYVA devuelve su 5%. Si lo rechazas, la contratación regresa exactamente al estado que tenía y no se mueve dinero. Ambas partes reciben la nota y el desglose.
        </p>
        {data.data.refundRequests.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin reembolsos en revisión.</p>}
        <ul className="mt-3 space-y-2.5">
          {data.data.refundRequests.map((r) => (
            <li key={r.contractId} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-bold text-[var(--text)]">{r.title}</span>
                <Chip tone="amber">Reembolso en revisión</Chip>
                <span className="text-[var(--dim)]">{fmtDateTime(r.requestedAt)}</span>
              </p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                Cliente: <span className="font-semibold text-[var(--text)]">{r.clientName}</span> · Profesional: <span className="font-semibold text-[var(--text)]">{r.professionalName}</span>
                {r.paymentReference ? ` · Pago ${r.paymentReference}` : ""}
                {r.fromStatus ? ` · Estado previo: ${r.fromStatus === "paid" ? "Pagado" : r.fromStatus === "in_progress" ? "En curso" : r.fromStatus === "delivered" ? "Entregado" : r.fromStatus}` : ""}
              </p>
              {r.reason && <p className="mt-1.5 text-sm text-[var(--dim)]"><span className="font-semibold text-[var(--text)]">Motivo:</span> {r.reason}</p>}
              {r.evidence && <p className="mt-0.5 text-xs text-[var(--faint)]">Evidencia: {r.evidence}</p>}
              <dl className="mt-2.5 grid gap-2 text-sm sm:grid-cols-3">
                <div className="rounded-lg bg-[var(--surface-2)] px-3 py-2"><dt className="text-[11px] font-bold text-[var(--faint)]">Se devuelve al cliente (100% de lo pagado)</dt><dd className="mt-0.5 font-extrabold text-[var(--text)]">{money(r.refundableAmount)}{r.referralDiscountMxn > 0 ? ` (cargo ${money(r.amount)} − descuento de referido ${money(r.referralDiscountMxn)} cubierto por KYVA)` : ""}</dd></div>
                <div className="rounded-lg bg-[var(--surface-2)] px-3 py-2"><dt className="text-[11px] font-bold text-[var(--faint)]">Se revierte al profesional (95%)</dt><dd className="mt-0.5 font-extrabold text-[var(--text)]">{money(r.proNetMxn)}</dd></div>
                <div className="rounded-lg bg-[var(--surface-2)] px-3 py-2"><dt className="text-[11px] font-bold text-[var(--faint)]">KYVA devuelve su comisión (5%)</dt><dd className="mt-0.5 font-extrabold text-[var(--text)]">{money(r.commissionMxn)}</dd></div>
              </dl>
              {/* Only the super admin (the CEO) decides refunds: normal
                  admins see the case but no decision buttons. */}
              {!shell.user?.isSuperAdmin ? (
                <p className="mt-3 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-semibold leading-relaxed text-[var(--amber)]" role="status">
                  Solo el súper admin (Dilan, el CEO) puede aprobar o rechazar un reembolso. La decisión se toma desde /ddadmin o desde esta cola con una cuenta de súper admin.
                </p>
              ) : (
              <form
                className="mt-3 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const note = (refundNote[r.contractId] ?? "").trim();
                  if (note.length < 3) { setNotice("Escribe la nota de la resolución del reembolso (mínimo 3 caracteres): quedará registrada y se enviará a ambas partes."); return; }
                  resolveRefund.mutate({ contractId: r.contractId, decision: "approved", note });
                }}
              >
                <label htmlFor={`adm-ref-${r.contractId}`} className="sr-only">Nota de la resolución del reembolso</label>
                <input id={`adm-ref-${r.contractId}`} {...FIELDS.adminResolveRefund.note} value={refundNote[r.contractId] ?? ""} onChange={(e) => setRefundNote({ ...refundNote, [r.contractId]: e.target.value })} placeholder="Nota de la resolución (se envía a ambas partes con el desglose)" className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
                <button type="submit" disabled={resolveRefund.isPending} className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-60">Aprobar reembolso total</button>
                <button
                  type="button"
                  disabled={resolveRefund.isPending}
                  onClick={() => {
                    const note = (refundNote[r.contractId] ?? "").trim();
                    if (note.length < 3) { setNotice("Escribe la nota de la resolución del reembolso (mínimo 3 caracteres): quedará registrada y se enviará a ambas partes."); return; }
                    resolveRefund.mutate({ contractId: r.contractId, decision: "rejected", note });
                  }}
                  className="rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-sm font-bold text-[var(--red)] disabled:opacity-60"
                >
                  No procede
                </button>
              </form>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="adm-users-h" className="mt-9">
        <h2 id="adm-users-h" className="text-xl font-extrabold text-[var(--text)]">Usuarios</h2>
        <p className="mt-1.5 text-xs font-medium leading-relaxed text-[var(--dim)]">
          Suspender quita el acceso al instante; reactivar lo restaura al instante. Las cuentas de administración no se tocan desde aquí: solo el súper admin (CEO) las gestiona, desde /ddadmin.
        </p>
        <label className="mt-3 block max-w-xl">
          <span className="text-sm font-bold text-[var(--text)]">{t("admin.suspendReason")}</span>
          <input value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} placeholder={t("admin.suspendReasonPh")} maxLength={300} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </label>
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {data.data.users.map((u) => (
            <li key={u.id} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${u.status === "suspended" ? "bg-[var(--red-soft)]/50" : ""}`}>
              <Avatar name={u.name} size={36} src={u.avatarUrl} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-[var(--text)]">{u.name}</span>
                <span className="block truncate text-xs text-[var(--faint)]">{u.email} · {u.accountType}{u.profileCategory ? ` · ${u.profileCategory}` : ""} · desde {fmtDate(u.createdAt)}</span>
              </span>
              <Chip tone={u.status === "active" ? "green" : "red"}>{u.status === "active" ? "Activa" : "Suspendida"}</Chip>
              {u.accountType !== "admin" && (
                u.status === "active" ? (
                  <button
                    type="button"
                    disabled={setStatus.isPending}
                    onClick={() => setStatus.mutate({ userId: u.id, status: "suspended" })}
                    className="rounded-lg bg-[var(--surface-2)] px-3 py-2 text-xs font-bold text-[var(--text)] transition active:scale-95 disabled:opacity-60"
                  >
                    Suspender
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={setStatus.isPending}
                    onClick={() => setStatus.mutate({ userId: u.id, status: "active" })}
                    className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-xs font-bold text-white shadow-[0_8px_18px_rgba(20,164,110,0.35)] transition active:scale-95 disabled:opacity-60"
                  >
                    Reactivar cuenta
                  </button>
                )
              )}
              {u.accountType === "admin" && <span className="text-[11px] font-bold text-[var(--faint)]">Se gestiona en /ddadmin</span>}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="adm-payouts-h" className="mt-9">
        <h2 id="adm-payouts-h" className="text-xl font-extrabold text-[var(--text)]">Liquidaciones garantizadas a proveedores</h2>
        <p className="mt-2 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[#14704f]">
          Cada pago de contrato genera automáticamente la liquidación del proveedor por el 95% neto, ya descontada la comisión KYVA del 5%: el dinero le tiene que caer sí o sí. Hoy hay {data.data.metrics.settlementsGuaranteedCount} liquidaciones garantizadas por {money(data.data.metrics.settlementsGuaranteedMxn)}{data.data.metrics.settlementsReversedCount > 0 ? ` y ${data.data.metrics.settlementsReversedCount} revertidas por reembolsos aprobados` : ""}. En modo de pruebas son obligaciones registradas con folio; con el cobro en vivo, cada una es la transferencia de Stripe Connect a la cuenta bancaria del proveedor.
        </p>
        {data.data.payouts.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin liquidaciones registradas todavía.</p>}
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {data.data.payouts.map((po) => (
            <li key={po.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{po.professionalName}</span> · {po.contractTitle || "Servicio"} · Folio {po.reference} · {fmtDate(po.createdAt)}</span>
              <span className="text-right">
                <span className="block font-extrabold text-[var(--text)]">+{money(po.netMxn)} <span className="font-semibold text-[var(--faint)]">(95% de {money(po.grossMxn)} · KYVA {money(po.commissionMxn)})</span></span>
                <span className="block text-xs font-bold text-[var(--faint)]">{po.status === "guaranteed" ? "GARANTIZADA · registrada a nombre del proveedor" : po.status === "held" ? "RETENIDA · en garantía, pendiente de liberación" : "REVERTIDA · reembolso aprobado"}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <AdminWithdrawalsPanel adminId={adminId} />

      <section aria-labelledby="adm-pay-h" className="mt-9">
        <h2 id="adm-pay-h" className="text-xl font-extrabold text-[var(--text)]">Pagos recientes</h2>
        <p className="mt-2 rounded-xl bg-[var(--amber-soft)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--amber)]">
          Proveedor: Stripe Connect — el cobro en vivo está activo. Reparto: contratos 95% profesional / 5% KYVA; membresías 100% KYVA.
        </p>
        {data.data.payments.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Sin pagos registrados.</p>}
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {data.data.payments.map((pay) => (
            <li key={pay.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span className="text-[var(--dim)]"><span className="font-bold text-[var(--text)]">{pay.userName}</span> · {pay.kind === "service" ? "Servicio" : "Membresía"} · {pay.reference} · {fmtDate(pay.createdAt)}</span>
              <span className="text-right">
                <span className="block font-extrabold text-[var(--text)]">{money(pay.amount)}</span>
                <span className="block text-xs text-[var(--faint)]">{pay.status === "refunded_test" ? "REEMBOLSADO · devuelto al cliente en su totalidad, comisión incluida" : pay.kind === "service" ? `KYVA ${money(pay.commissionMxn)} · Pro ${money(pay.proNetMxn)}` : `Íntegra a KYVA ${money(pay.commissionMxn)}`}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------- Editor en vivo del sitio (solo súper admin) ----------
// The CEO's real-time site editor, inside /ddadmin: change public
// texts (ES + EN), replace public images (hero photo, trust renders,
// KUBI, category covers) and hide or show whole home sections. Every
// save goes to the server (site_content) and the public site reads
// the same overrides on load and on a 30 s refresh, so a change is
// live for every visitor immediately — no deploy, no code. Anything
// changed can be restored to its original with one tap, and every
// change lands in the history below the editor.

type SiteItem = ApiResponse<typeof api, "superAdminSiteEditor">["items"][number];

function SiteTextRow({ superAdminId, slot, current, onSaved }: {
  superAdminId: number;
  slot: TextSlot;
  current?: SiteItem;
  onSaved: (msg: string) => void;
}) {
  const [es, setEs] = useState(current?.value ?? slot.defEs);
  const [en, setEn] = useState(current?.valueEn ?? slot.defEn);
  const save = useMutation({
    mutationFn: async () => await api.superAdminSetSiteText({ superAdminId, key: slot.key, label: slot.label, valueEs: es.trim(), valueEn: en.trim() }),
    onSuccess: () => onSaved(`Texto actualizado en vivo: «${slot.label}» ya se ve con el nuevo texto en todo el sitio.`),
    onError: (e) => onSaved(e instanceof Error ? e.message : "No se pudo guardar el texto."),
  });
  const restore = useMutation({
    mutationFn: async () => await api.superAdminRestoreSiteContent({ superAdminId, key: slot.key, label: slot.label }),
    onSuccess: () => onSaved(`«${slot.label}» volvió a su texto original.`),
    onError: (e) => onSaved(e instanceof Error ? e.message : "No se pudo restaurar."),
  });
  const dirty = es.trim() !== (current?.value ?? slot.defEs) || en.trim() !== (current?.valueEn ?? slot.defEn);
  const fieldCls = "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]";
  return (
    <li className="px-4 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-extrabold text-[var(--text)]">{slot.label}</p>
        {current ? <Chip tone="blue">Editado en vivo</Chip> : <Chip tone="green">Original</Chip>}
        <span className="text-xs font-semibold text-[var(--faint)]">{slot.where}</span>
        {current && (
          <span className="ml-auto text-[11px] font-semibold text-[var(--faint)]">
            Por {current.updatedByName} · {fmtDateTime(current.updatedAt)}
          </span>
        )}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`cms-es-${slot.key}`} className="text-xs font-bold text-[var(--dim)]">Español</label>
          {slot.long ? (
            <textarea id={`cms-es-${slot.key}`} {...FIELDS.superAdminSetSiteText.valueEs} rows={3} value={es} onChange={(e) => setEs(e.target.value)} className={fieldCls} />
          ) : (
            <input id={`cms-es-${slot.key}`} {...FIELDS.superAdminSetSiteText.valueEs} value={es} onChange={(e) => setEs(e.target.value)} className={fieldCls} />
          )}
        </div>
        <div>
          <label htmlFor={`cms-en-${slot.key}`} className="text-xs font-bold text-[var(--dim)]">English</label>
          {slot.long ? (
            <textarea id={`cms-en-${slot.key}`} {...FIELDS.superAdminSetSiteText.valueEn} rows={3} value={en} onChange={(e) => setEn(e.target.value)} className={fieldCls} />
          ) : (
            <input id={`cms-en-${slot.key}`} {...FIELDS.superAdminSetSiteText.valueEn} value={en} onChange={(e) => setEn(e.target.value)} className={fieldCls} />
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate()}
          className="min-h-[45px] rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-white shadow-[0_8px_18px_rgba(36,107,253,0.35)] transition active:scale-95 disabled:opacity-50"
        >
          {save.isPending ? "Publicando…" : "Publicar cambio en vivo"}
        </button>
        {current && (
          <button
            type="button"
            disabled={restore.isPending}
            onClick={() => restore.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-xs font-bold text-[var(--text)] transition active:scale-95 disabled:opacity-60"
          >
            <RotateCcw size={13} aria-hidden="true" /> Restaurar original
          </button>
        )}
        <span className="text-[11px] font-semibold text-[var(--faint)]">Original ES: «{slot.defEs}»</span>
      </div>
    </li>
  );
}

function SiteImageRow({ superAdminId, slot, current, onSaved }: {
  superAdminId: number;
  slot: ImageSlot;
  current?: SiteItem;
  onSaved: (msg: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const replace = useMutation({
    mutationFn: async (file: File) => {
      const f = await fileToBase64(file);
      return await api.superAdminSetSiteImage({ superAdminId, key: slot.key, label: slot.label, dataBase64: f.dataBase64, mimeType: f.mimeType });
    },
    onSuccess: () => onSaved(`Imagen reemplazada en vivo: «${slot.label}» ya muestra la nueva imagen en todo el sitio.`),
    onError: (e) => onSaved(e instanceof Error ? e.message : "No se pudo subir la imagen."),
  });
  const restore = useMutation({
    mutationFn: async () => await api.superAdminRestoreSiteContent({ superAdminId, key: slot.key, label: slot.label }),
    onSuccess: () => onSaved(`«${slot.label}» volvió a su imagen original.`),
    onError: (e) => onSaved(e instanceof Error ? e.message : "No se pudo restaurar."),
  });
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <img src={current?.imageUrl || slot.defSrc} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover ring-1 ring-[var(--border)]" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
          {slot.label}
          {current ? <Chip tone="blue">Reemplazada</Chip> : <Chip tone="green">Original</Chip>}
        </span>
        <span className="block truncate text-xs text-[var(--faint)]">
          {slot.where}
          {current ? ` · Por ${current.updatedByName} · ${fmtDateTime(current.updatedAt)}` : ""}
        </span>
      </span>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        aria-label={`Reemplazar imagen: ${slot.label}`}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) replace.mutate(f);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={replace.isPending}
        onClick={() => fileRef.current?.click()}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-extrabold text-white shadow-[0_8px_18px_rgba(36,107,253,0.35)] transition active:scale-95 disabled:opacity-60"
      >
        <ImagePlus size={14} aria-hidden="true" /> {replace.isPending ? "Subiendo…" : "Reemplazar imagen"}
      </button>
      {current && (
        <button
          type="button"
          disabled={restore.isPending}
          onClick={() => restore.mutate()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-xs font-bold text-[var(--text)] transition active:scale-95 disabled:opacity-60"
        >
          <RotateCcw size={13} aria-hidden="true" /> Restaurar original
        </button>
      )}
    </li>
  );
}

function SiteEditor({ shell }: { shell: Shell }) {
  const superAdminId = shell.user!.id;
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const data = useQuery({ queryKey: ["superAdminSiteEditor", superAdminId], queryFn: () => api.superAdminSiteEditor({ superAdminId }) });
  const byKey = new Map((data.data?.items ?? []).map((i) => [i.key, i]));
  const onSaved = (msg: string) => {
    setNotice(msg);
    qc.invalidateQueries({ queryKey: ["superAdminSiteEditor", superAdminId] });
    qc.invalidateQueries({ queryKey: ["siteContent"] });
  };
  const visibility = useMutation({
    mutationFn: async (args: { key: string; label: string; hidden: boolean }) =>
      await api.superAdminSetSiteVisibility({ superAdminId, key: args.key, label: args.label, hidden: args.hidden }),
    onSuccess: (_d, vars) => onSaved(vars.hidden
      ? `Sección oculta en vivo: «${vars.label}» ya no se ve en el inicio. Puedes mostrarla de nuevo cuando quieras.`
      : `Sección visible de nuevo: «${vars.label}» ya aparece en el inicio.`),
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo cambiar la visibilidad."),
  });
  const eventLabel = (a: string) => (a === "text" ? "Texto cambiado" : a === "image" ? "Imagen reemplazada" : a === "hidden" ? "Sección oculta" : a === "shown" ? "Sección mostrada" : "Restaurado al original");
  return (
    <section aria-labelledby="dd-editor-h" className="mt-10">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[var(--accent)] text-white shadow-[0_10px_22px_rgba(36,107,253,0.4)]">
          <Pencil size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="dd-editor-h" className="text-xl font-extrabold text-[var(--text)]">Editor en vivo del sitio</h2>
          <p className="text-sm text-[var(--dim)]">Cambia textos, reemplaza imágenes u oculta secciones del inicio: cada cambio se publica al instante para todos los visitantes, sin tocar código ni volver a desplegar. Todo se puede restaurar a su original.</p>
        </div>
        <button type="button" onClick={() => shell.go({ name: "home" })} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition active:scale-95">
          Ver el inicio
        </button>
      </div>
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--text)]" role="status">{notice}</p>}
      {data.isPending ? (
        <p className="mt-4 text-sm text-[var(--dim)]">Cargando el editor…</p>
      ) : data.error || !data.data ? (
        <p className="mt-4 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]">No se pudo cargar el editor en vivo. Recarga la página para intentarlo de nuevo.</p>
      ) : (
        <>
          <h3 className="mt-7 text-base font-extrabold text-[var(--text)]">Textos del sitio</h3>
          <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            {TEXT_SLOTS.map((slot) => {
              const current = byKey.get(slot.key);
              return (
                <SiteTextRow
                  key={`${slot.key}:${current?.updatedAt ?? "orig"}`}
                  superAdminId={superAdminId}
                  slot={slot}
                  current={current}
                  onSaved={onSaved}
                />
              );
            })}
          </ul>

          <h3 className="mt-8 text-base font-extrabold text-[var(--text)]">Imágenes del sitio</h3>
          <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            {IMAGE_SLOTS.map((slot) => (
              <SiteImageRow key={slot.key} superAdminId={superAdminId} slot={slot} current={byKey.get(slot.key)} onSaved={onSaved} />
            ))}
          </ul>

          <h3 className="mt-8 text-base font-extrabold text-[var(--text)]">Secciones del inicio · mostrar u ocultar</h3>
          <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            {BLOCK_SLOTS.map((slot) => {
              const hidden = byKey.get(slot.key)?.value === "hidden";
              return (
                <li key={slot.key} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${hidden ? "bg-[var(--red-soft)] text-[var(--red)]" : "bg-[var(--green-soft)] text-[var(--green)]"}`}>
                    {hidden ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-extrabold text-[var(--text)]">{slot.label}</span>
                    <span className="block truncate text-xs text-[var(--faint)]">{slot.where}</span>
                  </span>
                  <Chip tone={hidden ? "red" : "green"}>{hidden ? "Oculta" : "Visible"}</Chip>
                  <button
                    type="button"
                    disabled={visibility.isPending}
                    onClick={() => visibility.mutate({ key: slot.key, label: slot.label, hidden: !hidden })}
                    className={`rounded-lg px-3.5 py-2 text-xs font-extrabold transition active:scale-95 disabled:opacity-60 ${hidden ? "bg-[var(--green)] text-white shadow-[0_8px_18px_rgba(20,164,110,0.35)]" : "bg-[var(--red-soft)] text-[var(--red)]"}`}
                  >
                    {hidden ? "Mostrar sección" : "Ocultar sección"}
                  </button>
                </li>
              );
            })}
          </ul>

          <h3 className="mt-8 text-base font-extrabold text-[var(--text)]">Historial de cambios del editor</h3>
          {data.data.events.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--dim)]">Todavía no hay cambios: el sitio muestra todo su contenido original.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
              {data.data.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                  <Chip tone={e.action === "hidden" ? "red" : e.action === "restored" ? "amber" : "blue"}>{eventLabel(e.action)}</Chip>
                  <span className="min-w-0 flex-1 text-[var(--dim)]">
                    <span className="font-bold text-[var(--text)]">{e.slotLabel || e.slotKey}</span>
                    {e.detail ? ` — ${e.detail}` : ""} · por {e.actorName}
                  </span>
                  <span className="text-xs font-semibold text-[var(--faint)]">{fmtDateTime(e.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ---------- /ddadmin — SÚPER ADMIN (CEO) ----------
/** Stats panel: every number is a live aggregate over the real database
    (superAdminStats). Zero shows as zero — nothing here is seeded or
    estimated. The money total is the sum of its five listed sources. */
function SuperAdminStats({ superAdminId }: { superAdminId: number }) {
  const stats = useQuery({
    queryKey: ["superAdminStats", superAdminId],
    queryFn: () => api.superAdminStats({ superAdminId }),
  });
  if (stats.isPending) {
    return <p className="mt-8 text-sm text-[var(--dim)]">Cargando cifras reales de KYVA…</p>;
  }
  if (stats.error || !stats.data) {
    return <p className="mt-8 text-sm text-[var(--dim)]">No se pudieron cargar las cifras. Inténtalo de nuevo.</p>;
  }
  const d = stats.data;
  const cards = [
    {
      label: "Usuarios activos",
      value: String(d.activeUsers.total),
      def: "Cuentas con estado activo en la base de datos (no suspendidas).",
      extra: `Clientes ${d.activeUsers.clients} · Profesionales ${d.activeUsers.professionals} · Empresas ${d.activeUsers.companies} · Admins ${d.activeUsers.admins}`,
    },
    {
      label: "Contrataciones realizadas",
      value: String(d.contracts.completed),
      def: "Contratos con estado «completado»: el trabajo se entregó y el cliente lo aprobó.",
      extra: `Total de contratos ${d.contracts.total} · Reembolsados ${d.contracts.refunded} · Cancelados ${d.contracts.cancelled}`,
    },
    {
      label: "Contratos aprobados",
      value: String(d.contracts.approved),
      def: "Contratos pagados, en curso, entregados o completados (aprobados para operar).",
      extra: `Pagados ${d.contracts.paid} · En curso ${d.contracts.inProgress} · Entregados ${d.contracts.delivered}`,
    },
    {
      label: "Dinero recaudado para KYVA",
      value: money(d.money.totalMxn),
      def: "Suma de las cinco fuentes de abajo, todas de registros reales confirmados (los reembolsos no suman).",
      extra: "",
    },
  ];
  return (
    <section aria-labelledby="dd-stats-h" className="mt-10">
      <h2 id="dd-stats-h" className="text-xl font-extrabold text-[var(--text)]">Cifras reales de KYVA</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Agregados en vivo sobre la base de datos — nada estimado, nada de ejemplo. Generado {fmtDateTime(d.generatedAt)}.
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{c.label}</p>
            <p className="mt-2 text-3xl font-extrabold tracking-tight text-[var(--text)]">{c.value}</p>
            <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">{c.def}</p>
            {c.extra && <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{c.extra}</p>}
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <p className="text-sm font-extrabold text-[var(--text)]">Desglose del dinero para KYVA</p>
        <ul className="mt-3 space-y-2 text-sm">
          <li className="flex items-center justify-between gap-3"><span className="text-[var(--dim)]">Comisiones del 5% en contrataciones (sobre la base sin IVA, pagos confirmados)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money(d.money.serviceCommissionMxn)}</span></li>
          <li className="flex items-center justify-between gap-3"><span className="text-[var(--dim)]">Membresías $75/$120 MXN/mes (base sin IVA, pagos confirmados, íntegras para KYVA)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money2(d.money.subscriptionRevenueMxn)}</span></li>
          <li className="flex items-center justify-between gap-3"><span className="text-[var(--dim)]">Cargo del 2% por depósitos a KYVA WALLET (sin IVA)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money(d.money.walletFeeMxn)}</span></li>
          <li className="flex items-center justify-between gap-3"><span className="text-[var(--dim)]">Patrocinios activos (base sin IVA, ingreso mensual recurrente, {d.money.activeSponsorships} activos)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money(d.money.sponsorshipMrrMxn)}</span></li>
          <li className="flex items-center justify-between gap-3"><span className="text-[var(--dim)]">Donaciones completadas ({d.money.donationsCount}, sin IVA)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money(d.money.donationsTotalMxn)}</span></li>
          <li className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-2"><span className="font-extrabold text-[var(--text)]">Total para KYVA (sin IVA)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money2(d.money.totalMxn)}</span></li>
          <li className="flex items-center justify-between gap-3"><span className="text-[var(--dim)]">IVA 16% cobrado (impuesto para el SAT, no es ingreso de KYVA)</span><span className="shrink-0 font-extrabold text-[var(--text)]">{money2(d.money.ivaCollectedMxn ?? 0)}</span></li>
        </ul>
      </div>
    </section>
  );
}

/** Audit timeline: every admin movement the server records — account
    suspensions/reactivations, verification decisions, VIP/PRO grants,
    payment-verification reviews, report/dispute/refund resolutions,
    sponsorship decisions, contact handling, settings changes, admin
    account changes and site-editor changes — newest first. */
function SuperAdminAuditLog({ superAdminId }: { superAdminId: number }) {
  const log = useQuery({
    queryKey: ["superAdminAuditLog", superAdminId],
    queryFn: () => api.superAdminAuditLog({ superAdminId }),
  });
  return (
    <section aria-labelledby="dd-audit-h" className="mt-10">
      <h2 id="dd-audit-h" className="text-xl font-extrabold text-[var(--text)]">Auditoría: todo lo que hacen los administradores</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Cada movimiento queda registrado con quién lo hizo, qué hizo, cuándo y sobre qué cuenta o registro. Lo anterior a esta versión aparece solo donde ya existía historial (cambios de cuentas admin y editor del sitio); desde ahora, toda acción de admin queda registrada.
      </p>
      {log.isPending ? (
        <p className="mt-3 text-sm text-[var(--dim)]">Cargando auditoría…</p>
      ) : log.error || !log.data ? (
        <p className="mt-3 text-sm text-[var(--dim)]">No se pudo cargar la auditoría. Inténtalo de nuevo.</p>
      ) : log.data.entries.length === 0 ? (
        <p className="mt-3 text-sm text-[var(--dim)]">Todavía no hay movimientos de administradores registrados.</p>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {log.data.entries.map((e) => (
            <li key={e.id} className="flex flex-col items-stretch gap-1 px-4 py-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <Chip tone="blue">{e.actionLabel}</Chip>
              <span className="min-w-0 w-full flex-1 break-words text-[var(--dim)] sm:w-auto">
                <span className="font-bold text-[var(--text)]">{e.targetName}</span>
                {e.detail ? ` — ${e.detail}` : ""} · por {e.actorName}
              </span>
              <span className="self-end text-xs font-semibold text-[var(--faint)] sm:self-auto">{fmtDateTime(e.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The super admin is an admin with elevated powers: this panel is the
// EXCLUSIVE place where admin accounts are activated, deactivated or
// deleted, with the full history of those changes. Normal admins
// never see it and the server refuses their calls.

// CEO-only password reset for one admin account: new password +
// confirmation, with the 12-character policy checklist live. The
// confirmation must match before the action is ever called, and the
// modal never shows or returns the password anywhere else. Only the
// CEO sees the button that opens this (never on his own row), and
// the server refuses every other caller.
function ResetAdminPasswordModal({
  target, pending, error, onClose, onSave,
}: {
  target: { id: number; name: string; username: string };
  pending: boolean;
  error: string;
  onClose: () => void;
  onSave: (newPassword: string) => void;
}) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState("");
  const tooShort = pw.length > 0 && pw.length < 12;
  const mismatch = confirm.length > 0 && pw !== confirm;
  const canSave = pw.length >= 12 && pw === confirm && !pending;
  const submit = () => {
    if (pw.length < 12) { setLocalError(t("ddadmin.resetPwShort")); return; }
    if (pw !== confirm) { setLocalError(t("ddadmin.resetPwMismatch")); return; }
    setLocalError("");
    onSave(pw);
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="reset-pw-title">
      <div className="w-full max-w-md rounded-3xl bg-[var(--surface)] p-6 shadow-2xl">
        <h3 id="reset-pw-title" className="text-lg font-extrabold text-[var(--text)]">{t("ddadmin.resetPwTitle")}</h3>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          <span className="font-bold text-[var(--text)]">{target.name}</span>
          {target.username ? ` (${target.username})` : ""} — {t("ddadmin.resetPwBody")}
        </p>
        <div className="mt-4 grid gap-3">
          <div>
            <label htmlFor="reset-pw-new" className={labelCls}>{t("ddadmin.resetPwNew")}</label>
            <PasswordField id="reset-pw-new" autoComplete="new-password" value={pw} onChange={(v) => { setPw(v); setLocalError(""); }} className={inputCls} />
          </div>
          <PasswordChecklist password={pw} minLength={12} />
          <div>
            <label htmlFor="reset-pw-confirm" className={labelCls}>{t("ddadmin.resetPwConfirm")}</label>
            <PasswordField id="reset-pw-confirm" autoComplete="new-password" value={confirm} onChange={(v) => { setConfirm(v); setLocalError(""); }} className={inputCls} />
          </div>
        </div>
        {tooShort && <p className="mt-3 text-sm font-semibold text-[var(--amber)]" role="status">{t("ddadmin.resetPwShort")}</p>}
        {mismatch && <p className="mt-3 text-sm font-semibold text-[var(--amber)]" role="status">{t("ddadmin.resetPwMismatch")}</p>}
        {(localError || error) && (
          <p className="mt-3 rounded-xl bg-[var(--amber-soft)] px-3 py-2 text-sm font-semibold text-[var(--amber)]" role="alert">{localError || error}</p>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!canSave}
            onClick={submit}
            className="min-h-[45px] rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          >
            {pending ? t("ddadmin.resetPwSaving") : t("ddadmin.resetPwSubmit")}
          </button>
          <button type="button" onClick={onClose} className="min-h-[45px] rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">{t("ddadmin.resetPwCancel")}</button>
        </div>
      </div>
    </div>
  );
}

export function SuperAdmin({ shell }: { shell: Shell }) {
  const superAdminId = shell.user!.id;
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(0);
  const data = useQuery({ queryKey: ["superAdminAccounts", superAdminId], queryFn: () => api.superAdminAccounts({ superAdminId }) });
  const setStatus = useMutation({
    mutationFn: async (args: { targetUserId: number; status: "active" | "suspended" }) => await api.superAdminSetAdminStatus({ superAdminId, targetUserId: args.targetUserId, status: args.status }),
    onSuccess: (_d, vars) => {
      setNotice(vars.status === "active"
        ? "Cuenta de administración activada: su acceso a KYVA ADMIN quedó restaurado de inmediato y el cambio quedó en el historial."
        : "Cuenta de administración desactivada: perdió el acceso a KYVA ADMIN de inmediato y el cambio quedó en el historial.");
      qc.invalidateQueries({ queryKey: ["superAdminAccounts", superAdminId] });
      qc.invalidateQueries({ queryKey: ["superAdminStats", superAdminId] });
      qc.invalidateQueries({ queryKey: ["superAdminAuditLog", superAdminId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar la cuenta."),
  });
  const del = useMutation({
    mutationFn: async (targetUserId: number) => await api.superAdminDeleteAdmin({ superAdminId, targetUserId }),
    onSuccess: () => {
      setConfirmDeleteId(0);
      setNotice("Cuenta de administración eliminada de forma permanente. La eliminación quedó registrada en el historial.");
      qc.invalidateQueries({ queryKey: ["superAdminAccounts", superAdminId] });
      qc.invalidateQueries({ queryKey: ["superAdminStats", superAdminId] });
      qc.invalidateQueries({ queryKey: ["superAdminAuditLog", superAdminId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo eliminar la cuenta."),
  });
  // CEO-only password reset: the button only renders on other admins'
  // rows when the signed-in super admin IS the CEO (see below), and
  // the server refuses any other caller — including dia.admin.
  const [resetTarget, setResetTarget] = useState<{ id: number; name: string; username: string } | null>(null);
  const resetPw = useMutation({
    mutationFn: async (args: { targetUserId: number; newPassword: string }) =>
      await api.superAdminResetAdminPassword({ superAdminId, targetUserId: args.targetUserId, newPassword: args.newPassword }),
    onSuccess: () => {
      setResetTarget(null);
      setNotice(t("ddadmin.resetPwDone"));
      qc.invalidateQueries({ queryKey: ["superAdminAccounts", superAdminId] });
      qc.invalidateQueries({ queryKey: ["superAdminAuditLog", superAdminId] });
    },
  });

  if (data.isPending) return <div className="mx-auto max-w-6xl px-4 py-10 text-sm text-[var(--dim)]">Cargando /ddadmin…</div>;
  if (data.error || !data.data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <EmptyState title="Acceso restringido al súper admin" body="/ddadmin es solo para el súper admin de KYVA: las cuentas de administración normales no pueden entrar aquí. Todo lo demás de KYVA ADMIN sigue disponible en /admin." />
      </div>
    );
  }
  // Role label: the CEO is "CEO", DÍA is "Súper Admin" — never the
  // shared "Súper Admin · CEO" for both. The CEO account is dilan.ceo;
  // any other super admin (today: dia.admin) is "Súper Admin".
  const me = data.data.accounts.find((a) => a.id === superAdminId);
  const isCeo = me?.username === "dilan.ceo";
  const roleLabel = isCeo ? "CEO" : "Súper Admin";
  const actionLabel = (a: string) => (a === "activated" ? "Activación" : a === "deactivated" ? "Desactivación" : a === "password_reset" ? t("ddadmin.resetPwHistory") : "Eliminación");
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--navy)] text-white">
          <Crown size={22} aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-3xl font-extrabold text-[var(--text)]">{roleLabel}</h1>
          <p className="text-sm text-[var(--dim)]">Tienes todo KYVA ADMIN y el control exclusivo de las cuentas de administración.</p>
        </div>
        <button type="button" onClick={() => shell.go({ name: "admin" })} className="ml-auto rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)] transition active:scale-95">
          Ir a KYVA ADMIN
        </button>
      </div>
      {notice && <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--text)]" role="status">{notice}</p>}
      <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-xs font-medium leading-relaxed text-[var(--dim)]">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
        <span>Solo el súper admin puede activar, desactivar o eliminar cuentas de admin: ningún admin normal puede tocar una cuenta de administración desde /admin. Tu propia cuenta de súper admin no se puede desactivar ni eliminar desde ningún panel.</span>
      </p>

      <SiteEditor shell={shell} />

      <SuperAdminStats superAdminId={superAdminId} />

      <SuperAdminAuditLog superAdminId={superAdminId} />

      <AdminAppeals adminId={superAdminId} />

      <section aria-labelledby="dd-accounts-h" className="mt-10">
        <h2 id="dd-accounts-h" className="text-xl font-extrabold text-[var(--text)]">Cuentas de administración</h2>
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {data.data.accounts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
              <Avatar name={a.name} size={38} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--text)]">
                  {a.name}
                  {a.isSuperAdmin && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--navy)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                      <Crown size={10} aria-hidden="true" /> {a.username === "dilan.ceo" ? "CEO" : "Súper Admin"}
                    </span>
                  )}
                </span>
                <span className="block truncate text-xs text-[var(--faint)]">
                  {a.username ? `Usuario ${a.username} · ` : ""}{a.email} · desde {fmtDate(a.createdAt)}
                  {a.activationPending ? " · Sin activar (esperando su código de un solo uso)" : ""}
                </span>
              </span>
              <Chip tone={a.status === "active" ? "green" : "red"}>{a.status === "active" ? "Activa" : "Desactivada"}</Chip>
              {!a.isSuperAdmin && (
                <>
                  {a.status === "active" ? (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ targetUserId: a.id, status: "suspended" })}
                      className="rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-xs font-bold text-[var(--text)] transition active:scale-95 disabled:opacity-60"
                    >
                      Desactivar
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ targetUserId: a.id, status: "active" })}
                      className="rounded-lg bg-[var(--green)] px-3.5 py-2 text-xs font-bold text-white shadow-[0_8px_18px_rgba(20,164,110,0.35)] transition active:scale-95 disabled:opacity-60"
                    >
                      Activar cuenta
                    </button>
                  )}
                  {confirmDeleteId === a.id ? (
                    <span className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={del.isPending}
                        onClick={() => del.mutate(a.id)}
                        className="rounded-lg bg-[var(--red)] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-60"
                      >
                        Sí, eliminar para siempre
                      </button>
                      <button type="button" onClick={() => setConfirmDeleteId(0)} className="rounded-lg bg-[var(--surface-2)] px-3 py-2 text-xs font-bold text-[var(--text)]">
                        Cancelar
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(a.id)}
                      className="rounded-lg bg-[var(--red-soft)] px-3.5 py-2 text-xs font-bold text-[var(--red)] transition active:scale-95"
                    >
                      Eliminar
                    </button>
                  )}
                </>
              )}
              {a.isSuperAdmin && <span className="text-xs font-bold text-[var(--faint)]">Protegida: no se puede desactivar ni eliminar</span>}
              {/* Only the CEO sees this, and never on his own row: the
                  server refuses every other caller (including dia.admin)
                  and refuses a self-reset. */}
              {isCeo && a.id !== superAdminId && (
                <button
                  type="button"
                  onClick={() => setResetTarget({ id: a.id, name: a.name, username: a.username })}
                  className="rounded-lg bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-bold text-[var(--accent-strong)] transition active:scale-95"
                >
                  {t("ddadmin.resetPw")}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="dd-history-h" className="mt-9">
        <h2 id="dd-history-h" className="text-xl font-extrabold text-[var(--text)]">Historial de cambios en cuentas admin</h2>
        {data.data.events.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">Todavía no hay activaciones, desactivaciones ni eliminaciones registradas.</p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            {data.data.events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <Chip tone={e.action === "activated" ? "green" : e.action === "deleted" ? "red" : e.action === "password_reset" ? "blue" : "amber"}>{actionLabel(e.action)}</Chip>
                <span className="min-w-0 flex-1 text-[var(--dim)]">
                  <span className="font-bold text-[var(--text)]">{e.targetName}</span>
                  {e.targetUsername ? ` (${e.targetUsername})` : ""} · {e.targetEmail} — por {e.actorName}
                </span>
                <span className="text-xs font-semibold text-[var(--faint)]">{fmtDateTime(e.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {resetTarget && (
        <ResetAdminPasswordModal
          target={resetTarget}
          pending={resetPw.isPending}
          error={resetPw.error instanceof Error ? resetPw.error.message : ""}
          onClose={() => { resetPw.reset(); setResetTarget(null); }}
          onSave={(newPassword) => resetPw.mutate({ targetUserId: resetTarget.id, newPassword })}
        />
      )}
    </div>
  );
}
