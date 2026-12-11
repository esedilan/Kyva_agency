// KYVA AGENCY — app shell: header, mode switch (cliente / profesional),
// appearance (auto / light / dark) and language (es / en) preferences with
// local persistence + account sync, and routing between the marketplace,
// KYVA AI MATCH, dashboards, KYVA CONNECT, KYVA PAY, bookings, memberships
// and KYVA ADMIN.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
ArrowLeftRight, ArrowRight, Bell, Briefcase, CalendarClock, ChevronDown, CreditCard, Heart, HelpCircle, Home,
LayoutDashboard, LogOut, MessageCircle, Play, PlusCircle, Receipt, Search, Settings,
ShieldCheck, Sparkles, Trash2, TriangleAlert, Trophy, User, Wallet, FileText, X,
} from "lucide-react";
import { api, clearSessionToken, getSessionToken, storeSessionToken } from "./api";
import { kubi } from "./catimg";
import { cmsImage, cmsText, setCmsOverrides } from "./cms";
import type { Route, Shell } from "./types";
import { Avatar, Logo, fmtDate, type SessionUser } from "./ui";
import { getLang, setLang as setLangModule, t, type Lang, type ThemePref } from "./i18n";
import { LanguageToggle, ThemeToggle, applyTheme, loadThemePref } from "./appearance";
import {
AdminLogin, BanAppeal, ContactPage, Explore, ForgotPassword, GuaranteePage, Help, Landing, Login, Plans, ProfessionalPage, Register,
RequestDetail, RequestsBoard, SuperAdminLogin, SupportPage, SuspendedAccount, TermsPage,
} from "./views-public";
import {
Account, Accounting, Admin, Billing, Bookings, Chat, Checkout, Contracts, Dashboard, Favorites,
Membership, MyPayments, Notifications, ProfileEdit, PublishProject, PublishRequest, SuperAdmin,
Verification, WalletView,
} from "./views-app";
import { AiMatch } from "./views-new";
import { StoryDetail, SuccessStories } from "./views-stories";
import { ContestDetail, ContestsBoard, PublishContest } from "./views-contests";
import { ApiDocsPage, ApiKeysPanel } from "./views-api";
import { GuidedTour } from "./tour";
import { decryptBody, deriveConversationKey, ensureChatKeys, isEncryptedBody } from "./e2ee";
import { openChatState } from "./open-chat";
import { ensurePushSubscription, routeForOpen } from "./pwa";

const STORAGE_KEY = "kyva-user-id";
const SPLASH_KEY = "kyva-splash-seen";

// The page's REAL scroller is the SDK root element: the shell styles
// make `[data-generated-space-root]` a fixed, `overflow: auto` box, so
// the window itself never scrolls and `window.scrollTo` is a no-op —
// that mismatch was the whole "click leaves me at the bottom" bug.
// Every scroll-to-top in the app goes through these two helpers, which
// jump the root scroller (and the window too, as a harmless fallback
// for any host that renders the app in plain document flow).
function scrollRootEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-generated-space-root]");
}

// Routes where the AI MATCH shortcut (desktop floating pill + the
// mobile KUBI dock floating above the bottom nav) steps aside: AI
// MATCH itself (you are already there) and the routes whose own
// bottom action bar or focused task owns the screen (case and
// professional detail, chat, checkout, contracts and their dispute
// flow, the admin surfaces and their login gates).
const AI_MATCH_HIDDEN_ROUTES: readonly string[] = ["aimatch", "story", "professional", "request", "chat", "checkout", "contracts", "admin", "superadmin", "admin-login", "superadmin-login"];
function scrollToTop() {
  const el = scrollRootEl();
  if (el) {
    el.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
    // Belt and braces: some engines ignore scrollTo on the fixed root
    // while a frame is pending; assigning the property always lands.
    el.scrollTop = 0;
    el.scrollLeft = 0;
  }
  window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
}

/**
 * Forces the new screen to the very top, repeatedly: immediately, on
 * the next frame, and on a short ladder of timers. Content that
 * streams in after the swap (query results, images) can re-anchor or
 * re-clamp the scroll in some engines; the ladder guarantees the LAST
 * word is always "top", which is what the previous single-shot fixes
 * lacked on the production deployment.
 */
function scheduleScrollTop() {
  scrollToTop();
  requestAnimationFrame(() => scrollToTop());
  window.setTimeout(scrollToTop, 60);
  window.setTimeout(scrollToTop, 180);
  window.setTimeout(scrollToTop, 420);
}

/**
 * First-visit splash: the loader IS the header signature — the exact
 * same KYVΛ | AGENCY wordmark the site header carries, with the same
 * living light inside its letters, settling out of a blur over a soft
 * radial glow, a hairline loading bar and the tagline. Minimalist and
 * quiet: one mark, one line, one sentence. Shows once per browser
 * session (the first entry to the site), dismisses itself, and can be
 * tapped away. Reduced-motion visitors get a near-instant fade.
 */
function Splash({ leaving, onDismiss }: { leaving: boolean; onDismiss: () => void }) {
  return (
    <div
      className={`splash fixed inset-0 z-[100] grid place-items-center overflow-hidden ${leaving ? "splash-exit" : ""}`}
      style={{
        background:
          "radial-gradient(40rem 26rem at 85% -10%, rgba(36,107,253,0.22), transparent 60%), radial-gradient(36rem 24rem at -10% 90%, rgba(67,132,255,0.14), transparent 60%), var(--bg)",
      }}
      role="status"
      aria-label={t("splash.loading")}
      onClick={onDismiss}
    >
      <div className="flex flex-col items-center px-6 text-center">
        {/* The same wordmark as the header, enlarged: it arrives with
            the blur-settle and carries the header's living shimmer —
            but WITHOUT the gradient rule under the letters: in the
            loader that line read as an underline stuck to the logo,
            so .splash drops it (theme.css) and the header alone keeps
            the brand's single line. */}
        <div className="splash-logo">
          <div className="logo-live px-3 pb-2.5 pt-1">
            <span className="block origin-center scale-[1.7] sm:scale-[2]">
              <Logo horizontal />
            </span>
          </div>
        </div>
        <p className="splash-fade mt-6 max-w-xs text-sm font-semibold text-[var(--dim)]" style={{ animationDelay: "0.55s" }}>
          {t("splash.tagline")}
        </p>
        <div className="splash-fade mt-7 h-[3px] w-52 overflow-hidden rounded-full bg-[var(--surface-2)]" style={{ animationDelay: "0.3s" }} aria-hidden="true">
          <div className="splash-bar h-full w-full rounded-full bg-[var(--accent)]" />
        </div>
        <p className="splash-fade mt-5 text-[11px] font-semibold text-[var(--faint)]" style={{ animationDelay: "0.9s" }}>
          {t("splash.skip")}
        </p>
      </div>
    </div>
  );
}

/**
 * Role-switch dialog — the per-role membership rule, enforced with total
 * clarity BEFORE anything happens. A member who only paid for the role
 * they are leaving cannot silently switch: they either (1) also activate
 * the other role's membership and keep everything, or (2) switch for
 * free while the server permanently erases the previous role's data —
 * behind a second, explicit confirmation that names exactly what will
 * be deleted and states it cannot be recovered.
 */
