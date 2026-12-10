// KYVA shared UI kit: brand mark, monogram avatars, badges, formatting.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
BookOpen, Briefcase, Calculator, Camera, Compass, Flower2, Hammer, HeartPulse,
Home, MapPin, Megaphone, PartyPopper, PenTool, Scale, Sparkles, Truck, Code2, Star,
BadgeCheck, ShieldCheck, MailCheck, PhoneCall, FileCheck2, Check, CircleDashed,
Crown, TriangleAlert, Building2, ChevronLeft, ChevronRight, Eye, EyeOff, Share2,
HardHat, PawPrint, Dumbbell, Music, Languages, PenLine, UtensilsCrossed,
HeartHandshake, Car, Leaf, Shield, Shirt, Palette, Users, Sprout, Gamepad2,
FileText, Paperclip, Play, Trash2, X, Download, Copy,
} from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { categoryImage, kubi } from "./catimg";
import { cmsImage } from "./cms";
import { locale, t, tx } from "./i18n";

export const FIELDS = actionFields<typeof Actions>();

export type Profile = ApiResponse<typeof api, "bootstrap">["featured"][number];
export type ServiceRequest = ApiResponse<typeof api, "bootstrap">["latestRequests"][number];
export type Category = ApiResponse<typeof api, "bootstrap">["categories"][number];
export type SessionUser = ApiResponse<typeof api, "login">["user"];
export type Subscription = ApiResponse<typeof api, "getSession">["subscriptions"][number];

// Every KYVA price is in Mexican pesos, and the amount ALWAYS carries
// its currency mark — "MX$" in the compact form, "MXN" in the full
// form — in both interface languages, so a price can never be misread
// as US dollars when the language switches.
export const money = (n: number) => `$${n.toLocaleString(locale())} MXN`;

export const moneyShort = (n: number) => `MX$${n.toLocaleString(locale())}`;

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });

export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString(locale(), { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Copies text to the clipboard; returns true on success. Falls back to a hidden textarea for browsers without the async clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/** Small copy button with "Copied" feedback for 2 seconds. `tone="onDark"` is for use on dark surfaces (navy code box, OXXO slip header). */
export function CopyButton({ text, label, className = "", tone = "default" }: { text: string; label: string; className?: string; tone?: "default" | "onDark" }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        }
      }}
      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition active:scale-95 ${
        tone === "onDark"
          ? "border-white/30 bg-white/10 text-white hover:border-white/60"
          : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]"
      } ${className}`}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {copied ? t("common.copied") : label}
    </button>
  );
}

/**
 * The plan flow stepper (1 Elige tu plan → 2 Método de pago →
 * 3 Confirmación). Shown on Plans (step 1), Checkout (step 2) and
 * the confirmation screen (step 3) so the user always knows where
 * they are and what comes next.
 */
export function PlanFlowStepper({ step }: { step: 1 | 2 | 3 }) {
  const steps = [t("planflow.step1"), t("planflow.step2"), t("planflow.step3")];
  return (
    <ol className="flex flex-wrap items-center gap-2" aria-label={`${t("planflow.step1")} · ${t("planflow.step2")} · ${t("planflow.step3")}`}>
      {steps.map((label, i) => {
        const n = i + 1;
        const done = n < step;
        const current = n === step;
        return (
          <li key={label} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="h-px w-4 bg-[var(--border)] sm:w-8" />}
            <span
              aria-current={current ? "step" : undefined}
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-extrabold ${
                current
                  ? "bg-[var(--navy)] text-white"
                  : done
                    ? "bg-[var(--green-soft)] text-[#14704f]"
                    : "bg-[var(--surface-2)] text-[var(--faint)]"
              }`}
            >
              <span className="grid h-5 w-5 place-items-center rounded-full bg-white/20 text-[11px]">{done ? <Check size={12} aria-hidden="true" /> : n}</span>
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Human-readable file size: "820 KB" / "2.4 MB" (decimal units, es-MX locale). */
export const fmtSize = (bytes: number) =>
  bytes >= 1_000_000
    ? `${(bytes / 1_000_000).toLocaleString(locale(), { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(bytes / 1_000))} KB`;

// Los cambios de contenido dentro de una ruta (paso de asistente, pantalla de
// éxito) deben devolver al lector arriba: el botón de enviar vive abajo, así
// que sin esto el lector queda mirando el pie tras cada avance. Los cambios
// de ruta ya lo hacen con la escalera de scroll del shell; esta es la misma
// regla para los cambios dentro de una ruta. `top` se lee por ref porque la
// identidad del objeto shell cambia con cada refetch de sesión y jamás debe
// disparar el efecto.
export function useTopOnSwap(top: () => void, deps: unknown[]) {
  const topRef = useRef(top);
  topRef.current = top;
  useEffect(() => { topRef.current(); }, deps);
}

/**
 * Official KYVA AGENCY wordmark, following the brand owner's logo: just
 * "KYVΛ" in bold with the peak-A (Λ) as the final letter and "AGENCY"
 * letter-spaced between two hairlines underneath — no symbol mark, a
 * minimalist and professional signature for the header.
 */
