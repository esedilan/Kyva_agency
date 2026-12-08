// Appearance + language controls, shared by the header, the user menu,
// the account settings and the footer. The resolved theme is applied to
// <html data-theme> so every token (surfaces, glass, borders) follows.

import { Monitor, Moon, Sun } from "lucide-react";
import { t, type Lang, type ThemePref } from "./i18n";

export type { Lang, ThemePref };

export function resolveTheme(pref: ThemePref): "light" | "dark" {
  if (pref === "dark") return "dark";
  if (pref === "light") return "light";
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(pref: ThemePref) {
  try {
    document.documentElement.dataset.theme = resolveTheme(pref);
    localStorage.setItem("kyva-theme", pref);
  } catch { /* noop */ }
}

export function loadThemePref(): ThemePref {
  try {
    const v = localStorage.getItem("kyva-theme");
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch { /* noop */ }
  // First visit: the site opens in LIGHT mode by default. The visitor
  // can switch to dark or automatic at any time; that choice is what
  // gets stored and synced from then on.
  return "light";
}

export function ThemeToggle({
  value,
  onChange,
  dark = false,
}: {
  value: ThemePref;
  onChange: (p: ThemePref) => void;
  dark?: boolean;
}) {
  const options: Array<{ key: ThemePref; Icon: typeof Sun; label: string }> = [
    { key: "auto", Icon: Monitor, label: t("theme.auto") },
    { key: "light", Icon: Sun, label: t("theme.light") },
    { key: "dark", Icon: Moon, label: t("theme.dark") },
  ];
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-full p-1 ${dark ? "bg-white/10" : "bg-[var(--surface-2)]"}`}
      role="group"
      aria-label={t("theme.label")}
    >
      {options.map(({ key, Icon, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={value === key}
          aria-label={`${t("theme.label")}: ${label}`}
          title={label}
          className={`grid h-8 w-8 place-items-center rounded-full transition active:scale-90 ${
            value === key
              ? "bg-[var(--accent)] text-white shadow-[0_4px_12px_rgba(36,107,253,0.4)]"
              : dark
                ? "text-white/70 hover:text-white"
                : "text-[var(--dim)] hover:text-[var(--text)]"
          }`}
        >
          <Icon size={15} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

export function LanguageToggle({
  value,
  onChange,
  dark = false,
}: {
  value: Lang;
  onChange: (l: Lang) => void;
  dark?: boolean;
}) {
  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-full p-1 ${dark ? "bg-white/10" : "bg-[var(--surface-2)]"}`}
      role="group"
      aria-label={t("lang.label")}
    >
      {(["es", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => onChange(l)}
          aria-pressed={value === l}
          aria-label={l === "es" ? "Español (México)" : "English (US)"}
          className={`rounded-full px-3 py-1.5 text-xs font-extrabold uppercase transition active:scale-95 ${
            value === l
              ? "bg-[var(--accent)] text-white shadow-[0_4px_12px_rgba(36,107,253,0.4)]"
              : dark
                ? "text-white/70 hover:text-white"
                : "text-[var(--dim)] hover:text-[var(--text)]"
          }`}
        >
          {l === "es" ? "ES" : "EN"}
        </button>
      ))}
    </div>
  );
}