function RoleSwitchModal({
  userId,
  from,
  target,
  fromPlanEnd,
  onClose,
  onGoPay,
  onDone,
}: {
  userId: number;
  from: "client" | "professional";
  target: "client" | "professional";
  fromPlanEnd: string | null;
  onClose: () => void;
  onGoPay: () => void;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [step, setStep] = useState<"choose" | "confirm">("choose");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");
  const fromName = from === "professional" ? "KYVA PROFESSIONAL" : "KYVA CLIENT";
  const targetName = target === "professional" ? "KYVA PROFESSIONAL" : "KYVA CLIENT";

  const erase = useMutation({
    mutationFn: async () => await api.switchRole({ userId, targetRole: target, confirmErase: true }),
    onSuccess: () => {
      qc.invalidateQueries();
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : t("roleswitch.errorGeneric")),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !erase.isPending) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, erase.isPending]);

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center px-3 py-6" role="dialog" aria-modal="true" aria-labelledby="roleswitch-title">
      <button type="button" aria-label={t("roleswitch.cancel")} onClick={onClose} disabled={erase.isPending} className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/50 backdrop-blur-[3px]" />
      <div className="menu-in relative max-h-[calc(100dvh-3rem)] w-full max-w-lg overflow-y-auto rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_32px_80px_rgba(9,13,19,0.4)] sm:p-7">
        <button
          type="button"
          onClick={onClose}
          disabled={erase.isPending}
          aria-label={t("roleswitch.cancel")}
          className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <X size={18} aria-hidden="true" />
        </button>

        {step === "choose" ? (
          <>
            <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.22em] text-[var(--accent)]">
              <ArrowLeftRight size={14} aria-hidden="true" /> {t("roleswitch.kicker")}
            </p>
            <h2 id="roleswitch-title" className="mt-2 pr-8 text-[22px] font-extrabold leading-tight tracking-tight text-[var(--text)]">
              {t("roleswitch.title")}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">{t("roleswitch.body")}</p>
            <p className="mt-3 inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent-strong)]">
              <ShieldCheck size={13} aria-hidden="true" />
              {fromName}
              {fromPlanEnd ? <span className="font-semibold">· {t("roleswitch.activeUntil")} {fmtDate(fromPlanEnd)}</span> : null}
            </p>

            <div className="mt-5 rounded-3xl border-2 border-[var(--accent)] bg-[var(--surface)] p-5">
              <p className="text-[15px] font-extrabold text-[var(--text)]">{t("roleswitch.optATitle")}</p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("roleswitch.optABody")}</p>
              <button
                type="button"
                onClick={onGoPay}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99]"
              >
                <CreditCard size={17} aria-hidden="true" />
                {t("roleswitch.optAButton")}
                <ArrowRight size={15} aria-hidden="true" />
              </button>
              <p className="mt-2 text-center text-[11px] font-semibold text-[var(--faint)]">{targetName}</p>
            </div>

            <div className="mt-3.5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-[15px] font-extrabold text-[var(--text)]">{t("roleswitch.optBTitle")}</p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                {from === "professional" ? t("roleswitch.optBBodyPro") : t("roleswitch.optBBodyClient")}
              </p>
              <button
                type="button"
                onClick={() => { setStep("confirm"); setError(""); }}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--red)] px-4 py-3 text-sm font-extrabold text-[var(--red)] transition hover:bg-[var(--red-soft)] active:scale-[0.99]"
              >
                <Trash2 size={16} aria-hidden="true" />
                {t("roleswitch.optBButton")}
              </button>
            </div>

            <button type="button" onClick={onClose} className="mt-4 w-full rounded-xl px-4 py-2.5 text-sm font-bold text-[var(--dim)] transition hover:text-[var(--text)]">
              {t("roleswitch.cancel")}
            </button>
          </>
        ) : (
          <>
            <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.22em] text-[var(--red)]">
              <TriangleAlert size={14} aria-hidden="true" /> {t("roleswitch.kicker")}
            </p>
            <h2 id="roleswitch-title" className="mt-2 pr-8 text-[22px] font-extrabold leading-tight tracking-tight text-[var(--text)]">
              {t("roleswitch.warnTitle")}
            </h2>
            <div className="mt-4 rounded-2xl bg-[var(--red-soft)] px-4 py-3.5 text-sm font-medium leading-relaxed text-[var(--red)]">
              {from === "professional" ? t("roleswitch.warnBodyPro") : t("roleswitch.warnBodyClient")}
            </div>
            <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm font-semibold leading-relaxed text-[var(--text)]">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#c0392b]"
              />
              {t("roleswitch.confirmCheck")}
            </label>
            {error && <p className="mt-3 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
            <button
              type="button"
              disabled={!ack || erase.isPending}
              onClick={() => erase.mutate()}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--red)] px-4 py-3.5 text-sm font-extrabold text-white transition enabled:hover:opacity-90 enabled:active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Trash2 size={16} aria-hidden="true" />
              {t("roleswitch.confirmButton")}
            </button>
            <button
              type="button"
              onClick={() => setStep("choose")}
              disabled={erase.isPending}
              className="mt-2.5 w-full rounded-xl px-4 py-2.5 text-sm font-bold text-[var(--dim)] transition hover:text-[var(--text)]"
            >
              {t("roleswitch.back")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ---------- Site-wide new-message popup (KYVA CONNECT) ----------
// When a chat message arrives and the user is NOT looking at that
// conversation — wherever they are in the site — a small card deals
// itself into the bottom-right corner: sender avatar + name, a
// preview, the time, a close button, and an accent fuse that drains
// over its 7 s lifetime. Clicking it opens that chat. At most 3 are
// visible at once; further arrivals queue. Own messages never pop,
// and neither does a message in the conversation already on screen.
//
// E2EE honesty: the preview is decrypted HERE, on the user's own
// device, with the conversation key derived locally — the server
// only ever held ciphertext. When the key or the peer's public key
// is not available on this device, the preview falls back to the
// lock label instead of ever showing ciphertext.
type PopupItem = {
  key: string;
  conversationId: number;
  name: string;
  avatarUrl: string;
  preview: string;
  at: string;
};

const POPUP_LIFETIME_MS = 7000;

function NewMessagePopups({
  userId,
  viewingConversationId,
  onOpen,
}: {
  userId: number;
  viewingConversationId: number | null;
  onOpen: (conversationId: number) => void;
}) {
  const convs = useQuery({
    queryKey: ["conversations", userId],
    queryFn: () => api.listConversations({ userId }),
    refetchInterval: 4000,
  });
  const [items, setItems] = useState<PopupItem[]>([]);
  // lastId seen per conversation; null until the first list lands —
  // that first list is the baseline and never pops (it is history,
  // not news).
  const seenRef = useRef<Map<number, number> | null>(null);
  const timersRef = useRef<Map<string, number>>(new Map());

  const isViewing = useCallback(
    (conversationId: number) =>
      viewingConversationId === conversationId || openChatState.conversationId === conversationId,
    [viewingConversationId],
  );

  const dismiss = useCallback((key: string) => {
    const tId = timersRef.current.get(key);
    if (tId !== undefined) window.clearTimeout(tId);
    timersRef.current.delete(key);
    setItems((prev) => prev.filter((p) => p.key !== key));
  }, []);

  useEffect(() => {
    const list = convs.data?.conversations;
    if (!list) return;
    if (seenRef.current === null) {
      seenRef.current = new Map(list.map((c) => [c.id, c.lastId]));
      return;
    }
    const seen = seenRef.current;
    // A conversation the user opened since (e.g. from the inbox)
    // loses its popup: they are already reading it.
    setItems((prev) => prev.filter((p) => !isViewing(p.conversationId)));
    for (const c of list) {
      const prevSeen = seen.get(c.id) ?? 0;
      if (c.lastId <= prevSeen) continue;
      seen.set(c.id, c.lastId);
      if (c.lastMine || c.lastDeletedForAll || c.unread === 0 || isViewing(c.id)) continue;
      const conv = c;
      void (async () => {
        let preview = "";
        if (conv.lastKind === "voice") preview = t("chat.voiceNote");
        else if (conv.lastKind === "call") preview = t("call.label");
        else if (conv.lastKind === "location") preview = t("chat.locationShared");
        else if (conv.lastKind === "document") preview = t("chat.document");
        else if (conv.lastBody && isEncryptedBody(conv.lastBody) && conv.peerPublicKey) {
          try {
            await ensureChatKeys(userId);
            const key = await deriveConversationKey(userId, conv.peerPublicKey, conv.id);
            const plain = key ? await decryptBody(key, conv.lastBody) : null;
            preview = plain ?? (conv.lastKind === "image" ? t("chat.photoPreview") : t("chat.encryptedPreview"));
          } catch {
            preview = conv.lastKind === "image" ? t("chat.photoPreview") : t("chat.encryptedPreview");
          }
        } else if (conv.lastMessage) {
          preview = conv.lastMessage;
        } else if (conv.lastKind === "image") {
          preview = t("chat.photoPreview");
        } else {
          preview = t("chat.encryptedPreview");
        }
        const item: PopupItem = {
          key: `${conv.id}:${conv.lastId}`,
          conversationId: conv.id,
          name: conv.otherName,
          avatarUrl: conv.otherAvatarUrl,
          preview,
          at: conv.lastAt,
        };
        setItems((prev) => [...prev.filter((p) => p.conversationId !== conv.id), item]);
      })();
    }
  }, [convs.data, isViewing, userId]);

  // Auto-dismiss: each VISIBLE popup (first 3) gets one timer;
  // queued ones wait without a fuse.
  useEffect(() => {
    items.slice(0, 3).forEach((p) => {
      if (!timersRef.current.has(p.key)) {
        const tId = window.setTimeout(() => dismiss(p.key), POPUP_LIFETIME_MS);
        timersRef.current.set(p.key, tId);
      }
    });
  }, [items, dismiss]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((tId) => window.clearTimeout(tId));
      timers.clear();
    };
  }, []);

  if (items.length === 0) return null;
  return (
    <div
      className="fixed bottom-[calc(6.25rem+env(safe-area-inset-bottom,0px))] right-3 z-[75] flex w-[min(92vw,350px)] flex-col gap-2 sm:right-5 lg:bottom-6 lg:right-6"
      aria-live="polite"
    >
      {items.slice(0, 3).map((p) => (
        <div
          key={p.key}
          className="popup-in relative overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_24px_60px_rgba(9,13,19,0.35)]"
        >
          <button
            type="button"
            onClick={() => {
              dismiss(p.key);
              onOpen(p.conversationId);
            }}
            className="flex w-full items-start gap-3 px-4 pb-3.5 pt-3.5 text-left transition hover:bg-[var(--surface-2)] active:scale-[0.99]"
            aria-label={`${t("chat.popupNew")} — ${p.name}`}
          >
            <span className="relative shrink-0">
              <Avatar name={p.name} size={44} src={p.avatarUrl} />
              <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-[var(--accent)] ring-2 ring-[var(--surface)]" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2 pr-6">
                <span className="truncate text-sm font-extrabold text-[var(--text)]">{p.name}</span>
                <span className="shrink-0 text-[10px] font-semibold text-[var(--faint)]">
                  {new Date(p.at).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" })}
                </span>
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide text-[var(--accent)]">
                <MessageCircle size={10} aria-hidden="true" /> {t("chat.popupNew")}
              </span>
              <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-[var(--dim)]">{p.preview}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => dismiss(p.key)}
            aria-label={t("crop.cancel")}
            className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full text-[var(--faint)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] active:scale-90"
          >
            <X size={14} aria-hidden="true" />
          </button>
          <span
            className="popup-drain absolute bottom-0 left-0 h-[3px] w-full bg-[var(--accent)]"
            style={{ animationDuration: `${POPUP_LIFETIME_MS}ms` }}
            aria-hidden="true"
          />
        </div>
      ))}
    </div>
  );
}