export function Logo({ light = false, compact = false, horizontal = false }: { light?: boolean; compact?: boolean; horizontal?: boolean }) {
  // Theme-aware ink: navy on light mode, pure white on dark mode (the
  // --logo-main / --logo-sub tokens flip with <html data-theme>). The
  // `light` prop still forces the white cut for navy surfaces (footer).
  const main = light ? "#ffffff" : "var(--logo-main)";
  const sub = light ? "rgba(255,255,255,0.6)" : "var(--logo-sub)";
  if (horizontal) {
    // One-line cut for the site header: wordmark + hairline + AGENCY on
    // a single baseline, so the header stays one slim line at every
    // desktop width instead of stacking into two rows.
    return (
      <span className="inline-flex items-center gap-2.5 leading-none" aria-label="KYVA AGENCY">
        <span className="logo-mark text-[20px] font-extrabold tracking-[0.09em]" style={{ color: main }} aria-hidden="true">
          KYV<span className="inline-block -translate-y-[1px]">Λ</span>
        </span>
        <span className="h-4 w-px shrink-0" style={{ background: sub }} aria-hidden="true" />
        <span className="logo-sub text-[9.5px] font-bold tracking-[0.44em]" style={{ color: sub }} aria-hidden="true">
          AGENCY
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-col leading-none" aria-label="KYVA AGENCY">
      <span className="text-[21px] font-extrabold tracking-[0.09em]" style={{ color: main }} aria-hidden="true">
        KYV<span className="inline-block -translate-y-[1px]">Λ</span>
      </span>
      {!compact && (
        <span className="mt-[5px] flex items-center gap-1.5" aria-hidden="true">
          <span className="h-px flex-1" style={{ background: sub }} />
          <span className="text-[8.5px] font-bold tracking-[0.44em]" style={{ color: sub }}>
            AGENCY
          </span>
          <span className="h-px flex-1" style={{ background: sub }} />
        </span>
      )}
    </span>
  );
}

/** KUBI, the official KYVA mascot (brand owner's artwork). The super
 * admin can replace the mascot image live from /ddadmin. */
export function Kubi({ size = 96, className = "" }: { size?: number; className?: string }) {
  return (
    <img
      src={cmsImage("img.kubi", kubi)}
      alt={t("hero.kubiAlt")}
      width={size}
      height={size}
      className={`rounded-full object-cover ${className}`}
      loading="lazy"
    />
  );
}

/**
 * Password composition policy — the exact mirror of the server rule in
 * `assertPasswordStrength`: minimum length plus one lowercase, one
 * uppercase, one number and one symbol. The checklist paints each
 * requirement green the moment it is met, and forms only submit when
 * `passwordMeetsPolicy` returns true (the server re-checks anyway).
 */
export function passwordChecks(pw: string, minLength: number): Array<{ key: string; label: string; ok: boolean }> {
  return [
    { key: "len", label: t(minLength >= 12 ? "pw.len12" : "pw.len8"), ok: pw.length >= minLength },
    { key: "lower", label: t("pw.lower"), ok: /[a-záéíóúñü]/.test(pw) },
    { key: "upper", label: t("pw.upper"), ok: /[A-ZÁÉÍÓÚÑÜ]/.test(pw) },
    { key: "number", label: t("pw.number"), ok: /[0-9]/.test(pw) },
    { key: "symbol", label: t("pw.symbol"), ok: /[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/.test(pw) },
  ];
}

export function passwordMeetsPolicy(pw: string, minLength: number): boolean {
  return passwordChecks(pw, minLength).every((c) => c.ok);
}

export function PasswordChecklist({ password, minLength }: { password: string; minLength: number }) {
  const checks = passwordChecks(password, minLength);
  return (
    <div className="rounded-xl bg-[var(--surface-2)] px-3.5 py-3" aria-live="polite">
      <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("pw.title")}</p>
      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
        {checks.map((c) => (
          <li
            key={c.key}
            className={`flex items-center gap-2 text-xs font-bold transition-colors duration-300 ${c.ok ? "text-[var(--green)]" : "text-[var(--dim)]"}`}
          >
            {c.ok
              ? <Check size={14} className="shrink-0" aria-hidden="true" />
              : <CircleDashed size={14} className="shrink-0 opacity-60" aria-hidden="true" />}
            {c.label}
            <span className="sr-only">{c.ok ? "✓" : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Password input with the eye toggle: the user can reveal what they
 * typed to verify it is right before submitting. Used by every
 * password field in the app (sign-in, register, password change,
 * admin activation, secret keys).
 */
export function PasswordField({
  id,
  value,
  onChange,
  autoComplete,
  className = "",
  placeholder,
  fieldProps,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: string;
  className?: string;
  placeholder?: string;
  fieldProps?: Record<string, unknown>;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        {...fieldProps}
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${className} pr-11`}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? t("auth.hidePw") : t("auth.showPw")}
        aria-pressed={show}
        className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-[var(--faint)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] active:scale-90"
      >
        {show ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
      </button>
    </div>
  );
}

// Fallback avatar hues (contacts without a photo). The old terracotta
// brown is gone: that slot is now the vivid chat blue, theme-aware
// (var(--chat-blue) = #007AFF light / #0A84FF dark), so no chat avatar
// ever shows brown again.
const AVATAR_HUES = ["#2878b9", "#163b5c", "#20a47a", "#7a4b9e", "var(--chat-blue)", "#28786e", "#9e2f4f", "#4a5db0"];

export function Avatar({ name, size = 44, src = "" }: { name: string; size?: number; src?: string }) {
  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden="true"
        className="shrink-0 select-none rounded-full object-cover"
        style={{ width: size, height: size }}
        loading="lazy"
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  const hue = AVATAR_HUES[(name.charCodeAt(0) + name.length) % AVATAR_HUES.length]!;
  return (
    <span
      className="grid shrink-0 select-none place-items-center rounded-full font-bold text-white"
      style={{ width: size, height: size, background: hue, fontSize: Math.round(size * 0.36) }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} ${t("common.starsOf")}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          size={size}
          className={i <= Math.round(value) ? "fill-[#e8a33d] text-[#e8a33d]" : "text-[var(--faint)]"}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

export function Chip({ children, tone = "neutral", onClick, label }: { children: ReactNode; tone?: "neutral" | "blue" | "green" | "amber" | "red"; onClick?: () => void; label?: string }) {
  const tones: Record<string, string> = {
    neutral: "bg-[var(--surface-2)] text-[var(--dim)]",
    blue: "bg-[var(--accent-soft)] text-[var(--accent-strong)]",
    green: "bg-[var(--green-soft)] text-[#14704f]",
    amber: "bg-[var(--amber-soft)] text-[var(--amber)]",
    red: "bg-[var(--red-soft)] text-[var(--red)]",
  };
  // With onClick the chip is a button (explore filter); without it
  // it stays the plain status span every other screen uses.
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={label} className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition hover:ring-2 hover:ring-[var(--accent)]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] active:scale-95 ${tones[tone]}`}>
        {children}
      </button>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  );
}

/**
 * Triple-verification level badge: KYVA PRO (gold), Triple verificación
 * (cédula + skill test), Habilidad verificada (skill test) and Cédula
 * comprobada (cédula profesional verified, no skill test yet). The
 * level is computed server-side from real rows only.
 */
export function LevelBadge({ profile, size = "md" }: { profile: Profile; size?: "sm" | "md" }) {
  const level = profile.skillLevel;
  if (!level) return null;
  const pad = size === "sm" ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-[11px]";
  if (level === "cedula") {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-2)] font-bold text-[var(--dim)] ${pad}`}>
        <FileCheck2 size={size === "sm" ? 11 : 13} aria-hidden="true" /> {t("level.cedula")}
      </span>
    );
  }
  if (level === "pro") {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full bg-[#e8a33d] font-extrabold tracking-wide text-[#3a2703] ${pad}`}>
        <Crown size={size === "sm" ? 11 : 13} aria-hidden="true" /> {t("level.pro")}
      </span>
    );
  }
  if (level === "experto") {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full bg-[var(--navy)] font-bold text-white ${pad}`}>
        <ShieldCheck size={size === "sm" ? 11 : 13} aria-hidden="true" /> {t("level.experto")}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] font-bold text-[var(--accent-strong)] ${pad}`}>
      <BadgeCheck size={size === "sm" ? 11 : 13} aria-hidden="true" /> {t("level.habilidad")}
    </span>
  );
}

export function VerifiedBadges({ profile, size = 14 }: { profile: Profile; size?: number }) {
  const items: Array<{ ok: boolean; label: string; Icon: typeof ShieldCheck }> = [
    { ok: profile.identityVerified, label: t("badge.identity"), Icon: ShieldCheck },
    { ok: profile.credentialsReviewed, label: t("badge.credentials"), Icon: FileCheck2 },
    { ok: profile.emailVerified, label: t("badge.email"), Icon: MailCheck },
    { ok: profile.phoneVerified, label: t("badge.phone"), Icon: PhoneCall },
  ];
  const shown = items.filter((i) => i.ok);
  if (shown.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {shown.map(({ label, Icon }) => (
        <span
          key={label}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-2 py-0.5 text-[11px] font-bold text-[#14704f]"
        >
          <Icon size={size - 2} aria-hidden="true" /> {label}
        </span>
      ))}
    </span>
  );
}

export function CategoryIcon({ icon, size = 22 }: { icon: string; size?: number }) {
  const map: Record<string, typeof Briefcase> = {
    scale: Scale,
    heart: HeartPulse,
    pen: PenTool,
    code: Code2,
    home: Home,
    wrench: Hammer,
    calculator: Calculator,
    megaphone: Megaphone,
    camera: Camera,
    book: BookOpen,
    party: PartyPopper,
    sparkles: Sparkles,
    truck: Truck,
    compass: Compass,
    flower: Flower2,
    briefcase: Briefcase,
    hardhat: HardHat,
    building: Building2,
    paw: PawPrint,
    dumbbell: Dumbbell,
    music: Music,
    languages: Languages,
    penline: PenLine,
    utensils: UtensilsCrossed,
    heartshake: HeartHandshake,
    car: Car,
    leaf: Leaf,
    shield: Shield,
    shirt: Shirt,
    palette: Palette,
    users: Users,
    sprout: Sprout,
    gamepad: Gamepad2,
  };
  const Icon = map[icon] ?? Briefcase;
  return <Icon size={size} aria-hidden="true" />;
}

/** Countries KYVA profiles and requests can be published from —
 * the platform is international: anyone, anywhere in the world can
 * offer or ask for asesorías, and Explore filters by country. */
export const COUNTRIES = [
  "México", "Estados Unidos", "Canadá", "Guatemala", "Belice", "Honduras", "El Salvador",
  "Nicaragua", "Costa Rica", "Panamá", "Colombia", "Ecuador", "Perú", "Venezuela",
  "Chile", "Argentina", "Uruguay", "Paraguay", "Bolivia", "Brasil", "Cuba",
  "República Dominicana", "Puerto Rico", "España", "Portugal", "Francia", "Italia",
  "Alemania", "Reino Unido", "Irlanda", "Países Bajos", "Suiza", "Otro país",
];

/** "Ciudad · País" for cards: the country is appended only when it
 * adds information (a non-México country), so Mexican listings stay
 * exactly as they always read. */
export function placeLabel(location: string, country: string): string {
  const loc = location || "";
  if (!country || country === "México") return loc;
  return loc ? `${loc} · ${country}` : country;
}

export function modalityLabel(v: string): string {
  return tx(`modality.${v}`);
}

export function urgencyLabel(v: string): string {
  return tx(`urgency.${v}`);
}

type StatusTone = "neutral" | "blue" | "green" | "amber" | "red";

const CONTRACT_TONES: Record<string, StatusTone> = {
  pending_payment: "amber",
  paid: "blue",
  in_progress: "blue",
  delivered: "blue",
  completed: "green",
  cancelled: "neutral",
  refund_requested: "amber",
  refunded: "neutral",
  disputed: "red",
};

export function contractStatus(v: string): { label: string; tone: StatusTone } {
  return { label: tx(`cstatus.${v}`), tone: CONTRACT_TONES[v] ?? "neutral" };
}

const PROPOSAL_TONES: Record<string, StatusTone> = {
  sent: "blue",
  accepted: "green",
  rejected: "neutral",
  changes_requested: "amber",
};

export function proposalStatus(v: string): { label: string; tone: StatusTone } {
  return { label: tx(`pstatus.${v}`), tone: PROPOSAL_TONES[v] ?? "blue" };
}

/** KYVA LIVE availability chip data for a profile's availability state. */
export function availabilityInfo(status: string): { label: string; dot: string; pulse: boolean } {
  switch (status) {
    case "disponible":
      return { label: tx("live.disponible"), dot: "#20a47a", pulse: true };
    case "ocupado":
      return { label: tx("live.ocupado"), dot: "#e8a33d", pulse: false };
    case "pronto":
      return { label: tx("live.pronto"), dot: "#4384ff", pulse: false };
    default:
      return { label: tx("live.no_disponible"), dot: "#8b949e", pulse: false };
  }
}

export function EmptyState({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] px-6 py-10 text-center">
      <p className="text-base font-bold text-[var(--text)]">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-[var(--dim)]">{body}</p>
      {children && <div className="mt-4 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

/**
 * File picker for request attachments (image / video / PDF, max `max`
 * files, 5 by default). The parent owns the File list: `onAdd`
 * receives the newly chosen files (the parent uploads them or keeps
 * them pending until the request exists), `onRemove` removes one by
 * index. Image previews are object URLs revoked when the list changes.
 */
export function AttachmentPicker({
  files, onAdd, onRemove, max = 5, disabled = false, error = "", count,
}: {
  files: File[];
  onAdd: (files: File[]) => void;
  onRemove: (index: number) => void;
  max?: number;
  disabled?: boolean;
  error?: string;
  // Files already stored on the server (EditRequestForm uploads
  // immediately): shown in the counter instead of `files.length`.
  count?: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = count ?? files.length;
  const remaining = max - shown;
  const previews = useMemo(
    () => files.map((f) => (f.type.startsWith("image/") ? URL.createObjectURL(f) : "")),
    [files],
  );
  useEffect(() => () => {
    previews.forEach((u) => u && URL.revokeObjectURL(u));
  }, [previews]);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || remaining <= 0}
          onClick={() => inputRef.current?.click()}
          className="inline-flex min-h-[45px] items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-bold text-[var(--text)] transition hover:border-[var(--accent)] disabled:opacity-50"
        >
          <Paperclip size={16} aria-hidden="true" />
          {t("req.attachAdd")} ({shown}/{max})
        </button>
        <span className="text-xs text-[var(--dim)]">{t("req.attachHint")}</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/*,application/pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onAdd(Array.from(e.target.files));
          e.target.value = "";
        }}
      />
      {files.length > 0 ? (
        <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
              {previews[i] ? (
                <img src={previews[i]} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
              ) : (
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--surface)] text-[var(--dim)]">
                  {f.type.startsWith("video/") ? <Play size={16} aria-hidden="true" /> : <FileText size={16} aria-hidden="true" />}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold text-[var(--text)]">{f.name}</span>
                <span className="block text-[11px] text-[var(--dim)]">{fmtSize(f.size)}</span>
              </span>
              <button
                type="button"
                onClick={() => onRemove(i)}
                aria-label={`${t("common.remove")} ${f.name}`}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-xs font-semibold text-[var(--red)]">{error}</p> : null}
    </div>
  );
}

export type RequestAttachment = ApiResponse<typeof api, "getRequest">["attachments"][number];

/**
 * Read-only gallery of a request's context files (image / video /
 * PDF). Images open full-size in a new tab, videos play inline, PDFs
 * download. With `canDelete` the owner can also remove a file.
 */
export function AttachmentGallery({
  attachments, onDelete, canDelete = false,
}: {
  attachments: RequestAttachment[];
  onDelete?: (id: number) => void;
  canDelete?: boolean;
}) {
  if (attachments.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-sm font-extrabold text-[var(--text)]">{t("req.attachments")} ({attachments.length})</p>
      <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
        {attachments.map((a) => (
          <div key={a.id} className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]">
            {a.kind === "image" ? (
              <a href={a.url} target="_blank" rel="noreferrer" aria-label={`${t("req.attachOpen")}: ${a.fileName}`}>
                <img src={a.url} alt={a.fileName} className="max-h-56 w-full object-cover" loading="lazy" />
              </a>
            ) : a.kind === "video" ? (
              <video src={a.url} controls preload="metadata" className="max-h-56 w-full bg-black" />
            ) : (
              <a href={a.url} target="_blank" rel="noreferrer" download={a.fileName} className="flex items-center gap-3 px-4 py-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--red-soft)] text-[var(--red)]"><FileText size={18} aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-[var(--text)]">{a.fileName}</span>
                  <span className="block text-xs text-[var(--dim)]">PDF · {fmtSize(a.sizeBytes)}</span>
                </span>
                <Download size={16} className="shrink-0 text-[var(--dim)]" aria-hidden="true" />
              </a>
            )}
            {a.kind !== "pdf" || canDelete ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2">
                {a.kind === "pdf" ? (
                  <span className="min-w-0 truncate text-xs font-semibold text-[var(--dim)]">{fmtSize(a.sizeBytes)}</span>
                ) : (
                  <>
                    <span className="min-w-0 truncate text-xs font-semibold text-[var(--dim)]">{a.fileName} · {fmtSize(a.sizeBytes)}</span>
                    <a href={a.url} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-bold text-[var(--accent)]">{t("req.attachOpen")}</a>
                  </>
                )}
                {canDelete && onDelete ? (
                  <button type="button" onClick={() => onDelete(a.id)} className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-[var(--red)]">
                    <Trash2 size={13} aria-hidden="true" /> {t("common.remove")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

export function RatingSummary({ profile }: { profile: Profile }) {
  if (profile.rating === null) {
    return <span className="text-xs font-semibold text-[var(--faint)]">{t("common.noReviewsYet")}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <Stars value={profile.rating} />
      <span className="text-sm font-bold text-[var(--text)]">{profile.rating.toFixed(1)}</span>
      <span className="text-xs text-[var(--faint)]">({profile.reviewCount} {t("common.reviews")})</span>
    </span>
  );
}

export function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Safety net: content must never stay hidden if the observer is slow
    // or unsupported — reveal everything shortly after mount regardless.
    const fallback = window.setTimeout(() => el.classList.add("is-in"), 1400);
    if (!("IntersectionObserver" in window)) return () => window.clearTimeout(fallback);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.05, rootMargin: "0px 0px 320px 0px" },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(fallback);
      io.disconnect();
    };
  }, []);
  return (
    <div
      ref={ref}
      className={`reveal ${className}`}
      style={{ "--reveal-delay": `${delay}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}

/**
 * Horizontal rail that works with every pointer, not just touch:
 * native swipe on mobile, click-and-drag with the mouse on desktop,
 * vertical mouse wheel translated into horizontal travel, and — with
 * `arrows` — edge buttons that glide the rail on wide screens. A real
 * drag never fires the click of the card it started on.
 */
export function DragRail({
  children,
  className = "",
  label,
  arrows = false,
  controls = false,
  progress = false,
  group = false,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
  arrows?: boolean;
  /** Render a header row — the rail's label plus always-visible
   *  prev / next buttons — so the rail reads as a slider at every
   *  width, touch included (the floating edge arrows are hover-only
   *  and never appear on phones). */
  controls?: boolean;
  /** Render a scroll progress track under the rail: the unmistakable
   *  signature of a slider. The thumb is driven straight to the DOM
   *  from the scroll handler, so scrolling never re-renders the rail. */
  progress?: boolean;
  group?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const drag = useRef({ down: false, startX: 0, startL: 0, moved: false, suppress: false });

  const paintProgress = () => {
    const el = ref.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!el || !track || !thumb) return;
    const sw = el.scrollWidth;
    const cw = el.clientWidth;
    if (sw <= cw + 1) {
      track.style.display = "none";
      return;
    }
    track.style.display = "";
    const trackW = track.clientWidth;
    const w = Math.max(30, (cw / sw) * trackW);
    const x = Math.min(trackW - w, (el.scrollLeft / sw) * trackW);
    thumb.style.width = `${w}px`;
    thumb.style.transform = `translateX(${x}px)`;
  };

  useEffect(() => {
    if (!progress) return;
    paintProgress();
    const t1 = window.setTimeout(paintProgress, 350);
    const t2 = window.setTimeout(paintProgress, 1200);
    window.addEventListener("resize", paintProgress);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", paintProgress);
    };
  });

  // Mouse wheel: vertical scrolling over the rail travels it sideways
  // while it still has room in that direction; at the ends the page
  // scroll takes over again, so the rail never traps the reader.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const next = el.scrollLeft + e.deltaY;
      if (next < 0 || next > max) return;
      e.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse" || e.button !== 0) return;
    drag.current = { down: true, startX: e.clientX, startL: el.scrollLeft, moved: false, suppress: false };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || !drag.current.down) return;
    const dx = e.clientX - drag.current.startX;
    if (Math.abs(dx) > 5 && !drag.current.moved) {
      drag.current.moved = true;
      el.classList.add("dragging");
      try { el.setPointerCapture(e.pointerId); } catch { /* noop */ }
    }
    if (drag.current.moved) el.scrollLeft = drag.current.startL - dx;
  };
  const endDrag = () => {
    const el = ref.current;
    if (drag.current.moved) {
      // Swallow the click this drag ends with — it was a pull, not a tap.
      drag.current.suppress = true;
      window.setTimeout(() => { drag.current.suppress = false; }, 80);
    }
    drag.current.down = false;
    drag.current.moved = false;
    el?.classList.remove("dragging");
  };
  const onClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!drag.current.suppress) return;
    e.preventDefault();
    e.stopPropagation();
    drag.current.suppress = false;
  };
  const glide = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.min(560, el.clientWidth * 0.85), behavior: "smooth" });
  };

  const rail = (
    <div
      ref={ref}
      role={group ? "group" : label ? "navigation" : undefined}
      aria-label={label}
      className={`drag-rail no-scrollbar flex overflow-x-auto ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerLeave={endDrag}
      onClickCapture={onClickCapture}
      onScroll={progress ? paintProgress : undefined}
    >
      {children}
    </div>
  );
  if (!arrows && !progress && !controls) return rail;
  return (
    <div className="rail-shell relative">
      {controls && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-[12px] font-extrabold uppercase tracking-[0.18em] text-[var(--faint)]">{label}</p>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => glide(-1)}
              aria-label={t("rail.prev")}
              className="grid h-9 w-9 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[0_6px_16px_rgba(16,24,32,0.1)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-90"
            >
              <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => glide(1)}
              aria-label={t("rail.next")}
              className="grid h-9 w-9 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-[0_6px_16px_rgba(16,24,32,0.1)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-90"
            >
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {rail}
      {arrows && (
        <>
          <button
            type="button"
            onClick={() => glide(-1)}
            aria-label={t("rail.prev")}
            className="rail-arrow glass-strong absolute left-2 top-1/2 z-10 hidden h-10 w-10 place-items-center rounded-full text-[var(--text)] shadow-[0_10px_24px_rgba(16,24,32,0.2)] lg:grid"
          >
            <ChevronLeft size={19} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => glide(1)}
            aria-label={t("rail.next")}
            className="rail-arrow glass-strong absolute right-2 top-1/2 z-10 hidden h-10 w-10 place-items-center rounded-full text-[var(--text)] shadow-[0_10px_24px_rgba(16,24,32,0.2)] lg:grid"
          >
            <ChevronRight size={19} aria-hidden="true" />
          </button>
        </>
      )}
      {progress && (
        <div ref={trackRef} className="rail-progress" aria-hidden="true">
          <span ref={thumbRef} className="rail-progress-thumb" />
        </div>
      )}
    </div>
  );
}

/** Animated number that counts up the first time it scrolls into view. */
export function CountUp({ value, className = "" }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    let started = false;
    const run = () => {
      if (started) return;
      started = true;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setDisplay(value);
        return;
      }
      const t0 = performance.now();
      const dur = 1100;
      const tick = () => {
        // Elapsed is read from performance.now() itself, never from the
        // rAF callback timestamp: in virtual-clock capture environments
        // (and on first-frame skew in real browsers) that timestamp can
        // lag far behind, which used to paint huge negative counters.
        const p = Math.min(1, Math.max(0, (performance.now() - t0) / dur));
        setDisplay(Math.round(value * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    // Safety net: a counter must never sit at 0 forever (full-page captures,
    // slow observers) — the displayed figure has to match the real value.
    const fallback = window.setTimeout(run, 1600);
    if (!("IntersectionObserver" in window)) {
      run();
      return () => window.clearTimeout(fallback);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          run();
          io.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(fallback);
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value]);
  return (
    <span ref={ref} className={className}>
      {display.toLocaleString("es-MX")}
    </span>
  );
}

/** Subtle scroll parallax: returns a ref + the current translateY in px. */
export function useParallax(speed = 0.12) {
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        setOffset(Math.round(-rect.top * speed));
      });
    };
    onScroll();
    // The window never scrolls in this shell: the page scrolls inside
    // the fixed SDK root ([data-generated-space-root]), and element
    // scroll events do not reliably bubble to the window on mobile —
    // so the listener goes on the container itself, with a
    // capture-phase window listener as a second net (same pattern as
    // the header scroll handler in App.tsx). Listening to the window
    // alone left the offset stuck at 0, so the cover never moved.
    const scroller = document.querySelector<HTMLElement>("[data-generated-space-root]");
    if (scroller) scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (scroller) scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [speed]);
  return { ref, offset };
}

/**
 * Pointer-tracking 3D tilt wrapper with a moving light glare.
 * No-ops on touch pointers and when reduced motion is preferred.
 */
export function Tilt({
  children,
  className = "",
  innerClassName = "",
  max = 5,
}: {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  max?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.transform = `rotateX(${((0.5 - py) * max).toFixed(2)}deg) rotateY(${((px - 0.5) * max).toFixed(2)}deg)`;
    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
  };
  const onLeave = () => {
    const el = ref.current;
    if (el) el.style.transform = "";
  };
  return (
    <div className={`tilt-wrap ${className}`}>
      <div
        ref={ref}
        className={`tilt relative transition-transform duration-300 ease-out ${innerClassName}`}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
      >
        {children}
        <span className="tilt-glare rounded-[inherit]" aria-hidden="true" />
      </div>
    </div>
  );
}

/**
 * KYVA trust passport: an animated verification ring + the exact checklist
 * of what KYVA has (and has not) checked about a professional. Only real
 * verification flags from the profile are counted — nothing is invented.
 */
export function TrustPassport({ profile }: { profile: Profile }) {
  const checks: Array<{ ok: boolean; label: string; detail: string; Icon: typeof ShieldCheck }> = [
    { ok: profile.identityVerified, label: t("badge.identity"), detail: t("passport.identityD"), Icon: ShieldCheck },
    { ok: profile.credentialsReviewed, label: t("badge.credentials"), detail: t("passport.credentialsD"), Icon: FileCheck2 },
    { ok: profile.emailVerified, label: t("badge.email"), detail: t("passport.emailD"), Icon: MailCheck },
    { ok: profile.phoneVerified, label: t("badge.phone"), detail: t("passport.phoneD"), Icon: PhoneCall },
    { ok: profile.reviewCount > 0, label: t("passport.reviews"), detail: t("passport.reviewsD"), Icon: Star },
  ];
  const done = checks.filter((c) => c.ok).length;
  const pct = Math.round((done / checks.length) * 100);
  const R = 34;
  const C = 2 * Math.PI * R;
  const [ring, setRing] = useState(0);
  useEffect(() => {
    const t = window.setTimeout(() => setRing(pct), 250);
    return () => window.clearTimeout(t);
  }, [pct]);
  return (
    <section className="glass-dark overflow-hidden rounded-[26px] p-5" aria-label={t("passport.aria")}>
      <div className="flex items-center gap-4">
        <span className="relative grid h-[84px] w-[84px] shrink-0 place-items-center" role="img" aria-label={`${t("passport.levelLabel")}: ${pct}%`}>
          <svg width="84" height="84" viewBox="0 0 84 84" aria-hidden="true">
            <circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="7" />
            <circle
              cx="42" cy="42" r={R} fill="none"
              stroke="#20a47a" strokeWidth="7" strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C - (C * ring) / 100}
              transform="rotate(-90 42 42)"
              style={{ transition: "stroke-dashoffset 1.2s cubic-bezier(0.22,1,0.36,1)" }}
            />
          </svg>
          <span className="absolute text-center leading-none">
            <span className="block text-lg font-extrabold">{pct}%</span>
            <span className="block text-[8px] font-bold uppercase tracking-wider text-white/60">{t("passport.verifiedPct")}</span>
          </span>
        </span>
        <div>
          <p className="flex items-center gap-1.5 text-[15px] font-extrabold">
            <ShieldCheck size={17} className="text-[#7fe3c3]" aria-hidden="true" /> {t("passport.title")}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-white/70">
            {t("passport.body")}
          </p>
        </div>
      </div>
      <ul className="mt-4 space-y-2">
        {checks.map(({ ok, label, detail, Icon }) => (
          <li
            key={label}
            className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${ok ? "bg-white/10" : "bg-white/[0.04] opacity-75"}`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${ok ? "bg-[#20a47a] text-white" : "bg-white/10 text-white/50"}`}>
              <Icon size={15} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block text-[13px] font-extrabold">{label}</span>
              <span className="block truncate text-[11px] text-white/60">{detail}</span>
            </span>
            {ok
              ? <Check size={16} className="shrink-0 text-[#7fe3c3]" aria-label={t("passport.checked")} />
              : <CircleDashed size={16} className="shrink-0 text-white/40" aria-label={t("passport.unchecked")} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Social sharing for KYVA publications — profiles, services and
 * requests. The share text describes the actual publication and links
 * to KYVA's live public address (the owner's deployed site), opening
 * each network's own share dialog; on devices with a native share
 * sheet that comes first. Nothing about the current in-app location
 * is read or shared.
 */
const KYVA_PUBLIC_URL = "https://kyvaagency-eight.vercel.app/";

export function ShareButtons({
  text,
  variant = "pill",
  dropUp = false,
}: {
  /** The publication's own description, e.g. "Asesoría legal — $450 MXN · Araceli Martínez en KYVA AGENCY". */
  text: string;
  variant?: "pill" | "icon";
  /** Open the network menu ABOVE the button — for surfaces clipped
   * from below, like the full-screen STORIES feed slides. */
  dropUp?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Which edge of the button the panel hangs from. Measured at open
  // time from the button's real position: a right-hung panel whose
  // button sits near the phone's left edge used to slide off-screen
  // and show cut labels ("hatsApp", "acebook") — now the panel
  // flips to the button's left edge whenever the right-hung one
  // would leave the viewport, and its width is capped by the
  // viewport itself, so it is ALWAYS fully visible.
  const [align, setAlign] = useState<"left" | "right">("right");
  const wrapRef = useRef<HTMLSpanElement>(null);
  const toggle = () => {
    if (!open && wrapRef.current) {
      const r = wrapRef.current.getBoundingClientRect();
      setAlign(r.right - 224 < 8 ? "left" : "right");
    }
    setOpen((v) => !v);
  };
  const url = KYVA_PUBLIC_URL;
  const full = `${text} ${url}`;
  const enc = encodeURIComponent;
  const networks: Array<{ name: string; initial: string; color: string; href: string }> = [
    { name: "WhatsApp", initial: "W", color: "#25d366", href: `https://wa.me/?text=${enc(full)}` },
    { name: "Facebook", initial: "f", color: "#1877f2", href: `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}&quote=${enc(text)}` },
    { name: "X", initial: "X", color: "#000000", href: `https://twitter.com/intent/tweet?text=${enc(text)}&url=${enc(url)}` },
    { name: "Telegram", initial: "T", color: "#229ed9", href: `https://t.me/share/url?url=${enc(url)}&text=${enc(text)}` },
    { name: "LinkedIn", initial: "in", color: "#0a66c2", href: `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}` },
  ];
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open ]);

  return (
    <span ref={wrapRef} className="relative inline-block">
      {variant === "icon" ? (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={t("share.cta")}
          className="glass-chip grid h-[45px] w-[45px] place-items-center rounded-full transition active:scale-90"
        >
          <Share2 size={17} aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--accent-soft)] hover:text-[var(--accent-strong)] active:scale-95"
        >
          <Share2 size={15} aria-hidden="true" /> {t("share.cta")}
        </button>
      )}
      {open && (
        <span
          style={{ transformOrigin: `${dropUp ? "bottom" : "top"} ${align}` }}
          className={`menu-in absolute z-40 block w-[min(14rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 text-left shadow-[0_24px_60px_rgba(9,13,19,0.3)] ${align === "left" ? "left-0" : "right-0"} ${dropUp ? "bottom-[calc(100%+8px)]" : "top-[calc(100%+8px)]"}`}
        >
          {canNativeShare && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigator.share({ title: "KYVA AGENCY", text, url }).catch(() => { /* user closed the sheet */ });
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--accent)] text-white">
                <Share2 size={15} aria-hidden="true" />
              </span>
              {t("share.native")}
            </button>
          )}
          {networks.map((n) => (
            <a
              key={n.name}
              href={n.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold text-[var(--text)] transition hover:bg-[var(--surface-2)]"
              aria-label={`${t("share.on")} ${n.name}`}
            >
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[13px] font-black text-white"
                style={{ background: n.color }}
                aria-hidden="true"
              >
                {n.initial}
              </span>
              {n.name}
            </a>
          ))}
        </span>
      )}
    </span>
  );
}

export function ProCard({
  profile,
  onOpen,
}: {
  profile: Profile;
  onOpen: (profileId: number) => void;
}) {
  const name = profile.businessName || profile.ownerName;
  const live = availabilityInfo(profile.availabilityStatus);
  // Visible fallback for the card cover: the photo zone must NEVER
  // render as an empty black rectangle — not while the (lazy) image
  // is still pending, and not if it fails (broken blob key, offline,
  // bad route). The full-zone monogram stands underneath on the brand
  // gradient from first paint; the photo paints over it once decoded.
  //
  // (2026-12-09, ronda 3: on iOS/WebKit the zone read as a solid
  // black rectangle with NO monogram — while Chrome at the same width
  // showed the photo fine. The bytes were proven good: valid bright
  // VP8 WebP, no alpha, no ICC, byte-identical to the local source,
  // and the live bundle already contained the ronda 2 code. The
  // black box was the <img> itself sitting opaque over the monogram
  // inside Tilt's preserve-3d compositing context — so the fix
  // removes every way an <img> can be an opaque box here:
  //  - NO opacity gate: visibility never depends on onLoad firing
  //    (an undecoded <img> is transparent by itself; the monogram
  //    underneath is the placeholder by construction).
  //  - onError unmounts the <img> instead of leaving it in layout.
  //  - the preserve-3d Tilt context is flattened on touch devices
  //    (theme.css), where pointer tilt is inert anyway.
  //  - the category covers are re-encoded without the XMP/C2PA
  //    metadata chunks, so the bytes carry nothing unusual for
  //    WebKit's decoder and the new content hashes bust any stale
  //    service-worker/HTTP cache of the old files.)
  const [imgFailed, setImgFailed] = useState(false);
  const imgSrc = profile.bannerUrl || categoryImage(profile.category);
  return (
    <Tilt className="h-full" innerClassName="h-full rounded-[26px]">
    <button
      type="button"
      onClick={() => onOpen(profile.id)}
      className="group lift flex h-full w-full flex-col overflow-hidden rounded-[26px] text-left"
      aria-label={`${t("common.viewProfileOf")} ${name}`}
    >
      <span
        className="relative block aspect-[16/10] shrink-0 overflow-hidden bg-[linear-gradient(135deg,#163b5c,#246bfd_55%,#5ea0ff)]"
        style={{ viewTransitionName: `kyva-pro-${profile.id}` } as CSSProperties}
      >
        {/* Full-zone monogram: always mounted underneath, so the zone
            is a branded tile from first paint — never a bare photo
            box — until the photo has decoded and paints over it. The
            <img> below has NO opacity gate: an image that has not
            decoded yet is transparent on its own, and gating on
            onLoad is what let a WebKit compositing fault strand an
            opaque box over this monogram. On error the <img> unmounts
            entirely, so a broken cover can never be a black box. */}
        <span className="absolute inset-0 grid place-items-center" aria-hidden="true">
          <Avatar name={name} size={72} />
        </span>
        {!imgFailed && (
          <img
            src={imgSrc}
            alt={`${t("common.workScene")} ${profile.category}`}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06]"
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
          />
        )}
        <span className="absolute inset-0 bg-gradient-to-t from-[#101820]/45 via-transparent to-transparent" aria-hidden="true" />
        <span className="glass-chip absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold">
          {profile.category}
        </span>
        <span className="glass-chip absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold">
          <span
            className={`h-1.5 w-1.5 rounded-full ${live.pulse ? "animate-pulse" : ""}`}
            style={{ background: live.dot }}
            aria-hidden="true"
          />
          {live.label}
        </span>
        <span className="glass-dark absolute bottom-3 left-3 inline-flex items-center gap-2 rounded-2xl py-1.5 pl-1.5 pr-3">
          <Avatar name={name} size={34} src={profile.avatarUrl} />
          <span className="leading-tight">
            <span className="flex items-center gap-1 text-[13px] font-extrabold text-white">
              <span className="max-w-[170px] truncate">{name}</span>
              {profile.credentialsReviewed && <BadgeCheck size={14} className="shrink-0 text-[#35d99a]" aria-label={t("badge.verified")} />}
              {profile.isCompany && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-white/20 px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide text-white">
                  <Building2 size={10} aria-hidden="true" /> {t("common.company")}
                </span>
              )}
              {profile.isVip && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#e8a33d] px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide text-[#3a2703]">
                  <Crown size={10} aria-hidden="true" /> VIP
                </span>
              )}
            </span>
            <span className="flex items-center gap-1 text-[11px] font-semibold text-white/75">
              <MapPin size={11} aria-hidden="true" /> {placeLabel(profile.location, profile.country)}
            </span>
          </span>
        </span>
        {profile.rating !== null && (
          <span className="glass-chip absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold">
            <Star size={12} className="fill-[#e8a33d] text-[#e8a33d]" aria-hidden="true" />
            {profile.rating.toFixed(1)}
            <span className="font-semibold text-[#5d6871]">({profile.reviewCount})</span>
          </span>
        )}
      </span>
      <span className="glass-strong flex flex-1 flex-col border-t-0 px-4 pb-4 pt-3">
        <span className="line-clamp-2 block min-h-[40px] text-[14px] font-bold leading-snug text-[var(--text)]">{profile.headline}</span>
        {/* Fixed-height badge row: present on every card (empty when the
            professional is verified) so all cards in a grid line up at
            exactly the same height. */}
        <span className="mt-2 flex h-6 items-center gap-1.5">
          {!profile.credentialsReviewed && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--amber)]">
              <TriangleAlert size={11} aria-hidden="true" /> {t("alert.nocedulaChip")}
            </span>
          )}
          <LevelBadge profile={profile} size="sm" />
          {profile.completedContracts > 0 && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--faint)]">
              {profile.completedContracts} {t("level.completed")}
            </span>
          )}
        </span>
        {/* Real directory counts from the database: completed contracts,
            published success stories, active projects. Never invented. */}
        <span className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-semibold text-[var(--dim)]">
          <span>{profile.completedContracts} {t("dir.completed")}</span>
          <span>{profile.successStoriesCount} {t("dir.stories")}</span>
          <span>{profile.activeProjectsCount} {profile.activeProjectsCount === 1 ? t("dir.activeProject") : t("dir.activeProjects")}</span>
        </span>
        <span className="mt-auto flex items-end justify-between pt-2.5">
          <span className="text-xs font-medium text-[var(--faint)]">
            {profile.yearsExperience} {t("common.yearsExp")} · {modalityLabel(profile.modality)}
          </span>
          <span className="text-right leading-none">
            <span className="block text-[10px] font-bold uppercase tracking-wide text-[var(--faint)]">{t("common.from")}</span>
            <span className="text-[17px] font-extrabold text-[var(--text)]">{moneyShort(profile.priceFrom)}</span>
          </span>
        </span>
      </span>
    </button>
    </Tilt>
  );
}

export function RequestCard({
  request,
  onOpen,
}: {
  request: ServiceRequest;
  onOpen: (requestId: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(request.id)}
      className="group lift glass block h-full w-full overflow-hidden rounded-[26px] text-left"
      aria-label={`${request.title}`}
    >
      <span className="flex h-full">
        <span
          className="relative hidden w-32 shrink-0 overflow-hidden sm:block"
          style={{ viewTransitionName: `kyva-req-${request.id}` } as CSSProperties}
        >
          <img
            src={categoryImage(request.category)}
            alt=""
            className="absolute inset-0 h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.07]"
            loading="lazy"
          />
        </span>
        <span className="flex min-w-0 flex-1 flex-col p-5">
          <span className="flex flex-wrap items-center gap-1.5">
            <Chip tone="blue">{request.category}</Chip>
            {request.urgency === "alta" && <Chip tone="red">{urgencyLabel("alta")}</Chip>}
            <Chip>{modalityLabel(request.modality)}</Chip>
          </span>
          <span className="mt-2.5 line-clamp-2 block text-[15px] font-extrabold leading-snug text-[var(--text)]">
            {request.title}
          </span>
          <span className="mt-1.5 line-clamp-2 block text-sm text-[var(--dim)]">{request.description}</span>
          <span className="flex-1" aria-hidden="true" />
          <span className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs text-[var(--faint)]">
            <span>{placeLabel(request.location, request.country) || t("common.noLocation")} · {fmtDate(request.createdAt)}</span>
            <span className="font-bold text-[var(--text)]">
              {request.budget > 0 ? `${t("common.budget")} ${moneyShort(request.budget)}` : t("common.toQuote")}
            </span>
            <span>{request.proposalCount} {t("common.proposals")}</span>
          </span>
        </span>
      </span>
    </button>
  );
}