export function App() {
  const qc = useQueryClient();
  // Live site editor overrides (super admin, /ddadmin): fetched for
  // EVERY visitor so the CEO's real-time text / image / section
  // changes render with no deploy and no reload. Each fetch replaces
  // the module map in cms.ts and bumps cmsTick, which re-renders the
  // whole tree with the new content; the 30 s refetch keeps tabs
  // that are already open converging on the latest edit.
  const siteContent = useQuery({
    queryKey: ["siteContent"],
    queryFn: () => api.getSiteContent({}),
    refetchInterval: 30_000,
    staleTime: 10_000,
  });
  const [, setCmsTick] = useState(0);
  useEffect(() => {
    if (!siteContent.data) return;
    setCmsOverrides(siteContent.data.items);
    setCmsTick((v) => v + 1);
  }, [siteContent.data]);
  // The administrator's door lives on the /admin path (the deployed
  // site serves this same app there): landing on it opens the special
  // admin sign-in, never the public one.
  const [route, setRoute] = useState<Route>(() => {
    try {
      const path = window.location.pathname.replace(/\/+$/, "");
      if (path === "/ddadmin" || path.endsWith("/ddadmin")) return { name: "superadmin-login" };
      if (path === "/admin" || path.endsWith("/admin")) return { name: "admin-login" };
    } catch { /* noop */ }
    return { name: "home" };
  });
  const [mode, setMode] = useState<"client" | "professional">("client");
  const [theme, setThemeState] = useState<ThemePref>(() => loadThemePref());
  const [lang, setLangState] = useState<Lang>(() => getLang());
  const [userId, setUserId] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(STORAGE_KEY) ?? 0) || 0;
    } catch {
      return 0;
    }
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [googleError, setGoogleError] = useState("");
  // Web Push deep link: a tapped phone notification lands on
  // ?open=<screen>; the value is kept until the session is live and
  // then turned into a real route (see the effect below `go`).
  const [initialOpen] = useState<string>(() => {
    try {
      return new URLSearchParams(window.location.search).get("open") ?? "";
    } catch {
      return "";
    }
  });
  const pendingOpen = useRef<string>(initialOpen);
  const pushSyncedFor = useRef(0);
  // New-user AI tour: offered once, only to accounts whose server-side
  // tour flag is still open (genuinely new accounts — see migration
  // 0014), after the splash has left.
  const [tourOpen, setTourOpen] = useState(false);
  const tourOfferedFor = useRef(0);
  const prefsSyncedFor = useRef(0);

  // The account hub closes with Escape, like a native sheet.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMenuOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // Reading progress: a slim accent line at the very top that fills as
  // the page scrolls. It is driven through a REF straight to the DOM —
  // never through React state — so scrolling does not re-render the app
  // on every frame (that re-render storm was the mobile scroll jank).
  // The same handler drives the condensing header, with hysteresis
  // (condenses past 56px, releases under 12px) so it can never flicker
  // or oscillate around a single threshold while the user scrolls.
  const progressRef = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  // Mobile chrome dock-in: the floating bottom nav (with KUBI riding
  // in it) stays tucked away at the very top of a page, for the same
  // reason KUBI's old perch did — at scroll 0 the band above the
  // bottom nav is exactly where first-screen calls to action land
  // (the home hero's "Encontrar un profesional", the "13
  // profesionales encontrados" line on Explorar, "Activar KYVA
  // CLIENT" on Planes, the Google notice on sign-in), and a
  // translucent pill floating over them hides them on first paint
  // (2026-12-09, ronda 2). So the whole bar docks in only once the
  // reader has scrolled 160px — by then the first-screen calls to
  // action have scrolled clear — and tucks back under 90px near the
  // top (hysteresis, so it cannot flicker at the threshold). A page
  // too short to scroll those 160px keeps it docked: there its band
  // holds only the page's own tail (and the 192px bottom padding
  // keeps that tail above the bar), never a first-screen CTA.
  const [kubiDocked, setKubiDocked] = useState(false);
  useEffect(() => {
    let raf = 0;
    // THE REAL SCROLLER: the page never scrolls the window — it
    // scrolls inside the fixed SDK root element
    // ([data-generated-space-root]). The previous version listened
    // for "scroll" on the WINDOW and trusted the event to bubble up
    // from that container; on mobile Safari (and the production
    // shell) element scroll events do NOT reliably bubble, so the
    // listener never fired and KUBI's dock-in at 160px never
    // happened. Now the listener is attached DIRECTLY to the
    // container element itself, with a capture-phase window listener
    // as a second net (capture descends through every scroller, so
    // inner containers like the STORIES feed are heard too), and the
    // offset is always read back from the container element.
    const scroller = scrollRootEl();
    const onScroll = (e?: Event) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        // Read the real scroller (the fixed SDK root), not the
        // document: the window never scrolls in this shell. In a
        // plain document-flow host the scrolling element (and
        // window.scrollY) is the fallback, so the same thresholds
        // work in both shells.
        const el = scrollRootEl() ?? document.scrollingElement ?? document.documentElement;
        const max = el.scrollHeight - el.clientHeight;
        const rootTop = Math.max(el.scrollTop, window.scrollY || 0);
        const pct = max > 0 ? Math.min(1, Math.max(0, rootTop / max)) : 0;
        if (progressRef.current) {
          progressRef.current.style.transform = `scaleX(${pct})`;
        }
        // The STORIES feed scrolls inside its own snap container
        // without moving the root — the capture-phase listener hears
        // it on its way down, so on that route the container's
        // offset also counts toward the header's condense thresholds.
        // Scoped to STORIES so no other screen's inner scroller
        // (chat, panels) changes behavior.
        const target = e?.target;
        const innerTop = route.name === "stories" && target instanceof HTMLElement ? target.scrollTop : 0;
        const top = Math.max(rootTop, innerTop);
        setScrolled((prev) => (prev ? top > 12 : top > 56));
        // Mobile chrome dock-in (see kubiDocked above): pages that
        // cannot scroll 160px keep the bar docked; taller pages dock
        // it in once the first screen's calls to action have
        // scrolled away.
        setKubiDocked((prev) => (max <= 160 ? true : prev ? top > 90 : top >= 160));
      });
    };
    onScroll();
    // Listen on the container ITSELF (element scroll events do not
    // reliably bubble to the window on mobile browsers — that was
    // the bug), plus a capture-phase window listener that hears every
    // descendant scroller on its way down, plus the plain window
    // listener for document-flow hosts. The resize listener covers
    // viewport changes. All three feed the same rAF-throttled
    // handler, so duplicates cost nothing.
    if (scroller) scroller.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (scroller) scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [route]);

  // The header's real height is published as a CSS variable so sticky
  // bars below it (the Explore filter bar) dock exactly under it in
  // BOTH header states — measured, never hand-tuned pixel guesses.
  const headerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const publish = () => {
      document.documentElement.style.setProperty("--kyva-header-h", `${Math.round(el.getBoundingClientRect().height)}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // First-visit splash: only the first entry of this browser session.
  const [splash, setSplash] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(SPLASH_KEY) !== "1";
    } catch {
      return true;
    }
  });
  const [splashLeaving, setSplashLeaving] = useState(false);
  const dismissSplash = useCallback(() => setSplashLeaving(true), []);
  useEffect(() => {
    if (!splash) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const leaveAt = splashLeaving ? 0 : reduced ? 350 : 1650;
    const t1 = window.setTimeout(() => setSplashLeaving(true), leaveAt);
    const t2 = window.setTimeout(
      () => {
        setSplash(false);
        try { sessionStorage.setItem(SPLASH_KEY, "1"); } catch { /* noop */ }
      },
      leaveAt + 480,
    );
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [splash, splashLeaving]);

  const session = useQuery({
    queryKey: ["session", userId],
    queryFn: () => api.getSession({ userId }),
    enabled: userId > 0,
    retry: false,
    // Live badges: unread message / notification counters refresh on
    // their own, so new KYVA CONNECT messages surface without a reload.
    refetchInterval: 6000,
  });

  useEffect(() => {
    if (session.error) {
      setUserId(0);
      clearSessionToken();
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* noop */ }
    }
  }, [session.error]);

  const user: SessionUser | null = session.data?.user ?? null;

  // Offer the guided tour to a brand-new account as soon as its
  // session is live and the splash is gone. One offer per sign-in;
  // finishing or skipping stamps the account server-side, so it never
  // returns on any device.
  useEffect(() => {
    if (!user || splash || tourOfferedFor.current === user.id) return;
    if (user.tourDone || user.accountType === "admin") return;
    tourOfferedFor.current = user.id;
    const tId = window.setTimeout(() => setTourOpen(true), 650);
    return () => window.clearTimeout(tId);
  }, [user, splash]);

  // Apply the account's saved preferences once per sign-in (cross-device sync).
  useEffect(() => {
    if (!user || prefsSyncedFor.current === user.id) return;
    prefsSyncedFor.current = user.id;
    const tp = user.themePref as ThemePref;
    if (tp === "auto" || tp === "light" || tp === "dark") {
      setThemeState(tp);
      applyTheme(tp);
    }
    if (user.langPref === "es" || user.langPref === "en") {
      setLangState(user.langPref);
      setLangModule(user.langPref);
    }
  }, [user]);

  // KYVA CONNECT end-to-end encryption: as soon as a session exists,
  // this device creates (once) its ECDH key pair and publishes the
  // PUBLIC key, so any conversation partner can encrypt to this user.
  // The private key never leaves this browser. Fire-and-forget: a
  // failure is retried when the chat itself opens.
  const e2eePublishedFor = useRef(0);
  useEffect(() => {
    if (!user || e2eePublishedFor.current === user.id) return;
    e2eePublishedFor.current = user.id;
    ensureChatKeys(user.id).catch(() => { /* retried on chat open */ });
  }, [user]);

  // Membership expiry reminders: once per sign-in, fire the reminder
  // sweep (in-app + email, deduped server-side per subscription, so
  // it never double-sends). A membership ending within 7 days — or
  // already expired — warns the user even if they never open
  // Mi membresía.
  const subRemindersFor = useRef(0);
  useEffect(() => {
    if (!user || subRemindersFor.current === user.id) return;
    subRemindersFor.current = user.id;
    api.runSubscriptionReminders({ userId: user.id }).catch(() => { /* reminders only */ });
  }, [user]);

  // Real presence: while signed in, stamp lastSeenAt every 45 s so
  // chats show "En línea" only for people actually active. The 120 s
  // window on the server tolerates a missed beat.
  useEffect(() => {
    if (!user) return;
    const beat = () => api.heartbeat({ userId: user.id }).catch(() => { /* presence only */ });
    beat();
    const id = window.setInterval(beat, 45_000);
    return () => window.clearInterval(id);
  }, [user]);

  // "Auto" appearance follows live OS changes.
  useEffect(() => {
    if (theme !== "auto") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("auto");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [theme]);

  const persistPrefs = useCallback(
    (tp: ThemePref, lg: Lang) => {
      if (userId > 0) {
        api.savePreferences({ userId, themePref: tp, langPref: lg }).catch(() => { /* local copy already saved */ });
      }
    },
    [userId],
  );

  const setTheme = useCallback(
    (p: ThemePref) => {
      setThemeState(p);
      applyTheme(p);
      persistPrefs(p, lang);
    },
    [lang, persistPrefs],
  );

  const setLang = useCallback(
    (l: Lang) => {
      setLangState(l);
      setLangModule(l);
      persistPrefs(theme, l);
    },
    [theme, persistPrefs],
  );

  const go = useCallback((r: Route) => {
    // NO view transition on navigation anymore: Chrome's transition
    // machinery restores the pre-transition scroll position when it
    // finishes, which is exactly what kept landing readers mid-page
    // on the production deployment even with a scroll inside the
    // callback. Navigation is now a plain synchronous swap plus the
    // forced scroll ladder — the new screen ALWAYS opens at its top,
    // with its first information visible.
    flushSync(() => {
      setRoute(r);
      setMenuOpen(false);
      scrollToTop();
    });
    scheduleScrollTop();
  }, []);

  // The browser must never restore a previous scroll position for this
  // app: every screen is reached through `go`, and `go` owns the top.
  useEffect(() => {
    try {
      window.history.scrollRestoration = "manual";
    } catch { /* older engines: the ladder below still applies */ }
  }, []);

  // Web Push: honor the notification's destination once the session
  // is live (a cold start from a tapped notification carries it in
  // ?open=; without a session, sign-in comes first and the
  // destination right after). The parameter is cleaned so a reload
  // never re-navigates.
  useEffect(() => {
    if (!user || !pendingOpen.current) return;
    const target = routeForOpen(pendingOpen.current);
    pendingOpen.current = "";
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("open")) {
        url.searchParams.delete("open");
        window.history.replaceState(null, "", url.toString());
      }
    } catch { /* noop */ }
    if (target) go(target);
  }, [user, go]);

  // A notification tapped while KYVA is already open arrives as a
  // service-worker message instead of a fresh load.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: string; open?: string } | null;
      if (!data || data.type !== "kyva-open" || !data.open) return;
      const target = routeForOpen(data.open);
      if (!target) return;
      if (user) go(target);
      else pendingOpen.current = data.open;
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [user, go]);

  // Push subscription housekeeping: on each sign-in, if the user
  // already granted notification permission on this device, silently
  // refresh the server-side subscription so it never goes stale.
  useEffect(() => {
    if (!user || pushSyncedFor.current === user.id) return;
    pushSyncedFor.current = user.id;
    void ensurePushSubscription(user.id);
  }, [user]);

  // Every route change starts at the top of the new screen — including
  // the ones that bypass `go` (sign-out, admin door, Google return) —
  // and the ladder repeats the jump while the new screen's content
  // streams in, so nothing can leave the reader mid-page.
  useEffect(() => {
    scheduleScrollTop();
  }, [route]);

  // A direct /ddadmin load with an active super admin session opens
  // the panel on its canonical route, not the activation door: the
  // door is only for accounts that still await activation (or
  // visitors without a session). The render branch above already
  // shows the panel while this route is still "superadmin-login";
  // this normalizes the route so the tab title, menu highlight and
  // panel route all agree.
  useEffect(() => {
    if (route.name === "superadmin-login" && user?.isSuperAdmin) go({ name: "superadmin" });
  }, [route.name, user?.isSuperAdmin, go]);

  // Role switching under the per-role membership rule: leaving a role
  // whose membership you PAID for, toward a role you have NOT paid for,
  // never happens silently — the RoleSwitchModal explains the two
  // options first (pay the other membership too, or switch free while
  // the previous role's data is permanently erased). With both
  // memberships — or none — the switch is free and instant.
  const [roleSwitchTarget, setRoleSwitchTarget] = useState<"client" | "professional" | null>(null);
  const hasActivePlan = useCallback(
    (plan: "client" | "professional" | "company") => {
      const subs = session.data?.subscriptions ?? [];
      const active = (p: string) =>
        subs.some((s) => s.plan === p && s.status === "active" && new Date(s.currentPeriodEnd).getTime() > Date.now());
      // KYVA BUSINESS covers both sides: a company with it active
      // passes the client gate and the professional gate alike.
      if (plan === "company") return active("company");
      return active(plan) || active("company");
    },
    [session.data],
  );
  const switchMode = useCallback(
    (target: "client" | "professional") => {
      // Companies never go through the role-switch dialog: their
      // account IS both sides (KYVA BUSINESS), so flipping the view
      // is free and erases nothing — the server rejects switchRole
      // for them outright.
      if (user?.accountType === "company") {
        setMode(target);
        setMenuOpen(false);
        go({ name: "dashboard" });
        return;
      }
      if (target !== mode && user && user.accountType !== "admin" && hasActivePlan(mode) && !hasActivePlan(target)) {
        setMenuOpen(false);
        setRoleSwitchTarget(target);
        return;
      }
      setMode(target);
      setMenuOpen(false);
      go({ name: "dashboard" });
    },
    [mode, user, hasActivePlan, go],
  );

  const setUser = useCallback(
    (u: SessionUser | null, sessionToken?: string) => {
      if (u) {
        setUserId(u.id);
        prefsSyncedFor.current = 0;
        try { localStorage.setItem(STORAGE_KEY, String(u.id)); } catch { /* noop */ }
        // The sign-in response mints a session token (see api.ts): keep
        // it so every later action proves this device owns the account.
        if (sessionToken) storeSessionToken(sessionToken);
        qc.invalidateQueries();
      } else {
        // Sign-out: revoke the session server-side first (fire and
        // forget — a dead token is harmless), then drop local state.
        try {
          const prevId = Number(localStorage.getItem(STORAGE_KEY) ?? 0) || 0;
          const token = getSessionToken();
          if (prevId > 0 && token) {
            void api.logout({ userId: prevId, sessionToken: token }).catch(() => {});
          }
        } catch { /* noop */ }
        clearSessionToken();
        setUserId(0);
        prefsSyncedFor.current = 0;
        try { localStorage.removeItem(STORAGE_KEY); } catch { /* noop */ }
        qc.clear();
        setRoute({ name: "home" });
      }
    },
    [qc],
  );

  // Google sign-in return: Google redirects back to this page with
  // ?code&state after consent. Exchange the code once for a KYVA
  // session, then scrub the credentials out of the address bar.
  const googleHandled = useRef(false);
  useEffect(() => {
    if (googleHandled.current) return;
    let params: URLSearchParams;
    try {
      params = new URLSearchParams(window.location.search);
    } catch {
      return;
    }
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) {
      // Google can also return with an error (the person closed the
      // consent screen or denied access): surface it instead of
      // silently landing back on the page.
      if (params.get("error")) {
        googleHandled.current = true;
        try {
          window.history.replaceState({}, "", window.location.pathname);
        } catch { /* noop */ }
        setGoogleError(t("google.error"));
      }
      return;
    }
    googleHandled.current = true;
    try {
      window.history.replaceState({}, "", window.location.pathname);
    } catch { /* noop */ }
    api
      .googleAuthCallback({
        code,
        state,
        redirectUri: `${window.location.origin}${window.location.pathname}`,
      })
      .then((r) => {
        if (r.suspended) {
          // Restricted session (appeal only): show the suspension
          // screen instead of the dashboard.
          storeSessionToken(r.sessionToken);
          go({ name: "suspended", userId: r.user.id });
          return;
        }
        setUser(r.user, r.sessionToken);
        go({ name: "dashboard" });
      })
      .catch(() => setGoogleError(t("google.error")));
  }, [setUser, go]);

  const requireAuth = useCallback(() => {
    if (user) return true;
    go({ name: "login" });
    return false;
  }, [user, go]);

  const shell: Shell = useMemo(
    () => ({
      user,
      profile: session.data?.profile ?? null,
      subscriptions: session.data?.subscriptions ?? [],
      mode,
      setMode: switchMode,
      go,
      requireAuth,
      setUser,
      hasPlan: (plan) =>
        (session.data?.subscriptions ?? []).some(
          (s) => s.plan === plan && s.status === "active" && new Date(s.currentPeriodEnd).getTime() > Date.now(),
        ),
      top: () => scrollToTop(),
      theme,
      setTheme,
      lang,
      setLang,
      accountMenuOpen: menuOpen,
    }),
    [user, session.data, mode, switchMode, go, requireAuth, setUser, theme, setTheme, lang, setLang, menuOpen],
  );

  const unreadN = session.data?.unreadNotifications ?? 0;
  const unreadM = session.data?.unreadMessages ?? 0;

  // Per-screen document title (SEO + shared-link clarity). The home keeps
  // the full slogan title from index.html.
  useEffect(() => {
    const brand = "KYVA AGENCY — El lugar donde la oferta encuentra su demanda";
    const titles: Partial<Record<Route["name"], string>> = {
      explore: t("nav.explore"),
      requests: t("nav.requests"),
      contests: t("nav.contests"),
      aimatch: t("nav.aimatch"),
      stories: t("nav.stories"),
      story: t("stories.title"),
      // /ddadmin tab title follows the account: the CEO sees "CEO",
      // DÍA sees "Súper Admin". Logged out (the shared gate) keeps the
      // area name from superlogin.title. The direct-load route is
      // "superadmin-login" (QA G-2: it used to fall through to the
      // generic slogan) — it carries the same title until the effect
      // at :695 normalizes it to "superadmin" once the session loads.
      superadmin: !user ? t("superlogin.title") : user.email === "ceo@kyva.agency" ? "CEO" : "Súper Admin",
      "superadmin-login": !user ? t("superlogin.title") : user.email === "ceo@kyva.agency" ? "CEO" : "Súper Admin",
      plans: t("nav.plans"),
      support: t("nav.support"),
      contact: t("nav.contact"),
      help: t("nav.help"),
      dashboard: t("menu.dashboard"),
      chat: t("menu.messages"),
      contracts: t("menu.contracts"),
      bookings: t("menu.bookings"),
      wallet: t("menu.wallet"),
      accounting: t("menu.accounting"),
      billing: t("menu.billing"),
      guarantee: t("nav.guarantee"),
      apiKeys: t("api.title"),
      apiDocs: t("api.docsTitle"),
      terms: t("nav.terms"),
      favorites: t("menu.favorites"),
      payments: t("menu.payments"),
      membership: t("menu.membership"),
    };
    // The professionals destination is its own page (profiles only),
    // so it carries its own tab title instead of inheriting Explore's.
    const label =
      route.name === "explore" && route.focus === "professionals"
        ? t("nav.professionals")
        : titles[route.name];
    document.title = label ? `${label} | KYVA AGENCY` : brand;
  }, [route, lang, user?.email]);
  const isAdmin = user?.accountType === "admin";
  // Immersive detail routes carry their own bottom action bar, so the app
  // navigation slides away instead of covering it (Fever-style detail).
  // STORIES is NOT one of them anymore (owner's phone report: the case
  // feed and the case detail left him with no way back) — the bottom
  // menu stays visible on both stories screens, with the Casos item
  // lit as the current section.
  const isDetailRoute = route.name === "professional" || route.name === "request";
  // The account hub sheet lives inside the header's stacking context, so
  // the root-level bottom navigation would paint over its lower rows
  // (language, logout). While the hub is open the nav slides away too —
  // the sheet owns the whole screen until it is dismissed.
  const navHidden = isDetailRoute || menuOpen;

  const navLink = (label: string, r: Route, active: boolean, className = "") => (
    <button
      key={label}
      type="button"
      onClick={() => go(r)}
      aria-current={active ? "page" : undefined}
      className={`whitespace-nowrap rounded-full px-2.5 py-2 text-[13px] font-bold transition-all duration-300 active:scale-95 xl:px-3 ${active ? "bg-[var(--navy)] text-white shadow-[0_8px_18px_rgba(16,24,32,0.28)]" : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"} ${className}`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)]">
      {splash && <Splash leaving={splashLeaving} onDismiss={dismissSplash} />}
      {tourOpen && user && !user.tourDone && (
        <GuidedTour shell={shell} onClose={() => setTourOpen(false)} />
      )}
      {roleSwitchTarget && user && (
        <RoleSwitchModal
          userId={user.id}
          from={mode}
          target={roleSwitchTarget}
          fromPlanEnd={
            (session.data?.subscriptions ?? []).find(
              (s) => s.plan === mode && s.status === "active",
            )?.currentPeriodEnd ?? null
          }
          onClose={() => setRoleSwitchTarget(null)}
          onGoPay={() => {
            const target = roleSwitchTarget;
            setRoleSwitchTarget(null);
            go({
              name: "checkout",
              kind: "plan",
              plan: target,
              title: target === "client" ? "KYVA CLIENT" : "KYVA PROFESSIONAL",
              amount: 75,
            });
          }}
          onDone={() => {
            const target = roleSwitchTarget;
            setRoleSwitchTarget(null);
            setMode(target);
            go({ name: "dashboard" });
          }}
        />
      )}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[3px]" aria-hidden="true">
        <div
          ref={progressRef}
          className="scroll-progress h-full bg-[var(--accent)] shadow-[0_0_10px_rgba(36,107,253,0.55)]"
          style={{ transform: "scaleX(0)" }}
        />
      </div>
      {googleError && (
        <div className="fixed inset-x-0 top-3 z-[70] mx-auto flex w-fit max-w-[92vw] items-center gap-3 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-bold text-[var(--red)] shadow-[0_16px_40px_rgba(16,24,32,0.25)]" role="alert">
          <span>{googleError}</span>
          <button
            type="button"
            onClick={() => setGoogleError("")}
            aria-label={lang === "es" ? "Cerrar aviso" : "Dismiss notice"}
            className="rounded-full px-1.5 text-base leading-none"
          >
            ✕
          </button>
        </div>
      )}
      <header
        ref={headerRef}
        className={`site-header sticky top-0 z-40 overflow-x-clip border-b pt-safe backdrop-blur-[22px] backdrop-saturate-[1.7] ${scrolled ? "border-[var(--border)] bg-[var(--surface)] shadow-[0_16px_40px_rgba(16,24,32,0.17)]" : "border-[var(--glass-border)] bg-[var(--glass-bg)] shadow-[0_6px_24px_rgba(16,24,32,0.06)]"}`}
      >
        {/* One slim line at EVERY width: the one-line wordmark, a pill
            nav that never wraps, and the secondary controls (theme,
            role switch) stepping aside below xl — they live in the
            account hub and the footer — so the bar can never break
            into two rows on desktop again. The row's height is FIXED
            (h-14, no vertical padding): on mobile the bar used to
            re-measure itself as webfonts and avatars settled and as
            the condense state toggled, and every re-measure shoved
            the whole page up or down. A fixed box, min-w-0 children
            and an overflow clip make the header physically unable to
            move the content under it; the condense on scroll stays
            purely visual (opaque surface, shadow, accent hairline —
            opaque, not deeper glass: a translucent bar let content
            sliding underneath show through over the wordmark). */}
        <div className="header-inner mx-auto flex h-14 min-w-0 max-w-7xl flex-nowrap items-center gap-1.5 px-3 sm:gap-2 sm:px-4">
          <button type="button" onClick={() => go({ name: "home" })} aria-label={t("nav.goHome")} className="logo-live shrink-0 rounded-lg px-1 py-1.5 transition duration-300 hover:bg-[var(--surface-2)] hover:scale-[1.02] active:scale-95 sm:px-1.5">
            <Logo horizontal />
          </button>
          <nav className="ml-1 hidden flex-nowrap items-center gap-0.5 lg:flex" aria-label={t("nav.main")}>
            {navLink(t("nav.home"), { name: "home" }, route.name === "home")}
            {navLink(t("nav.explore"), { name: "explore" }, route.name === "explore" && route.focus !== "professionals")}
            {navLink(t("nav.professionals"), { name: "explore", focus: "professionals" }, (route.name === "explore" && route.focus === "professionals") || route.name === "professional")}
            {navLink(t("nav.requests"), { name: "requests" }, route.name === "requests" || route.name === "request")}
            {navLink(t("nav.contests"), { name: "contests" }, route.name === "contests" || route.name === "contest" || route.name === "publishContest")}
            {navLink(t("nav.stories"), { name: "stories" }, route.name === "stories")}
            {navLink(t("nav.plans"), { name: "plans" }, route.name === "plans")}
            {navLink(t("nav.help"), { name: "help" }, route.name === "help", "hidden xl:inline-flex")}
            {navLink(t("nav.contact"), { name: "contact" }, route.name === "contact", "hidden xl:inline-flex")}
          </nav>
          <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-1.5">
            <span className="hidden xl:inline-flex">
              <ThemeToggle value={theme} onChange={setTheme} />
            </span>
            <span className="hidden md:inline-flex">
              <LanguageToggle value={lang} onChange={setLang} />
            </span>
            {user ? (
              <>
                <div className="mr-1 hidden items-center rounded-full border border-[var(--border)] bg-[var(--surface-2)] p-1 xl:flex" role="group" aria-label={t("mode.label")}>
                  <button
                    type="button"
                    onClick={() => switchMode("client")}
                    aria-pressed={mode === "client"}
                    className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${mode === "client" ? "bg-[var(--navy)] text-white" : "text-[var(--dim)]"}`}
                  >
                    {t("mode.client")}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode("professional")}
                    aria-pressed={mode === "professional"}
                    className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${mode === "professional" ? "bg-[var(--navy)] text-white" : "text-[var(--dim)]"}`}
                  >
                    {t("mode.professional")}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => go({ name: "chat" })}
                  className="relative grid h-10 w-10 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  aria-label={`${t("header.messages")}${unreadM > 0 ? `, ${unreadM} ${t("header.unread")}` : ""}`}
                >
                  <MessageCircle size={20} aria-hidden="true" />
                  {unreadM > 0 && <span className="absolute right-1 top-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-extrabold text-white">{unreadM}</span>}
                </button>
                <button
                  type="button"
                  onClick={() => go({ name: "notifications" })}
                  className="relative grid h-10 w-10 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  aria-label={`${t("header.notifications")}${unreadN > 0 ? `, ${unreadN} ${t("header.unread")}` : ""}`}
                >
                  <Bell size={20} aria-hidden="true" />
                  {unreadN > 0 && <span className="absolute right-1 top-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-[var(--red)] px-1 text-[10px] font-extrabold text-white">{unreadN}</span>}
                </button>
                <div>
                  <button
                    type="button"
                    onClick={() => setMenuOpen(!menuOpen)}
                    className="flex items-center gap-1.5 rounded-full py-1 pl-1 pr-2 transition hover:bg-[var(--surface-2)]"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    aria-label={`${t("menu.of")} ${user.name}`}
                  >
                    <span className="rounded-full ring-2 ring-[var(--accent)]/50 ring-offset-1 ring-offset-[var(--surface)]">
                      <Avatar name={user.name} size={34} src={user.avatarUrl} />
                    </span>
                    <ChevronDown size={15} className={`text-[var(--faint)] transition-transform duration-300 ${menuOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                  </button>
                  {menuOpen && (
                    <div className="fixed inset-0 z-[70]">
                      <button
                        type="button"
                        aria-label={t("menu.close")}
                        onClick={() => setMenuOpen(false)}
                        className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/35 backdrop-blur-[3px]"
                      />
                      <div
                        className="menu-in absolute right-3 top-[calc(0.75rem+env(safe-area-inset-top))] flex max-h-[calc(100dvh-1.5rem-env(safe-area-inset-top))] w-[min(92vw,350px)] flex-col overflow-hidden rounded-[28px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_32px_80px_rgba(9,13,19,0.35)] sm:right-5"
                        role="menu"
                      >
                        <div className="overflow-y-auto">
                          <div className="relative overflow-hidden px-5 pb-4 pt-5" style={{ background: "linear-gradient(135deg, var(--navy), #1d4e79 60%, var(--accent))" }}>
                            <div className="flex items-center gap-3.5">
                              <span className="rounded-full shadow-[0_10px_24px_rgba(0,0,0,0.35)] ring-[3px] ring-white/60">
                                <Avatar name={user.name} size={52} src={user.avatarUrl} />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[17px] font-extrabold leading-tight text-white">{user.name}</span>
                                <span className="block truncate text-xs font-medium text-white/70">{user.email}</span>
                                <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                                  <ShieldCheck size={11} aria-hidden="true" />
                                  {user.accountType === "admin" ? "KYVA ADMIN" : user.accountType === "company" ? "KYVA BUSINESS" : mode === "client" ? t("mode.client") : t("mode.professional")}
                                </span>
                              </span>
                            </div>
                            <div className="mt-4 grid grid-cols-2 gap-1 rounded-full bg-black/25 p-1" role="group" aria-label={t("mode.label")}>
                              <button type="button" onClick={() => switchMode("client")} aria-pressed={mode === "client"} className={`rounded-full px-3 py-2 text-xs font-extrabold transition ${mode === "client" ? "bg-white text-[#163b5c] shadow" : "text-white/75"}`}>{t("mode.client")}</button>
                              <button type="button" onClick={() => switchMode("professional")} aria-pressed={mode === "professional"} className={`rounded-full px-3 py-2 text-xs font-extrabold transition ${mode === "professional" ? "bg-white text-[#163b5c] shadow" : "text-white/75"}`}>{t("mode.professional")}</button>
                            </div>
                          </div>

                          <p className="px-5 pb-1 pt-4 text-[10px] font-extrabold uppercase tracking-[0.18em] text-[var(--faint)]">{t("menu.quick")}</p>
                          <div className="grid grid-cols-4 gap-1 px-3 pb-1">
                            {[
                              { label: t("menu.dashboard"), Icon: LayoutDashboard, r: { name: "dashboard" } as Route },
                              { label: t("menu.publish"), Icon: PlusCircle, r: { name: "publish" } as Route },
                              { label: t("menu.messages"), Icon: MessageCircle, r: { name: "chat" } as Route, badge: unreadM },
                              { label: t("menu.contracts"), Icon: Briefcase, r: { name: "contracts" } as Route },
                            ].map(({ label, Icon, r, badge }) => (
                              <button key={label} type="button" role="menuitem" onClick={() => go(r)} className="group relative flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 text-center transition hover:bg-[var(--surface-2)] active:scale-95">
                                <span className="relative grid h-11 w-11 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)] transition group-hover:scale-105">
                                  <Icon size={19} aria-hidden="true" />
                                  {badge ? <span className="absolute -right-1.5 -top-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-[var(--red)] px-1 text-[9px] font-extrabold text-white">{badge}</span> : null}
                                </span>
                                <span className="w-full truncate text-[10px] font-bold leading-tight text-[var(--dim)]">{label}</span>
                              </button>
                            ))}
                          </div>

                          <div className="px-2 py-1">
                            {user.accountType === "company" && (
                              <>
                                <button type="button" role="menuitem" onClick={() => go({ name: "publish" })} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] active:scale-[0.99]">
                                  <PlusCircle size={17} className="shrink-0 text-[var(--dim)]" aria-hidden="true" /> {t("menu.publishRequest")}
                                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-[var(--accent-strong)]">SOLICITUD</span>
                                  <ChevronDown size={14} className="ml-auto -rotate-90 text-[var(--faint)]" aria-hidden="true" />
                                </button>
                                <button type="button" role="menuitem" onClick={() => go({ name: "publishProject" })} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] active:scale-[0.99]">
                                  <Briefcase size={17} className="shrink-0 text-[var(--dim)]" aria-hidden="true" /> {t("menu.publishProject")}
                                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-[var(--accent-strong)]">PROYECTO</span>
                                  <ChevronDown size={14} className="ml-auto -rotate-90 text-[var(--faint)]" aria-hidden="true" />
                                </button>
                              </>
                            )}
                            {[
                              { label: t("menu.bookings"), Icon: CalendarClock, r: { name: "bookings" } as Route },
                              { label: t("menu.favorites"), Icon: Heart, r: { name: "favorites" } as Route },
                              { label: t("menu.payments"), Icon: FileText, r: { name: "payments" } as Route },
                              { label: t("menu.wallet"), Icon: Wallet, r: { name: "wallet" } as Route },
                              { label: t("menu.accounting"), Icon: FileText, r: { name: "accounting" } as Route },
                              { label: t("menu.billing"), Icon: Receipt, r: { name: "billing" } as Route },
                              { label: t("menu.profile"), Icon: User, r: { name: "profileEdit" } as Route },
                              { label: t("menu.membership"), Icon: ShieldCheck, r: { name: "membership" } as Route },
                              { label: t("menu.verified"), Icon: ShieldCheck, r: { name: "verification" } as Route },
                              { label: t("menu.account"), Icon: Settings, r: { name: "account" } as Route },
                              { label: t("nav.stories"), Icon: Play, r: { name: "stories" } as Route },
                              { label: t("menu.contests"), Icon: Trophy, r: { name: "contests" } as Route },
                              ...(isAdmin ? [{ label: t("menu.admin"), Icon: ShieldCheck, r: { name: "admin" } as Route }] : []),
                              ...(user.isSuperAdmin ? [{ label: user.email === "ceo@kyva.agency" ? "CEO (/ddadmin)" : "Súper Admin (/ddadmin)", Icon: ShieldCheck, r: { name: "superadmin" } as Route }] : []),
                            ].map(({ label, Icon, r }) => (
                              <button key={label} type="button" role="menuitem" onClick={() => go(r)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] active:scale-[0.99]">
                                <Icon size={17} className="shrink-0 text-[var(--dim)]" aria-hidden="true" /> {label}
                                <ChevronDown size={14} className="ml-auto -rotate-90 text-[var(--faint)]" aria-hidden="true" />
                              </button>
                            ))}
                          </div>

                          <div className="mx-5 mt-1 space-y-2.5 border-t border-[var(--border)] pb-1 pt-3.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[var(--dim)]">{t("theme.label")}</span>
                              <ThemeToggle value={theme} onChange={setTheme} />
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-[var(--dim)]">{t("lang.label")}</span>
                              <LanguageToggle value={lang} onChange={setLang} />
                            </div>
                          </div>

                          {/* Logout gets its own breathing room: a padded
                              footer zone with the action as an inset row,
                              never flush against the sheet's bottom edge. */}
                          <div className="border-t border-[var(--border)] px-3 pb-4 pt-3">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => { setMenuOpen(false); setUser(null); }}
                              className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-bold text-[var(--red)] transition hover:bg-[var(--red-soft)] active:scale-[0.99]"
                            >
                              <LogOut size={16} aria-hidden="true" /> {t("menu.logout")}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <button type="button" onClick={() => go({ name: "login" })} className="whitespace-nowrap rounded-full px-2 py-2 text-[13px] font-bold text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] sm:px-3 sm:text-sm">
                  {t("nav.login")}
                </button>
                <button type="button" onClick={() => go({ name: "register" })} className="whitespace-nowrap rounded-full bg-[var(--accent)] px-3 py-2 text-[13px] font-bold text-white shadow-[0_8px_20px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-95 sm:px-4 sm:py-2.5 sm:text-sm">
                  {t("nav.register")}
                </button>
              </>
            )}
          </div>
        </div>
        {/* No second gradient line along the header's bottom edge:
            the brand carries exactly ONE gradient line — the blue
            hairline under the wordmark itself (.logo-live::after). */}
      </header>

      {/* Mobile bottom clearance (2026-12-09): the fixed stack on
          phones is the bottom nav (56px bar + 16px offset +
          safe-area) PLUS the KUBI dock perched above it (56px
          medallion + 8px gap) — up to ~170px + safe-area of
          floating chrome over the viewport's bottom edge. The old
          pb-32/pb-28 (128/112px) cleared the nav alone, so content
          at the tail of a page — and anything scrolling under the
          dock — ended up half-hidden behind the bar/dock on phones
          with a home indicator. 12rem + safe-area clears the whole
          stack with margin on every phone; desktop keeps no bottom
          padding (the nav and the dock never render at lg). */}
      <main className="clip-x flex-1 pb-[calc(12rem+env(safe-area-inset-bottom,0px))] lg:pb-0">
        {route.name === "home" && <Landing shell={shell} />}
        {route.name === "aimatch" && <AiMatch shell={shell} />}
        {route.name === "stories" && <SuccessStories shell={shell} />}
        {route.name === "story" && <StoryDetail shell={shell} storyId={route.storyId} />}
        {route.name === "explore" && <Explore shell={shell} initialQuery={route.query ?? ""} initialCategory={route.category ?? ""} initialSubcategory={route.subcategory ?? ""} focus={route.focus} key={`${route.query ?? ""}|${route.category ?? ""}|${route.subcategory ?? ""}|${route.focus ?? ""}`} />}
        {route.name === "professional" && <ProfessionalPage shell={shell} profileId={route.profileId} />}
        {route.name === "requests" && <RequestsBoard shell={shell} initialCategory={route.category ?? ""} />}
        {route.name === "request" && <RequestDetail shell={shell} requestId={route.requestId} />}
        {route.name === "contests" && <ContestsBoard shell={shell} />}
        {route.name === "contest" && <ContestDetail shell={shell} contestId={route.contestId} />}
        {route.name === "publishContest" && (user ? <PublishContest shell={shell} /> : <Login shell={shell} />)}
        {route.name === "plans" && <Plans shell={shell} />}
        {route.name === "support" && <SupportPage shell={shell} />}
        {route.name === "contact" && <ContactPage shell={shell} />}
        {route.name === "guarantee" && <GuaranteePage shell={shell} />}
        {route.name === "terms" && <TermsPage shell={shell} />}
        {route.name === "help" && <Help shell={shell} />}
        {route.name === "login" && <Login shell={shell} />}
        {route.name === "suspended" && <SuspendedAccount shell={shell} userId={route.userId} />}
        {route.name === "ban-appeal" && <BanAppeal shell={shell} />}
        {route.name === "forgot" && <ForgotPassword shell={shell} />}
        {route.name === "register" && <Register shell={shell} />}
        {/* The bare "publish" route respects the current role: a
            professional in professional mode gets the project form,
            a client (or a company in client mode) the request form.
            Companies reach each form explicitly from their panel
            (see the company switcher), never through this bare route
            alone. */}
        {route.name === "publish" && (shell.mode === "professional" ? <PublishProject shell={shell} /> : <PublishRequest shell={shell} />)}
        {route.name === "publishProject" && (user ? <PublishProject shell={shell} /> : <Login shell={shell} />)}
        {route.name === "dashboard" && (user ? <Dashboard shell={shell} /> : <Login shell={shell} />)}
        {route.name === "chat" && (user ? <Chat shell={shell} conversationId={route.conversationId} /> : <Login shell={shell} />)}
        {route.name === "contracts" && (user ? <Contracts shell={shell} contractId={route.contractId} /> : <Login shell={shell} />)}
        {route.name === "bookings" && (user ? <Bookings shell={shell} /> : <Login shell={shell} />)}
        {route.name === "payments" && (user ? <MyPayments shell={shell} /> : <Login shell={shell} />)}
        {route.name === "wallet" && (user ? <WalletView shell={shell} /> : <Login shell={shell} />)}
        {route.name === "accounting" && (user ? <Accounting shell={shell} /> : <Login shell={shell} />)}
        {route.name === "billing" && (user ? <Billing shell={shell} /> : <Login shell={shell} />)}
        {route.name === "favorites" && (user ? <Favorites shell={shell} /> : <Login shell={shell} />)}
        {route.name === "notifications" && (user ? <Notifications shell={shell} /> : <Login shell={shell} />)}
        {route.name === "membership" && (user ? <Membership shell={shell} /> : <Login shell={shell} />)}
        {route.name === "checkout" && (user ? <Checkout shell={shell} kind={route.kind} contractId={route.contractId} plan={route.plan} title={route.title} amount={route.amount} /> : <Login shell={shell} />)}
        {route.name === "profileEdit" && (user ? <ProfileEdit shell={shell} /> : <Login shell={shell} />)}
        {route.name === "verification" && (user ? <Verification shell={shell} /> : <Login shell={shell} />)}
        {route.name === "account" && (user ? <Account shell={shell} /> : <Login shell={shell} />)}
        {route.name === "apiKeys" && (user ? <ApiKeysPanel shell={shell} /> : <Login shell={shell} />)}
        {route.name === "apiDocs" && <ApiDocsPage shell={shell} />}
        {route.name === "admin-login" && <AdminLogin shell={shell} />}
        {route.name === "admin" && (user ? <Admin shell={shell} /> : <AdminLogin shell={shell} />)}
        {route.name === "superadmin-login" && (user?.isSuperAdmin ? (
          <SuperAdmin shell={shell} />
        ) : userId > 0 && session.isPending ? (
          // A direct /ddadmin load restores the session first: while it
          // is still resolving, show only a neutral check line — never
          // the activation door, which belongs to accounts that truly
          // have no password yet. Once the session settles, an active
          // super admin sees the panel and everyone else sees the door.
          <p className="mx-auto max-w-6xl px-4 py-10 text-sm text-[var(--dim)]">{t("superlogin.loading")}</p>
        ) : (
          <SuperAdminLogin shell={shell} />
        ))}
        {route.name === "superadmin" && (user?.isSuperAdmin ? <SuperAdmin shell={shell} /> : <SuperAdminLogin shell={shell} />)}
      </main>

      <footer className="border-t border-[var(--border)] bg-[var(--navy)] pb-[calc(12rem+env(safe-area-inset-bottom,0px))] text-white lg:pb-0">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Logo light />
            <p className="mt-3 text-sm leading-relaxed text-white/65">{cmsText("footer.tagline", t("footer.tagline"))}</p>
          </div>
          <nav aria-label={t("footer.marketplace")}>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-white/50">{t("footer.marketplace")}</p>
            <ul className="mt-3 space-y-2 text-sm font-semibold">
              <li><button type="button" onClick={() => go({ name: "explore" })} className="py-1 text-white/80 hover:text-white">{t("footer.explore")}</button></li>
              <li><button type="button" onClick={() => go({ name: "requests" })} className="py-1 text-white/80 hover:text-white">{t("footer.requests")}</button></li>
              <li><button type="button" onClick={() => go({ name: "contests" })} className="py-1 text-white/80 hover:text-white">{t("nav.contests")}</button></li>
              <li><button type="button" onClick={() => go({ name: "publish" })} className="py-1 text-white/80 hover:text-white">{t("footer.publish")}</button></li>
              {user?.accountType === "company" && (
                <li><button type="button" onClick={() => go({ name: "publishProject" })} className="py-1 text-white/80 hover:text-white">{t("footer.publishProject")}</button></li>
              )}
              <li><button type="button" onClick={() => go({ name: "plans" })} className="py-1 text-white/80 hover:text-white">{t("footer.plans")}</button></li>
              <li><button type="button" onClick={() => go({ name: "stories" })} className="py-1 text-white/80 hover:text-white">{t("nav.stories")}</button></li>
            </ul>
          </nav>
          <nav aria-label={t("footer.trust")}>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-white/50">{t("footer.trust")}</p>
            <ul className="mt-3 space-y-2 text-sm font-semibold">
              <li><button type="button" onClick={() => go({ name: "guarantee" })} className="py-1 text-white/80 hover:text-white">{t("nav.guarantee")}</button></li>
              <li><button type="button" onClick={() => go({ name: "support" })} className="py-1 text-white/80 hover:text-white">{t("footer.support")}</button></li>
              <li><button type="button" onClick={() => go({ name: "contact" })} className="py-1 text-white/80 hover:text-white">{t("nav.contact")}</button></li>
              <li><button type="button" onClick={() => go({ name: "verification" })} className="py-1 text-white/80 hover:text-white">{t("footer.verified")}</button></li>
              <li><button type="button" onClick={() => go({ name: "help" })} className="py-1 text-white/80 hover:text-white">{t("footer.payHelp")}</button></li>
              <li><button type="button" onClick={() => go({ name: "help" })} className="py-1 text-white/80 hover:text-white">{t("footer.helpCenter")}</button></li>
              <li><button type="button" onClick={() => go({ name: "terms" })} className="py-1 text-white/80 hover:text-white">{t("nav.terms")}</button></li>
              <li><button type="button" onClick={() => go({ name: "apiDocs" })} className="py-1 text-white/80 hover:text-white">{t("footer.api")}</button></li>
            </ul>
          </nav>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-white/50">{t("footer.prefs")}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ThemeToggle value={theme} onChange={setTheme} dark />
              <LanguageToggle value={lang} onChange={setLang} dark />
            </div>
            <p className="mt-4 text-sm leading-relaxed text-white/65">{t("footer.aboutBody")}</p>
            <div className="mt-5 rounded-2xl border border-white/15 bg-white/5 p-4">
              <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-white/50">{t("ceo.label")}</p>
              <p className="mt-2 text-sm font-extrabold text-white">{t("ceo.name")}</p>
              <p className="text-xs font-semibold text-white/70">{t("ceo.title")} · {t("ceo.role")}</p>
              <p className="mt-2 text-xs leading-relaxed text-white/60">{t("ceo.emailNote")}</p>
              <a
                href="mailto:dilanduranmtz@gmail.com"
                className="mt-1 inline-block break-all text-sm font-bold text-white underline decoration-white/40 underline-offset-2 hover:text-white"
              >
                dilanduranmtz@gmail.com
              </a>
            </div>
          </div>
        </div>
        <div className="border-t border-white/10 py-4 text-center text-xs text-white/45">
          {t("footer.rights")}
        </div>
      </footer>

      {/* KYVA AI MATCH floating button (DESKTOP) — AI MATCH leaves
          the menus but stays one tap away: a liquid-glass pill
          floating bottom-right, ALWAYS visible at lg widths on every
          route that does not hide it (STORIES included), and clear of
          the routes whose own bottom action bar owns the edge (case
          and professional detail, chat composer, checkout). On phones
          the pill itself never renders — KUBI carries the shortcut
          as a slot inside the mobile bottom nav instead (2026-12-09,
          ronda 2: the floating medallion above the bar covered card
          prices and trust lines at every scroll position). */}
      {!menuOpen && !splash && !AI_MATCH_HIDDEN_ROUTES.includes(route.name) && (
        <button
          type="button"
          onClick={() => go({ name: "aimatch" })}
          aria-label={t("fab.openAimatch")}
          className="fab-match fab-pulse glass-strong fixed z-40 hidden items-center gap-2 rounded-full py-2 pl-2 pr-4 transition duration-500 hover:scale-[1.04] active:scale-95 lg:flex"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,var(--accent),#7fb0ff)] text-white shadow-[0_8px_18px_rgba(36,107,253,0.45)]">
            <Sparkles size={17} aria-hidden="true" />
          </span>
          <span className="text-left leading-tight">
            <span className="block text-[13px] font-extrabold tracking-tight text-[var(--text)]">AI MATCH</span>
            <span className="block text-[10px] font-bold text-[var(--dim)]">{t("fab.aimatchSub")}</span>
          </span>
        </button>
      )}

      {/* Mobile floating glass navigation — raised 16px above the safe
          area (pb-safe-offset-4), slides away on detail routes (whose
          own action bar owns the bottom edge) AND at the very top of
          a page (kubiDocked): until the reader has scrolled 160px
          the pill would float over the first screen's calls to
          action, so it stays tucked away (2026-12-09, ronda 2).
          KUBI rides INSIDE the bar as its sixth slot — a floating
          medallion above the bar covered card prices ("DESDE MX$350")
          and the ends of trust lines at every scroll position, and
          the only place that never holds page content is the bar
          itself. He keeps his shortcut (AI MATCH) and his perch at
          the right-hand seam (between Mensajes and Ayuda), now
          fully inside the pill, so he can never cover a card or a
          line of text again. Active slot carries px-4 (16px) side
          padding (2026-12-10): the bar is flex with content-sized
          slots (not a 6-col grid) so the padded pill never truncates
          its label at 390px. */}
      <nav
        className={`fixed inset-x-0 bottom-0 z-40 px-4 pb-safe-offset-4 transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] lg:hidden ${navHidden || !kubiDocked ? "pointer-events-none translate-y-[135%] opacity-0" : ""}`}
        aria-label={t("nav.mobile")}
        aria-hidden={navHidden || !kubiDocked}
        inert={navHidden || !kubiDocked}
      >
        <div className="glass-strong mx-auto flex h-14 max-w-[26rem] items-center justify-between rounded-full px-2 shadow-[0_18px_40px_rgba(16,24,32,0.22)]">
          {[
            { label: t("navm.home"), Icon: Home, r: { name: "home" } as Route, active: route.name === "home" },
            { label: t("navm.explore"), Icon: Search, r: { name: "explore" } as Route, active: route.name === "explore" },
            { label: t("navm.stories"), Icon: Play, r: { name: "stories" } as Route, active: route.name === "stories" || route.name === "story" },
            { label: t("navm.messages"), Icon: MessageCircle, r: { name: "chat" } as Route, active: route.name === "chat", badge: unreadM },
            { label: "AI MATCH", img: cmsImage("img.kubi", kubi), r: { name: "aimatch" } as Route, active: route.name === "aimatch" },
            { label: user ? t("navm.panel") : t("navm.help"), Icon: user ? LayoutDashboard : HelpCircle, r: (user ? { name: "dashboard" } : { name: "help" }) as Route, active: route.name === "dashboard" || (!user && route.name === "help") },
          ].map(({ label, Icon, img, r, active, badge }) => (
            <button
              key={label}
              type="button"
              onClick={() => go(r)}
              aria-current={active ? "page" : undefined}
              aria-label={label}
              className={`relative flex h-11 shrink-0 flex-col items-center justify-center gap-[3px] rounded-full transition active:scale-95 ${active ? "bg-[var(--navy)] px-4 text-white shadow-[0_8px_18px_rgba(16,24,32,0.3)]" : "px-0.5 text-[var(--faint)]"}`}
            >
              {img ? (
                <img src={img} alt="" aria-hidden="true" draggable={false} className="h-6 w-6 rounded-full object-cover object-[50%_12%] ring-1 ring-white/70" />
              ) : Icon ? (
                <Icon size={19} aria-hidden="true" />
              ) : null}
              <span className="max-w-full truncate whitespace-nowrap text-[10px] font-bold leading-none">{label}</span>
              {badge ? <span className="absolute right-[18%] top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--accent)] px-1 text-[9px] font-extrabold text-white">{badge}</span> : null}
            </button>
          ))}
        </div>
      </nav>

      {/* New KYVA CONNECT message popup — lives above everything
          except dialogs, bottom-right on desktop and floating clear
          of the mobile bottom navigation on phones. */}
      {user && (
        <NewMessagePopups
          userId={user.id}
          viewingConversationId={route.name === "chat" ? (route.conversationId ?? null) : null}
          onOpen={(conversationId) => go({ name: "chat", conversationId })}
        />
      )}
    </div>
  );
}
