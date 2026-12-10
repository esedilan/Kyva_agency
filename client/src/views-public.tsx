// Public surfaces: landing, marketplace explorer, professional profiles,
// request board + detail, plans, help, and auth screens.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, Award, BadgeCheck, BellRing, Bookmark, Building2, CalendarClock, Check, Clock, CreditCard, Crown, Download, Eye, FileCheck2, FileText, Globe, HandHeart, Handshake, Heart, Landmark, Lock,
Mail, MapPin, Megaphone, MessageCircle, Paperclip, Play, PlusCircle, RefreshCw, Repeat, Scale, Search, Send, ShieldCheck, SlidersHorizontal, Sparkles, Star, Trash2, TriangleAlert, Users, Wallet, X, Zap,
} from "lucide-react";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { api, clearSessionToken, storeSessionToken, type ApiResponse } from "./api";
import type { Shell } from "./types";
import {
Avatar, AttachmentGallery, AttachmentPicker, Chip, CountUp, DragRail, EmptyState, FIELDS, Kubi, LevelBadge, Logo, PasswordChecklist, PasswordField, PlanFlowStepper, ShareButtons, availabilityInfo, modalityLabel,
ProCard, RequestCard, Reveal, Stars, TrustPassport, urgencyLabel, passwordMeetsPolicy,
VerifiedBadges, fmtDate, fmtSize, money, money2, moneyShort, useParallax, useTopOnSwap, COUNTRIES, placeLabel, type Profile
} from "./ui";
import { categoryImage, heroPros, phone3d, shield3d } from "./catimg";
import { cmsHidden, cmsImage, cmsText } from "./cms";
import { syncChatKeyBackup } from "./e2ee";
import { t } from "./i18n";

// ---------------- Discover home (search-first, Airbnb / Fever style) ----------------

/** Light supply card for the hero orbit (a real verified professional). */
function HeroProCard({ profile, onOpen, className = "", style }: { profile: Profile; onOpen: (id: number) => void; className?: string; style?: CSSProperties }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(profile.id)}
      style={style}
      className={`block w-full rounded-[22px] border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-[0_20px_44px_rgba(16,24,32,0.16)] transition hover:shadow-[0_28px_56px_rgba(16,24,32,0.22)] active:scale-[0.98] ${className}`}
      aria-label={`${profile.businessName || profile.ownerName} — ${profile.category}`}
    >
      <span className="flex items-center gap-3">
        <Avatar name={profile.businessName || profile.ownerName} size={42} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 truncate text-sm font-extrabold text-[var(--text)]">
            <span className="truncate">{profile.businessName || profile.ownerName}</span>
            {profile.credentialsReviewed && <BadgeCheck size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" />}
          </span>
          <span className="block truncate text-xs font-medium text-[var(--dim)]">{profile.headline}</span>
        </span>
      </span>
      {profile.skillLevel && (
        <span className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <LevelBadge profile={profile} size="sm" />
        </span>
      )}
      <span className="mt-3 flex items-center justify-between gap-2">
        <span className="truncate rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--accent)]">{profile.category}</span>
        <span className="shrink-0 text-xs font-semibold text-[var(--dim)]">
          {t("common.from")} <span className="text-sm font-extrabold text-[var(--text)]">{moneyShort(profile.priceFrom)}</span>
        </span>
      </span>
      {profile.rating !== null && (
        <span className="mt-2.5 flex items-center gap-1.5">
          <Stars value={profile.rating} size={12} />
          <span className="text-xs font-bold text-[var(--text)]">{profile.rating.toFixed(1)}</span>
          <span className="text-[11px] font-medium text-[var(--faint)]">({profile.reviewCount})</span>
        </span>
      )}
    </button>
  );
}

/** Light live-demand card for the hero orbit (a real open request). */
function HeroRequestCard({ request, onOpen, className = "", style }: { request: { id: number; title: string; category: string; location: string; proposalCount: number }; onOpen: () => void; className?: string; style?: CSSProperties }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      style={style}
      className={`block w-full rounded-[22px] border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-[0_20px_44px_rgba(16,24,32,0.16)] transition hover:shadow-[0_28px_56px_rgba(16,24,32,0.22)] active:scale-[0.98] ${className}`}
      aria-label={`${t("hero.demandLive")}: ${request.title}`}
    >
      <span className="line-clamp-2 block text-sm font-extrabold leading-snug text-[var(--text)]">{request.title}</span>
      <span className="mt-2 block truncate text-xs font-medium text-[var(--dim)]">
        {request.category} · {request.location || "México"}
      </span>
      <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--green)]">
        {request.proposalCount} {t("hero.proposalsWord")}
      </span>
    </button>
  );
}

export function Landing({ shell }: { shell: Shell }) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [q, setQ] = useState("");
  // Pointer parallax: the orbit glow, the photo shapes and the floating
  // real cards sit at different depths and lean with the visitor's
  // cursor. Fine pointers only, transform-only, off with reduced motion.
  const heroRef = useRef<HTMLElement | null>(null);
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const onHeroPointer = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = heroRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    setTilt({ x: (e.clientX - r.left) / r.width - 0.5, y: (e.clientY - r.top) / r.height - 0.5 });
  };

  // The radial glow around the composer breathes harder while the
  // visitor is writing in it.
  const [composerFocus, setComposerFocus] = useState(false);

  // Live-demand ticker: real open requests rotate through the hero.
  const liveRequests = boot.data?.latestRequests ?? [];
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (liveRequests.length < 2) return;
    const id = window.setInterval(() => setTick((v) => v + 1), 3600);
    return () => window.clearInterval(id);
  }, [liveRequests.length]);
  const tickerRequest = liveRequests.length > 0 ? liveRequests[tick % liveRequests.length] : undefined;
  const heroPro = boot.data?.featured.find((p) => p.credentialsReviewed) ?? boot.data?.featured[0];
  const heroRequest = liveRequests[0];

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    shell.go({ name: "explore", query: q });
  };

  const available = (boot.data?.featured ?? []).filter((p) => p.availableToday);
  const railPros = available.length >= 3 ? available : (boot.data?.featured ?? []);
  const support = useQuery({ queryKey: ["supportInfo"], queryFn: () => api.supportInfo({}) });

  return (
    <div className="clip-x mx-auto max-w-6xl px-4">
      {/* THE ORBIT — the hero rebuilt from the owner's three references,
          with NO navy panel and NO dark background: the page stays light
          and serious (CyberNest restraint, faint isometric grid), the
          slogan is set in monumental condensed type with an editorial
          photo pill inside the headline (Upfluence), and the search is
          an AI composer (Luminai) from which a blue radial circle
          radiates across the full width — a breathing glow plus sonar
          rings that keep expanding out of the search bar. Real demand
          and real verified supply float over an editorial photo strip
          of real categories. Everything moves, everything is tappable,
          and every card and number is a live platform record. */}
      <section
        ref={heroRef}
        onPointerMove={onHeroPointer}
        onPointerLeave={() => setTilt({ x: 0, y: 0 })}
        className="clip-x relative mt-3 sm:mt-5"
        aria-label={t("hero.mainSearch")}
      >
        <div className="iso-grid absolute inset-x-0 top-0 h-[430px]" aria-hidden="true" />

        <div className="relative mx-auto max-w-3xl pt-8 text-center sm:pt-12">
          <button
            type="button"
            onClick={() => shell.go({ name: "aimatch" })}
            className="kyva-rise inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] py-2 pl-2.5 pr-4 text-xs font-extrabold text-[var(--text)] shadow-[0_6px_18px_rgba(16,24,32,0.08)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
          >
            <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--accent)] text-white">
              <Sparkles size={11} aria-hidden="true" />
            </span>
            {cmsText("home.hero.kubiCta", t("hero.kubiCta"))}
            <ArrowRight size={13} className="text-[var(--faint)]" aria-hidden="true" />
          </button>

          <h1 className="hero-title kyva-rise mt-6" style={{ animationDelay: "60ms" }}>
            <span className="font-display block text-[56px] uppercase leading-[0.98] text-[var(--text)] sm:text-[94px] lg:text-[104px]">
              {cmsText("home.hero.supply", t("hero.supplyWord"))}
              <span className="mx-2 inline-block h-[0.52em] w-[1.35em] overflow-hidden rounded-full align-[-0.06em] shadow-[0_10px_24px_rgba(16,24,32,0.25)] ring-1 ring-black/10 sm:mx-3" aria-hidden="true">
                <img src={cmsImage("img.hero.photo", heroPros)} alt="" className="h-full w-full object-cover" />
              </span>
            </span>
            <span className="serif-accent my-1 block text-[27px] leading-tight text-[var(--dim)] sm:my-1.5 sm:text-[38px]">
              {cmsText("home.hero.meets", t("hero.meetsLine"))}
            </span>
            <span className="font-display block text-[56px] uppercase leading-[0.98] text-[var(--text)] sm:text-[94px] lg:text-[104px]">
              {cmsText("home.hero.demand", t("hero.demandWord"))}<span className="text-[var(--accent)]">.</span>
            </span>
          </h1>
          <p className="hero-subtitle kyva-rise mx-auto mt-5 max-w-xl text-[15px] font-medium leading-relaxed text-[var(--dim)] sm:text-base" style={{ animationDelay: "120ms" }}>
            {cmsText("home.hero.subtitle", t("hero.subtitle"))}
          </p>
        </div>

        {/* THE SEARCH ORBIT — a blue circle radiates out of the composer:
            a breathing radial glow and sonar rings expanding across the
            full width, leaning with the pointer and swelling on focus.
            The layer is a TRUE SQUARE (aspect-square) sized in viewport
            units, its gradient is drawn `closest-side` so it completes
            — fully transparent — inside its own box, the rings are sized
            as a fraction of the square so they expand WITHIN the circle,
            and the whole layer wears a radial mask (.orbit-mask) that
            dissolves it before any edge: the circle is never sliced by
            its container or by the section clip, on any phone. */}
        <div className="relative mx-auto mt-11 max-w-2xl sm:mt-14">
          <div
            aria-hidden="true"
            className="orbit-mask pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[min(120vw,880px)]"
            style={{
              transform: `translate(-50%, -50%) translate3d(${tilt.x * -22}px, ${tilt.y * -16}px, 0) scale(${composerFocus ? 1.07 : 1})`,
              opacity: composerFocus ? 1 : 0.88,
              transition: "transform 0.5s ease-out, opacity 0.5s ease-out",
            }}
          >
            <div
              className="orbit-glow absolute left-1/2 top-1/2 h-full w-full rounded-full"
              style={{
                background:
                  "radial-gradient(circle closest-side, rgba(36,107,253,0.36) 0%, rgba(36,107,253,0.17) 42%, rgba(36,107,253,0.05) 63%, transparent 78%)",
              }}
            />
            <span className="orbit-ring absolute left-1/2 top-1/2 aspect-square w-[66%] rounded-full border-2 border-[rgba(36,107,253,0.45)]" />
            <span className="orbit-ring orbit-ring-2 absolute left-1/2 top-1/2 aspect-square w-[66%] rounded-full border-2 border-[rgba(36,107,253,0.45)]" />
            <span className="orbit-ring orbit-ring-3 absolute left-1/2 top-1/2 aspect-square w-[66%] rounded-full border border-[rgba(36,107,253,0.35)]" />
          </div>

          {/* AI COMPOSER — Luminai-style prompt bar: describe the need in
              plain words, jump to AI MATCH, or search by keyword. */}
          <form
            onSubmit={submitSearch}
            className="kyva-rise relative rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-2.5 text-left shadow-[0_24px_60px_rgba(16,24,32,0.16)]"
            style={{ animationDelay: "180ms" }}
          >
            <div className="flex items-center gap-2.5 pl-1.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                <Sparkles size={18} aria-hidden="true" />
              </span>
              <label htmlFor="hero-search" className="sr-only">{t("hero.composerLabel")}</label>
              <input
                id="hero-search"
                {...FIELDS.searchProfessionals.query}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onFocus={() => setComposerFocus(true)}
                onBlur={() => setComposerFocus(false)}
                placeholder={t("hero.composerPlaceholder")}
                className="min-w-0 flex-1 bg-transparent py-2 text-[15px] font-semibold text-[var(--text)] outline-none placeholder:font-medium placeholder:text-[var(--faint)]"
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-[var(--border)] px-1.5 pt-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shell.go({ name: "aimatch" })}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3.5 py-2 text-xs font-extrabold text-white shadow-[0_8px_20px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95"
                >
                  <Sparkles size={13} aria-hidden="true" /> AI MATCH
                </button>
                <button
                  type="button"
                  onClick={() => shell.go({ name: "publish" })}
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-bold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]"
                >
                  <PlusCircle size={15} aria-hidden="true" /> {t("hero.publish")}
                </button>
              </div>
              <button
                type="submit"
                aria-label={t("hero.sendLabel")}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white shadow-[0_10px_24px_rgba(36,107,253,0.45)] transition hover:opacity-90 active:scale-95"
              >
                <ArrowUp size={19} aria-hidden="true" />
              </button>
            </div>
          </form>

          {/* QUICK SEARCHES — real categories, one tap to results */}
          <div className="kyva-rise relative mt-5 flex flex-wrap items-center justify-center gap-2" style={{ animationDelay: "230ms" }}>
            <span className="text-xs font-bold text-[var(--dim)]">{t("hero.quickLabel")}</span>
            {boot.data
              ? boot.data.categories.slice(0, 5).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => shell.go({ name: "explore", category: c.name })}
                    className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-bold text-[var(--text)] shadow-[0_4px_12px_rgba(16,24,32,0.06)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
                  >
                    {c.name}
                  </button>
                ))
              : [0, 1, 2].map((i) => (
                  <span key={i} className="shimmer block h-8 w-24 rounded-full" aria-hidden="true" />
                ))}
          </div>

          {/* LIVE-DEMAND TICKER — real open requests, rotating */}
          {tickerRequest && (
            <div className="kyva-rise relative mt-5 flex justify-center" style={{ animationDelay: "270ms" }}>
              <button
                type="button"
                onClick={() => shell.go({ name: "requests" })}
                className="flex min-w-0 items-center gap-2 rounded-full py-1.5 pl-2 pr-3 text-left transition hover:bg-[var(--surface-2)] active:scale-[0.98]"
                aria-label={`${t("hero.demandLive")}: ${tickerRequest.title}`}
              >
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#20a47a] opacity-70" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#20a47a]" />
                </span>
                <span className="shrink-0 text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--green)]">{t("hero.demandLive")}</span>
                <span key={tickerRequest.id} className="ticker-in min-w-0 max-w-[62vw] truncate text-[13px] font-semibold text-[var(--text)] sm:max-w-md">
                  {tickerRequest.title}
                </span>
              </button>
            </div>
          )}

          <div className="kyva-rise relative mt-6 flex flex-wrap items-center justify-center gap-2.5" style={{ animationDelay: "310ms" }}>
            <button
              type="button"
              onClick={() => shell.go({ name: "explore" })}
              className="rounded-full bg-[var(--text)] px-5 py-3 text-sm font-extrabold text-[var(--bg)] shadow-[0_12px_26px_rgba(16,24,32,0.25)] transition hover:opacity-90 active:scale-95"
            >
              {t("hero.findPro")}
            </button>
            <button
              type="button"
              onClick={() => (shell.user ? shell.go({ name: "publishProject" }) : shell.go({ name: "register" }))}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
            >
              {t("hero.offerServices")}
            </button>
          </div>
        </div>

        {/* REAL NUMBERS — Luminai-style stat row on the light page.
            Every value comes from the live database via bootstrap
            counts (never marketing targets): active professionals,
            real reviews from completed contracts only, satisfaction
            averaged from those real reviews — with an honest empty
            state while there are no reviews yet — and real company
            accounts. No "+" rounding, no invented percentages. */}
        {boot.data ? (
          <dl className="kyva-rise relative mx-auto mt-12 grid max-w-4xl grid-cols-2 gap-x-4 gap-y-6 border-t border-[var(--border)] pt-7 sm:grid-cols-4" style={{ animationDelay: "200ms" }} aria-label={t("hero.numbersLabel")}>
            <div className="text-center">
              <dd className="flex items-center justify-center gap-2 text-[32px] font-extrabold leading-none text-[var(--text)]">
                <Users size={19} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <CountUp value={boot.data.counts.professionals} />
              </dd>
              <dt className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{t("hero.professionals")}</dt>
            </div>
            <div className="text-center">
              <dd className="flex items-center justify-center gap-2 text-[32px] font-extrabold leading-none text-[var(--text)]">
                <Star size={19} className="shrink-0 fill-[#e8a33d] text-[#e8a33d]" aria-hidden="true" />
                <CountUp value={boot.data.counts.reviews} />
              </dd>
              <dt className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{t("hero.reviews")}</dt>
            </div>
            <div className="text-center">
              {boot.data.counts.satisfactionPct !== null ? (
                <>
                  <dd className="flex items-center justify-center gap-2 text-[32px] font-extrabold leading-none text-[var(--text)]">
                    <BadgeCheck size={19} className="shrink-0 text-[var(--green)]" aria-hidden="true" />
                    {boot.data.counts.satisfactionPct}%
                  </dd>
                  <dt className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{t("hero.satisfaction")}</dt>
                </>
              ) : (
                <>
                  <dd className="flex min-h-8 items-center justify-center text-[15px] font-extrabold leading-tight text-[var(--text)]">
                    {t("hero.noRatingsYet")}
                  </dd>
                  <dt className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{t("hero.satisfaction")}</dt>
                </>
              )}
            </div>
            <div className="text-center">
              <dd className="flex items-center justify-center gap-2 text-[32px] font-extrabold leading-none text-[var(--text)]">
                <Building2 size={19} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <CountUp value={boot.data.counts.companies} />
              </dd>
              <dt className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{t("hero.companies")}</dt>
            </div>
          </dl>
        ) : (
          <div className="relative mx-auto mt-12 max-w-4xl border-t border-[var(--border)] pt-7" aria-hidden="true">
            <span className="shimmer mx-auto block h-9 w-2/3 rounded-lg" />
          </div>
        )}

        {/* TRUST STRIP — KYVA's verifiable differentiators, stated plainly */}
        <ul className="kyva-rise relative mt-7 flex flex-wrap items-center justify-center gap-x-7 gap-y-2.5" style={{ animationDelay: "350ms" }}>
          <li className="flex items-center gap-2 text-xs font-bold text-[var(--dim)]">
            <ShieldCheck size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> {t("hero.trustCedula")}
          </li>
          <li className="flex items-center gap-2 text-xs font-bold text-[var(--dim)]">
            <Zap size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /> {t("hero.trustNoCredits")}
          </li>
          <li className="flex items-center gap-2 text-xs font-bold text-[var(--dim)]">
            <Lock size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /> {t("hero.trustNoDataSale")}
          </li>
        </ul>

        {/* PHOTO STRIP — Upfluence-style editorial shapes (card / arch /
            oval) of real categories, leaning at their own angles and
            depths. The strip is pure photography now: the live demand /
            verified supply cards moved OUT of the hero into their own
            "KYVA conecta" stage below, where the connection between
            them is the whole point. */}
        {!cmsHidden("block.home.photostrip") && (
        <div className="relative mx-auto mt-11 max-w-5xl pb-2">
          <div className="relative" aria-label={t("hero.orbitLabel")}>
            <div className="flex items-end justify-center gap-2.5 sm:gap-4" aria-label={t("hero.stripLabel")}>
              {boot.data
                ? boot.data.categories.slice(0, 5).map((c, i) => {
                    const shapes = ["rounded-[26px]", "rounded-t-full rounded-b-[26px]", "rounded-full", "rounded-[26px]", "rounded-t-full rounded-b-[26px]"];
                    const heights = ["h-36 sm:h-56", "h-44 sm:h-64", "h-36 sm:h-56", "h-44 sm:h-64", "h-36 sm:h-56"];
                    const rots = [-2.5, 1.5, 0, -1.5, 2.5];
                    const depths = [10, 18, 6, 18, 10];
                    const depth = depths[i] ?? 10;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => shell.go({ name: "explore", category: c.name })}
                        aria-label={`${t("cats.explore")} ${c.name}`}
                        className={`group relative min-w-0 flex-1 overflow-hidden shadow-[0_18px_36px_rgba(16,24,32,0.22)] ring-1 ring-black/5 transition-shadow duration-500 hover:shadow-[0_26px_48px_rgba(16,24,32,0.3)] ${shapes[i] ?? "rounded-[26px]"} ${heights[i] ?? "h-36"} ${i === 4 ? "hidden sm:block" : ""}`}
                        style={{ transform: `rotate(${rots[i] ?? 0}deg) translate3d(${tilt.x * depth}px, ${tilt.y * depth}px, 0)`, transition: "transform 0.35s ease-out" }}
                      >
                        <img src={categoryImage(c.name, c.slug)} alt="" loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-110" />
                        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0a1120]/85 via-[#0a1120]/35 to-transparent px-1.5 pb-2 pt-7 text-center text-[10px] font-extrabold uppercase leading-tight tracking-wide text-white">
                          {c.name}
                        </span>
                      </button>
                    );
                  })
                : [0, 1, 2, 3].map((i) => (
                    <span key={i} className="shimmer block h-36 flex-1 rounded-[26px]" aria-hidden="true" />
                  ))}
            </div>

          </div>
        </div>
        )}
      </section>

      {/* KYVA CONNECTS — the two real cards that used to float over the
          hero photos now star in their own stage, where they belong:
          a real live demand on one side and a real verified supply on
          the other, sliding in from opposite edges while a pulse of
          light keeps travelling the beam that joins them through the
          KYVA VERIFIED node — KYVA AGENCY visibly making the match.
          Both cards are the same live records, tappable as always. */}
      {!cmsHidden("block.home.connects") && (
      <section aria-labelledby="connect-h" className="pt-12">
        <Reveal>
          <div className="text-center">
            <h2 id="connect-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{cmsText("home.connect.title", t("connect.title"))}</h2>
            <p className="mx-auto mt-1 max-w-xl text-sm leading-relaxed text-[var(--dim)]">{cmsText("home.connect.sub", t("connect.sub"))}</p>
          </div>
        </Reveal>
        <div className="relative mx-auto mt-8 grid max-w-5xl items-center gap-2 lg:grid-cols-[1fr_230px_1fr] lg:gap-0">
          <div className="connect-l min-w-0">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[var(--green)]">
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#20a47a] opacity-70" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#20a47a]" />
              </span>
              {t("hero.demandLive")}
            </p>
            {heroRequest ? (
              <HeroRequestCard request={heroRequest} onOpen={() => shell.go({ name: "requests" })} />
            ) : boot.isPending ? (
              <span className="shimmer block h-28 rounded-[22px]" aria-hidden="true" />
            ) : (
              <button
                type="button"
                onClick={() => shell.go({ name: "publish" })}
                className="block w-full rounded-[22px] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-left text-sm font-semibold leading-relaxed text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
              >
                {t("connect.noDemand")}
              </button>
            )}
          </div>

          {/* The beam + node: horizontal on desktop, vertical on mobile.
              The light pulse never stops travelling it. */}
          <div className="relative flex flex-col items-center py-1 lg:py-0" aria-hidden="true">
            <span className="relative block h-24 w-[3px] overflow-hidden rounded-full bg-[linear-gradient(180deg,rgba(32,164,122,0.35),rgba(36,107,253,0.35))] lg:hidden">
              <span className="connect-beam-dot-v absolute left-0 top-0 h-10 w-full bg-[linear-gradient(180deg,transparent,#246bfd,transparent)]" />
            </span>
            <span className="absolute left-0 right-0 top-1/2 hidden h-[3px] -translate-y-1/2 overflow-hidden rounded-full bg-[linear-gradient(90deg,rgba(32,164,122,0.35),rgba(36,107,253,0.35))] lg:block">
              <span className="connect-beam-dot absolute left-0 top-0 h-full w-16 bg-[linear-gradient(90deg,transparent,#246bfd,transparent)]" />
            </span>
            <span className="relative z-10 my-2 grid h-[74px] w-[74px] shrink-0 place-items-center rounded-full bg-[var(--navy)] text-white shadow-[0_18px_38px_rgba(16,24,32,0.35)] ring-4 ring-[var(--bg)] lg:my-0">
              <span className="absolute inset-0 animate-ping rounded-full bg-[var(--accent)] opacity-15" aria-hidden="true" />
              <ShieldCheck size={30} className="relative text-[#7fe3c3]" aria-hidden="true" />
            </span>
            <span className="relative z-10 mt-2 rounded-full bg-[var(--bg)] px-2 text-center lg:absolute lg:top-[calc(50%+46px)]">
              <span className="block text-[10px] font-extrabold uppercase tracking-[0.2em] text-[var(--text)]">KYVA VERIFIED</span>
              <span className="mt-0.5 block text-[10px] font-semibold text-[var(--dim)]">{t("hero.axisNote")}</span>
            </span>
            <span className="relative mt-2 block h-10 w-[3px] overflow-hidden rounded-full bg-[linear-gradient(180deg,rgba(36,107,253,0.35),rgba(32,164,122,0.35))] lg:hidden">
              <span className="connect-beam-dot-v absolute left-0 top-0 h-8 w-full bg-[linear-gradient(180deg,transparent,#20a47a,transparent)]" style={{ animationDelay: "0.9s" }} />
            </span>
          </div>

          <div className="connect-r min-w-0">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[var(--accent)] lg:justify-end">
              <BadgeCheck size={13} aria-hidden="true" /> {t("hero.supplyLive")}
            </p>
            {heroPro ? (
              <HeroProCard profile={heroPro} onOpen={(id) => shell.go({ name: "professional", profileId: id })} />
            ) : boot.isPending ? (
              <span className="shimmer block h-28 rounded-[22px]" aria-hidden="true" />
            ) : (
              <div className="rounded-[22px] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-sm font-semibold leading-relaxed text-[var(--dim)]">
                {t("connect.noSupply")}
              </div>
            )}
          </div>
        </div>
      </section>
      )}
      {/* CATEGORY SLIDER — unmistakably a slider: a labeled header row
          with real prev / next buttons, snap points, and a progress
          track under the rail. Every item is the SAME fixed geometry
          (84px column, centered 68px circle, a label zone that always
          reserves exactly two lines), so a long category name can no
          longer break the symmetry of the row. */}
      {!cmsHidden("block.home.catslider") && (
      <DragRail controls progress label={t("cats.label")} className="kyva-rise rail-pad-sm -mx-4 mt-6 snap-x gap-2 px-4">
        {boot.data?.categories.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => shell.go({ name: "explore", category: c.name })}
            className="group flex w-[84px] shrink-0 snap-start flex-col items-center text-center"
            aria-label={`${t("cats.explore")} ${c.name}`}
          >
            <span className="block h-[68px] w-[68px] shrink-0 overflow-hidden rounded-full border-2 border-white shadow-[0_8px_20px_rgba(16,24,32,0.16)] ring-1 ring-black/5 transition duration-500 group-hover:scale-105 group-active:scale-95">
              <img src={categoryImage(c.name, c.slug)} alt="" className="h-full w-full object-cover" loading="lazy" />
            </span>
            <span className="mt-2 flex h-[30px] w-full items-start justify-center">
              <span className="line-clamp-2 text-[11px] font-bold leading-tight text-[var(--dim)] transition group-hover:text-[var(--text)]">{c.name}</span>
            </span>
          </button>
        ))}
        {boot.isPending &&
          Array.from({ length: 8 }).map((_, i) => (
            <span key={i} className="flex w-[84px] shrink-0 flex-col items-center" aria-hidden="true">
              <span className="shimmer block h-[68px] w-[68px] shrink-0 rounded-full" />
              <span className="mt-2 flex h-[30px] w-full items-start justify-center">
                <span className="shimmer block h-3 w-12 rounded" />
              </span>
            </span>
          ))}
      </DragRail>
      )}

      {/* LIVE ACTIVITY MARQUEE — real open requests, straight from the board.
          One single control (the whole strip opens the board): the moving
          items themselves are decorative text, never clipped-off buttons. */}
      {!cmsHidden("block.home.marquee") && boot.data && boot.data.latestRequests.length > 0 && (
        <button
          type="button"
          onClick={() => shell.go({ name: "requests" })}
          className="marquee glass kyva-rise mt-4 block w-full overflow-hidden rounded-full py-1 text-left"
          style={{ animationDelay: "240ms" }}
          aria-label={t("home.marqueeLabel")}
        >
          <span className="marquee-track items-center gap-10 pr-10" aria-hidden="true">
            {[...boot.data.latestRequests, ...boot.data.latestRequests].map((r, i) => (
              <span
                key={`${r.id}-${i}`}
                className="flex shrink-0 items-center gap-2 whitespace-nowrap py-2 text-[13px] font-semibold text-[var(--dim)]"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#20a47a]" />
                <span className="font-extrabold text-[var(--text)]">{r.title}</span>
                <span>· {r.proposalCount} propuestas · {r.location || "México"}</span>
              </span>
            ))}
          </span>
        </button>
      )}

      {/* AVAILABLE TODAY RAIL */}
      {!cmsHidden("block.home.available") && (
      <section aria-labelledby="avail-h" className="pt-12">
        <Reveal>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="avail-h" className="flex items-center gap-2 text-[22px] font-extrabold tracking-tight text-[var(--text)]">
                <Zap size={20} className="text-[var(--green)]" aria-hidden="true" /> {cmsText("home.available.title", t("home.availableTitle"))}
              </h2>
              <p className="mt-0.5 text-sm text-[var(--dim)]">{t("home.availableSub")}</p>
            </div>
            <button type="button" onClick={() => shell.go({ name: "explore" })} className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-sm font-bold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]">
              {t("home.viewAll")} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </Reveal>
        <DragRail arrows className="rail-pad -mx-4 mt-5 snap-x gap-4 px-4">
          {railPros.map((p, i) => (
            <div key={p.id} className="kyva-rise w-[290px] shrink-0 snap-start sm:w-[320px]" style={{ animationDelay: `${i * 70}ms` }}>
              <ProCard profile={p} onOpen={(id) => shell.go({ name: "professional", profileId: id })} />
            </div>
          ))}
          {boot.isPending && <p className="text-sm text-[var(--dim)]">{t("home.loadingPros")}</p>}
        </DragRail>
      </section>
      )}

      {/* CATEGORY MOSAIC */}
      {!cmsHidden("block.home.mosaic") && (
      <section aria-labelledby="cats-h" className="pt-10">
        <Reveal>
          <h2 id="cats-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{cmsText("home.bycategory.title", t("home.byCategory"))}</h2>
          <p className="mt-0.5 text-sm text-[var(--dim)]">{t("home.byCategorySub")}</p>
        </Reveal>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {boot.data?.categories.map((c, i) => (
            <Reveal key={c.id} delay={(i % 5) * 60}>
              <button
                type="button"
                onClick={() => shell.go({ name: "explore", category: c.name })}
                className="group lift relative block aspect-[4/3] w-full overflow-hidden rounded-[24px] text-left shadow-[0_10px_26px_rgba(16,24,32,0.12)]"
                aria-label={`${t("cats.explore")} ${c.name}: ${c.professionalCount} ${c.professionalCount === 1 ? t("home.proWordOne") : t("home.proWord")}`}
              >
                <img src={categoryImage(c.name, c.slug)} alt="" className="absolute inset-0 h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.08]" loading="lazy" />
                <span className="absolute inset-0 bg-gradient-to-t from-[#101820]/60 via-transparent to-transparent" aria-hidden="true" />
                <span className="glass-chip absolute bottom-2.5 left-2.5 max-w-[calc(100%-20px)] rounded-2xl px-3 py-1.5">
                  <span className="block truncate text-[13px] font-extrabold leading-tight">{c.name}</span>
                  <span className="block text-[10px] font-bold text-[#5d6871]">
                    {c.professionalCount} {c.professionalCount === 1 ? t("home.proWordOne") : t("home.proWord")} · {c.requestCount} {c.requestCount === 1 ? t("home.reqWordOne") : t("home.reqWord")}
                  </span>
                </span>
              </button>
            </Reveal>
          ))}
        </div>
      </section>
      )}

      {/* POPULAR SERVICES RAIL */}
      {!cmsHidden("block.home.services") && (
      <section aria-labelledby="svc-h" className="pt-12">
        <Reveal>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="svc-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{cmsText("home.popular.title", t("home.popularServices"))}</h2>
              <p className="mt-0.5 text-sm text-[var(--dim)]">{t("home.popularServicesSub")}</p>
            </div>
            <button type="button" onClick={() => shell.go({ name: "explore" })} className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-sm font-bold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]">
              {t("home.explore")} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </Reveal>
        <DragRail arrows className="rail-pad -mx-4 mt-5 snap-x gap-4 px-4">
          {boot.data?.popularServices.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => shell.go({ name: "professional", profileId: s.profileId })}
              className="group lift glass kyva-rise block w-[270px] shrink-0 snap-start overflow-hidden rounded-[26px] text-left"
              style={{ animationDelay: `${i * 60}ms` }}
              aria-label={`Ver servicio: ${s.title}`}
            >
              <span className="relative block aspect-[16/9] overflow-hidden">
                <img src={categoryImage(s.category)} alt="" className="h-full w-full object-cover transition duration-700 ease-out group-hover:scale-[1.07]" loading="lazy" />
                <span className="glass-chip absolute bottom-2.5 right-2.5 rounded-full px-3 py-1 text-sm font-extrabold">{moneyShort(s.price)}</span>
                <span className="glass-chip absolute left-2.5 top-2.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold">{s.category}</span>
              </span>
              <span className="block p-4">
                <span className="line-clamp-2 block min-h-[40px] text-[14px] font-extrabold leading-snug text-[var(--text)]">{s.title}</span>
                <span className="mt-1.5 flex items-center justify-between text-xs font-semibold text-[var(--faint)]">
                  <span className="inline-flex items-center gap-1"><MapPin size={12} aria-hidden="true" /> {s.location}</span>
                  <span>{s.deliveryTime}</span>
                </span>
                <span className="mt-1 block truncate text-xs font-semibold text-[var(--dim)]">{s.professionalName}</span>
              </span>
            </button>
          ))}
        </DragRail>
      </section>
      )}

      {/* LIVE REQUESTS */}
      {!cmsHidden("block.home.requests") && (
      <section aria-labelledby="req-h" className="pt-10">
        <Reveal>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 id="req-h" className="flex items-center gap-2 text-[22px] font-extrabold tracking-tight text-[var(--text)]">
                <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#20a47a] opacity-60" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#20a47a]" />
                </span>
                {t("home.liveRequests")}
              </h2>
              <p className="mt-0.5 text-sm text-[var(--dim)]">{t("home.liveRequestsSub")}</p>
            </div>
            <button type="button" onClick={() => shell.go({ name: "requests" })} className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-sm font-bold text-[var(--accent)] transition hover:bg-[var(--accent-soft)]">
              {t("home.viewRequests")} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </Reveal>
        <div className="mt-5 grid items-stretch gap-4 md:grid-cols-2">
          {boot.data?.latestRequests.map((r, i) => (
            <Reveal key={r.id} delay={i * 70} className="h-full">
              <RequestCard request={r} onOpen={(id) => shell.go({ name: "request", requestId: id })} />
            </Reveal>
          ))}
        </div>
        <Reveal>
          <div className="glass mt-5 flex flex-col items-center gap-3 rounded-[26px] px-6 py-6 text-center sm:flex-row sm:text-left">
            <p className="flex-1 text-[15px] font-bold text-[var(--text)]">
              {t("home.notFound")}
            </p>
            <button type="button" onClick={() => shell.go({ name: "publish" })} className="shrink-0 rounded-full bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-95">
              {t("home.publishMine")}
            </button>
          </div>
        </Reveal>
      </section>
      )}

      {/* HOW IT WORKS */}
      {!cmsHidden("block.home.how") && (
      <section aria-labelledby="how-h" className="pt-14">
        <Reveal>
          <h2 id="how-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{t("how.title")}</h2>
          <p className="mt-0.5 text-sm text-[var(--dim)]">{t("how.sub")}</p>
        </Reveal>
        <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { n: "01", title: t("how.s1t"), body: t("how.s1b") },
            { n: "02", title: t("how.s2t"), body: t("how.s2b") },
            { n: "03", title: t("how.s3t"), body: t("how.s3b") },
            { n: "04", title: t("how.s4t"), body: t("how.s4b") },
          ].map((s, i) => (
            <Reveal key={s.n} delay={i * 70}>
              <li className="glass lift h-full rounded-[26px] p-5">
                <span className="text-sm font-extrabold text-[var(--accent)]">{s.n}</span>
                <p className="mt-2 text-[15px] font-extrabold text-[var(--text)]">{s.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{s.body}</p>
              </li>
            </Reveal>
          ))}
        </ol>
      </section>
      )}

      {/* CLEAR RULES — everything stated up front, step by step, so
          nobody is surprised later: per-role memberships, the
          role-switch rule with its two options, the 5% commission,
          the 2% wallet fee, the cédula rule and test-mode payments. */}
      {!cmsHidden("block.home.rules") && (
      <section aria-labelledby="rules-h" className="pt-14">
        <Reveal>
          <h2 id="rules-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{t("rules.title")}</h2>
          <p className="mt-0.5 text-sm text-[var(--dim)]">{t("rules.sub")}</p>
        </Reveal>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { Icon: CreditCard, title: t("rules.r1t"), body: t("rules.r1b") },
            { Icon: ArrowLeftRight, title: t("rules.r2t"), body: t("rules.r2b") },
            { Icon: Scale, title: t("rules.r3t"), body: t("rules.r3b") },
            { Icon: Wallet, title: t("rules.r4t"), body: t("rules.r4b") },
            { Icon: BadgeCheck, title: t("rules.r5t"), body: t("rules.r5b") },
            { Icon: Lock, title: t("rules.r6t"), body: t("rules.r6b") },
          ].map(({ Icon, title, body }, i) => (
            <Reveal key={title} delay={i * 60}>
              <div className="glass lift h-full rounded-[26px] p-5">
                <span className="grid h-10 w-10 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <p className="mt-3 text-[15px] font-extrabold text-[var(--text)]">{title}</p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{body}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </section>
      )}

      {/* KYVA AI MATCH */}
      {!cmsHidden("block.home.aimatch") && (
      <section aria-labelledby="aimatch-h" className="pt-12">
        <Reveal>
          <div className="glass overflow-hidden rounded-[32px]">
            <div className="grid items-center gap-6 p-6 sm:p-9 lg:grid-cols-[1fr_auto]">
              <div>
                <h2 id="aimatch-h" className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-[var(--text)]">
                  <Sparkles size={22} className="text-[var(--accent)]" aria-hidden="true" /> {t("aimatch.homeTitle")}
                </h2>
                <p className="mt-2 max-w-xl text-sm leading-relaxed text-[var(--dim)]">{t("aimatch.homeBody")}</p>
                <button
                  type="button"
                  onClick={() => shell.go({ name: "aimatch" })}
                  className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_10px_24px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95"
                >
                  {t("aimatch.homeCta")} <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
              <span className="kyva-float mx-auto block lg:mx-0">
                <Kubi size={150} className="shadow-[0_20px_40px_rgba(22,59,92,0.22)] ring-4 ring-white/60" />
              </span>
            </div>
          </div>
        </Reveal>
      </section>
      )}

      {/* ADVANTAGES */}
      {!cmsHidden("block.home.advantages") && (
      <section aria-labelledby="adv-h" className="pt-12">
        <Reveal>
          <h2 id="adv-h" className="sr-only">{t("adv.clientsTitle")} · {t("adv.prosTitle")}</h2>
        </Reveal>
        <div className="grid gap-4 lg:grid-cols-2">
          {[
            { title: t("adv.clientsTitle"), items: [t("adv.c1"), t("adv.c2"), t("adv.c3"), t("adv.c4")] },
            { title: t("adv.prosTitle"), items: [t("adv.p1"), t("adv.p2"), t("adv.p3"), t("adv.p4")] },
          ].map((col, ci) => (
            <Reveal key={col.title} delay={ci * 80}>
              <div className="glass h-full rounded-[26px] p-6">
                <h3 className="text-lg font-extrabold text-[var(--text)]">{col.title}</h3>
                <ul className="mt-3.5 space-y-2.5">
                  {col.items.map((item) => (
                    <li key={item} className="flex items-start gap-2.5 text-sm font-semibold text-[var(--dim)]">
                      <Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {item}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          ))}
        </div>
      </section>
      )}

      {/* TRUST UNIVERSE — KYVA VERIFIED × KYVA PAY, built around the 3D renders */}
      {!cmsHidden("block.home.trust") && (
      <section className="pb-16 pt-14" aria-labelledby="trust-h">
        <Reveal>
          <div className="overflow-hidden rounded-[36px] bg-[#101820] shadow-[0_30px_60px_rgba(16,24,32,0.35)]">
            <div className="grid lg:grid-cols-2">
              <div className="relative min-h-[280px] overflow-hidden lg:min-h-full">
                <img
                  src={cmsImage("img.trust.shield", shield3d)}
                  alt={t("trust.shieldAlt")}
                  className="kenburns absolute inset-0 h-full w-full object-cover"
                  loading="lazy"
                />
                <span className="glass-dark absolute bottom-4 left-4 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold">
                  <ShieldCheck size={14} className="text-[#7fe3c3]" aria-hidden="true" /> KYVA VERIFIED
                </span>
                {boot.data && (
                  <span className="glass-dark absolute right-4 top-4 rounded-2xl px-3.5 py-2 text-right">
                    <span className="block text-lg font-extrabold leading-none">
                      <CountUp value={boot.data.counts.verified} />
                    </span>
                    <span className="mt-1 block text-[10px] font-bold uppercase tracking-wide text-white/65">
                      {t("hero.verifiedIds")}
                    </span>
                  </span>
                )}
              </div>
              <div className="px-6 py-8 text-white sm:px-9 sm:py-10">
                <h2 id="trust-h" className="text-2xl font-extrabold tracking-tight sm:text-[28px]">
                  {cmsText("home.trust.title", t("trust.title"))}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-white/70">
                  {t("trust.body")}
                </p>
                <ol className="mt-6 space-y-3">
                  {[
                    {
                      Icon: ShieldCheck,
                      title: t("trust.item1t"),
                      body: t("trust.item1b"),
                    },
                    {
                      Icon: FileCheck2,
                      title: t("trust.item2t"),
                      body: t("trust.item2b"),
                    },
                    {
                      Icon: Lock,
                      title: t("trust.item3t"),
                      body: t("trust.item3b"),
                    },
                    {
                      Icon: Star,
                      title: t("trust.item4t"),
                      body: t("trust.item4b"),
                    },
                  ].map(({ Icon, title, body }, i) => (
                    <li key={title} className="glass-dark group flex items-start gap-3.5 rounded-3xl p-4">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-white/10 transition duration-500 group-hover:scale-110 group-hover:bg-[#20a47a]">
                        <Icon size={18} className="text-[#7fe3c3] transition group-hover:text-white" aria-hidden="true" />
                      </span>
                      <span>
                        <span className="block text-sm font-extrabold">
                          <span className="mr-1.5 text-white/40">{String(i + 1).padStart(2, "0")}</span>
                          {title}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-white/65">{body}</span>
                      </span>
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  onClick={() => shell.go({ name: "verification" })}
                  className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-3 text-sm font-extrabold text-[#101820] transition hover:bg-[#e8effe] active:scale-95"
                >
                  {t("trust.cta")} <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* PRODUCT RENDER STRIP — the whole ecosystem, in your pocket */}
            <div className="relative overflow-hidden border-t border-white/10">
              <img
                src={cmsImage("img.trust.phone", phone3d)}
                alt={t("trust.phoneAlt")}
                className="h-72 w-full object-cover object-center sm:h-80"
                loading="lazy"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#101820]/88 via-[#101820]/45 to-transparent" aria-hidden="true" />
              <div className="absolute inset-y-0 left-0 flex max-w-md flex-col justify-center px-6 sm:px-9">
                <p className="text-xl font-extrabold leading-snug text-white sm:text-2xl">
                  {t("trust.pocket")}
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-white/75">
                  {t("trust.pocketBody")}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => shell.go({ name: "plans" })}
                    className="rounded-full bg-white px-5 py-3 text-sm font-extrabold text-[#101820] transition hover:bg-[#e8effe] active:scale-95"
                  >
                    {t("trust.viewPlans")}
                  </button>
                  <button
                    type="button"
                    onClick={() => shell.go({ name: "help" })}
                    className="rounded-full border border-white/40 px-5 py-3 text-sm font-extrabold text-white transition hover:bg-white/10 active:scale-95"
                  >
                    {t("trust.howItWorks")}
                  </button>
                </div>
              </div>
            </div>
            <p className="px-6 py-4 text-[11px] font-semibold text-white/45 sm:px-9">
              {t("trust.testNote")}
            </p>
          </div>
        </Reveal>
      </section>
      )}

      {/* FAQ */}
      {!cmsHidden("block.home.faq") && (
      <section aria-labelledby="faq-h" className="pb-4">
        <Reveal>
          <h2 id="faq-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{cmsText("home.faq.title", t("faq.title"))}</h2>
        </Reveal>
        {/* Text only, by the owner's call: the questions every visitor
            actually arrives with — price, commission, what "verified"
            means, refunds, publishing without a cédula, dual role and
            the test-mode payments — and nothing else in the grid. */}
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          {[
            [t("faq.q1"), t("faq.a1")],
            [t("faq.q2"), t("faq.a2")],
            [t("faq.q3"), t("faq.a3")],
            [t("faq.q6"), t("faq.a6")],
            [t("faq.q7"), t("faq.a7")],
            [t("faq.q4"), t("faq.a4")],
            [t("faq.q5"), t("faq.a5")],
          ].map(([q, a], i) => (
            <Reveal key={q} delay={(i % 2) * 70}>
              <details className="glass group h-full rounded-[24px] px-5 py-4">
                <summary className="cursor-pointer list-none text-[15px] font-extrabold text-[var(--text)] [&::-webkit-details-marker]:hidden">
                  {q}
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </section>
      )}

      {/* SUPPORT — sponsorships, collaborations and voluntary donations,
          with the real public totals. The full program (tiers, what each
          level includes, what sponsorship never buys, the forms) lives
          on the Support page. */}
      {!cmsHidden("block.home.support") && (
      <section className="pt-14" aria-labelledby="support-h">
        <Reveal>
          <div className="relative overflow-hidden rounded-[32px] border border-[var(--border)] bg-[var(--surface)] px-6 py-9 sm:px-10">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full"
              style={{ background: "radial-gradient(circle, rgba(36,107,253,0.16) 0%, transparent 68%)" }}
            />
            <div className="relative grid items-center gap-8 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.28em] text-[var(--accent)]">
                  <HandHeart size={15} aria-hidden="true" /> {t("support.landingKicker")}
                </p>
                <h2 id="support-h" className="mt-3 text-[26px] font-extrabold tracking-tight text-[var(--text)] sm:text-[32px]">
                  {cmsText("home.support.title", t("support.landingTitle"))}
                </h2>
                <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-[var(--dim)]">{t("support.landingBody")}</p>
                <button
                  type="button"
                  onClick={() => shell.go({ name: "support" })}
                  className="mt-5 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95"
                >
                  {t("support.landingCta")} <ArrowRight size={15} aria-hidden="true" />
                </button>
              </div>
              <div>
                <dl className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-2xl bg-[var(--surface-2)] px-2 py-4">
                    <dd className="text-lg font-extrabold text-[var(--text)]">{support.data ? money(support.data.totals.donationsTotalMxn) : "—"}</dd>
                    <dt className="mt-1 text-[11px] font-semibold leading-tight text-[var(--dim)]">{t("support.donatedTotal")}</dt>
                  </div>
                  <div className="rounded-2xl bg-[var(--surface-2)] px-2 py-4">
                    <dd className="text-lg font-extrabold text-[var(--text)]">{support.data ? support.data.totals.activeSponsors : "—"}</dd>
                    <dt className="mt-1 text-[11px] font-semibold leading-tight text-[var(--dim)]">{t("support.sponsorsWord")}</dt>
                  </div>
                  <div className="rounded-2xl bg-[var(--surface-2)] px-2 py-4">
                    <dd className="text-lg font-extrabold text-[var(--text)]">{support.data ? support.data.totals.activeCollaborators : "—"}</dd>
                    <dt className="mt-1 text-[11px] font-semibold leading-tight text-[var(--dim)]">{t("support.collaboratorsWord")}</dt>
                  </div>
                </dl>
                {support.data && support.data.sponsors.length > 0 ? (
                  <ul className="mt-4 flex flex-wrap justify-center gap-2" aria-label={t("support.wallTitle")}>
                    {support.data.sponsors.slice(0, 6).map((s) => (
                      <li key={s.id} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-bold text-[var(--text)]">
                        <BadgeCheck size={13} className="text-[var(--green)]" aria-hidden="true" />
                        {s.organization || s.name}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-4 text-center text-xs font-semibold text-[var(--dim)]">{t("support.wallEmpty")}</p>
                )}
              </div>
            </div>
          </div>
        </Reveal>
      </section>
      )}

      {/* FINAL CTA */}
      {!cmsHidden("block.home.cta") && (
      <section className="pb-16 pt-8" aria-labelledby="cta-h">
        <Reveal>
          <div className="glass-strong shine overflow-hidden rounded-[32px] px-6 py-9 text-center sm:px-10">
            <span className="kyva-float mx-auto block w-fit">
              <Kubi size={92} className="shadow-[0_18px_36px_rgba(22,59,92,0.25)] ring-4 ring-white/60" />
            </span>
            <h2 id="cta-h" className="mx-auto mt-5 max-w-lg text-2xl font-extrabold tracking-tight text-[var(--text)] sm:text-3xl">
              {cmsText("home.cta.title", t("cta.title"))}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--dim)]">{cmsText("home.cta.body", t("cta.body"))}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <button type="button" onClick={() => shell.go({ name: "register" })} className="rounded-full bg-[var(--accent)] px-6 py-3.5 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-95">
                {t("cta.register")}
              </button>
              <button type="button" onClick={() => shell.go({ name: "explore" })} className="glass rounded-full px-6 py-3.5 text-sm font-extrabold text-[var(--text)] transition active:scale-95">
                {t("cta.explore")}
              </button>
            </div>
          </div>
        </Reveal>
      </section>
      )}
    </div>
  );
}


// ---------------- Explorer ----------------

// ---------------- Saved searches & alerts ----------------
// kind=demand: a professional watches open requests of their specialty
// in their city. kind=supply: a client watches new professionals.
// Matches are live rows from the server; matching events also arrive
// as notifications.

function SavedSearchPanel({ shell, kind, query, category, location }: {
  shell: Shell;
  kind: "demand" | "supply";
  query: string;
  category: string;
  location: string;
}) {
  const userId = shell.user?.id ?? 0;
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const saved = useQuery({ queryKey: ["savedSearches", userId], queryFn: () => api.listSavedSearches({ userId }), enabled: userId > 0 });
  const alerts = useQuery({ queryKey: ["searchAlerts", userId], queryFn: () => api.searchAlerts({ userId }), enabled: userId > 0 });
  const inv = () => { qc.invalidateQueries({ queryKey: ["savedSearches", userId] }); qc.invalidateQueries({ queryKey: ["searchAlerts", userId] }); };
  const save = useMutation({
    mutationFn: async () => await api.saveSearch({ userId, kind, query: query.trim(), category, location: location.trim() }),
    onSuccess: () => { setNotice(kind === "demand" ? "Búsqueda guardada: te avisaremos cuando haya solicitudes de tu especialidad en tu ciudad." : "Búsqueda guardada: te avisaremos cuando haya profesionales nuevos que coincidan."); inv(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar la búsqueda."),
  });
  const del = useMutation({
    mutationFn: async (searchId: number) => await api.deleteSavedSearch({ userId, searchId }),
    onSuccess: inv,
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo eliminar."),
  });
  if (!shell.user) return null;
  const mine = (saved.data?.searches ?? []).filter((s) => s.kind === kind);
  // The button ALWAYS works when logged in: an empty search means
  // "any new professional" (or "any new request") — it used to be
  // disabled on a blank Explore, which made it look broken.
  const matchedRequests = kind === "demand" ? (alerts.data?.requests ?? []) : [];
  const matchedPros = kind === "supply" ? (alerts.data?.professionals ?? []) : [];
  const totalMatches = mine.reduce((a, s) => a + s.matches, 0);
  const emptyCriteria = query.trim() === "" && category === "" && location.trim() === "";
  return (
    <section aria-label="Búsquedas guardadas y alertas" className="mt-6 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 text-base font-extrabold text-[var(--text)]">
          <BellRing size={17} className="text-[var(--accent)]" aria-hidden="true" />
          {kind === "demand" ? "Alertas de demanda" : "Alertas de profesionales nuevos"}
        </h2>
        <button
          type="button"
          disabled={save.isPending}
          onClick={() => save.mutate()}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--navy)] px-4 py-2 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-40"
        >
          <Bookmark size={13} aria-hidden="true" /> Guardar esta búsqueda
        </button>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
        {kind === "demand"
          ? "Guarda tu especialidad y tu ciudad: cuando un cliente publique una solicitud que coincida, te llega una notificación al momento y aparece aquí."
          : "Guarda lo que buscas: cuando un profesional nuevo coincida con tu búsqueda, te llega una notificación al momento y aparece aquí."}
        {emptyCriteria && " Sin filtros, guardas toda la plataforma: cualquier profesional nuevo te avisa."}
      </p>
      {notice && <p className="mt-2 text-xs font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {mine.length > 0 && totalMatches === 0 && (
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]" role="status">
          Tienes {mine.length === 1 ? "una búsqueda guardada" : `${mine.length} búsquedas guardadas`}, pero todavía no hay coincidencias: cuando aparezca algo que coincida, te llega la notificación al momento y aparece aquí.
        </p>
      )}
      {mine.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {mine.map((s) => (
            <li key={s.id} className="inline-flex items-center gap-2 rounded-full bg-[var(--surface-2)] py-1.5 pl-3.5 pr-1.5 text-xs font-bold text-[var(--text)]">
              <span>{[s.category, s.query, s.location].filter(Boolean).join(" · ") || "Toda la plataforma"}</span>
              <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--on-accent)]">{s.matches} ahora</span>
              <button type="button" disabled={del.isPending} onClick={() => del.mutate(s.id)} className="grid h-6 w-6 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--red-soft)] hover:text-[var(--red)]" aria-label={`Eliminar búsqueda guardada: ${s.category} ${s.query} ${s.location}`}>
                <Trash2 size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {matchedRequests.length > 0 && (
        <ul className="mt-4 space-y-2">
          {matchedRequests.slice(0, 4).map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => shell.go({ name: "request", requestId: r.id })} className="flex w-full items-center justify-between gap-3 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-left transition hover:opacity-90" aria-label={`Ver solicitud: ${r.title}`}>
                <span className="min-w-0 truncate text-sm font-bold text-[var(--accent-strong)]">{r.title}</span>
                <span className="shrink-0 text-xs font-semibold text-[var(--accent-strong)]">{r.category}{r.location ? ` · ${r.location}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {matchedPros.length > 0 && (
        <ul className="mt-4 space-y-2">
          {matchedPros.slice(0, 4).map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => shell.go({ name: "professional", profileId: p.id })} className="flex w-full items-center justify-between gap-3 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-left transition hover:opacity-90" aria-label={`Ver perfil: ${p.businessName || p.ownerName}`}>
                <span className="min-w-0 truncate text-sm font-bold text-[var(--accent-strong)]">{p.businessName || p.ownerName}</span>
                <span className="shrink-0 text-xs font-semibold text-[var(--accent-strong)]">{p.category}{p.location ? ` · ${p.location}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------- Smart recommendation alerts ----------------
// "Te puede interesar esto": after a client completes a contract, the
// server surfaces OTHER professionals in the same category. The user
// can dismiss each one; the empty state says plainly there is nothing
// yet instead of showing a silent blank.
function RecommendationsPanel({ shell }: { shell: Shell }) {
  const userId = shell.user?.id ?? 0;
  const qc = useQueryClient();
  const recs = useQuery({ queryKey: ["recommendations", userId], queryFn: () => api.listRecommendations({ userId }), enabled: userId > 0 });
  const dismiss = useMutation({
    mutationFn: async (recommendationId: number) => await api.dismissRecommendation({ userId, recommendationId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recommendations", userId] }),
  });
  if (!shell.user || shell.user.accountType !== "client") return null;
  const list = recs.data?.recommendations ?? [];
  if (recs.isPending) return null;
  return (
    <section aria-label="Recomendaciones para ti" className="mt-6 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="inline-flex items-center gap-2 text-base font-extrabold text-[var(--text)]">
        <Sparkles size={17} className="text-[var(--accent)]" aria-hidden="true" />
        {t("reco.title")}
      </h2>
      {list.length === 0 ? (
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]" role="status">{t("reco.empty")}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {list.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5">
              <button type="button" onClick={() => shell.go({ name: "professional", profileId: r.profileId })} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-bold text-[var(--accent-strong)]">{r.name}</span>
                <span className="block truncate text-xs font-semibold text-[var(--accent-strong)]/80">{r.category} · {t("reco.sameAs")}</span>
              </button>
              <button type="button" disabled={dismiss.isPending} onClick={() => dismiss.mutate(r.id)} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-bold text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]" aria-label={t("reco.dismiss")}>
                {t("reco.dismiss")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Explore({ shell, initialQuery = "", initialCategory = "", initialSubcategory = "", focus }: { shell: Shell; initialQuery?: string; initialCategory?: string; initialSubcategory?: string; focus?: "professionals" }) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState(initialCategory);
  const [subcategory, setSubcategory] = useState(initialSubcategory);
  const [country, setCountry] = useState("");
  const [location, setLocation] = useState("");
  const [modality, setModality] = useState<"" | "presencial" | "remoto" | "ambos">("");
  const [maxPrice, setMaxPrice] = useState(0);
  const [availableOnly, setAvailableOnly] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState<"relevance" | "price_asc" | "price_desc" | "rating" | "experience">("relevance");
  const [showFilters, setShowFilters] = useState(false);

  const results = useQuery({
    queryKey: ["search", { query, category, subcategory, country, location, modality, maxPrice, availableOnly, verifiedOnly, sort }],
    queryFn: () => api.searchProfessionals({ query, category, subcategory, country, location, modality, maxPrice, availableOnly, verifiedOnly, sort }),
    // Calificaciones y conteos de reseñas EN VIVO en las tarjetas:
    // la búsqueda se refresca sola cada 15 s sin perder los filtros.
    refetchInterval: 15000,
  });

  const suggestions = useMemo(() => {
    const all = boot.data?.categories.flatMap((c) => c.name) ?? [];
    if (!query.trim()) return [];
    return all.filter((n) => n.toLowerCase().includes(query.toLowerCase())).slice(0, 4);
  }, [boot.data, query]);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-8">
      {focus === "professionals" ? (
        /* PROFESSIONALS HERO — this destination is profiles and only
           profiles, so its hero is built out of them: monumental type
           over the orbit glow, a living stack of REAL featured profiles'
           avatars, the platform's real counters, and the trust rules
           stated up front. Below it, ONLY the grid of profile cards
           plus a profiles-only search engine (profile fields, never
           services): no category rail, no filters — that listing
           chrome belongs to Explore services alone. */
        <section aria-labelledby="pros-h" className="clip-x relative pb-2 pt-8 sm:pt-10">
          <div
            aria-hidden="true"
            className="orbit-mask pointer-events-none absolute left-1/2 top-0 aspect-square w-[min(110vw,720px)] -translate-x-1/2 -translate-y-1/3 opacity-80"
          >
            <div
              className="orbit-glow absolute left-1/2 top-1/2 h-full w-full rounded-full"
              style={{ background: "radial-gradient(circle closest-side, rgba(36,107,253,0.3) 0%, rgba(36,107,253,0.13) 45%, transparent 75%)" }}
            />
            <span className="orbit-ring absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border-2 border-[rgba(36,107,253,0.4)]" />
            <span className="orbit-ring orbit-ring-2 absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border-2 border-[rgba(36,107,253,0.4)]" />
          </div>
          <div className="iso-grid absolute inset-x-0 top-0 h-[300px]" aria-hidden="true" />
          <div className="relative text-center">
            <p className="kyva-rise inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[var(--accent)] shadow-[0_6px_18px_rgba(16,24,32,0.08)]">
              <Sparkles size={13} aria-hidden="true" /> {t("pros.kicker")}
            </p>
            <h1 id="pros-h" className="kyva-rise mt-5" style={{ animationDelay: "60ms" }}>
              <span className="font-display block text-[44px] uppercase leading-[0.98] text-[var(--text)] sm:text-[72px] lg:text-[84px]">
                {t("explore.prosTitle")}
              </span>
              <span className="serif-accent mt-1 block text-[22px] leading-tight text-[var(--dim)] sm:text-[30px]">
                {t("pros.accent")}
              </span>
            </h1>
            <p className="kyva-rise mx-auto mt-4 max-w-xl text-[15px] font-medium leading-relaxed text-[var(--dim)]" style={{ animationDelay: "120ms" }}>
              {t("explore.prosSub")}
            </p>
            {boot.data && boot.data.featured.length > 0 && (
              <div className="kyva-rise mt-6 flex flex-col items-center gap-3" style={{ animationDelay: "180ms" }}>
                <div className="flex items-center">
                  {boot.data.featured.slice(0, 6).map((p, i) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => shell.go({ name: "professional", profileId: p.id })}
                      aria-label={`${p.businessName || p.ownerName} — ${p.category}`}
                      className={`relative rounded-full ring-[3px] ring-[var(--bg)] transition duration-300 hover:z-10 hover:scale-110 ${i > 0 ? "-ml-3" : ""}`}
                      style={{ zIndex: 6 - i }}
                    >
                      <Avatar name={p.businessName || p.ownerName} size={44} src={p.avatarUrl} />
                      {p.credentialsReviewed && (
                        <span className="absolute -bottom-0.5 -right-0.5 grid h-4.5 w-4.5 place-items-center rounded-full bg-[var(--green)] text-white ring-2 ring-[var(--bg)]" aria-hidden="true">
                          <BadgeCheck size={11} aria-hidden="true" />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
                <p className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-xs font-bold text-[var(--dim)]">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-[var(--green)]" aria-hidden="true" />
                    <CountUp value={boot.data.counts.verified} /> {t("hero.verifiedIds")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="relative flex h-2 w-2" aria-hidden="true">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#20a47a] opacity-70" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-[#20a47a]" />
                    </span>
                    <CountUp value={boot.data.counts.requests} /> {t("hero.openRequests")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check size={14} className="text-[var(--accent)]" aria-hidden="true" />
                    <CountUp value={boot.data.counts.completedContracts} /> {t("hero.completed")}
                  </span>
                </p>
              </div>
            )}
            <ul className="kyva-rise relative mt-6 flex flex-wrap items-center justify-center gap-x-7 gap-y-2.5" style={{ animationDelay: "240ms" }}>
              <li className="flex items-center gap-2 text-xs font-bold text-[var(--dim)]">
                <ShieldCheck size={15} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> {t("hero.trustCedula")}
              </li>
              <li className="flex items-center gap-2 text-xs font-bold text-[var(--dim)]">
                <Zap size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /> {t("hero.trustNoCredits")}
              </li>
              <li className="flex items-center gap-2 text-xs font-bold text-[var(--dim)]">
                <Lock size={15} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /> {t("hero.trustNoDataSale")}
              </li>
            </ul>
            {/* PROFILE SEARCH — this page is profiles and only
                profiles, so its search engine matches profile data
                alone (name, business, headline, category, specialties,
                location — the server query never looks at services). */}
            <div className="kyva-rise relative mx-auto mt-8 max-w-xl" style={{ animationDelay: "300ms" }}>
              <div className="glass-strong shine flex items-center gap-2 rounded-full p-2 pl-5 shadow-[0_18px_40px_rgba(16,24,32,0.12)]">
                <Search className="shrink-0 text-[var(--accent)]" size={20} aria-hidden="true" />
                <label htmlFor="pros-search" className="sr-only">{t("pros.searchLabel")}</label>
                <input
                  id="pros-search"
                  {...FIELDS.searchProfessionals.query}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("pros.searchPh")}
                  className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-[var(--text)] outline-none placeholder:font-medium placeholder:text-[var(--faint)]"
                />
                {query.trim() && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label={t("pros.searchLabel")}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--dim)] transition hover:text-[var(--text)] active:scale-90"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="mt-2.5 text-xs font-medium text-[var(--faint)]">{t("pros.searchHint")}</p>
            </div>
          </div>
        </section>
      ) : (
        /* EXPLORE SERVICES HERO — the services marketplace gets its
           own stage: orbit glow + iso grid, monumental condensed
           type with the serif accent line, the section's explanation
           and the platform's real counters, closing with the door to
           the profiles-only destination. The sticky search deck below
           stays exactly as it was. */
        <section aria-labelledby="explore-h" className="clip-x relative pb-2 pt-8 sm:pt-10">
          <div
            aria-hidden="true"
            className="orbit-mask pointer-events-none absolute left-1/2 top-0 aspect-square w-[min(110vw,720px)] -translate-x-1/2 -translate-y-1/3 opacity-80"
          >
            <div
              className="orbit-glow absolute left-1/2 top-1/2 h-full w-full rounded-full"
              style={{ background: "radial-gradient(circle closest-side, rgba(36,107,253,0.3) 0%, rgba(36,107,253,0.13) 45%, transparent 75%)" }}
            />
            <span className="orbit-ring absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border-2 border-[rgba(36,107,253,0.4)]" />
            <span className="orbit-ring orbit-ring-2 absolute left-1/2 top-1/2 aspect-square w-[62%] rounded-full border-2 border-[rgba(36,107,253,0.4)]" />
          </div>
          <div className="iso-grid absolute inset-x-0 top-0 h-[300px]" aria-hidden="true" />
          <div className="relative">
            <p className="kyva-rise inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[var(--accent)] shadow-[0_6px_18px_rgba(16,24,32,0.08)]">
              <Sparkles size={13} aria-hidden="true" /> {t("explore.heroKicker")}
            </p>
            <h1 id="explore-h" className="hero-title kyva-rise mt-5" style={{ animationDelay: "60ms" }}>
              <span className="font-display block text-[40px] uppercase leading-[0.98] text-[var(--text)] sm:text-[64px] lg:text-[76px]">
                {t("explore.heroTitle")}
              </span>
              <span className="serif-accent mt-1 block text-[22px] leading-tight text-[var(--dim)] sm:text-[30px]">
                {t("explore.heroAccent")}
              </span>
            </h1>
            <p className="hero-subtitle kyva-rise mt-4 max-w-2xl text-[15px] font-medium leading-relaxed text-[var(--dim)]" style={{ animationDelay: "120ms" }}>
              {t("explore.intro")}
            </p>
            {boot.data && (
              <div className="kyva-rise mt-6 flex flex-wrap items-center gap-x-6 gap-y-3" style={{ animationDelay: "180ms" }}>
                <p className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-bold text-[var(--dim)]">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-[var(--green)]" aria-hidden="true" />
                    <CountUp value={boot.data.counts.verified} /> {t("hero.verifiedIds")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="relative flex h-2 w-2" aria-hidden="true">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#20a47a] opacity-70" />
                      <span className="relative inline-flex h-2 w-2 rounded-full bg-[#20a47a]" />
                    </span>
                    <CountUp value={boot.data.counts.requests} /> {t("hero.openRequests")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Check size={14} className="text-[var(--accent)]" aria-hidden="true" />
                    <CountUp value={boot.data.counts.completedContracts} /> {t("hero.completed")}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => shell.go({ name: "explore", focus: "professionals" })}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[var(--navy)] px-4 py-2.5 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(16,24,32,0.3)] transition hover:opacity-90 active:scale-95"
                >
                  {t("explore.heroCtaPros")} <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </section>
      )}
      {focus !== "professionals" && (
      <>
      <div className="explore-sticky sticky top-[var(--kyva-header-h,57px)] z-30 -mx-4 px-4 pb-4 pt-4">
        <div className="relative">
          <div className="glass-strong shine flex items-center gap-2 rounded-full p-2 pl-5">
            <Search className="shrink-0 text-[var(--accent)]" size={20} aria-hidden="true" />
            <label htmlFor="explore-search" className="sr-only">{t("explore.searchLabel")}</label>
            <input
              id="explore-search"
              {...FIELDS.searchProfessionals.query}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("explore.placeholder")}
              className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-[var(--text)] outline-none placeholder:font-medium placeholder:text-[var(--faint)]"
            />
            <button
              type="button"
              onClick={() => setShowFilters(!showFilters)}
              className={`inline-flex min-h-[45px] shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-extrabold transition active:scale-95 ${showFilters ? "bg-[var(--navy)] text-white" : "bg-[var(--accent)] text-white shadow-[0_8px_20px_rgba(36,107,253,0.4)]"}`}
              aria-expanded={showFilters}
            >
              <SlidersHorizontal size={16} aria-hidden="true" /> {t("explore.filters")}
            </button>
          </div>
          {suggestions.length > 0 && query.trim() && (
            <ul className="glass-strong absolute inset-x-0 top-full z-10 mt-2 overflow-hidden rounded-3xl p-1.5" aria-label={t("explore.suggestions")}>
              {suggestions.map((s) => (
                <li key={s}>
                  <button type="button" className="w-full rounded-2xl px-4 py-2.5 text-left text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--accent-soft)]" onClick={() => { setCategory(s); setQuery(""); }}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DragRail group label={t("explore.categories")} className="rail-chips mt-2 gap-2">
          <button
            type="button"
            onClick={() => { setCategory(""); setSubcategory(""); }}
            aria-pressed={category === ""}
            className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold transition active:scale-95 ${category === "" ? "bg-[var(--navy)] text-white shadow-[0_8px_18px_rgba(16,24,32,0.3)]" : "glass text-[var(--dim)]"}`}
          >
            {t("explore.all")}
          </button>
          {boot.data?.categories.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => { setCategory(category === c.name ? "" : c.name); setSubcategory(""); }}
              className={`inline-flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-sm font-bold transition active:scale-95 ${category === c.name ? "bg-[var(--navy)] text-white shadow-[0_8px_18px_rgba(16,24,32,0.3)]" : "glass text-[var(--dim)]"}`}
              aria-pressed={category === c.name}
            >
              <img src={categoryImage(c.name, c.slug)} alt="" className="h-7 w-7 rounded-full object-cover" loading="lazy" />
              {c.name}
            </button>
          ))}
        </DragRail>

        {/* SUBCATEGORY RAIL — the chosen branch's own taxonomy, one
            tap to narrow the marketplace to that specialty. */}
        {category && (boot.data?.categories.find((c) => c.name === category)?.subcategories.length ?? 0) > 0 && (
          <DragRail group label={t("explore.subcategory")} className="rail-chips mt-1 gap-2">
            <button
              type="button"
              onClick={() => setSubcategory("")}
              aria-pressed={subcategory === ""}
              className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-bold transition active:scale-95 ${subcategory === "" ? "bg-[var(--accent)] text-white shadow-[0_8px_18px_rgba(36,107,253,0.35)]" : "glass text-[var(--dim)]"}`}
            >
              {t("explore.allSub")}
            </button>
            {boot.data?.categories.find((c) => c.name === category)?.subcategories.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSubcategory(subcategory === s ? "" : s)}
                aria-pressed={subcategory === s}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-bold transition active:scale-95 ${subcategory === s ? "bg-[var(--accent)] text-white shadow-[0_8px_18px_rgba(36,107,253,0.35)]" : "glass text-[var(--dim)]"}`}
              >
                {s}
              </button>
            ))}
          </DragRail>
        )}
      </div>

      {showFilters && (
        <div className="glass kyva-rise mt-2 grid gap-4 rounded-[26px] p-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="f-country" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("explore.country")}</label>
            <select id="f-country" {...FIELDS.searchProfessionals.country} value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]">
              <option value="">{t("explore.allCountries")}</option>
              {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-location" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("explore.location")}</label>
            <input id="f-location" {...FIELDS.searchProfessionals.location} value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t("explore.locationPh")} className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]" />
          </div>
          <div>
            <label htmlFor="f-modality" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("explore.modality")}</label>
            <select id="f-modality" value={modality} onChange={(e) => setModality(e.target.value as typeof modality)} className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]">
              <option value="">{t("explore.allF")}</option>
              <option value="presencial">{t("modality.presencial")}</option>
              <option value="remoto">{t("modality.remoto")}</option>
              <option value="ambos">{t("explore.both")}</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-price" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("explore.maxPrice")}</label>
            <select id="f-price" value={maxPrice} onChange={(e) => setMaxPrice(Number(e.target.value))} className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]">
              <option value={0}>{t("explore.noLimit")}</option>
              <option value={500}>{t("explore.upTo")} {moneyShort(500)}</option>
              <option value={1500}>{t("explore.upTo")} {moneyShort(1500)}</option>
              <option value={5000}>{t("explore.upTo")} {moneyShort(5000)}</option>
              <option value={10000}>{t("explore.upTo")} {moneyShort(10000)}</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-sort" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("explore.sort")}</label>
            <select id="f-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)]">
              <option value="relevance">{t("explore.sortRelevance")}</option>
              <option value="rating">{t("explore.sortRating")}</option>
              <option value="price_asc">{t("explore.sortPriceAsc")}</option>
              <option value="price_desc">{t("explore.sortPriceDesc")}</option>
              <option value="experience">{t("explore.sortExp")}</option>
            </select>
          </div>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-[var(--text)]">
            <input type="checkbox" checked={availableOnly} onChange={(e) => setAvailableOnly(e.target.checked)} className="h-5 w-5 accent-[#246bfd]" />
            {t("explore.onlyAvailable")}
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-[var(--text)]">
            <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} className="h-5 w-5 accent-[#246bfd]" />
            {t("explore.onlyVerified")}
          </label>
        </div>
      )}
      </>
      )}

      {focus !== "professionals" && (
        <SavedSearchPanel shell={shell} kind="supply" query={query} category={category} location={location} />
      )}

      {focus !== "professionals" && <RecommendationsPanel shell={shell} />}

      <p className="mt-6 text-sm font-semibold text-[var(--dim)]" role="status">
        {results.isPending ? t("explore.searching") : `${results.data?.professionals.length ?? 0} ${t("explore.found")}`}
      </p>
      {results.data && results.data.professionals.length === 0 && (
        <div className="mt-4">
          {/* No-results rule: say it plainly, say what was searched, say
              what to try, and show real alternatives ONLY as suggestions
              — never as if they were the search results. */}
          <div className="rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-6 text-center" role="status">
            <p className="text-lg font-extrabold text-[var(--text)]">{t("explore.noMatchTitle")}</p>
            <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-[var(--dim)]">
              {t("explore.noMatchBody")}
              {[category, query.trim(), location.trim()].filter(Boolean).length > 0 && (
                <> {t("explore.searchedFor")} {[category, query.trim(), location.trim()].filter(Boolean).join(" · ")}{maxPrice > 0 ? ` · ${t("explore.upTo")} ${moneyShort(maxPrice)}` : ""}.</>
              )}
            </p>
            <p className="mx-auto mt-4 max-w-md text-left text-sm font-bold text-[var(--text)]">{t("explore.tryThis")}</p>
            <ul className="mx-auto mt-1.5 max-w-md list-disc space-y-1 pl-5 text-left text-sm leading-relaxed text-[var(--dim)]">
              <li>{t("explore.tryWords")}</li>
              <li>{t("explore.tryBroader")}</li>
              <li>{t("explore.tryDropFilters")}</li>
              <li>{t("explore.trySimilar")}</li>
            </ul>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => { setQuery(""); setCategory(""); setSubcategory(""); setCountry(""); setLocation(""); setModality(""); setMaxPrice(0); setAvailableOnly(false); setVerifiedOnly(false); }}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)]"
              >
                {t("explore.clearFilters")}
              </button>
              <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">
                {t("explore.publishCta")}
              </button>
              <button type="button" onClick={() => shell.go({ name: "contact" })} className="rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">
                {t("explore.contactUs")}
              </button>
            </div>
          </div>
          {(results.data.suggestions?.length ?? 0) > 0 && (
            <div className="mt-6">
              <p className="text-sm font-extrabold text-[var(--text)]">{t("explore.suggestionsTitle")}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">{t("explore.suggestionsNote")}</p>
              <div className="mt-3 grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {results.data.suggestions!.map((p, i) => (
                  <div key={p.id} className="kyva-rise h-full" style={{ animationDelay: `${Math.min(i, 8) * 55}ms` }}>
                    <ProCard profile={p} onOpen={(id) => shell.go({ name: "professional", profileId: id })} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <div className="mt-4 grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {results.data?.professionals.map((p, i) => (
          <div key={p.id} className="kyva-rise h-full" style={{ animationDelay: `${Math.min(i, 8) * 55}ms` }}>
            <ProCard profile={p} onOpen={(id) => shell.go({ name: "professional", profileId: id })} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- Professional profile ----------------

export function ProfessionalPage({ shell, profileId }: { shell: Shell; profileId: number }) {
  const qc = useQueryClient();
  const coverParallax = useParallax(0.16);
  const data = useQuery({
    queryKey: ["professional", profileId, shell.user?.id ?? 0],
    queryFn: () => api.getProfessional({ profileId, viewerId: shell.user?.id ?? 0 }),
    // Calificaciones y reseñas EN VIVO: el perfil se refresca solo
    // cada 10 s, así una reseña recién publicada aparece sin recargar.
    refetchInterval: 10000,
  });
  // Casos de éxito del creador de este perfil (KYVA STORIES), también
  // con contadores en vivo (vistas y likes por sondeo).
  const proStories = useQuery({
    queryKey: ["proStories", data.data?.profile?.userId ?? 0, shell.user?.id ?? 0],
    queryFn: () => api.listSuccessStories({ viewerId: shell.user?.id ?? 0, authorUserId: data.data!.profile!.userId }),
    enabled: !!data.data?.profile,
    refetchInterval: 10000,
  });
  const [reportReason, setReportReason] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [notice, setNotice] = useState("");
  const [showBooking, setShowBooking] = useState(false);
  // Buy-first gate for direct messages: when the viewer has not paid
  // this professional yet, the Mensaje door opens this panel (default
  // consultation + portfolio with buy buttons) instead of a chat.
  const [showGate, setShowGate] = useState(false);
  useEffect(() => {
    if (!showGate) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowGate(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showGate]);
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(null);
  // Package tier + extras selection for the selected service, and the
  // free one-click contract clauses (NDA / IP assignment).
  const [tierIndex, setTierIndex] = useState(-1);
  const [extraSel, setExtraSel] = useState<number[]>([]);
  const [nda, setNda] = useState(false);
  const [ipTransfer, setIpTransfer] = useState(false);
  const [showRecurring, setShowRecurring] = useState(false);
  const [recDetail, setRecDetail] = useState("4 sesiones al mes");
  const pickService = (id: number) => { setSelectedServiceId(id); setTierIndex(-1); setExtraSel([]); };
  const [booking, setBooking] = useState({ date: "", time: "10:00", durationMin: 60, modality: "remoto" as "presencial" | "remoto", note: "" });
  const [bookingContractId, setBookingContractId] = useState(0);

  const book = useMutation({
    mutationFn: async () =>
      await api.createBooking({
        clientId: shell.user!.id,
        professionalId: data.data!.profile!.userId,
        profileId,
        contractId: bookingContractId,
        date: booking.date,
        time: booking.time,
        durationMin: booking.durationMin,
        modality: booking.modality,
        note: booking.note,
      }),
    onSuccess: () => { setShowBooking(false); setNotice(t("booking.sent")); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo crear la reserva."),
  });

  const fav = useMutation({
    mutationFn: async () => await api.toggleFavorite({ userId: shell.user!.id, profileId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["professional", profileId] }),
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar."),
  });
  const startChat = useMutation({
    mutationFn: async () => await api.startConversation({ clientId: shell.user!.id, professionalId: data.data!.profile!.userId }),
    onSuccess: (r) => shell.go({ name: "chat", conversationId: r.conversationId }),
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo abrir la conversación."),
  });
  const hire = useMutation({
    mutationFn: async (args: { serviceId: number; tierIndex: number; extraIndexes: number[]; includeNda: boolean; ipTransfer: boolean }) =>
      await api.hireService({ clientId: shell.user!.id, ...args }),
    onSuccess: (r, vars) => {
      // Un servicio por hora nace activo y sin pago anticipado: va
      // directo a Mis contrataciones, donde vive el temporizador.
      const svc = data.data?.services.find((s) => s.id === vars.serviceId);
      if (svc?.billingType === "hourly") shell.go({ name: "contracts" });
      else shell.go({ name: "checkout", kind: "contract", contractId: r.contractId, title: "Contratación de servicio", amount: 0 });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo crear la contratación."),
  });
  const recurring = useMutation({
    mutationFn: async (args: { title: string; amount: number }) =>
      await api.createRecurringPlan({
        clientId: shell.user!.id,
        professionalId: data.data!.profile!.userId,
        title: args.title,
        detail: recDetail,
        amountMxn: args.amount,
        method: "card",
        includeNda: nda,
        ipTransfer,
      }),
    onSuccess: () => { setShowRecurring(false); setNotice("Plan mensual creado: el primer mes ya quedó cobrado con KYVA PAY y el plan aparece en tus contrataciones. Puedes cancelarlo cuando quieras, sin penalización."); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo crear el plan mensual."),
  });
  const report = useMutation({
    mutationFn: async () => await api.reportTarget({ reporterId: shell.user!.id, targetType: "profile", targetId: profileId, reason: reportReason }),
    onSuccess: () => { setShowReport(false); setReportReason(""); setNotice("Reporte enviado. El equipo de moderación de KYVA lo revisará."); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo enviar el reporte."),
  });

  if (data.isPending) {
    return (
      <div className="pb-10" aria-busy="true" aria-label={t("splash.loading")}>
        <div className="shimmer h-[52vh] min-h-[340px] w-full" />
        <div className="mx-auto grid max-w-6xl items-start gap-8 px-4 pt-6 lg:grid-cols-[1fr_370px]">
          <div className="space-y-4">
            <div className="shimmer h-7 w-2/3 rounded-full" />
            <div className="shimmer h-4 w-full rounded-full" />
            <div className="shimmer h-4 w-5/6 rounded-full" />
            <div className="shimmer h-32 w-full rounded-[24px]" />
            <div className="shimmer h-32 w-full rounded-[24px]" />
          </div>
          <div className="shimmer h-96 rounded-[28px]" />
        </div>
      </div>
    );
  }
  if (data.error || !data.data) return <div className="mx-auto max-w-5xl px-4 py-10"><EmptyState title="Perfil no disponible" body="Este perfil ya no está publicado en KYVA." /></div>;

  // Suspended/deleted profiles never render as a normal profile: the
  // server returns profile: null + accountStatus, and the UI says
  // plainly what happened (under review / deleted).
  if (!data.data.profile) {
    const st = data.data.accountStatus;
    return (
      <div className="mx-auto max-w-5xl px-4 py-10">
        <EmptyState
          title={st === "deleted" ? t("profile.deletedTitle") : t("profile.reviewTitle")}
          body={st === "deleted" ? t("profile.deletedBody") : t("profile.reviewBody")}
        >
          <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">
            {t("explore.browse")}
          </button>
        </EmptyState>
      </div>
    );
  }

  const { profile, services, reviews, serviceStats, viewerHasPaidContract, viewerPaidContracts } = data.data;
  const statsByService = new Map(serviceStats.map((s) => [s.serviceId, s]));
  const isOwn = shell.user?.id === profile.userId;
  // Direct chat door: unlocked only when the viewer already paid this
  // professional (the server enforces the same rule in
  // startConversation / sendMessage). Locked → the buy-first panel.
  const openChat = () => {
    if (!shell.requireAuth()) return;
    if (viewerHasPaidContract) startChat.mutate();
    else setShowGate(true);
  };

  const displayName = profile.businessName || profile.ownerName;
  const selectedService = services.find((s) => s.id === selectedServiceId) ?? services[0] ?? null;
  const live = availabilityInfo(profile.availabilityStatus);
  // Effective price: chosen package tier (or the base price) + extras.
  const selTier = selectedService && tierIndex >= 0 ? selectedService.tiers[tierIndex] : undefined;
  const extrasTotal = selectedService ? extraSel.reduce((a, i) => a + (selectedService.extras[i]?.price ?? 0), 0) : 0;
  const effectivePrice = (selTier ? selTier.price : selectedService?.price ?? 0) + extrasTotal;
  const hireArgs = selectedService
    ? { serviceId: selectedService.id, tierIndex, extraIndexes: extraSel, includeNda: nda, ipTransfer }
    : null;

  return (
    <div className="pb-28">
      {/* CINEMATIC HERO — Fever-style full-bleed detail header.
          The top bar and the bottom content live in ONE flex column with
          a min-height (never a fixed height): the old layout used a
          fixed-height spacer plus two absolute blocks, so on short
          phones the stats row + headline did not fit the 380px box and
          the text was cut. In flow, the hero grows instead of clipping.
          (Same pattern as the request detail hero.) */}
      <section className="relative overflow-hidden" aria-label={`Portada de ${displayName}`}>
        <div
          ref={coverParallax.ref}
          className="absolute inset-0"
          aria-hidden="true"
        >
          <img
            src={profile.bannerUrl || categoryImage(profile.category)}
            alt=""
            className="cine-img h-[124%] w-full object-cover"
            style={{ transform: `translateY(${coverParallax.offset}px)` }}
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-[#090d13]/88 via-[#090d13]/28 to-[#090d13]/35" aria-hidden="true" />
        <div className="relative flex min-h-[380px] flex-col justify-between sm:min-h-[54vh]">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 pt-4">
            <button
              type="button"
              onClick={() => shell.go({ name: "explore" })}
              className="glass-chip inline-flex items-center gap-1.5 rounded-full py-2 pl-2.5 pr-4 text-[13px] font-extrabold transition active:scale-95"
            >
              <ArrowLeft size={16} aria-hidden="true" /> {t("detail.back")}
            </button>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => shell.go({ name: "explore", category: profile.category })} aria-label={`${t("cats.explore")}: ${profile.category}`} className="glass-chip inline-flex cursor-pointer items-center rounded-full px-3 py-2 text-xs font-extrabold transition hover:ring-2 hover:ring-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-95">{profile.category}</button>
              {profile.isCompany && (
                <span className="glass-chip hidden items-center gap-1.5 rounded-full px-3 py-2 text-xs font-extrabold sm:inline-flex">
                  <Building2 size={13} aria-hidden="true" /> {t("common.company")}
                </span>
              )}
              <ShareButtons
                variant="icon"
                text={`${t("share.profileText")}: ${displayName} — ${profile.headline} · ${profile.category} · ${profile.location} en KYVA AGENCY`}
              />
              {!isOwn && (
                <button
                  type="button"
                  disabled={!shell.user || fav.isPending}
                  onClick={() => (shell.requireAuth() ? fav.mutate() : undefined)}
                  className={`grid h-[45px] w-[45px] place-items-center rounded-full transition active:scale-90 ${data.data.isFavorite ? "bg-[var(--red)] text-white shadow-[0_10px_24px_rgba(192,57,43,0.4)]" : "glass-chip"}`}
                  aria-pressed={data.data.isFavorite}
                  aria-label={data.data.isFavorite ? "Quitar de favoritos" : "Guardar en favoritos"}
                >
                  <Heart size={17} className={data.data.isFavorite ? "fill-current" : ""} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        <div
          className="mx-auto w-full max-w-6xl px-4 pb-6 pt-6 sm:pb-8"
          style={{
            transform: `translateY(${Math.round(coverParallax.offset * 0.45)}px)`,
            opacity: Math.max(0, 1 - coverParallax.offset / 150),
          }}
        >
            <div className="blur-in flex flex-wrap items-center gap-2" style={{ animationDelay: "0.1s" }}>
              <span className="glass-chip inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide">
                <span className={`h-1.5 w-1.5 rounded-full ${live.pulse ? "dot-ring" : ""}`} style={{ background: live.dot }} aria-hidden="true" />
                KYVA LIVE · {live.label}
              </span>
              {profile.availableToday && (
                <span className="glass-chip rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide">{t("common.availableToday")}</span>
              )}
            </div>
            <div className="mt-3.5 flex items-end gap-4">
              <span className="blur-in hidden shrink-0 rounded-full shadow-[0_16px_36px_rgba(0,0,0,0.4)] ring-[3px] ring-white/70 sm:block" style={{ animationDelay: "0.18s" }}>
                <Avatar name={displayName} size={76} src={profile.avatarUrl} />
              </span>
              <div className="min-w-0">
                <h1 className="blur-in flex min-w-0 flex-wrap items-center gap-2 break-words text-[32px] font-extrabold leading-[1.05] tracking-tight text-white sm:text-5xl" style={{ animationDelay: "0.22s" }}>
                  {displayName}
                  {profile.credentialsReviewed && <BadgeCheck size={28} className="shrink-0 text-[#35d99a]" aria-label={t("badge.verified")} />}
                  {profile.isVip && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e8a33d] px-2.5 py-1 text-[11px] font-extrabold tracking-wide text-[#3a2703]">
                      <Crown size={13} aria-hidden="true" /> KYVA VIP
                    </span>
                  )}
                </h1>
                {profile.businessName && <p className="blur-in mt-1 text-sm font-semibold text-white/70" style={{ animationDelay: "0.3s" }}>{profile.ownerName}</p>}
                <p className="blur-in mt-1.5 max-w-2xl text-[15px] font-medium leading-snug text-white/85 sm:text-base" style={{ animationDelay: "0.34s" }}>{profile.headline}</p>
              </div>
            </div>
            <div className="blur-in mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] font-semibold text-white/85" style={{ animationDelay: "0.42s" }}>
              {profile.rating !== null && (
                <span className="inline-flex items-center gap-1.5">
                  <Stars value={profile.rating} size={14} />
                  <span className="font-extrabold text-white">{profile.rating.toFixed(1)}</span>
                  <span className="text-white/65">({profile.reviewCount})</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden="true" /> {profile.location}</span>
              <span className="inline-flex items-center gap-1"><Globe size={14} aria-hidden="true" /> {modalityLabel(profile.modality)}</span>
              <span className="inline-flex items-center gap-1"><Award size={14} aria-hidden="true" /> {profile.yearsExperience} {t("common.yearsExp")}</span>
              {profile.responseTime && <span className="inline-flex items-center gap-1"><Clock size={14} aria-hidden="true" /> {t("live.respondsIn")} {profile.responseTime}</span>}
              {/* Real directory counts from the database — never invented. */}
              <span className="inline-flex items-center gap-1"><Check size={14} aria-hidden="true" /> {profile.completedContracts} {t("dir.completed")}</span>
              <span className="inline-flex items-center gap-1"><Sparkles size={14} aria-hidden="true" /> {profile.successStoriesCount} {t("dir.stories")}</span>
              <span className="inline-flex items-center gap-1"><CalendarClock size={14} aria-hidden="true" /> {profile.activeProjectsCount} {profile.activeProjectsCount === 1 ? t("dir.activeProject") : t("dir.activeProjects")}</span>
              {isOwn && (
                <>
                  <button type="button" onClick={() => shell.go({ name: "publishProject" })} className="glass-chip inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-[12px] font-extrabold text-white transition hover:opacity-90">
                    {t("projects.publishCta")}
                  </button>
                  <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="glass-chip inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-extrabold text-white transition hover:opacity-90">
                    {t("profile.changeCover")}
                  </button>
                </>
              )}
            </div>
        </div>
        </div>
      </section>
      <div className="mx-auto max-w-6xl px-4">

      {/* VERIFIED STRIP */}
      <div className="kyva-rise mt-5 flex flex-wrap items-center gap-2" style={{ animationDelay: "80ms" }}>
        <VerifiedBadges profile={profile} />
        <LevelBadge profile={profile} />
        {profile.completedContracts > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">
            <Check size={11} aria-hidden="true" /> {profile.completedContracts} {t("level.completed")}
          </span>
        )}
        {profile.rating === null && <span className="text-xs font-semibold text-[var(--faint)]">Sin reseñas todavía — las reseñas en KYVA solo nacen de contrataciones completadas.</span>}
        {!isOwn && shell.user && (
          <button type="button" onClick={() => setShowReport(!showReport)} className="ml-auto rounded-full px-3 py-2 text-xs font-semibold text-[var(--faint)]" aria-expanded={showReport}>
            Reportar perfil
          </button>
        )}
      </div>
      {!profile.credentialsReviewed && !isOwn && (
        <div className="kyva-rise mt-4 flex gap-3 rounded-[24px] border border-[#e8a33d]/50 bg-[var(--amber-soft)] px-4 py-3.5" role="alert" style={{ animationDelay: "140ms" }}>
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[#e8a33d] text-white">
            <TriangleAlert size={19} aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-extrabold text-[var(--text)]">{t("alert.nocedulaTitle")}</span>
            <span className="mt-0.5 block text-sm leading-relaxed text-[var(--dim)]">{t("alert.nocedulaBody")}</span>
          </span>
        </div>
      )}
      {notice && <p className="glass mt-4 rounded-3xl px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {showReport && (
        <form
          className="glass mt-4 flex flex-col gap-2 rounded-3xl p-3 sm:flex-row"
          onSubmit={(e) => { e.preventDefault(); if (reportReason.trim().length >= 5) report.mutate(); }}
        >
          <label htmlFor="report-reason" className="sr-only">Motivo del reporte</label>
          <input id="report-reason" {...FIELDS.reportTarget.reason} value={reportReason} onChange={(e) => setReportReason(e.target.value)} placeholder="Describe el motivo del reporte…" className="flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--text)]" />
          <button type="submit" disabled={report.isPending} className="rounded-full bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white">Enviar reporte</button>
        </form>
      )}

      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[1fr_370px]">
        <div className="order-2 min-w-0 lg:order-1">
          <Reveal>
            <h2 className="text-lg font-extrabold text-[var(--text)]">Acerca de</h2>
            <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-[var(--dim)]">{profile.bio || "Este profesional aún no escribió su descripción."}</p>
          </Reveal>
          {profile.specialties.length > 0 && (
            <Reveal>
              <h3 className="mt-7 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">Especialidades</h3>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {profile.specialties.map((s) => (
                  <Chip key={s} tone="blue" onClick={() => shell.go({ name: "explore", category: profile.category, subcategory: s })} label={`${t("cats.explore")}: ${s}`}>{s}</Chip>
                ))}
              </div>
            </Reveal>
          )}

          <Reveal>
            <h3 className="mt-8 text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("detail.practical")}</h3>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {[
                { Icon: MapPin, label: t("detail.location"), value: placeLabel(profile.location, profile.country) },
                { Icon: Globe, label: t("detail.modality"), value: modalityLabel(profile.modality) },
                { Icon: Award, label: t("detail.experience"), value: `${profile.yearsExperience} ${t("detail.yearsShort")}` },
                { Icon: Zap, label: t("detail.availability"), value: `KYVA LIVE · ${live.label}` },
                ...(profile.responseTime ? [{ Icon: Clock, label: t("detail.response"), value: profile.responseTime }] : []),
              ].map(({ Icon, label, value }) => (
                <div key={label} className="glass lift rounded-[20px] px-4 py-3.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">
                    <Icon size={13} className="text-[var(--accent)]" aria-hidden="true" /> {label}
                  </p>
                  <p className="mt-1 line-clamp-2 leading-snug text-sm font-extrabold text-[var(--text)]" title={value}>{value}</p>
                </div>
              ))}
            </div>
          </Reveal>

          {(profile.officeAddress || profile.mapsUrl) && (
            <Reveal>
              <div className="glass lift mt-6 flex flex-wrap items-center gap-3.5 rounded-[20px] px-4 py-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                  <MapPin size={18} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{shell.lang === "en" ? "Branch / office" : "Sucursal · Despacho"}</span>
                  <span className="block truncate text-sm font-extrabold text-[var(--text)]" title={profile.officeAddress}>{profile.officeAddress || placeLabel(profile.location, profile.country)}</span>
                </span>
                {profile.mapsUrl && (
                  <a href={profile.mapsUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2.5 text-[13px] font-extrabold text-white transition hover:opacity-90 active:scale-95">
                    {t("chat.openMaps")}
                  </a>
                )}
              </div>
            </Reveal>
          )}

          <Reveal className="scroll-mt-[72px]">
            <h2 className="mt-10 scroll-mt-[72px] text-lg font-extrabold text-[var(--text)]">{t("portfolio.title")}</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">{t("detail.chooseService")}</p>
          </Reveal>
          {services.length === 0 && <p className="mt-3 text-sm text-[var(--dim)]">{t("detail.noServicesYet")}</p>}
          <div className="mt-4 space-y-3.5" role="radiogroup" aria-label={t("detail.chooseService")}>
            {services.map((s, i) => {
              const selected = selectedService?.id === s.id;
              const st = statsByService.get(s.id);
              // Card as a vertical stack, not a squeezed two-column row:
              // the old layout put title + chip + price + radio in one
              // flex row, so on a 390px phone the title got ~94px and
              // wrapped to 4 lines while the chip floated at its middle
              // and the radio sat at the card's vertical center. Now
              // the title has its own full-width row (clamped to 2
              // lines), the chip its own row below, and price + radio
              // share the bottom row with the radio pinned to the top.
              const inner = (
                <>
                  <span className="block font-extrabold leading-snug text-[var(--text)] line-clamp-2">{s.title}</span>
                  <span className="mt-1.5 inline-flex shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">{s.billingType === "hourly" ? t("detail.hourly") : t("detail.fixedPrice")}</span>
                  {s.description && <span className="mt-1 line-clamp-2 block text-sm leading-relaxed text-[var(--dim)]">{s.description}</span>}
                  {/* Calificación EN VIVO de ESTE servicio: nace solo
                      de las reseñas de contrataciones que contrataron
                      este servicio exacto. */}
                  {st ? (
                    <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <Stars value={st.rating} size={12} />
                      <span className="font-extrabold text-[var(--text)]">{st.rating.toFixed(1)}</span>
                      <span className="font-semibold text-[var(--faint)]">· {st.reviewCount} {st.reviewCount === 1 ? "reseña" : "reseñas"} de este servicio</span>
                      <span className="inline-flex items-center gap-1 font-bold text-[var(--green)]"><span className="dot-ring h-1.5 w-1.5 rounded-full bg-[var(--green)]" aria-hidden="true" /> En vivo</span>
                    </span>
                  ) : (
                    <span className="mt-2 block text-xs font-semibold text-[var(--faint)]">Sin reseñas de este servicio todavía</span>
                  )}
                  {s.deliveryTime && (
                    <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[var(--faint)]">
                      <Clock size={12} aria-hidden="true" /> {s.deliveryTime}
                    </span>
                  )}
                  {/* Paquetes por nivel y extras con sus precios reales:
                      antes solo se mostraba el conteo ("N paquetes · N
                      extras"); el detalle y la compra estaban en el
                      modal de pago. Ahora el visitante ve cada nivel y
                      cada extra con su precio antes de elegir. */}
                  {(s.tiers.length > 0 || s.extras.length > 0) && (
                    <span className="mt-2 block space-y-1">
                      {s.tiers.map((tier) => (
                        <span key={`${tier.name}-${tier.price}`} className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-[var(--text)]">{tier.name}</span>
                          <span className="shrink-0 font-extrabold text-[var(--accent)]">{money(tier.price)}</span>
                        </span>
                      ))}
                      {s.extras.map((extra) => (
                        <span key={`${extra.name}-${extra.price}`} className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--dim)]">+ {extra.name}</span>
                          <span className="shrink-0 font-bold text-[var(--text)]">{money(extra.price)}</span>
                        </span>
                      ))}
                    </span>
                  )}
                  <span className="mt-3 flex items-start justify-between gap-3">
                    <span className="text-left">
                      <span className="block text-lg font-extrabold leading-none text-[var(--text)]">{moneyShort(s.price)}{s.billingType === "hourly" ? <span className="text-xs font-bold text-[var(--faint)]">{t("detail.perHour")}</span> : null}</span>
                      <span className="mt-1 block text-[10px] font-bold uppercase tracking-wide text-[var(--faint)]">MXN</span>
                    </span>
                    {!isOwn && (
                      <span
                        className={`grid h-6 w-6 shrink-0 place-items-center self-start rounded-full border-2 transition ${selected ? "border-[var(--accent)] bg-[var(--accent)] text-white" : "border-[var(--border)] text-transparent"}`}
                        aria-hidden="true"
                      >
                        <Check size={13} strokeWidth={3.5} />
                      </span>
                    )}
                  </span>
                  {isOwn && (
                    <span className="mt-2 block">
                      <ShareButtons text={`${t("share.serviceText")}: "${s.title}" — ${money(s.price)} · ${displayName} en KYVA AGENCY`} />
                    </span>
                  )}
                </>
              );
              const cls = "glass option-card kyva-rise block w-full rounded-[24px] p-5 text-left";
              return isOwn ? (
                <div key={s.id} className={cls} style={{ animationDelay: `${i * 70}ms` }}>{inner}</div>
              ) : (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-selected={selected}
                  onClick={() => pickService(s.id)}
                  className={`${cls} cursor-pointer active:scale-[0.99]`}
                  style={{ animationDelay: `${i * 70}ms` }}
                >
                  {inner}
                </button>
              );
            })}
          </div>

          {profile.socialLinks && (
            <p className="mt-7 text-sm text-[var(--dim)]">
              <span className="font-bold text-[var(--text)]">Contacto público: </span>{profile.socialLinks}
            </p>
          )}

          {/* CASOS DE ÉXITO DEL CREADOR — los casos que este profesional
              publicó en KYVA STORIES, con vistas y likes en vivo. Cada
              tarjeta abre la mini landing completa del caso. */}
          {(proStories.data?.stories.length ?? 0) > 0 && (
            <>
              <Reveal>
                <h2 className="mt-10 flex flex-wrap items-center gap-2.5 text-lg font-extrabold text-[var(--text)]">
                  Casos de éxito de {displayName}
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-[#14704f]">
                    <span className="dot-ring h-1.5 w-1.5 rounded-full bg-[var(--green)]" aria-hidden="true" /> En vivo
                  </span>
                </h2>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">Trabajo real publicado por {displayName} en KYVA STORIES: el resultado, su documento y cuántas personas lo han visto, actualizado en tiempo real.</p>
              </Reveal>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                {proStories.data!.stories.map((s, i) => {
                  const cover = s.thumbUrl || (s.mediaType === "image" ? s.mediaUrl : "") || categoryImage(s.category);
                  return (
                    <Reveal key={s.id} delay={i * 60} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => shell.go({ name: "story", storyId: s.id })}
                        className="glass lift block w-full min-w-0 overflow-hidden rounded-[24px] text-left"
                        aria-label={`Ver caso de éxito: ${s.title}`}
                      >
                        <span className="relative block">
                          <img src={cover} alt="" className="h-36 w-full object-cover" loading="lazy" />
                          <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-white backdrop-blur-md">
                            {s.mediaType === "video" ? <Play size={11} aria-hidden="true" /> : s.mediaType === "pdf" ? <FileText size={11} aria-hidden="true" /> : null}
                            {s.category}
                          </span>
                          {s.isExample && <span className="absolute right-3 top-3 rounded-full bg-[var(--amber)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-[#231a00]">{t("stories.example")}</span>}
                          {s.docUrl && s.mediaType !== "pdf" && (
                            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/50 px-2.5 py-1 text-[10px] font-bold text-white backdrop-blur-md">
                              <FileText size={11} aria-hidden="true" /> PDF adjunto
                            </span>
                          )}
                        </span>
                        <span className="block min-w-0 p-4">
                          {/* The title WRAPS (never truncate): a nowrap
                              title's min-content width was blowing the
                              whole card past the phone's right edge. */}
                          <span className="block break-words text-sm font-extrabold leading-snug text-[var(--text)]">{s.title}</span>
                          {s.resultText && <span className="mt-1 line-clamp-2 block break-words text-[13px] font-semibold leading-snug text-[#14704f]">{s.resultText}</span>}
                          <span className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-bold text-[var(--dim)]">
                            <span className="inline-flex items-center gap-1.5"><Eye size={14} className="text-[var(--accent)]" aria-hidden="true" /> {s.viewsCount} {t("stories.views")}</span>
                            <span className="inline-flex items-center gap-1.5"><Heart size={14} className="text-[var(--red)]" aria-hidden="true" /> {s.likesCount} {t("stories.likes")}</span>
                            <span className="ml-auto whitespace-nowrap font-extrabold text-[var(--accent)]">{t("stories.viewCase")}</span>
                          </span>
                        </span>
                      </button>
                    </Reveal>
                  );
                })}
              </div>
            </>
          )}

          <Reveal>
            <h2 className="mt-10 flex flex-wrap items-center gap-2.5 text-lg font-extrabold text-[var(--text)]">
              Reseñas de contrataciones verificadas
              {reviews.length > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide text-[#14704f]">
                  <span className="dot-ring h-1.5 w-1.5 rounded-full bg-[var(--green)]" aria-hidden="true" /> En vivo · {reviews.length} {reviews.length === 1 ? "reseña" : "reseñas"}
                </span>
              )}
            </h2>
            {reviews.length === 0 && (
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">Todavía no hay reseñas. En KYVA las reseñas solo pueden dejarse después de una contratación completada y pagada en la plataforma.</p>
            )}
          </Reveal>
          <ul className="mt-4 space-y-4">
            {reviews.map((r, i) => (
              <Reveal key={r.id} delay={i * 60}>
                <li className="glass lift rounded-[24px] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2.5">
                      <Avatar name={r.clientName} size={36} />
                      <span className="font-bold text-[var(--text)]">{r.clientName}</span>
                    </span>
                    <Stars value={(r.quality + r.communication + r.professionalism + r.punctuality) / 4} />
                  </div>
                  <p className="mt-2 text-xs text-[var(--faint)]">
                    Calidad {r.quality} · Comunicación {r.communication} · Profesionalismo {r.professionalism} · Puntualidad {r.punctuality} · {fmtDate(r.createdAt)}
                  </p>
                  {r.comment && <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{r.comment}</p>}
                  {/* Fotos que el cliente adjuntó a su reseña: la
                      evidencia visual de lo que recibió. */}
                  {r.imageUrls.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {r.imageUrls.map((u, j) => (
                        <a key={u} href={u} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl ring-1 ring-[var(--border)] transition hover:opacity-90" aria-label={`Foto ${j + 1} de la reseña de ${r.clientName} (abrir en grande)`}>
                          <img src={u} alt={`Foto ${j + 1} adjunta a la reseña de ${r.clientName}`} className="h-20 w-20 object-cover" loading="lazy" />
                        </a>
                      ))}
                    </div>
                  )}
                  {r.response && <p className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--dim)]"><span className="font-bold text-[var(--text)]">Respuesta del profesional: </span>{r.response}</p>}
                </li>
              </Reveal>
            ))}
          </ul>
        </div>

        <aside aria-label={t("detail.priceTitle")} className="order-1 min-w-0 lg:order-2 lg:sticky lg:top-24">
          {/* FEVER-STYLE PRICE PANEL */}
          <div className="glass-strong panel-in overflow-hidden rounded-[28px] shadow-[0_24px_48px_rgba(16,24,32,0.16)]">
            <div className="p-5 sm:p-6">
              <div className="flex items-end justify-between gap-3">
                <p className="leading-none">
                  <span className="block text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("common.from")}</span>
                  {selectedService ? (
                    <span key={`${selectedService.id}-${effectivePrice}`} className="price-pop mt-1.5 text-[30px] font-extrabold tracking-tight text-[var(--text)]">{moneyShort(effectivePrice)}</span>
                  ) : (
                    <span className="mt-1.5 block text-[30px] font-extrabold tracking-tight text-[var(--text)]">{moneyShort(profile.priceFrom)}</span>
                  )}
                  <span className="ml-1 text-xs font-bold text-[var(--faint)]">MXN</span>
                </p>
                {profile.rating !== null && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-2)] px-2.5 py-1.5 text-xs font-extrabold text-[var(--text)]">
                    <Star size={12} className="fill-[#e8a33d] text-[#e8a33d]" aria-hidden="true" /> {profile.rating.toFixed(1)}
                    <span className="font-semibold text-[var(--faint)]">({profile.reviewCount})</span>
                  </span>
                )}
              </div>

              {selectedService ? (
                <div className="mt-5">
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("detail.priceTitle")}</p>
                  <dl className="mt-2.5 space-y-2 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="min-w-0 truncate font-semibold text-[var(--dim)]">{selectedService.title}{selTier ? ` · ${selTier.name}` : ""}</dt>
                      <dd className="shrink-0 font-bold text-[var(--text)]">{money(selTier ? selTier.price : selectedService.price)}</dd>
                    </div>
                    {extraSel.map((i) => selectedService.extras[i] ? (
                      <div key={i} className="flex items-baseline justify-between gap-3">
                        <dt className="min-w-0 truncate font-semibold text-[var(--dim)]">Extra · {selectedService.extras[i]!.name}</dt>
                        <dd className="shrink-0 font-bold text-[var(--text)]">{money(selectedService.extras[i]!.price)}</dd>
                      </div>
                    ) : null)}
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="font-semibold text-[var(--dim)]">{t("detail.proReceives")}</dt>
                      <dd className="shrink-0 font-bold text-[var(--text)]">{money(effectivePrice - Math.round(effectivePrice * 0.05))}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="font-semibold text-[var(--dim)]">{t("detail.platformFee")}</dt>
                      <dd className="inline-flex shrink-0 items-center gap-1.5 font-bold text-[var(--text)]">
                        {money(Math.round(effectivePrice * 0.05))}
                        <span className="rounded-full bg-[var(--green-soft)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[#14704f]">{t("detail.noCommission")}</span>
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-2 text-[11px] leading-relaxed text-[var(--faint)]">{t("detail.noCommissionNote")}</p>
                  <div className="mt-3.5 flex items-baseline justify-between border-t border-[var(--border)] pt-3.5">
                    <span className="text-sm font-extrabold text-[var(--text)]">{t("detail.total")}</span>
                    <span key={`total-${selectedService.id}-${effectivePrice}`} className="price-pop text-xl font-extrabold text-[var(--text)]">{money(effectivePrice)}</span>
                  </div>

                  {selectedService.billingType === "hourly" && (
                    <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--accent-soft)] px-3.5 py-3 text-[13px] font-semibold leading-relaxed text-[var(--accent-strong)]" role="note">
                      <Clock size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                      {t("detail.hourlyNote")}
                    </p>
                  )}

                  {selectedService.tiers.length > 0 && selectedService.billingType !== "hourly" && (
                    <fieldset className="mt-4">
                      <legend className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">Paquetes por nivel</legend>
                      <div className="mt-2 space-y-2" role="radiogroup" aria-label="Paquetes por nivel">
                        <button type="button" role="radio" aria-checked={tierIndex === -1} onClick={() => setTierIndex(-1)} className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition ${tierIndex === -1 ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)]"}`}>
                          <span className="font-bold text-[var(--text)]">Base</span>
                          <span className="font-extrabold text-[var(--text)]">{money(selectedService.price)}</span>
                        </button>
                        {selectedService.tiers.map((tier, i) => (
                          <button key={i} type="button" role="radio" aria-checked={tierIndex === i} onClick={() => setTierIndex(i)} className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${tierIndex === i ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)]"}`}>
                            <span className="flex items-center justify-between gap-2 text-sm">
                              <span className="font-bold text-[var(--text)]">{tier.name}</span>
                              <span className="font-extrabold text-[var(--text)]">{money(tier.price)}</span>
                            </span>
                            {(tier.features || tier.deliveryTime) && (
                              <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">{tier.features}{tier.deliveryTime ? ` · ${tier.deliveryTime}` : ""}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {selectedService.extras.length > 0 && selectedService.billingType !== "hourly" && (
                    <fieldset className="mt-4">
                      <legend className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">Extras</legend>
                      <div className="mt-2 space-y-1.5">
                        {selectedService.extras.map((extra, i) => (
                          <label key={i} className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm">
                            <input
                              type="checkbox"
                              checked={extraSel.includes(i)}
                              onChange={(e) => setExtraSel(e.target.checked ? [...extraSel, i] : extraSel.filter((x) => x !== i))}
                              className="h-4.5 w-4.5 shrink-0 accent-[#246bfd]"
                            />
                            <span className="min-w-0 flex-1 font-semibold text-[var(--text)]">{extra.name}</span>
                            <span className="shrink-0 font-extrabold text-[var(--text)]">+{money(extra.price)}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {!isOwn && (
                    <fieldset className="mt-4">
                      <legend className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">Cláusulas en un clic · gratis</legend>
                      <div className="mt-2 space-y-1.5">
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm">
                          <input type="checkbox" checked={nda} onChange={(e) => setNda(e.target.checked)} className="mt-0.5 h-4.5 w-4.5 shrink-0 accent-[#246bfd]" />
                          <span><span className="font-bold text-[var(--text)]">Acuerdo de confidencialidad (NDA)</span><span className="block text-xs text-[var(--dim)]">Ambas partes se obligan a no divulgar la información de esta contratación.</span></span>
                        </label>
                        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm">
                          <input type="checkbox" checked={ipTransfer} onChange={(e) => setIpTransfer(e.target.checked)} className="mt-0.5 h-4.5 w-4.5 shrink-0 accent-[#246bfd]" />
                          <span><span className="font-bold text-[var(--text)]">Cesión de propiedad intelectual</span><span className="block text-xs text-[var(--dim)]">La PI del trabajo entregado pasa a ti al confirmarse el pago.</span></span>
                        </label>
                      </div>
                    </fieldset>
                  )}
                </div>
              ) : (
                <p className="mt-4 text-sm leading-relaxed text-[var(--dim)]">Este profesional aún no publica servicios con precio fijo. Puedes pedirle una propuesta sin costo.</p>
              )}

              {!isOwn && (
                <div className="mt-5 space-y-2.5">
                  {selectedService && hireArgs && (
                    <button
                      type="button"
                      disabled={hire.isPending}
                      onClick={() => (shell.requireAuth() ? hire.mutate(hireArgs) : undefined)}
                      className="shine w-full rounded-full bg-[var(--accent)] py-3.5 text-[15px] font-extrabold text-white shadow-[0_14px_28px_rgba(36,107,253,0.38)] transition hover:opacity-95 active:scale-[0.98] disabled:opacity-50"
                    >
                      {selectedService.billingType === "hourly" ? t("detail.hireHourly") : t("detail.hireNow")}
                    </button>
                  )}
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={startChat.isPending}
                      onClick={openChat}
                      className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--navy)] py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
                    >
                      {viewerHasPaidContract ? <MessageCircle size={15} aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />} {t("detail.message")}
                    </button>
                    <button
                      type="button"
                      onClick={() => (shell.requireAuth() ? setShowBooking(!showBooking) : undefined)}
                      className="glass inline-flex items-center justify-center gap-1.5 rounded-full py-3 text-sm font-extrabold text-[var(--text)] transition active:scale-[0.98]"
                      aria-expanded={showBooking}
                    >
                      <CalendarClock size={15} aria-hidden="true" /> {t("booking.book")}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => shell.go({ name: "publish" })}
                    className="w-full rounded-full py-2 text-sm font-extrabold text-[var(--accent)] transition hover:underline"
                  >
                    Solicitar propuesta
                  </button>
                  {selectedService && selectedService.billingType !== "hourly" && (
                    <div className="border-t border-[var(--border)] pt-3">
                      <button
                        type="button"
                        onClick={() => (shell.requireAuth() ? setShowRecurring(!showRecurring) : undefined)}
                        aria-expanded={showRecurring}
                        className="inline-flex items-center gap-1.5 text-sm font-extrabold text-[var(--text)]"
                      >
                        <Repeat size={15} className="text-[var(--accent)]" aria-hidden="true" /> ¿Lo necesitas cada mes? Crea un plan recurrente
                      </button>
                      {showRecurring && (
                        <form
                          className="kyva-rise mt-3 grid gap-2.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (recDetail.trim().length < 3) { setNotice("Describe el plan mensual (por ejemplo: 4 sesiones al mes)."); return; }
                            recurring.mutate({ title: selectedService.title, amount: effectivePrice });
                          }}
                        >
                          <div>
                            <label htmlFor="rec-detail" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">Qué incluye cada mes</label>
                            <input id="rec-detail" {...FIELDS.createRecurringPlan.detail} value={recDetail} onChange={(e) => setRecDetail(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]" placeholder="Ej. 4 sesiones al mes · Mantenimiento mensual" />
                          </div>
                          <p className="text-xs leading-relaxed text-[var(--dim)]">
                            Se cobra {money(effectivePrice)} hoy y cada 30 días con KYVA PAY, con el mismo reparto 95/5 y la protección de la Garantía KYVA. Cancela cuando quieras desde tus contrataciones: sin penalización y el mes pagado se mantiene.
                          </p>
                          <button type="submit" disabled={recurring.isPending} className="rounded-full bg-[var(--navy)] py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50">
                            {recurring.isPending ? "Creando plan…" : `Crear plan mensual · ${money(effectivePrice)}/mes`}
                          </button>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}
              {isOwn && <p className="mt-4 rounded-2xl bg-[var(--surface-2)] px-3.5 py-2.5 text-xs font-semibold text-[var(--dim)]">Este es tu perfil público: así lo ven los clientes.</p>}

              {showBooking && !isOwn && (
                <form
                  className="kyva-rise mt-4 border-t border-[var(--border)] pt-4"
                  aria-label={t("booking.title")}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!booking.date) { setNotice(shell.lang === "en" ? "Pick a date for the appointment." : "Elige la fecha de la cita."); return; }
                    book.mutate();
                  }}
                >
                  <p className="text-sm font-extrabold text-[var(--text)]">{t("booking.title")} · KYVA BOOKING</p>
                  {viewerPaidContracts.length === 0 ? (
                    <div className="mt-3 rounded-2xl bg-[var(--amber-soft)] px-4 py-3.5">
                      <p className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                        <Lock size={15} className="shrink-0 text-[var(--amber)]" aria-hidden="true" /> {t("agenda.lockedTitle")}
                      </p>
                      <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">{t("agenda.lockedBody")}</p>
                    </div>
                  ) : (
                  <>
                  {viewerPaidContracts.length > 1 ? (
                    <div className="mt-3">
                      <label htmlFor="bk-contract" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("agenda.pickContract")}</label>
                      <select id="bk-contract" value={bookingContractId} onChange={(e) => setBookingContractId(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]">
                        <option value={0}>{t("agenda.contract")}</option>
                        {viewerPaidContracts.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                      </select>
                    </div>
                  ) : (
                    <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--green-soft)] px-3 py-1.5 text-xs font-extrabold text-[#14704f]">
                      <BadgeCheck size={13} aria-hidden="true" /> {t("agenda.contract")}: {viewerPaidContracts[0]?.title}
                    </p>
                  )}
                  <div className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3.5 py-3">
                    <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("agenda.daysTitle")}</p>
                    {profile.weeklyHours.filter((d) => d.open).length === 0 ? (
                      <p className="mt-1 text-[13px] font-semibold leading-relaxed text-[var(--dim)]">{t("agenda.noDays")}</p>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                          const d = profile.weeklyHours.find((x) => x.day === day);
                          if (!d?.open) return null;
                          const names = shell.lang === "en" ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
                          return (
                            <span key={day} className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--text)]">
                              {names[day]} {d.from}–{d.to}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2.5 [&>*]:min-w-0">
                    <div>
                      <label htmlFor="bk-date" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("booking.date")}</label>
                      <input id="bk-date" type="date" required value={booking.date} onChange={(e) => setBooking({ ...booking, date: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]" />
                    </div>
                    <div>
                      <label htmlFor="bk-time" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("booking.time")}</label>
                      <input id="bk-time" type="time" required value={booking.time} onChange={(e) => setBooking({ ...booking, time: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]" />
                    </div>
                    <div>
                      <label htmlFor="bk-duration" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("booking.duration")}</label>
                      <select id="bk-duration" value={booking.durationMin} onChange={(e) => setBooking({ ...booking, durationMin: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]">
                        {[30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m} min</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="bk-modality" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("booking.modality")}</label>
                      <select id="bk-modality" value={booking.modality} onChange={(e) => setBooking({ ...booking, modality: e.target.value as typeof booking.modality })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]">
                        <option value="remoto">{t("booking.virtual")}</option>
                        <option value="presencial">{t("booking.inPerson")}</option>
                      </select>
                    </div>
                  </div>
                  <div className="mt-2.5">
                    <label htmlFor="bk-note" className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("booking.note")}</label>
                    <input id="bk-note" {...FIELDS.createBooking.note} value={booking.note} onChange={(e) => setBooking({ ...booking, note: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-sm text-[var(--text)]" />
                  </div>
                  <button type="submit" disabled={book.isPending} className="mt-3.5 w-full rounded-full bg-[var(--accent)] py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50">
                    {t("booking.submit")}
                  </button>
                  </>
                  )}
                </form>
              )}

              <ul className="mt-5 space-y-2 border-t border-[var(--border)] pt-4 text-xs font-semibold text-[var(--dim)]">
                <li className="flex items-center gap-2"><ShieldCheck size={14} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> Pago protegido con KYVA PAY</li>
                <li className="flex items-center gap-2"><Lock size={14} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> Garantía KYVA: en relaciones nuevas tu pago queda retenido hasta que apruebes la entrega (o 48 h después) — <button type="button" onClick={() => shell.go({ name: "guarantee" })} className="font-bold text-[var(--accent)] hover:underline">ver reglas</button></li>
                <li className="flex items-center gap-2"><FileCheck2 size={14} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> Comprobante para ambas partes</li>
                <li className="flex items-center gap-2"><Lock size={14} className="shrink-0 text-[var(--faint)]" aria-hidden="true" /> Entorno de pruebas: ningún cargo es real todavía</li>
              </ul>
            </div>
          </div>

          <div className="kyva-rise mt-4" style={{ animationDelay: "200ms" }}>
            <TrustPassport profile={profile} />
          </div>
        </aside>
      </div>

      {/* MOBILE FLOATING ACTION BAR — follows the selected service. The app
          nav slides away on detail routes, so the bar owns the bottom edge
          (with safe-area clearance) and nothing covers its buttons. While
          the account hub is open, this wrapper withdraws the bar completely
          — off-canvas, transparent and inert — exactly like the bottom
          navigation, so the hub's logout row stays visible and tappable. */}
      {!isOwn && (
        <div
          className={`fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-40 transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] lg:hidden ${shell.accountMenuOpen ? "pointer-events-none translate-y-[135%] opacity-0" : ""}`}
          aria-hidden={shell.accountMenuOpen}
          inert={shell.accountMenuOpen}
        >
          <div className="glass-strong bar-in flex items-center gap-2.5 rounded-full p-2 pl-4 shadow-[0_18px_40px_rgba(16,24,32,0.28)]">
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[10px] font-bold uppercase tracking-wide text-[var(--faint)]">
              {selectedService ? selectedService.title : t("common.from")}
            </span>
            <span key={selectedService?.id ?? 0} className="price-pop truncate text-[15px] font-extrabold text-[var(--text)]">
              {moneyShort(selectedService ? effectivePrice : profile.priceFrom)}
            </span>
          </span>
          <button
            type="button"
            disabled={startChat.isPending}
            onClick={openChat}
            className="grid h-[45px] w-[45px] shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--text)] transition active:scale-90"
            aria-label={t("detail.message")}
          >
            {viewerHasPaidContract ? <MessageCircle size={18} aria-hidden="true" /> : <Lock size={18} aria-hidden="true" />}
          </button>
          {selectedService && hireArgs ? (
            <button
              type="button"
              disabled={hire.isPending}
              onClick={() => (shell.requireAuth() ? hire.mutate(hireArgs) : undefined)}
              className="shine inline-flex min-h-[45px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(36,107,253,0.4)] transition active:scale-95 disabled:opacity-50"
            >
              {t("detail.hireNow")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => shell.go({ name: "publish" })}
              className="shine inline-flex min-h-[45px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-3 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(36,107,253,0.4)] transition active:scale-95"
            >
              Solicitar propuesta
            </button>
          )}
          </div>
        </div>
      )}

      {/* BUY-FIRST GATE — shown instead of the chat when the viewer
          has not paid this professional yet: the rule, the default
          consultation and the whole portfolio, each with its buy
          button (the regular hire → KYVA PAY checkout flow). Paying
          any of them unlocks the direct chat automatically. */}
      {showGate && (
        <div className="fixed inset-0 z-[80] grid place-items-center px-3 py-6" role="dialog" aria-modal="true" aria-labelledby="gate-title">
          <button type="button" aria-label={t("gate.close")} onClick={() => setShowGate(false)} className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/50 backdrop-blur-[3px]" />
          <div className="menu-in relative max-h-[calc(100dvh-3rem)] w-full max-w-lg overflow-y-auto rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-6 shadow-[0_32px_80px_rgba(9,13,19,0.4)] sm:p-7">
            <button
              type="button"
              onClick={() => setShowGate(false)}
              aria-label={t("gate.close")}
              className="absolute right-4 top-4 grid h-9 w-9 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.22em] text-[var(--accent)]">
              <Lock size={14} aria-hidden="true" /> KYVA CONNECT
            </p>
            <h2 id="gate-title" className="mt-2 pr-8 text-[22px] font-extrabold leading-tight tracking-tight text-[var(--text)]">
              {t("gate.title")}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">{t("gate.body")}</p>
            {services.length === 0 ? (
              <div className="mt-5 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <p className="text-sm leading-relaxed text-[var(--dim)]">{t("gate.noServices")}</p>
                <button
                  type="button"
                  onClick={() => { setShowGate(false); shell.go({ name: "publish" }); }}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.99]"
                >
                  {t("gate.publishFree")}
                </button>
              </div>
            ) : (
              <ul className="mt-5 space-y-2.5">
                {services.map((s, i) => (
                  <li
                    key={s.id}
                    className={`rounded-3xl p-4 ${i === 0 ? "border-2 border-[var(--accent)] bg-[var(--accent-soft)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}
                  >
                    {/* The default-consultation marker gets its OWN
                        full-width row above the service row: a small,
                        single-line, soft pill that never competes with
                        the title for width (the old solid pill sat in
                        the title column, wrapped to two lines and
                        squeezed the title, price and button). */}
                    {i === 0 && (
                      <span className="mb-2.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[var(--surface)] px-2 py-[3px] text-[9px] font-extrabold uppercase tracking-[0.14em] text-[var(--accent)] shadow-[0_1px_4px_rgba(16,24,32,0.10)]">
                        <Sparkles size={10} aria-hidden="true" /> {t("gate.default")}
                      </span>
                    )}
                    <span className="flex items-start gap-3">
                      <span className="min-w-0 flex-1">
                        <span className={`block text-sm font-extrabold text-[var(--text)] ${i === 0 ? "line-clamp-2 leading-snug" : "truncate"}`} title={s.title}>{s.title}</span>
                        {s.deliveryTime && (
                          <span className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-[var(--faint)]">
                            <Clock size={11} aria-hidden="true" /> {s.deliveryTime}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-[15px] font-extrabold leading-none text-[var(--text)]">{money(s.price)}</span>
                        <button
                          type="button"
                          disabled={hire.isPending}
                          onClick={() => hire.mutate({ serviceId: s.id, tierIndex: -1, extraIndexes: [], includeNda: false, ipTransfer: false })}
                          className="mt-2 whitespace-nowrap rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-extrabold text-white shadow-[0_8px_20px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-95 disabled:opacity-50"
                        >
                          {t("detail.hireNow")}
                        </button>
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 flex items-start gap-2 text-xs font-semibold leading-relaxed text-[var(--dim)]">
              <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
              Pago protegido con KYVA PAY y la Garantía KYVA: en relaciones nuevas tu dinero queda retenido hasta que apruebes la entrega.
            </p>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

// ---------------- Requests board ----------------

export function RequestsBoard({ shell, initialCategory = "" }: { shell: Shell; initialCategory?: string }) {
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [category, setCategory] = useState(initialCategory);
  const [country, setCountry] = useState("");
  const [query, setQuery] = useState("");
  const list = useQuery({
    queryKey: ["requests", { category, country, query }],
    queryFn: () => api.listRequests({ category, country, query, modality: "" }),
  });
  return (
    <div className="mx-auto max-w-6xl px-4 pb-8 pt-6 sm:pt-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2.5 text-[26px] font-extrabold tracking-tight text-[var(--text)] sm:text-3xl">
            <span className="relative flex h-3 w-3" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#20a47a] opacity-60" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-[#20a47a]" />
            </span>
            Solicitudes en vivo
          </h1>
          <p className="mt-1 text-sm text-[var(--dim)]">Oportunidades abiertas. Con KYVA PROFESSIONAL puedes enviar propuestas y cotizar.</p>
        </div>
        <button type="button" onClick={() => shell.go({ name: "publish" })} className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_10px_24px_rgba(40,120,185,0.4)] transition hover:bg-[#1f639a] active:scale-95">
          Publicar una solicitud
        </button>
      </div>
      <div className="glass-strong shine mt-6 flex items-center gap-2 rounded-full p-2 pl-5">
        <Search className="shrink-0 text-[var(--accent)]" size={20} aria-hidden="true" />
        <label htmlFor="req-search" className="sr-only">Buscar solicitudes</label>
        <input id="req-search" {...FIELDS.listRequests.query} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar solicitudes por palabra clave…" className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-[var(--text)] outline-none placeholder:font-medium placeholder:text-[var(--faint)]" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label htmlFor="req-country" className="text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">{t("explore.country")}</label>
        <select id="req-country" {...FIELDS.listRequests.country} value={country} onChange={(e) => setCountry(e.target.value)} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--text)]">
          <option value="">{t("explore.allCountries")}</option>
          {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <DragRail group label="Filtrar por categoría" className="rail-chips mt-2 gap-2">
        <button type="button" onClick={() => setCategory("")} aria-pressed={category === ""} className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold transition active:scale-95 ${category === "" ? "bg-[var(--navy)] text-white shadow-[0_8px_18px_rgba(16,24,32,0.3)]" : "glass text-[var(--dim)]"}`}>Todas</button>
        {boot.data?.categories.map((c) => (
          <button key={c.id} type="button" onClick={() => setCategory(category === c.name ? "" : c.name)} aria-pressed={category === c.name} className={`inline-flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-sm font-bold transition active:scale-95 ${category === c.name ? "bg-[var(--navy)] text-white shadow-[0_8px_18px_rgba(16,24,32,0.3)]" : "glass text-[var(--dim)]"}`}>
            <img src={categoryImage(c.name, c.slug)} alt="" className="h-7 w-7 rounded-full object-cover" loading="lazy" />
            {c.name}
          </button>
        ))}
      </DragRail>
      <SavedSearchPanel shell={shell} kind="demand" query={query} category={category} location={shell.profile?.location ?? ""} />
      {list.isPending && <p className="mt-6 text-sm text-[var(--dim)]">Cargando solicitudes…</p>}
      {list.data && list.data.requests.length === 0 && (
        <div className="mt-6"><EmptyState title="No hay solicitudes abiertas aquí" body="Cambia de categoría o vuelve pronto: los clientes publican solicitudes todos los días." /></div>
      )}
      <div className="mt-6 grid items-stretch gap-4 md:grid-cols-2">
        {list.data?.requests.map((r, i) => (
          <div key={r.id} className="kyva-rise h-full" style={{ animationDelay: `${Math.min(i, 6) * 55}ms` }}>
            <RequestCard request={r} onOpen={(id) => shell.go({ name: "request", requestId: id })} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------- Request detail + proposals ----------------

type RequestData = ApiResponse<typeof api, "getRequest">["request"];

/** Owner-only editor for an OPEN request: the client can correct what
 * they published (title, budget, place…) instead of being stuck with
 * a typo until they close it. The server only accepts edits while the
 * request is open, so agreed terms are never rewritten mid-deal. */
function EditRequestForm({ shell, request }: { shell: Shell; request: RequestData }) {
  const qc = useQueryClient();
  const boot = useQuery({ queryKey: ["bootstrap"], queryFn: () => api.bootstrap({}) });
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    title: request.title,
    category: request.category,
    specialty: request.specialty,
    description: request.description,
    budget: request.budget > 0 ? String(request.budget) : "",
    location: request.location,
    country: request.country || "México",
    modality: (request.modality || "ambos") as "presencial" | "remoto" | "ambos",
    urgency: (request.urgency || "media") as "baja" | "media" | "alta",
    desiredDate: request.desiredDate,
  });
  const save = useMutation({
    mutationFn: async () =>
      await api.updateRequest({
        userId: shell.user!.id,
        requestId: request.id,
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
    onSuccess: () => {
      setNotice(shell.lang === "en" ? "Request updated: professionals now see the new version." : "Solicitud actualizada: los profesionales ya ven la versión nueva.");
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["request", request.id] });
      qc.invalidateQueries({ queryKey: ["requests"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar."),
  });
  // Attachments (0043): the owner adds files from this editor; they
  // upload immediately and appear in the request gallery at once.
  const atts = useQuery({
    queryKey: ["request-attachments", request.id],
    queryFn: () => api.listRequestAttachments({ requestId: request.id }),
    enabled: open,
  });
  const [attachError, setAttachError] = useState("");
  const [uploading, setUploading] = useState(false);
  const uploadFiles = async (files: File[]) => {
    const existing = atts.data?.attachments.length ?? 0;
    if (existing + files.length > 5) {
      setAttachError(t("req.attachTooMany"));
      return;
    }
    setUploading(true);
    setAttachError("");
    let failed = 0;
    for (const f of files) {
      try {
        const enc = await fileToBase64(f);
        await api.uploadRequestAttachment({
          userId: shell.user!.id,
          requestId: request.id,
          file: { dataBase64: enc.dataBase64, mimeType: f.type, fileName: f.name },
        });
      } catch {
        failed += 1;
      }
    }
    setUploading(false);
    if (failed > 0) setAttachError(t("req.attachUploadFail"));
    qc.invalidateQueries({ queryKey: ["request-attachments", request.id] });
    qc.invalidateQueries({ queryKey: ["request", request.id] });
  };
  const delAtt = useMutation({
    mutationFn: async (attachmentId: number) => await api.deleteRequestAttachment({ userId: shell.user!.id, attachmentId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["request-attachments", request.id] });
      qc.invalidateQueries({ queryKey: ["request", request.id] });
    },
    onError: (e) => setAttachError(e instanceof Error ? e.message : t("req.attachUploadFail")),
  });
  const inp = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  const lbl = "text-sm font-bold text-[var(--text)]";
  if (request.status !== "open") return null;
  return (
    <section aria-labelledby="edit-req-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="edit-req-h" className="text-lg font-extrabold text-[var(--text)]">{shell.lang === "en" ? "Your request" : "Tu solicitud"}</h2>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition active:scale-95"
        >
          {open ? (shell.lang === "en" ? "Close editor" : "Cerrar editor") : (shell.lang === "en" ? "Edit request" : "Editar solicitud")}
        </button>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {shell.lang === "en"
          ? "You can edit it while it is open. Once a proposal is accepted and contracting starts, its terms are locked."
          : "Puedes editarla mientras esté abierta. Cuando aceptes una propuesta y empiece la contratación, sus condiciones quedan fijas."}
      </p>
      {notice && <p className="mt-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {open && (
        <form
          className="mt-4 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (form.title.trim().length < 10 || form.description.trim().length < 20 || !form.category) {
              setNotice(shell.lang === "en" ? "The title needs at least 10 characters, the description at least 20, and a category is required." : "El título necesita al menos 10 caracteres, la descripción al menos 20 y la categoría es obligatoria.");
              return;
            }
            save.mutate();
          }}
        >
          <div>
            <label htmlFor="er-title" className={lbl}>{shell.lang === "en" ? "Title" : "Título"}</label>
            <input id="er-title" {...FIELDS.updateRequest.title} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inp} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="er-cat" className={lbl}>{shell.lang === "en" ? "Category" : "Categoría"}</label>
              <select id="er-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inp}>
                {boot.data?.categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="er-spec" className={lbl}>{shell.lang === "en" ? "Specialty (optional)" : "Especialidad (opcional)"}</label>
              <input id="er-spec" {...FIELDS.updateRequest.specialty} value={form.specialty} onChange={(e) => setForm({ ...form, specialty: e.target.value })} className={inp} />
            </div>
          </div>
          <div>
            <label htmlFor="er-desc" className={lbl}>{shell.lang === "en" ? "Description" : "Descripción"}</label>
            <textarea id="er-desc" {...FIELDS.updateRequest.description} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={4} className={inp} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="er-budget" className={lbl}>{shell.lang === "en" ? "Estimated budget (MXN, 0 = to quote)" : "Presupuesto estimado (MXN, 0 = a cotizar)"}</label>
              <input id="er-budget" {...FIELDS.updateRequest.budget} type="number" inputMode="numeric" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} className={inp} />
            </div>
            <div>
              <label htmlFor="er-loc" className={lbl}>{shell.lang === "en" ? "Location" : "Ubicación"}</label>
              <input id="er-loc" {...FIELDS.updateRequest.location} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inp} />
            </div>
            <div>
              <label htmlFor="er-country" className={lbl}>{shell.lang === "en" ? "Country" : "País"}</label>
              <select id="er-country" {...FIELDS.updateRequest.country} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} className={inp}>
                {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="er-mod" className={lbl}>{shell.lang === "en" ? "Modality" : "Modalidad"}</label>
              <select id="er-mod" value={form.modality} onChange={(e) => setForm({ ...form, modality: e.target.value as typeof form.modality })} className={inp}>
                <option value="ambos">{shell.lang === "en" ? "In person or remote" : "Presencial o remoto"}</option>
                <option value="presencial">{shell.lang === "en" ? "In person" : "Presencial"}</option>
                <option value="remoto">{shell.lang === "en" ? "Remote / online" : "Remoto / en línea"}</option>
              </select>
            </div>
            <div>
              <label htmlFor="er-urg" className={lbl}>{shell.lang === "en" ? "Urgency" : "Urgencia"}</label>
              <select id="er-urg" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value as typeof form.urgency })} className={inp}>
                <option value="baja">{shell.lang === "en" ? "No rush" : "Sin prisa"}</option>
                <option value="media">{shell.lang === "en" ? "Normal" : "Normal"}</option>
                <option value="alta">{shell.lang === "en" ? "Urgent" : "Urgente"}</option>
              </select>
            </div>
            <div>
              <label htmlFor="er-date" className={lbl}>{shell.lang === "en" ? "Desired date (optional)" : "Fecha deseada (opcional)"}</label>
              <input id="er-date" {...FIELDS.updateRequest.desiredDate} value={form.desiredDate} onChange={(e) => setForm({ ...form, desiredDate: e.target.value })} className={inp} />
            </div>
          </div>
          <div>
            <p className={lbl}>{t("req.attachments")}</p>
            <p className="mt-0.5 text-xs text-[var(--dim)]">{t("req.attachHint")}</p>
            <div className="mt-2">
              <AttachmentPicker
                files={[]}
                onAdd={(fs) => { void uploadFiles(fs); }}
                onRemove={() => {}}
                max={5}
                count={atts.data?.attachments.length ?? 0}
                disabled={uploading}
                error={attachError}
              />
            </div>
            {uploading && <p className="mt-2 text-xs font-semibold text-[var(--dim)]">{t("req.attachUploading")}</p>}
            <AttachmentGallery attachments={atts.data?.attachments ?? []} canDelete onDelete={(id) => delAtt.mutate(id)} />
          </div>
          <button type="submit" disabled={save.isPending} className="justify-self-start rounded-xl bg-[var(--green)] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">
            {save.isPending ? (shell.lang === "en" ? "Saving…" : "Guardando…") : (shell.lang === "en" ? "Save changes" : "Guardar cambios")}
          </button>
        </form>
      )}
    </section>
  );
}

/** Owner close/reopen control: closing takes the request off the
 * board (no new proposals), reopening publishes it again. While the
 * request is in contracting there is nothing to close here — the
 * contract itself carries the lifecycle from that point. */
function RequestStatusControl({ shell, request }: { shell: Shell; request: RequestData }) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  // Closing is reversible and deleting is forever: the confirm copy
  // says so explicitly, so the owner never confuses the two.
  const [confirm, setConfirm] = useState<"closed" | "open" | null>(null);
  const setStatus = useMutation({
    mutationFn: async (status: "open" | "closed") =>
      await api.setRequestStatus({ userId: shell.user!.id, requestId: request.id, status }),
    onSuccess: (_r, status) => {
      setConfirm(null);
      setNotice(status === "closed"
        ? (shell.lang === "en" ? "Request closed: it no longer appears on the board and accepts no new proposals." : "Solicitud cerrada: ya no aparece en el tablero y no acepta propuestas nuevas.")
        : (shell.lang === "en" ? "Request reopened: it is back on the board." : "Solicitud reabierta: volvió al tablero."));
      qc.invalidateQueries({ queryKey: ["request", request.id] });
      qc.invalidateQueries({ queryKey: ["requests"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo actualizar."),
  });
  if (request.status === "in_progress") {
    return (
      <p className="mt-6 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm font-semibold text-[var(--dim)]" role="status">
        {shell.lang === "en"
          ? "This request is in contracting: its lifecycle continues in My contracts, so it can no longer be closed or edited here."
          : "Esta solicitud está en contratación: su ciclo continúa en Mis contrataciones, por eso ya no se puede cerrar ni editar aquí."}
      </p>
    );
  }
  if (request.status !== "open" && request.status !== "closed") return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      {request.status === "open" ? (
        <button type="button" disabled={setStatus.isPending} onClick={() => setConfirm("closed")} className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--red)] disabled:opacity-50">
          {shell.lang === "en" ? "Close request" : "Cerrar solicitud"}
        </button>
      ) : (
        <button type="button" disabled={setStatus.isPending} onClick={() => setConfirm("open")} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {shell.lang === "en" ? "Reopen request" : "Reabrir solicitud"}
        </button>
      )}
      {notice && <p className="text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      {confirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="req-status-title">
          <div className="w-full max-w-md rounded-3xl bg-[var(--surface)] p-6 shadow-2xl">
            <h3 id="req-status-title" className="text-lg font-extrabold text-[var(--text)]">{confirm === "closed" ? t("myreq.closeTitle") : t("myreq.reopenTitle")}</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{confirm === "closed" ? t("myreq.closeBody") : t("myreq.reopenBody")}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate(confirm)} className="min-h-[45px] rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60">
                {setStatus.isPending ? "Guardando…" : confirm === "closed" ? t("myreq.closeYes") : t("myreq.reopenYes")}
              </button>
              <button type="button" onClick={() => setConfirm(null)} className="min-h-[45px] rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--text)]">{t("myreq.deleteCancel")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}



export function RequestDetail({ shell, requestId }: { shell: Shell; requestId: number }) {
  const qc = useQueryClient();
  const heroParallax = useParallax(0.14);
  const data = useQuery({
    queryKey: ["request", requestId, shell.user?.id ?? 0],
    queryFn: () => api.getRequest({ requestId, viewerId: shell.user?.id ?? 0 }),
  });
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ serviceName: "", description: "", scope: "", price: "", deliveryTime: "", deliverables: "", terms: "" });
  // Optional extra PDF on the proposal (quote, portfolio, supporting
  // document, max 10 MB): the requester downloads it from the card.
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState("");

  const send = useMutation({
    mutationFn: async () => {
      let pdf: { dataBase64: string; mimeType: string; fileName: string } | undefined;
      if (pdfFile) {
        const enc = await fileToBase64(pdfFile);
        pdf = { dataBase64: enc.dataBase64, mimeType: pdfFile.type, fileName: pdfFile.name };
      }
      return await api.sendProposal({
        professionalId: shell.user!.id,
        requestId,
        serviceName: form.serviceName,
        description: form.description,
        scope: form.scope,
        price: Number(form.price),
        deliveryTime: form.deliveryTime,
        deliverables: form.deliverables,
        terms: form.terms,
        pdf,
      });
    },
    onSuccess: () => {
      setNotice("Tu propuesta fue enviada. El cliente la verá junto con las demás y podrá aceptarla o pedir cambios.");
      setForm({ serviceName: "", description: "", scope: "", price: "", deliveryTime: "", deliverables: "", terms: "" });
      setPdfFile(null);
      setPdfError("");
      qc.invalidateQueries({ queryKey: ["request", requestId] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo enviar la propuesta."),
  });

  const [acceptNda, setAcceptNda] = useState(false);
  const [acceptIp, setAcceptIp] = useState(false);
  const respond = useMutation({
    mutationFn: async (args: { proposalId: number; action: "accept" | "reject" | "changes" }) =>
      await api.respondProposal({ userId: shell.user!.id, proposalId: args.proposalId, action: args.action, includeNda: args.action === "accept" ? acceptNda : false, ipTransfer: args.action === "accept" ? acceptIp : false }),
    onSuccess: (r, vars) => {
      qc.invalidateQueries({ queryKey: ["request", requestId] });
      if (vars.action === "accept" && r.contractId) {
        shell.go({ name: "checkout", kind: "contract", contractId: r.contractId, title: "Pagar servicio contratado", amount: 0 });
      } else {
        setNotice(vars.action === "reject" ? "Propuesta rechazada." : "Pediste cambios al profesional. Te avisaremos cuando responda.");
      }
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo responder la propuesta."),
  });

  const chatWith = useMutation({
    mutationFn: async (professionalId: number) =>
      await api.startConversation({ clientId: shell.user!.id, professionalId, requestId }),
    onSuccess: (r) => shell.go({ name: "chat", conversationId: r.conversationId }),
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo abrir la conversación."),
  });

  // KYVA COMPARE — neutral side-by-side of 2–4 selected proposals.
  const [compareSel, setCompareSel] = useState<number[]>([]);
  const [compareNote, setCompareNote] = useState("");
  const compare = useMutation({
    mutationFn: async () => await api.compareProposals({ userId: shell.user!.id, proposalIds: compareSel }),
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo comparar."),
  });
  const cmpItems = compare.data?.items ?? [];
  type CmpItem = (typeof cmpItems)[number];
  const toggleCompare = (id: number) => {
    if (compareSel.includes(id)) {
      setCompareNote("");
      setCompareSel(compareSel.filter((x) => x !== id));
    } else if (compareSel.length >= 4) {
      // The 4-proposal cap used to fail silently; the user now sees why
      // the fifth checkbox does nothing.
      setCompareNote(t("compare.cap"));
    } else {
      setCompareNote("");
      setCompareSel([...compareSel, id]);
    }
  };

  if (data.isPending) {
    return (
      <div className="pb-10" aria-busy="true" aria-label={t("splash.loading")}>
        <div className="shimmer h-[38vh] min-h-[240px] w-full" />
        <div className="mx-auto grid max-w-6xl items-start gap-8 px-4 pt-6 lg:grid-cols-[1fr_340px]">
          <div className="space-y-4">
            <div className="shimmer h-7 w-3/4 rounded-full" />
            <div className="shimmer h-4 w-full rounded-full" />
            <div className="shimmer h-4 w-5/6 rounded-full" />
            <div className="shimmer h-28 w-full rounded-[24px]" />
          </div>
          <div className="shimmer h-72 rounded-[28px]" />
        </div>
      </div>
    );
  }
  if (data.error || !data.data) return <div className="mx-auto max-w-4xl px-4 py-10"><EmptyState title="Solicitud no disponible" body="Esta solicitud ya no está publicada." /></div>;

  const { request, proposals, myProposal, attachments } = data.data;
  const isOwner = shell.user?.id === request.clientId;
  const canPropose = shell.user && !isOwner && shell.hasPlan("professional") && !myProposal && request.status === "open" && !request.clientSuspended;
  const suspendedClientBanner = request.clientSuspended ? (
    <div className="mx-auto mt-4 max-w-6xl px-4" role="alert">
      <div className="rounded-[var(--radius)] border border-[var(--red)]/30 bg-[var(--red-soft)] px-4 py-3">
        <p className="text-sm font-extrabold text-[var(--red)]">{t("req.suspendedClientBanner")}</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("req.suspendedClientBody")}</p>
      </div>
    </div>
  ) : null;
  const needsProPlan = shell.user && !isOwner && !shell.hasPlan("professional") && !myProposal;

  const statusLabel = request.status === "open" ? "Solicitud abierta" : request.status === "in_progress" ? "En contratación" : "Solicitud cerrada";

  return (
    <div className="pb-10">
      {suspendedClientBanner}
      {/* CINEMATIC HERO — Fever-style full-bleed detail header.
          The top bar and the bottom content live in ONE flex column with a
          min-height (never a fixed height): on short viewports the hero used
          to be exactly 300px while top bar + chips + title + meta needed
          ~308px, so the two absolute blocks collided and the chips covered
          "Volver" / "Solicitud abierta". In flow, the hero grows instead of
          overlapping. */}
      <section className="relative overflow-hidden" aria-label={request.title}>
        <div
          ref={heroParallax.ref}
          className="absolute inset-0"
          aria-hidden="true"
          style={{ viewTransitionName: `kyva-req-${requestId}` }}
        >
          <img
            src={categoryImage(request.category)}
            alt=""
            className="cine-img h-[124%] w-full object-cover"
            style={{ transform: `translateY(${heroParallax.offset}px)` }}
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-[#090d13]/88 via-[#090d13]/30 to-[#090d13]/35" aria-hidden="true" />
        <div className="relative flex min-h-[300px] flex-col justify-between sm:min-h-[42vh]">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 pt-4">
            <button
              type="button"
              onClick={() => shell.go({ name: "requests" })}
              className="glass-chip inline-flex shrink-0 items-center gap-1.5 rounded-full py-2 pl-2.5 pr-4 text-[13px] font-extrabold transition active:scale-95"
            >
              <ArrowLeft size={16} aria-hidden="true" /> {t("detail.back")}
            </button>
            <span className="flex min-w-0 items-center gap-2">
              <span className="glass-chip inline-flex min-w-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-extrabold">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${request.status === "open" ? "dot-ring bg-[#20a47a]" : "bg-[#8b949e]"}`} aria-hidden="true" />
                <span className="min-w-0 truncate">{statusLabel}</span>
              </span>
              <ShareButtons
                variant="icon"
                text={`${t("share.requestText")}: "${request.title}" · ${request.category}${request.budget > 0 ? ` · ${money(request.budget)}` : ""} en KYVA AGENCY`}
              />
            </span>
          </div>
          <div
            className="mx-auto w-full max-w-6xl px-4 pb-6 pt-6 sm:pb-8"
            style={{
              transform: `translateY(${Math.round(heroParallax.offset * 0.45)}px)`,
              opacity: Math.max(0, 1 - heroParallax.offset / 140),
            }}
          >
            <div className="blur-in flex flex-wrap gap-1.5" style={{ animationDelay: "0.1s" }}>
              {/* Category and specialty are buttons: one tap narrows
                  the marketplace to that category / specialty.
                  Modality and urgency stay static: they describe
                  this request, they are not filters. */}
              <button type="button" onClick={() => shell.go({ name: "explore", category: request.category })} aria-label={`${t("cats.explore")}: ${request.category}`} className="glass-chip cursor-pointer rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide transition hover:ring-2 hover:ring-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-95">{request.category}</button>
              {request.specialty && <button type="button" onClick={() => shell.go({ name: "explore", category: request.category, subcategory: request.specialty })} aria-label={`${t("cats.explore")}: ${request.specialty}`} className="glass-chip cursor-pointer rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide transition hover:ring-2 hover:ring-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-95">{request.specialty}</button>}
              <span className="glass-chip rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide">{modalityLabel(request.modality)}</span>
              {request.urgency === "alta" && <span className="glass-chip rounded-full px-3 py-1.5 text-[11px] font-extrabold uppercase tracking-wide">{urgencyLabel(request.urgency)}</span>}
            </div>
            <h1 className="blur-in mt-3 max-w-3xl break-words text-[28px] font-extrabold leading-[1.08] tracking-tight text-white sm:text-4xl" style={{ animationDelay: "0.2s" }}>{request.title}</h1>
            <p className="blur-in mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-white/85" style={{ animationDelay: "0.32s" }}>
              <Avatar name={request.clientName} size={24} />
              <span>{request.clientName} · {fmtDate(request.createdAt)} · {request.location || "Sin ubicación"}</span>
            </p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4">
      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[1fr_340px]">
        <article className="glass order-2 min-w-0 rounded-[30px] p-6 sm:p-8 lg:order-1">
          <h2 className="text-base font-extrabold text-[var(--text)]">{shell.lang === "en" ? "What the client needs" : "Lo que necesita el cliente"}</h2>
          <p className="mt-2.5 whitespace-pre-line text-[15px] leading-relaxed text-[var(--text)]">{request.description}</p>
          <AttachmentGallery attachments={attachments} />
          {notice && <p className="glass mt-4 rounded-3xl px-4 py-3 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
        </article>

        {/* STICKY SUMMARY PANEL — budget breakdown, Fever-style */}
        <aside aria-label={t("detail.summary")} className="panel-in order-1 min-w-0 lg:order-2 lg:sticky lg:top-24">
          <div className="glass-strong overflow-hidden rounded-[28px] p-5 shadow-[0_24px_48px_rgba(16,24,32,0.16)] sm:p-6">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-[var(--faint)]">{t("detail.budget")}</p>
            <p className="price-pop mt-1.5 text-[30px] font-extrabold leading-none tracking-tight text-[var(--text)]">
              {request.budget > 0 ? money(request.budget) : t("common.toQuote")}
            </p>
            <dl className="mt-5 space-y-2.5 border-t border-[var(--border)] pt-4 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="font-semibold text-[var(--dim)]">{t("detail.proposalsReceived")}</dt>
                <dd className="font-extrabold text-[var(--text)]">{request.proposalCount}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="font-semibold text-[var(--dim)]">{t("detail.status")}</dt>
                <dd className="font-extrabold text-[var(--text)]">{statusLabel}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="font-semibold text-[var(--dim)]">{t("detail.published")}</dt>
                <dd className="font-extrabold text-[var(--text)]">{fmtDate(request.createdAt)}</dd>
              </div>
              {request.desiredDate && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="font-semibold text-[var(--dim)]">{t("detail.desiredDate")}</dt>
                  <dd className="font-extrabold text-[var(--text)]">{request.desiredDate}</dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3">
                <dt className="font-semibold text-[var(--dim)]">{t("detail.location")}</dt>
                <dd className="text-right font-extrabold text-[var(--text)]">{request.location || "—"}</dd>
              </div>
            </dl>
            <p className="mt-4 flex items-start gap-2 rounded-2xl bg-[var(--surface-2)] px-3.5 py-3 text-xs leading-relaxed text-[var(--dim)]">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {t("detail.payNote")}
            </p>
          </div>
        </aside>
      </div>

      {isOwner && <EditRequestForm shell={shell} request={request} />}
      {isOwner && <RequestStatusControl shell={shell} request={request} />}

      {isOwner && (
        <section aria-labelledby="props-h" className="mt-6">
          <h2 id="props-h" className="text-xl font-extrabold text-[var(--text)]">Propuestas recibidas ({proposals.length})</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">Compara alcance, precio y tiempos. Al aceptar se crea la contratación y pagas con KYVA PAY.</p>
          {proposals.length >= 2 && (
            <div className="glass mt-4 flex flex-wrap items-center gap-3 rounded-[22px] px-4 py-3">
              <p className="flex-1 text-sm font-bold text-[var(--text)]">
                KYVA COMPARE · {compareSel.length === 0 ? t("compare.hint") : `${compareSel.length} ${t("compare.selected")}`}
              </p>
              <button
                type="button"
                disabled={compareSel.length < 2 || compare.isPending}
                onClick={() => compare.mutate()}
                className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-95 disabled:opacity-40"
              >
                {t("compare.cta")}
              </button>
            </div>
          )}
          {compareNote && <p role="status" className="mt-2 text-sm font-semibold text-[var(--amber)]">{compareNote}</p>}
          {compare.data && (
            <div className="glass mt-4 overflow-x-auto rounded-[24px] p-4" role="region" aria-label={t("compare.title")}>
              <p className="text-sm font-extrabold text-[var(--text)]">{t("compare.title")}</p>
              <p className="mt-0.5 text-xs text-[var(--dim)]">{t("compare.neutral")}</p>
              <table className="mt-3 w-full min-w-[560px] border-collapse text-sm">
                <thead>
                  <tr>
                    <th scope="col" className="p-2 text-left align-bottom text-xs font-bold text-[var(--faint)]">{t("compare.criteria")}</th>
                    {cmpItems.map((it) => (
                      <th key={it.id} scope="col" className="min-w-[150px] p-2 text-left align-bottom">
                        <span className="block font-extrabold text-[var(--text)]">{it.professionalName}</span>
                        <span className="block text-xs font-semibold text-[var(--dim)]">{it.serviceName}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {([
                    [t("compare.price"), (it: CmpItem) => money(it.price)],
                    [t("compare.experience"), (it: CmpItem) => `${it.experience} ${t("common.yearsExp")}`],
                    [t("compare.reputation"), (it: CmpItem) => (it.rating ? `${it.rating.toFixed(1)} ★ (${it.reviewCount})` : t("compare.noReviews"))],
                    [t("compare.delivery"), (it: CmpItem) => it.deliveryTime || "—"],
                    [t("compare.deliverables"), (it: CmpItem) => it.deliverables || "—"],
                    [t("compare.modality"), (it: CmpItem) => modalityLabel(it.modality)],
                    [t("compare.availability"), (it: CmpItem) => it.availableNow ? t("compare.availableNow") : t("compare.notNow")],
                    [t("compare.verifications"), (it: CmpItem) => [it.identityVerified ? t("compare.idYes") : t("compare.idNo"), it.credentialsReviewed ? t("compare.credYes") : t("compare.credNo")].join(" · ")],
                    [t("compare.terms"), (it: CmpItem) => it.terms || "—"],
                    [t("compare.scope"), (it: CmpItem) => it.scope || "—"],
                  ] as [string, (it: CmpItem) => string][]).map(([label, get]) => (
                    <tr key={label} className="border-t border-[var(--border)]">
                      <th scope="row" className="p-2 text-left align-top text-xs font-bold text-[var(--dim)]">{label}</th>
                      {cmpItems.map((it) => (
                        <td key={it.id} className="p-2 align-top text-[var(--text)]">{get(it)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {proposals.length === 0 && (
            <div className="mt-4"><EmptyState title="Aún no hay propuestas" body="Los profesionales de esta categoría ya fueron notificados. Las propuestas aparecerán aquí en cuanto lleguen." /></div>
          )}
          {isOwner && proposals.some((p) => p.status === "sent" || p.status === "changes_requested") && (
            <fieldset className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <legend className="px-1 text-xs font-extrabold uppercase tracking-wide text-[var(--faint)]">Cláusulas en un clic al aceptar · gratis</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-[var(--text)]">
                  <input type="checkbox" checked={acceptNda} onChange={(e) => setAcceptNda(e.target.checked)} className="h-4.5 w-4.5 accent-[#246bfd]" />
                  Incluir NDA (confidencialidad)
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-[var(--text)]">
                  <input type="checkbox" checked={acceptIp} onChange={(e) => setAcceptIp(e.target.checked)} className="h-4.5 w-4.5 accent-[#246bfd]" />
                  La propiedad intelectual pasa a mí al pagar
                </label>
              </div>
              <p className="mt-2 text-xs text-[var(--faint)]">Quedan escritas en el contrato que se crea al aceptar la propuesta, sin costo. En otras plataformas esto se cobra como extra.</p>
            </fieldset>
          )}
          <ul className="mt-4 space-y-4">
            {proposals.map((p) => (
              <li key={p.id} className="glass lift rounded-[24px] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-extrabold text-[var(--text)]">{p.serviceName}</p>
                    <p className="text-sm text-[var(--dim)]">de {p.professionalName} · {fmtDate(p.createdAt)}</p>
                  </div>
                  <p className="text-xl font-extrabold text-[var(--text)]">{money(p.price)}</p>
                </div>
                <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-[var(--accent)]">
                  <input
                    type="checkbox"
                    checked={compareSel.includes(p.id)}
                    onChange={() => toggleCompare(p.id)}
                    className="h-4.5 w-4.5 accent-[#246bfd]"
                    aria-label={`${t("compare.check")} — ${p.professionalName}`}
                  />
                  {t("compare.check")}
                </label>
                {p.description && <p className="mt-2 text-sm text-[var(--dim)]">{p.description}</p>}
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  <div><dt className="font-bold text-[var(--text)]">Alcance</dt><dd className="text-[var(--dim)]">{p.scope}</dd></div>
                  <div><dt className="font-bold text-[var(--text)]">Tiempo estimado</dt><dd className="text-[var(--dim)]">{p.deliveryTime || "Por definir"}</dd></div>
                  {p.deliverables && <div><dt className="font-bold text-[var(--text)]">Entregables</dt><dd className="text-[var(--dim)]">{p.deliverables}</dd></div>}
                  {p.terms && <div><dt className="font-bold text-[var(--text)]">Condiciones</dt><dd className="text-[var(--dim)]">{p.terms}</dd></div>}
                </dl>
                {p.pdfUrl && (
                  <a href={p.pdfUrl} target="_blank" rel="noreferrer" download={p.pdfFileName || undefined} className="mt-3 flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3 transition hover:border-[var(--accent)]">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--red-soft)] text-[var(--red)]"><FileText size={18} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-[var(--text)]">{p.pdfFileName || "PDF adjunto"}</span>
                      <span className="block text-xs text-[var(--dim)]">PDF · {fmtSize(p.pdfSizeBytes)}</span>
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-sm font-bold text-[var(--accent)]"><Download size={15} aria-hidden="true" /> {t("req.pdfDownload")}</span>
                  </a>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Chip tone={p.status === "accepted" ? "green" : p.status === "rejected" ? "neutral" : p.status === "changes_requested" ? "amber" : "blue"}>
                    {p.status === "accepted" ? "Aceptada" : p.status === "rejected" ? "Rechazada" : p.status === "changes_requested" ? "Cambios solicitados" : "Enviada"}
                  </Chip>
                  {p.professionalSuspended && <Chip tone="red">{t("req.suspendedProposal")}</Chip>}
                  {(p.status === "sent" || p.status === "changes_requested") && (
                    <>
                      <button type="button" disabled={respond.isPending || p.professionalSuspended} onClick={() => respond.mutate({ proposalId: p.id, action: "accept" })} className="rounded-lg bg-[var(--green)] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">Aceptar y contratar</button>
                      <button type="button" disabled={respond.isPending || p.professionalSuspended} onClick={() => respond.mutate({ proposalId: p.id, action: "changes" })} className="rounded-lg bg-[var(--surface-2)] px-4 py-2 text-sm font-bold text-[var(--text)] disabled:opacity-50">Pedir cambios</button>
                      <button type="button" disabled={respond.isPending} onClick={() => respond.mutate({ proposalId: p.id, action: "reject" })} className="rounded-lg px-3 py-2 text-sm font-semibold text-[var(--red)]">Rechazar</button>
                    </>
                  )}
                  {(p.status === "sent" || p.status === "changes_requested" || p.status === "accepted") && (
                    <button type="button" disabled={chatWith.isPending} onClick={() => chatWith.mutate(p.professionalId)} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold text-[var(--accent)]">
                      <MessageCircle size={15} aria-hidden="true" /> Conversar
                    </button>
                  )}
                  {p.profileId > 0 && (
                    <button type="button" onClick={() => shell.go({ name: "professional", profileId: p.profileId })} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-bold text-[var(--accent)]">
                      <Eye size={15} aria-hidden="true" /> {t("req.viewProfile")}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isOwner && myProposal && (
        <section className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5" aria-label="Tu propuesta">
          <h2 className="text-lg font-extrabold text-[var(--text)]">Tu propuesta</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">{myProposal.serviceName} — {money(myProposal.price)} · Estado: {myProposal.status === "accepted" ? "aceptada" : myProposal.status === "rejected" ? "rechazada" : myProposal.status === "changes_requested" ? "el cliente pidió cambios" : "enviada"}</p>
          {myProposal.status === "accepted" && (
            <button type="button" onClick={() => shell.go({ name: "contracts" })} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white">Ver la contratación</button>
          )}
        </section>
      )}

      {needsProPlan && (
        <section className="mt-6 rounded-[var(--radius)] border border-[#f0d9a8] bg-[var(--amber-soft)] p-5">
          <h2 className="font-extrabold text-[var(--text)]">¿Quieres enviar una propuesta?</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">Enviar propuestas y conversar con clientes requiere KYVA PROFESSIONAL activo ($75 MXN/mes, precio final con IVA incluido). Explorar solicitudes siempre es gratis.</p>
          <button type="button" onClick={() => shell.go({ name: "plans" })} className="mt-3 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white">Ver KYVA PROFESSIONAL</button>
        </section>
      )}

      {canPropose && (
        <section aria-labelledby="send-h" className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 id="send-h" className="text-lg font-extrabold text-[var(--text)]">Enviar propuesta</h2>
          <form
            className="mt-4 grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!form.serviceName.trim() || form.scope.trim().length < 10 || !(Number(form.price) > 0)) {
                setNotice("Completa el nombre del servicio, el alcance (mínimo 10 caracteres) y un precio mayor a cero.");
                return;
              }
              send.mutate();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="pp-name" className="text-sm font-bold text-[var(--text)]">Nombre del servicio</label>
                <input id="pp-name" {...FIELDS.sendProposal.serviceName} value={form.serviceName} onChange={(e) => setForm({ ...form, serviceName: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" placeholder="Ej. Juicio de arrendamiento" />
              </div>
              <div>
                <label htmlFor="pp-price" className="text-sm font-bold text-[var(--text)]">Precio total (MXN)</label>
                <input id="pp-price" {...FIELDS.sendProposal.price} type="number" inputMode="numeric" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" placeholder="3500" />
              </div>
            </div>
            <div>
              <label htmlFor="pp-scope" className="text-sm font-bold text-[var(--text)]">Alcance del trabajo</label>
              <textarea id="pp-scope" {...FIELDS.sendProposal.scope} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" placeholder="Qué incluye exactamente tu servicio…" />
            </div>
            <div>
              <label htmlFor="pp-desc" className="text-sm font-bold text-[var(--text)]">Descripción</label>
              <textarea id="pp-desc" {...FIELDS.sendProposal.description} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="pp-time" className="text-sm font-bold text-[var(--text)]">Tiempo estimado</label>
                <input id="pp-time" {...FIELDS.sendProposal.deliveryTime} value={form.deliveryTime} onChange={(e) => setForm({ ...form, deliveryTime: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" placeholder="Ej. 2 semanas" />
              </div>
              <div>
                <label htmlFor="pp-deliv" className="text-sm font-bold text-[var(--text)]">Entregables</label>
                <input id="pp-deliv" {...FIELDS.sendProposal.deliverables} value={form.deliverables} onChange={(e) => setForm({ ...form, deliverables: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
              </div>
              <div>
                <label htmlFor="pp-terms" className="text-sm font-bold text-[var(--text)]">Condiciones</label>
                <input id="pp-terms" {...FIELDS.sendProposal.terms} value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" placeholder="Ej. Anticipo del 50%" />
              </div>
            </div>
            <div>
              <p className="text-sm font-bold text-[var(--text)]">{t("req.pdfAttach")}</p>
              <p className="mt-0.5 text-xs text-[var(--dim)]">{t("req.pdfAttachHint")}</p>
              <div className="mt-2">
                {pdfFile ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--red-soft)] text-[var(--red)]"><FileText size={16} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-bold text-[var(--text)]">{pdfFile.name}</span>
                      <span className="block text-[11px] text-[var(--dim)]">PDF · {fmtSize(pdfFile.size)}</span>
                    </span>
                    <button type="button" onClick={() => { setPdfFile(null); setPdfError(""); }} aria-label={`${t("common.remove")} ${pdfFile.name}`} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]">
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <label className="inline-flex min-h-[45px] cursor-pointer items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-bold text-[var(--text)] transition hover:border-[var(--accent)]">
                    <Paperclip size={16} aria-hidden="true" /> {t("req.pdfAttach")}
                    <input
                      type="file"
                      accept="application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (!f) return;
                        if (f.type !== "application/pdf") { setPdfError(t("req.pdfOnly")); return; }
                        if (f.size > 10_000_000) { setPdfError(t("req.pdfTooBig")); return; }
                        setPdfError("");
                        setPdfFile(f);
                      }}
                    />
                  </label>
                )}
                {pdfError && <p role="alert" className="mt-2 text-xs font-semibold text-[var(--red)]">{pdfError}</p>}
              </div>
            </div>
            <p className="text-xs text-[var(--faint)]">Al concretarse la contratación, recibes el 95% del precio acordado; KYVA retiene una comisión transparente del 5%, visible en el desglose antes de pagar.</p>
            <button type="submit" disabled={send.isPending} className="justify-self-start rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#1f639a]">
              {send.isPending ? "Enviando…" : "Enviar propuesta"}
            </button>
          </form>
        </section>
      )}

      {!shell.user && (
        <section className="mt-6 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
          <p className="font-bold text-[var(--text)]">¿Eres profesional de esta categoría?</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Crea tu cuenta gratis y activa KYVA PROFESSIONAL para enviar tu propuesta a este cliente.</p>
          <button type="button" onClick={() => shell.go({ name: "register" })} className="mt-3 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white">Crear cuenta</button>
        </section>
      )}
      </div>
    </div>
  );
}

// ---------------- Plans ----------------

/**
 * The 95 / 5 revenue-split bar as a REAL animated element: two plain
 * spans that start at 0% width and ease out to their shares the first
 * time the bar scrolls into view (IntersectionObserver, with a safety
 * fallback so it can never sit empty). It is deliberately NOT a
 * role="img" picture of a bar — the fill is live layout, visible and
 * verifiable in the DOM, and the figures are also spoken by the text
 * labels beside it, so the bar itself is aria-hidden decoration.
 */
function SplitBar() {
  const ref = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fallback = window.setTimeout(() => setFilled(true), 2000);
    if (!("IntersectionObserver" in window)) {
      setFilled(true);
      return () => window.clearTimeout(fallback);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setFilled(true);
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      window.clearTimeout(fallback);
      io.disconnect();
    };
  }, []);
  return (
    <div ref={ref} className="mt-3 flex h-4 gap-[3px] overflow-hidden rounded-full bg-white/10" aria-hidden="true">
      <span className="split-fill block h-full rounded-full bg-[#20a47a]" style={{ width: filled ? "95%" : "0%" }} />
      <span className="split-fill block h-full rounded-full bg-[#4384ff]" style={{ width: filled ? "5%" : "0%", transitionDelay: "150ms" }} />
    </div>
  );
}

export function Plans({ shell }: { shell: Shell }) {
  const plans: Array<{
    key: "client" | "professional" | "company";
    name: string;
    tagline: string;
    price: number;
    items: string[];
  }> = [
    {
      key: "client",
      name: "KYVA CLIENT",
      tagline: "Para quien contrata servicios",
      price: 75,
      items: [
        "Navegación y consulta de perfiles siempre gratuitas",
        "Publicación gratuita de solicitudes",
        "Recepción y comparación de propuestas",
        "Mensajería privada KYVA CONNECT",
        "Gestión de contrataciones y pagos",
        "Historial de contactos y notificaciones",
      ],
    },
    {
      key: "professional",
      name: "KYVA PROFESSIONAL",
      tagline: "Para quien ofrece servicios",
      price: 75,
      items: [
        "Perfil profesional y publicación de servicios",
        "Presencia en el marketplace y buscador",
        "Acceso a solicitudes y envío de propuestas",
        "Chat privado con clientes",
        "Portafolio, reputación y estadísticas",
        "Recepción de pagos con KYVA PAY y KYVA WALLET",
      ],
    },
    {
      key: "company",
      name: "KYVA BUSINESS",
      tagline: "Para empresas: solicita y ofrece con una sola membresía",
      price: 120,
      items: [
        "Todo lo de KYVA CLIENT y KYVA PROFESSIONAL",
        "Publica solicitudes y proyectos con la misma cuenta",
        "Perfil de empresa con distintivo de Empresa",
        "Mensajería privada KYVA CONNECT en ambos lados",
        "Gestión de contrataciones y pagos con KYVA PAY",
        "Reputación verificable y estadísticas",
      ],
    },
  ];
  const heroCta = (key: "client" | "professional" | "company", name: string, price: number, primary: boolean) =>
    shell.hasPlan(key) ? (
      <span key={key} className="inline-flex items-center gap-2 rounded-full bg-white/12 px-5 py-3 text-sm font-extrabold text-white ring-1 ring-white/25">
        <BadgeCheck size={16} className="text-[#3ddc97]" aria-hidden="true" /> {name} activa
      </span>
    ) : key === "company" && shell.user && shell.user.accountType !== "company" ? (
      // KYVA BUSINESS is for company accounts only (the server
      // rejects it for personal accounts): show the rule instead of
      // a button that would fail at checkout.
      <span key={key} className="inline-flex items-center gap-2 rounded-full bg-white/10 px-5 py-3 text-sm font-extrabold text-white/70 ring-1 ring-white/25">
        {name} · solo cuentas de empresa
      </span>
    ) : (
      <button
        key={key}
        type="button"
        onClick={() => (shell.requireAuth() ? shell.go({ name: "checkout", kind: "plan", plan: key, title: name, amount: price }) : undefined)}
        className={`rounded-full px-5 py-3 text-sm font-extrabold transition active:scale-95 ${primary ? "bg-[var(--accent)] text-white shadow-[0_14px_30px_rgba(36,107,253,0.5)] hover:opacity-90" : "bg-white/10 text-white ring-1 ring-white/30 backdrop-blur hover:bg-white/20"}`}
      >
        Activar {name}
      </button>
    );
  return (
    <div className="mx-auto max-w-6xl px-4 pb-10 pt-6 sm:pt-8">
      <div className="mb-5"><PlanFlowStepper step={1} /></div>
      {/* PLANS HERO — a navy stage with the same visual language as the
          home hero and AI MATCH: breathing orbit glow, a rotating conic
          sheen, blur-in display type, the two real membership passes
          floating over the stage with the animated 95 / 5 split bar,
          and a live benefits ticker along the bottom edge. */}
      <section aria-labelledby="plans-h" className="clip-x relative overflow-hidden rounded-[36px] text-white shadow-[0_36px_80px_rgba(9,13,25,0.45)]" style={{ background: "linear-gradient(135deg, #0a1120 0%, var(--navy) 46%, #1d4e79 100%)" }}>
        <span aria-hidden="true" className="plans-sheen pointer-events-none absolute -right-44 -top-44 h-[500px] w-[500px] rounded-full opacity-25" style={{ background: "conic-gradient(from 0deg, transparent 0deg, rgba(67,132,255,0.55) 40deg, transparent 95deg, rgba(32,164,122,0.45) 200deg, transparent 265deg)" }} />
        <span aria-hidden="true" className="orbit-glow pointer-events-none absolute -bottom-[55%] left-[4%] h-[560px] w-[560px] rounded-full" style={{ background: "radial-gradient(circle, rgba(36,107,253,0.5), rgba(36,107,253,0.12) 55%, transparent 70%)" }} />
        <span aria-hidden="true" className="iso-grid pointer-events-none absolute inset-0 opacity-50" />
        <div className="relative grid gap-9 p-7 sm:p-10 lg:grid-cols-[1.12fr_0.88fr] lg:items-center">
          <div>
            <p className="blur-in inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-white ring-1 ring-white/20 backdrop-blur" style={{ animationDelay: "60ms" }}>
              <Sparkles size={13} className="text-[#7fb0ff]" aria-hidden="true" /> Membresías KYVA · Sin permanencia
            </p>
            <h1 id="plans-h" className="font-display mt-5 uppercase">
              <span className="blur-in block text-[40px] leading-[1.02] sm:text-6xl" style={{ animationDelay: "140ms" }}>{cmsText("plans.hero.line1", "Tres planes.")}</span>
              <span className="serif-accent blur-in my-1 block pl-1 text-[26px] text-[#9fc2ff] sm:text-4xl" style={{ animationDelay: "240ms" }}>{cmsText("plans.hero.line2", "un solo")}</span>
              <span className="blur-in block text-[40px] leading-[1.02] sm:text-6xl" style={{ animationDelay: "320ms" }}>{cmsText("plans.hero.line3", "Ecosistema")}<span className="text-[#4384ff]">.</span></span>
            </h1>
            <p className="blur-in mt-4 max-w-lg text-[15px] leading-relaxed text-white/70" style={{ animationDelay: "400ms" }}>
              {cmsText("plans.hero.sub", "Tres membresías para contratar y para ofrecer servicios: chat privado KYVA CONNECT, propuestas sin créditos, pagos con KYVA PAY y reputación verificable, desde el primer día. Las empresas usan KYVA BUSINESS y hacen ambas cosas con una sola membresía.")}
            </p>
            <div className="blur-in mt-6 flex flex-wrap items-end gap-x-5 gap-y-2" style={{ animationDelay: "470ms" }}>
              <p className="leading-none">
                <span className="text-[44px] font-extrabold tracking-tight">{money(75)}</span>
                <span className="ml-2 text-sm font-bold text-white/60">/ mes por rol</span>
              </p>
              <p className="pb-1 text-xs font-semibold leading-snug text-white/50">
                Comisión transparente del 5% sobre el precio sin IVA,<br />solo cuando se concreta una contratación.<br />KYVA BUSINESS: {money(120)} / mes, ambos lados.<br />Precios finales con IVA incluido.
              </p>
            </div>
            <div className="blur-in mt-7 flex flex-wrap gap-3" style={{ animationDelay: "540ms" }}>
              {heroCta("client", "KYVA CLIENT", 75, true)}
              {heroCta("professional", "KYVA PROFESSIONAL", 75, false)}
              {heroCta("company", "KYVA BUSINESS", 120, false)}
            </div>
            <p className="blur-in mt-4 text-xs font-medium text-white/45" style={{ animationDelay: "600ms" }}>
              Explorar el marketplace y publicar solicitudes siempre es gratis.
            </p>
          </div>
          {/* No stock render here anymore: the visual IS the offer —
              the two real membership passes, floating at a slight tilt
              over the stage, and beneath them the animated 95 / 5 split
              bar that shows where every paid contract's money goes.
              Everything on the passes is the real plan content. */}
          <div className="relative mx-auto w-full max-w-md lg:max-w-none">
            <div className="glass-dark kyva-float ml-auto w-[88%] rotate-[2.5deg] rounded-[26px] p-5 pb-12 shadow-[0_26px_50px_rgba(0,0,0,0.4)]" style={{ animationDelay: "1.2s" }}>
              <p className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold tracking-[0.22em] text-[#7fb0ff]">KYVA PROFESSIONAL</span>
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold text-white/80">Para ofrecer</span>
              </p>
              {/* money() already returns "$50 MXN" — the "MXN" suffix
                  here duplicated the currency ("$50 MXN MXN / mes"). */}
              <p className="mt-2.5 text-[26px] font-extrabold leading-none">{money(75)} <span className="text-xs font-bold text-white/55">/ mes</span></p>
              <p className="mt-1 text-[11px] font-semibold text-white/55">{t("iva.base")} {money2(64.66)} + {t("iva.iva")} {money2(10.34)} · {t("iva.included")}</p>
              <ul className="mt-3.5 space-y-1.5 text-xs font-semibold text-white/80">
                <li className="flex items-center gap-1.5"><Check size={13} className="shrink-0 text-[#3ddc97]" aria-hidden="true" /> Perfil y servicios en el marketplace</li>
                <li className="flex items-center gap-1.5"><Check size={13} className="shrink-0 text-[#3ddc97]" aria-hidden="true" /> Recibes el 95% de cada contratación</li>
                <li className="flex items-center gap-1.5"><Check size={13} className="shrink-0 text-[#3ddc97]" aria-hidden="true" /> Reputación verificable, sin créditos por propuesta</li>
              </ul>
            </div>
            <div className="glass-dark kyva-float relative z-10 -mt-7 w-[88%] -rotate-[1.5deg] rounded-[26px] p-5 shadow-[0_30px_60px_rgba(0,0,0,0.5)] ring-1 ring-white/25">
              <p className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold tracking-[0.22em] text-[#3ddc97]">KYVA CLIENT</span>
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-extrabold text-white/80">Para contratar</span>
              </p>
              {/* Same duplicated currency as the PROFESSIONAL pass above:
                  money() already includes "MXN". */}
              <p className="mt-2.5 text-[26px] font-extrabold leading-none">{money(75)} <span className="text-xs font-bold text-white/55">/ mes</span></p>
              <p className="mt-1 text-[11px] font-semibold text-white/55">{t("iva.base")} {money2(64.66)} + {t("iva.iva")} {money2(10.34)} · {t("iva.included")}</p>
              <ul className="mt-3.5 space-y-1.5 text-xs font-semibold text-white/80">
                <li className="flex items-center gap-1.5"><Check size={13} className="shrink-0 text-[#3ddc97]" aria-hidden="true" /> Publica solicitudes gratis y compara propuestas</li>
                <li className="flex items-center gap-1.5"><Check size={13} className="shrink-0 text-[#3ddc97]" aria-hidden="true" /> Chat privado KYVA CONNECT, cifrado de extremo a extremo</li>
                <li className="flex items-center gap-1.5"><Check size={13} className="shrink-0 text-[#3ddc97]" aria-hidden="true" /> Pagos con KYVA PAY y comprobante de todo</li>
              </ul>
            </div>
            <div className="glass-dark relative z-10 mt-5 rounded-[26px] p-5">
              <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-white/70">
                <Scale size={14} className="text-[#ffd479]" aria-hidden="true" /> Así se reparte cada contratación pagada
              </p>
              <SplitBar />
              <div className="mt-2.5 flex items-start justify-between gap-3 text-xs font-bold">
                <span className="text-[#7fe3c3]">95% · el profesional</span>
                <span className="text-right text-[#9fc2ff]">5% · KYVA</span>
              </div>
              <p className="mt-2 text-[11px] font-medium leading-relaxed text-white/50">
                Sin cargos ocultos: el desglose completo se muestra antes de pagar, y la comisión solo se conserva en contrataciones completadas.
              </p>
            </div>
          </div>
        </div>
        <div className="plans-ticker relative overflow-hidden border-t border-white/10 py-3" aria-hidden="true">
          <div className="marquee-track items-center gap-10 pr-10">
            {[...Array(2)].flatMap((_, dup) =>
              [
                "Sin créditos por propuesta ni por contacto",
                "Comisión del 5% solo al concretar",
                "Cancela cuando quieras",
                "Chat privado KYVA CONNECT",
                "Pagos con tarjeta, SPEI, Mercado Pago u OXXO",
                "Tus datos no se venden",
                "El profesional recibe el 95%",
              ].map((label) => (
                <span key={`${dup}-${label}`} className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-[13px] font-bold text-white/75">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#3ddc97]" />
                  {label}
                </span>
              )),
            )}
          </div>
        </div>
      </section>

      <div className="glass mx-auto mt-6 flex max-w-3xl items-start gap-3 rounded-[26px] px-5 py-4 text-left">
        <ArrowLeftRight size={20} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          <strong className="font-extrabold text-[var(--text)]">Importante: la membresía es por rol y no se transfiere.</strong>{" "}
          Si pagas KYVA PROFESSIONAL y después quieres trabajar como cliente (o al revés), no cambias de rol automáticamente.
          Tienes dos opciones, siempre explicadas antes de confirmar: <strong className="font-bold text-[var(--text)]">1)</strong> pagar
          también la membresía del otro rol y conservar todo, o <strong className="font-bold text-[var(--text)]">2)</strong> cambiar
          gratis, con lo cual los datos de tu rol anterior (tu perfil de proveedor y tus servicios, o tus solicitudes abiertas)
          se borran de forma permanente y no podrán recuperarse. Las empresas usan KYVA BUSINESS ($120 MXN/mes, precio final con IVA incluido) con ambos lados incluidos y no cambian de rol.
        </p>
      </div>
      <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {plans.map((p) => {
          const active = shell.hasPlan(p.key);
          return (
            <div key={p.key} className="flex flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-7">
              <p className="text-xs font-extrabold tracking-[0.22em] text-[var(--accent)]">{p.name}</p>
              <p className="mt-3 text-4xl font-extrabold text-[var(--text)]">{money(p.price)} <span className="text-base font-bold text-[var(--faint)]">/ mes</span></p>
              <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{t("iva.base")} {money2(Math.round((p.price / 1.16) * 100) / 100)} + {t("iva.iva")} {money2(Math.round((p.price - p.price / 1.16) * 100) / 100)} · {t("iva.finalPrice")}</p>
              <p className="mt-1 text-sm font-semibold text-[var(--dim)]">{p.tagline}</p>
              <ul className="mt-5 flex-1 space-y-2.5 text-sm font-medium text-[var(--text)]">
                {p.items.map((i) => (
                  <li key={i} className="flex items-start gap-2"><Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" /> {i}</li>
                ))}
              </ul>
              {active ? (
                <p className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[var(--green-soft)] px-4 py-3 text-sm font-bold text-[#14704f]">
                  <BadgeCheck size={17} aria-hidden="true" /> Tu membresía está activa
                </p>
              ) : p.key === "company" && shell.user && shell.user.accountType !== "company" ? (
                <p className="mt-6 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-sm font-bold text-[var(--dim)]">
                  Solo para cuentas de empresa: crea tu cuenta como empresa para activar KYVA BUSINESS.
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => (shell.requireAuth() ? shell.go({ name: "checkout", kind: "plan", plan: p.key, title: p.name, amount: p.price }) : undefined)}
                  className="mt-6 rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:bg-[#1f639a]"
                >
                  Activar {p.name}
                </button>
              )}
              <p className="mt-3 text-center text-xs text-[var(--faint)]">Renovación mensual transparente · Cancela cuando quieras</p>
            </div>
          );
        })}
      </div>
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {[
          { Icon: ShieldCheck, t: "Sin patrones engañosos", d: "El precio es el precio: $75 MXN al mes por rol, $120 para empresas, precios finales con IVA incluido. La vigencia se muestra siempre en tu panel." },
          { Icon: CreditCard, t: "Tarjeta, SPEI, Mercado Pago y OXXO", d: "Paga tu membresía y tus contrataciones con tarjeta, transferencia SPEI, Mercado Pago o en OXXO dentro de KYVA PAY. Después de una contratación completada puedes pedir tu CFDI." },
          { Icon: Zap, t: "Activa al instante", d: "En el entorno de pruebas la activación es inmediata; tus comprobantes quedan en Mis pagos." },
        ].map(({ Icon, t, d }) => (
          <div key={t} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <Icon size={22} className="text-[var(--accent)]" aria-hidden="true" />
            <p className="mt-2 font-extrabold text-[var(--text)]">{t}</p>
            <p className="mt-1 text-sm text-[var(--dim)]">{d}</p>
          </div>
        ))}
      </div>

      {/* REFERIDOS — real program, real numbers: $100 MXN to each side
          when the invited user completes their first contract, plus a
          $100 first-hire discount covered by KYVA. The code itself lives
          in the signed-in user's panel (referralInfo). */}
      <div className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 className="font-extrabold text-[var(--text)]">Invita y gana $100</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Comparte tu código de referido: cuando tu invitado complete su primera contratación, ambos reciben $100 MXN reales en su KYVA WALLET. Tu invitado además paga $100 MXN menos en esa primera contratación, y KYVA cubre la diferencia. Tu código está en tu panel, en la sección de referidos.
        </p>
        <button
          type="button"
          onClick={() => shell.go(shell.user ? { name: "dashboard" } : { name: "register" })}
          className="mt-4 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 active:scale-95"
        >
          {t("referrals.viewCode")}
        </button>
      </div>

      {/* KYVA BUSINESS — company accounts are live: a company registers,
          creates its company profile under its business name and publishes
          its services in the marketplace like any provider. Multi-seat
          teams stay on the roadmap and are labeled as such. */}
      <div className="glass mt-8 overflow-hidden rounded-[28px]">
        <div className="grid items-center gap-5 p-6 sm:p-8 lg:grid-cols-[auto_1fr_auto]">
          <span className="kyva-float block w-fit">
            <Kubi size={96} className="shadow-[0_16px_32px_rgba(22,59,92,0.2)] ring-4 ring-white/60" />
          </span>
          <div>
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-extrabold tracking-[0.22em] text-[var(--accent)]">KYVA BUSINESS</span>
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("plans.businessBody")}</p>
            <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm font-semibold text-[var(--text)]">
              {[t("plans.businessF1"), t("plans.businessF2"), t("plans.businessF3"), t("plans.businessF4")].map((f) => (
                <li key={f} className="flex items-center gap-1.5"><Check size={14} className="text-[var(--green)]" aria-hidden="true" /> {f}</li>
              ))}
            </ul>
          </div>
          <div className="max-w-[240px]">
            <p className="text-sm font-semibold leading-relaxed text-[var(--faint)]">{t("plans.businessNote")}</p>
            <button
              type="button"
              onClick={() => (shell.user ? shell.go({ name: "profileEdit" }) : shell.go({ name: "register" }))}
              className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[var(--navy)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90"
            >
              <Building2 size={16} aria-hidden="true" /> {t("plans.businessCta")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- Help ----------------

// ---------------- Garantía KYVA (public rules) ----------------

export function GuaranteePage({ shell }: { shell: Shell }) {
  const covers = [
    { t: "Pago protegido por hitos (KYVA ESCROW)", d: "En una relación nueva, tu pago no llega directo al profesional: KYVA lo retiene con folio propio y solo se libera cuando apruebas la entrega — o automáticamente 48 horas después de la entrega si no respondes. Si algo sale mal antes de liberar, tu dinero sigue protegido y puedes abrir una disputa." },
    { t: "Liquidación garantizada del 95%", d: "Los profesionales con historial verificado (cédula profesional comprobada y contrataciones completadas) cobran como siempre: en el segundo en que pagas, su 95% neto queda garantizado y registrado a su nombre con folio KYVA-LIQ. KYVA retiene únicamente su comisión del 5%." },
    { t: "Reembolso completo cuando no se completa", d: "Si una contratación no se completa y KYVA aprueba el reembolso, recibes el 100% de tu dinero de vuelta: KYVA también devuelve su comisión del 5%, porque la comisión solo se conserva en contrataciones completadas." },
    { t: "Reseñas que no se pueden comprar", d: "Solo puede reseñar quien pagó y completó una contratación dentro de KYVA. Ni el patrocinio, ni KYVA VIP, ni ningún pago compran posición en resultados, reseñas o la verificación." },
  ];
  const steps = [
    { t: "1 · Reclama a tiempo", d: "Tienes 48 horas desde la entrega para revisar antes de que el pago retenido se libere solo, y hasta 14 días naturales desde la entrega para solicitar reembolso o abrir una disputa en KYVA RESOLVE desde el detalle de tu contratación." },
    { t: "2 · KYVA revisa con evidencia", d: "El equipo KYVA revisa el alcance contratado, el historial de la conversación, los entregables del KYVA WORKSPACE y los comprobantes de pago. Ambas partes pueden aportar su evidencia en el caso." },
    { t: "3 · Resolución con desglose", d: "La resolución se notifica a ambas partes con el desglose completo: qué se libera, qué se reembolsa y qué comisión se devuelve. Todo queda registrado en los comprobantes de ambas cuentas." },
  ];
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <p className="inline-flex items-center gap-2 rounded-full bg-[var(--green-soft)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#14704f]">
        <ShieldCheck size={13} aria-hidden="true" /> Garantía KYVA
      </p>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">Tu dinero, protegido en cada contratación</h1>
      <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-[var(--dim)]">
        Estas son las reglas públicas de la Garantía KYVA: qué cubre, en qué plazo puedes reclamar y cómo se resuelve.
        Aplican a toda contratación pagada con KYVA PAY. KYVA PAY opera hoy en entorno de pruebas (ningún cargo es real);
        las reglas y los folios son los mismos que regirán con el cobro en vivo vía Stripe Connect.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {covers.map((c) => (
          <div key={c.t} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="flex items-center gap-2 font-extrabold text-[var(--text)]"><BadgeCheck size={17} className="shrink-0 text-[var(--green)]" aria-hidden="true" /> {c.t}</p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{c.d}</p>
          </div>
        ))}
      </div>
      <h2 className="mt-10 text-xl font-extrabold text-[var(--text)]">Cómo se reclama y cómo se resuelve</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {steps.map((s) => (
          <div key={s.t} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-extrabold text-[var(--text)]">{s.t}</p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{s.d}</p>
          </div>
        ))}
      </div>
      <div className="mt-8 flex flex-wrap items-start gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-5">
        <Clock size={19} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]">
          <span className="font-extrabold text-[var(--text)]">Lo que la Garantía no cubre:</span> acuerdos hechos fuera de KYVA,
          pagos realizados por fuera de KYVA PAY, ni servicios distintos a los del alcance contratado. Por eso todo pago
          debe hacerse dentro de la plataforma: es la única forma de que tu dinero quede protegido y con folio.
        </p>
      </div>
      <div className="mt-8 flex flex-wrap gap-3">
        <button type="button" onClick={() => shell.go({ name: "explore" })} className="rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-bold text-[var(--on-accent)]">Explorar profesionales protegidos</button>
        <button type="button" onClick={() => shell.go({ name: "contracts" })} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-bold text-[var(--text)]">Ver mis contrataciones</button>
      </div>
    </div>
  );
}

export function Help({ shell }: { shell: Shell }) {
  const topics = [
    { t: "Contratar un servicio", d: "Busca en Explorar, abre el perfil, revisa servicios y reseñas, y contrata directamente o publica una solicitud para recibir propuestas comparables.", action: () => shell.go({ name: "explore" }), cta: "Ir a Explorar" },
    { t: "Publicar una solicitud", d: "Describe qué necesitas, tu presupuesto y modalidad. Los profesionales de la categoría reciben la oportunidad y te envían cotizaciones con alcance y precio.", action: () => shell.go({ name: "publish" }), cta: "Publicar solicitud" },
    { t: "Pagos con KYVA PAY", d: "Al aceptar una propuesta pagas dentro de KYVA con tarjeta, SPEI, Mercado Pago o en OXXO. Ambas partes reciben comprobante y la contratación queda en seguimiento. Después de una contratación completada puedes solicitar tu CFDI. KYVA PAY opera hoy en entorno de pruebas: ningún cargo es real.", action: () => shell.go({ name: "contracts" }), cta: "Ver mis contrataciones" },
    { t: "Garantía KYVA y pago protegido", d: "En relaciones nuevas tu pago queda retenido con KYVA ESCROW y se libera al aprobar la entrega o a las 48 horas; los profesionales con historial verificado cobran su 95% garantizado al instante. Lee las reglas completas: qué cubre, plazos y cómo se resuelve.", action: () => shell.go({ name: "guarantee" }), cta: "Leer la Garantía KYVA" },
    { t: "KYVA VERIFIED", d: "Correo, teléfono, identidad y credenciales son verificaciones distintas. Envía tu documentación desde el centro de verificación y un administrador la revisa.", action: () => shell.go({ name: "verification" }), cta: "Centro de verificación" },
    { t: "Disputas y reembolsos", d: "Desde el detalle de una contratación puedes solicitar reembolso o abrir una disputa. El equipo KYVA revisa el caso con el historial de la conversación y los comprobantes. Si el reembolso se aprueba, recibes el 100% del importe: KYVA solo conserva su comisión del 5% en contrataciones completadas.", action: () => shell.go({ name: "contracts" }), cta: "Abrir mis contrataciones" },
    { t: "Membresías", d: "KYVA CLIENT y KYVA PROFESSIONAL cuestan $75 MXN/mes cada una (precio final con IVA incluido), se renuevan de forma transparente y se cancelan en un paso desde tu panel, sin cargos ocultos.", action: () => shell.go({ name: "plans" }), cta: "Ver planes" },
    { t: "Invita y gana $100", d: "Comparte tu código de referido desde tu panel: cuando tu invitado complete su primera contratación, ambos reciben $100 MXN reales en su KYVA WALLET. Tu invitado además paga $100 MXN menos en esa primera contratación, y KYVA cubre la diferencia.", action: () => shell.go({ name: "dashboard" }), cta: "Ver mi código de referido" },
    { t: shell.lang === "en" ? "Suspended account: 30 days to appeal" : "Cuenta suspendida: 30 días para apelar", d: shell.lang === "en" ? "If your account is suspended, sign in and you will see the reason and the 30-day deadline. File your appeal from that screen with your version and evidence images. If it is upheld, your chats and everything you had are restored exactly as you left them; if 30 days pass without an appeal, or it is rejected, the account is permanently deleted and you are banned for life." : "Si tu cuenta está suspendida, al iniciar sesión verás el motivo y la fecha límite de 30 días. Apela desde esa pantalla con tu versión y evidencia en imágenes. Si sale a tu favor, tus chats y todo lo que tenías se restablecen como los dejaste; si pasan 30 días sin apelar, o no procede, la cuenta se elimina de forma permanente y quedas vetado de por vida.", action: () => shell.go({ name: "login" }), cta: shell.lang === "en" ? "Sign in to appeal" : "Iniciar sesión para apelar" },
    { t: shell.lang === "en" ? "Appeal a lifetime ban" : "Apelar un veto de por vida", d: shell.lang === "en" ? "If your account was permanently deleted and you were banned, appeal the ban from the public form — no sign-in needed. If it is upheld, the ban is lifted and you can register again with a new account; the deleted account cannot be restored." : "Si tu cuenta fue eliminada de forma permanente y quedaste vetado, apela el veto desde el formulario público, sin iniciar sesión. Si sale a tu favor se levanta el veto y podrás volver a registrarte con una cuenta nueva; la cuenta eliminada no se puede restaurar.", action: () => shell.go({ name: "ban-appeal" }), cta: shell.lang === "en" ? "Appeal the ban" : "Apelar el veto" },
    { t: "Contacto directo", d: "Si tu tema no está en estas guías, escríbenos desde el formulario de contacto: es la única puerta del correo de contacto de KYVA y todo lo que escribas ahí llega directo a esa bandeja.", action: () => shell.go({ name: "contact" }), cta: "Ir a Contacto" },
  ];
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-extrabold text-[var(--text)]">Centro de ayuda</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Guías rápidas para sacar el máximo de KYVA como cliente o profesional.</p>

      {/* CENTRO DE CONTACTO — la puerta directa al equipo KYVA: el
          formulario escribe al correo dedicado de contacto y cada
          mensaje queda guardado y atendido desde KYVA ADMIN. */}
      <div className="glass-strong mt-7 flex flex-col items-start gap-4 rounded-[24px] p-6 sm:flex-row sm:items-center">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[var(--accent)] text-white shadow-[0_10px_24px_rgba(36,107,253,0.35)]">
          <Mail size={22} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-extrabold text-[var(--text)]">¿No encuentras tu respuesta? Habla con el equipo KYVA</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">El centro de contacto es la vía directa: tu mensaje llega al correo dedicado de KYVA y queda registrado para darte seguimiento. Sin intermediarios y sin perder tu mensaje.</p>
        </div>
        <button
          type="button"
          onClick={() => shell.go({ name: "contact" })}
          className="shine inline-flex shrink-0 items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.35)] transition hover:opacity-95 active:scale-[0.98]"
        >
          <Send size={15} aria-hidden="true" /> Ir al centro de contacto
        </button>
      </div>

      {/* CEO — who runs KYVA, with a direct email for anyone who needs
          something. Bilingual via i18n (ceo.*). */}
      <div className="mt-7 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[var(--faint)]">{t("ceo.label")}</p>
        <p className="mt-2 text-lg font-extrabold text-[var(--text)]">{t("ceo.name")}</p>
        <p className="text-sm font-semibold text-[var(--dim)]">{t("ceo.title")} · {t("ceo.role")}</p>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("ceo.emailNote")}</p>
        <a href="mailto:dilanduranmtz@gmail.com" className="mt-1.5 inline-block break-all text-sm font-bold text-[var(--accent)]">
          dilanduranmtz@gmail.com
        </a>
      </div>

      <div className="mt-7 grid gap-4 sm:grid-cols-2">
        {topics.map((x) => (
          <div key={x.t} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="font-extrabold text-[var(--text)]">{x.t}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{x.d}</p>
            <button type="button" onClick={x.action} className="mt-3 inline-flex items-center gap-1 text-sm font-bold text-[var(--accent)]">
              {x.cta} <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-8 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 className="font-extrabold text-[var(--text)]">Términos y Condiciones y Aviso de Privacidad</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          KYVA AGENCY es una plataforma de intermediación: conecta clientes con profesionales independientes y empresas,
          quienes son responsables de la prestación de sus servicios. Los pagos se procesan mediante proveedores
          autorizados; KYVA no custodia fondos de los usuarios. Tus datos personales se tratan conforme al aviso de
          privacidad de la plataforma y la legislación mexicana aplicable; puedes ejercer tus derechos ARCO desde tu
          cuenta. Las conversaciones y comprobantes de contratación permanecen accesibles para las partes aunque una
          membresía se cancele.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          Esto es solo un resumen. El documento completo —cuentas, membresías, comisión del 5%, KYVA PAY y KYVA WALLET,
          reembolsos, disputas, reseñas, verificación, propiedad intelectual, limitación de responsabilidad y
          jurisdicción— está en la sección íntegra de Términos y Condiciones:
        </p>
        <button
          type="button"
          onClick={() => shell.go({ name: "terms" })}
          className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--navy)] px-5 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98]"
        >
          <Scale size={15} aria-hidden="true" /> Leer los Términos y Condiciones completos
        </button>
        <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">
          <Landmark size={16} aria-hidden="true" /> KYVA AGENCY · El lugar donde la oferta encuentra su demanda.
        </p>
      </div>
    </div>
  );
}

/**
 * TÉRMINOS Y CONDICIONES — the platform's complete legal section.
 * Every clause restates a rule the platform actually enforces in code
 * (5% commission kept only on completed contracts, $75/$120 MXN memberships
 * per role/company with IVA included, 2% KYVA WALLET deposit fee + IVA, verified = cédula profesional
 * comprobada, reviews only from completed paid contracts, KYVA PAY in
 * test mode until live charging is expressly activated, sponsorship
 * never buys ranking/reviews/verification). Nothing here promises a
 * service, price or protection the product does not implement.
 */
export function TermsPage({ shell }: { shell: Shell }) {
  const sections: Array<{ title: string; body: string[] }> = [
    {
      title: "1. Objeto y naturaleza de KYVA AGENCY",
      body: [
        "KYVA AGENCY (en adelante, «KYVA») es una plataforma tecnológica de intermediación que pone en contacto a personas que necesitan servicios profesionales («Clientes») con profesionales independientes y empresas que los ofrecen («Profesionales»). KYVA facilita el descubrimiento, la comunicación, la contratación, el pago y el seguimiento dentro de la plataforma.",
        "KYVA no es empleador, socio, agente ni representante de los Profesionales, y no presta por sí misma los servicios publicados. El contrato de prestación de servicios se celebra directamente entre el Cliente y el Profesional; KYVA es parte únicamente de los servicios de intermediación, procesamiento de pago y protección descritos en estos Términos.",
        "Al crear una cuenta, publicar contenido o utilizar cualquier función de KYVA, aceptas estos Términos y Condiciones y el Aviso de Privacidad (sección 17). Si no estás de acuerdo, no utilices la plataforma.",
      ],
    },
    {
      title: "2. Definiciones",
      body: [
        "«Plataforma»: el sitio y las aplicaciones de KYVA AGENCY. «Cuenta»: el registro personal e intransferible de cada usuario. «Membresía»: la suscripción mensual KYVA CLIENT o KYVA PROFESSIONAL. «Contratación»: el acuerdo entre un Cliente y un Profesional creado dentro de la plataforma. «KYVA PAY»: el sistema de cobro de la plataforma. «KYVA WALLET»: el saldo interno del Cliente. «KYVA ESCROW»: la retención temporal del pago en contrataciones nuevas. «KYVA VERIFIED»: el distintivo de verificación definido en la sección 13. «KYVA STORIES»: la sección de casos de éxito. «Contenido»: todo texto, imagen, video, documento o dato que un usuario publica en la plataforma.",
      ],
    },
    {
      title: "3. Registro, elegibilidad y seguridad de la cuenta",
      body: [
        "Para registrarte debes tener al menos 18 años, capacidad legal para contratar y proporcionar información veraz, exacta y actualizada. Las empresas deben registrarse a nombre de quien tenga facultades para representarlas.",
        "Tu cuenta es personal e intransferible. Eres responsable de la confidencialidad de tu contraseña y de toda actividad realizada desde tu cuenta. KYVA protege las contraseñas con técnicas criptográficas de hash con sal y múltiples iteraciones, y bloquea temporalmente el acceso tras intentos fallidos repetidos; aun así, debes avisarnos de inmediato por el centro de contacto si sospechas un acceso no autorizado.",
        "KYVA podrá rechazar registros, o suspender o cancelar cuentas, cuando detecte información falsa, suplantación, fraude, abuso de la plataforma o incumplimiento de estos Términos, conforme a la sección 16.",
      ],
    },
    {
      title: "4. Membresías y suscripciones",
      body: [
        "Explorar, registrarse y publicar es gratuito. Las membresías KYVA CLIENT y KYVA PROFESSIONAL cuestan $75.00 MXN mensuales cada una, por rol, precio final con IVA incluido (base $64.66 + IVA $10.34); KYVA BUSINESS cuesta $120.00 MXN mensuales (base $103.45 + IVA $16.55). La membresía de un rol no cubre el otro. El precio vigente es siempre el publicado en la sección de Planes antes de confirmar el pago.",
        "La membresía se renueva mensualmente mientras no la canceles. Puedes cancelarla en cualquier momento desde tu panel, en un solo paso y sin penalización; la cancelación detiene renovaciones futuras y no genera reembolso del periodo ya pagado, salvo lo dispuesto en la sección 10.",
        "Cambiar de rol: si cambias de un rol con membresía pagada a un rol sin membresía, la plataforma te ofrece antes (a) activar también la membresía del nuevo rol y conservar todo, o (b) cambiar gratis aceptando que se cancelará la suscripción del rol anterior y se eliminarán de forma permanente los datos propios de ese rol (perfil y servicios de profesional, o solicitudes abiertas de cliente). Los contratos y comprobantes de pago nunca se eliminan, porque también son registros de la contraparte. La regla se muestra siempre antes de confirmar el cambio.",
      ],
    },
    {
      title: "5. Publicación de servicios, solicitudes y contenido",
      body: [
        "Los Profesionales pueden publicar su perfil y servicios aunque no cuenten con verificación (sección 13). Quien publica es el único responsable de la veracidad de su oferta: precios, alcance, tiempos de entrega, experiencia y credenciales declaradas.",
        "Está prohibido publicar contenido falso, engañoso, ilícito, discriminatorio, que infrinja derechos de terceros (incluida propiedad intelectual e imagen), que contenga datos personales de terceros sin su consentimiento, o que ofrezca servicios cuya prestación sea ilegal o requiera autorizaciones que el Profesional no posee.",
        "KYVA podrá retirar o dejar en revisión cualquier contenido que incumpla estos Términos o la ley, y moderar el contenido de KYVA STORIES conforme a la sección 14.",
      ],
    },
    {
      title: "6. Contrataciones entre usuarios",
      body: [
        "La contratación se perfecciona dentro de la plataforma cuando el Cliente acepta una propuesta o contrata un servicio publicado y el pago queda registrado en KYVA PAY. El alcance, precio y condiciones son los visibles en la contratación y en KYVA WORKSPACE.",
        "El Profesional se obliga a prestar el servicio con la calidad, alcance y tiempos acordados; el Cliente se obliga a pagar el precio acordado y a proporcionar la información necesaria para la prestación. Los acuerdos, pagos o entregas realizados fuera de la plataforma no están cubiertos por la Garantía KYVA ni por estos mecanismos de protección, y KYVA no responde por ellos.",
        "El chat directo entre Cliente y Profesional se habilita cuando existe una contratación pagada entre ambos, para mantener la comunicación vinculada a operaciones reales de la plataforma.",
      ],
    },
    {
      title: "7. Precios y comisión de la plataforma",
      body: [
        "Por cada contratación pagada, KYVA cobra una comisión del 5% sobre el precio base sin IVA, que se descuenta del pago: el Profesional recibe el 95% de la base y KYVA el 5%. Al precio acordado (base) se le suma el IVA del 16% al cobrar, así que el cliente paga base + IVA. El desglose completo (base, IVA, total, importe del Profesional y comisión) se muestra antes de pagar y en el comprobante de ambas partes. No existen cargos ocultos por publicar propuestas ni por contactar: KYVA no vende créditos por propuesta o contacto.",
        "Las membresías ($75 MXN mensuales por rol, $120 para empresas) se cobran íntegras a favor de KYVA sobre su base sin IVA; el IVA es impuesto y se destina a las obligaciones fiscales que correspondan. Los precios se expresan en pesos mexicanos (MXN) e incluyen el IVA del 16% conforme a la legislación fiscal aplicable; los comprobantes y registros de cada operación permanecen disponibles en tu cuenta.",
      ],
    },
    {
      title: "8. KYVA PAY y procesamiento de pagos",
      body: [
        "Los pagos se procesan a través de proveedores de pago autorizados (actualmente Stripe Connect). KYVA nunca solicita ni almacena los números completos de tu tarjeta ni tus credenciales bancarias: esos datos los captura y custodia directamente el procesador de pagos en sus páginas seguras.",
        "KYVA PAY opera actualmente en entorno de pruebas: ningún cargo es real ni se mueve dinero real. Cuando el cobro en vivo se active expresamente, la plataforma lo indicará de forma visible en cada pantalla de pago antes de cualquier cargo, y estos Términos se actualizarán conforme a la sección 19.",
        "La liquidación del Profesional (95%) se registra con folio propio en el momento del pago en las contrataciones con historial verificado, o queda retenida bajo KYVA ESCROW en contrataciones nuevas, conforme a la sección 9.",
      ],
    },
    {
      title: "9. KYVA ESCROW y Garantía KYVA",
      body: [
        "En una relación nueva entre Cliente y Profesional, el pago queda retenido por KYVA (KYVA ESCROW) y se libera cuando el Cliente aprueba la entrega o automáticamente 48 horas después de registrada la entrega si el Cliente no responde. Si antes de la liberación se abre una disputa, la liberación se detiene hasta que KYVA RESOLVE emita resolución (sección 11).",
        "Los Profesionales con historial verificado (cédula profesional comprobada y contrataciones completadas en la plataforma) reciben su liquidación del 95% de forma inmediata y garantizada al confirmarse el pago.",
        "La Garantía KYVA cubre únicamente contrataciones pagadas dentro de la plataforma con KYVA PAY. No cubre acuerdos externos, pagos por fuera de KYVA PAY ni servicios distintos del alcance contratado. Las reglas completas y los plazos de reclamación están publicados en la página de la Garantía KYVA, que forma parte de estos Términos.",
      ],
    },
    {
      title: "10. Reembolsos y cancelaciones",
      body: [
        "Si una contratación no se completa y KYVA aprueba el reembolso, el Cliente recibe el 100% del importe pagado: KYVA también devuelve su comisión del 5%, porque la comisión solo se conserva en contrataciones completadas.",
        "Puedes solicitar reembolso desde el detalle de tu contratación hasta 14 días naturales después de la entrega. KYVA revisará el caso con el alcance contratado, el historial de la conversación, los entregables y los comprobantes; la resolución y su desglose se notifican a ambas partes y quedan registrados en sus cuentas.",
        "Las cancelaciones de membresía detienen renovaciones futuras y no reembolsan el periodo en curso. Los planes recurrentes pueden cancelarse en cualquier momento, sin penalización, y el mes ya pagado se mantiene vigente.",
      ],
    },
    {
      title: "11. Disputas: KYVA RESOLVE",
      body: [
        "Cualquiera de las partes puede abrir una disputa desde el detalle de la contratación. Al abrirse, la contratación pasa a estado «en disputa» y cualquier liberación de fondos retenidos se detiene.",
        "Ambas partes podrán aportar evidencia (mensajes, entregables, documentos) dentro del caso. KYVA resolverá por escrito, con el desglose de lo que se libera, se reembolsa o se devuelve de comisión. La resolución de KYVA RESOLVE es el mecanismo interno de solución de controversias de la plataforma y no impide a ninguna parte acudir a las instancias legales que le correspondan conforme a la sección 20.",
      ],
    },
    {
      title: "12. KYVA WALLET",
      body: [
        "El Cliente puede depositar saldo en su KYVA WALLET para pagar contrataciones. Cada depósito tiene un cargo del 2% a favor de KYVA, que se muestra con desglose completo (importe, cargo y saldo acreditado) antes de confirmar; el 98% restante se acredita a tu saldo.",
        "El saldo de KYVA WALLET solo puede utilizarse dentro de la plataforma y no constituye una cuenta bancaria, depósito a la vista ni instrumento de inversión; no genera rendimientos. Los movimientos y su historial permanecen visibles en tu cuenta.",
      ],
    },
    {
      title: "13. Verificación y cédula profesional (KYVA VERIFIED)",
      body: [
        "En KYVA, una cuenta de Profesional verificada (KYVA VERIFIED) significa una sola cosa: su cédula profesional fue comprobada por el equipo de KYVA a partir del documento oficial que el propio Profesional cargó. Sin cédula cargada, la solicitud de verificación de credenciales se rechaza automáticamente; ningún administrador puede aprobarla sin el documento.",
        "La verificación de correo, teléfono e identidad son comprobaciones distintas y no equivalen a la verificación de credenciales. KYVA VIP y cualquier patrocinio tampoco modifican el estado de verificación.",
        "Los Profesionales sin cédula verificada pueden publicar y prestar sus servicios. En su perfil se muestra la leyenda «Sin cédula verificada» y, al abrir su detalle, una alerta visible: contratar a un Profesional sin cédula comprobada es decisión y responsabilidad del Cliente. KYVA recomienda verificar las credenciales por los canales oficiales (por ejemplo, el registro público de cédulas profesionales) antes de contratar servicios regulados.",
      ],
    },
    {
      title: "14. Reseñas, calificaciones y casos de éxito",
      body: [
        "Solo puede dejar una reseña quien completó y pagó una contratación dentro de la plataforma, una sola vez por contratación. Las reseñas incluyen calificaciones de 1 a 5 en calidad, comunicación, profesionalismo y puntualidad, un comentario y, opcionalmente, hasta tres fotografías del trabajo recibido. Las calificaciones de cada servicio y de cada Profesional se calculan exclusivamente de esas reseñas reales y se actualizan en tiempo real.",
        "Al publicar una reseña o un caso de éxito, otorgas a KYVA una licencia no exclusiva, gratuita y revocable al eliminar el contenido, para mostrarlo dentro de la plataforma con fines de transparencia y promoción del servicio contratado. Eres responsable de tener derecho a publicar cada imagen o documento que subas y de no incluir datos personales de terceros sin su consentimiento.",
        "El Profesional puede responder públicamente a sus reseñas. KYVA podrá retirar reseñas o casos que contengan contenido ilícito, datos personales de terceros, lenguaje que incite al odio o que no correspondan a la contratación vinculada. Ningún pago, membresía, patrocinio o nivel VIP puede comprar, alterar u ocultar reseñas.",
        "Los casos de éxito (KYVA STORIES) pasan por moderación automática y, cuando el sistema lo marca, por revisión del equipo KYVA antes de publicarse. Los casos marcados como «Ejemplo» son demostraciones del formato y no resultados de clientes reales.",
      ],
    },
    {
      title: "15. Patrocinios, colaboraciones y donaciones",
      body: [
        "Los patrocinios son presencia de marca conforme a los niveles publicados en la página de Patrocinios. El patrocinio nunca compra posición en resultados de búsqueda, reseñas favorables ni la verificación KYVA VERIFIED.",
        "Las colaboraciones son acuerdos de ayuda mutua que se formalizan caso por caso. Las donaciones son voluntarias, únicas y no generan contraprestación; los totales públicos de donaciones y la pared de donantes (solo con autorización del donante) se alimentan de los registros reales de la plataforma.",
      ],
    },
    {
      title: "16. Conducta prohibida y medidas",
      body: [
        "Está prohibido: suplantar a otra persona; publicar información falsa; acosar, amenazar o discriminar a otros usuarios; intentar cobrar o pagar fuera de la plataforma para evadir la comisión o las protecciones; manipular reseñas o contadores; extraer datos de la plataforma por medios automatizados no autorizados; introducir código malicioso; y cualquier uso contrario a la ley.",
        "KYVA podrá advertir, limitar funciones, dejar contenido en revisión, suspender o cancelar cuentas que incumplan estos Términos, conservando los registros necesarios para la seguridad, la prevención de fraude y el cumplimiento legal. Las cuentas de administración no pueden ser suspendidas por otros administradores.",
        "Suspensión y apelación (30 días): cuando una cuenta es suspendida, el usuario conserva el acceso restringido a su pantalla de suspensión, donde ve el motivo y la fecha límite, y puede presentar UNA apelación con su versión de los hechos y evidencia en imágenes. Mientras la cuenta está suspendida no se elimina nada: sus chats, servicios, solicitudes, propuestas, contrataciones, agenda y archivos solo quedan ocultos o inactivos, y ningún pago, liberación de escrow ni cobro se ejecuta a favor o en contra de una cuenta suspendida. Si la apelación sale a su favor, la cuenta se reactiva y todo se restablece exactamente como estaba, incluidos los montos retenidos. Si pasan 30 días sin apelar, o si la apelación no procede, la cuenta se elimina de forma permanente y la persona queda vetada de por vida: no podrá volver a registrarse con ese correo, teléfono o documento de identidad. Los registros financieros y de auditoría se conservan anonimizados como registros de la plataforma.",
        "Apelación del veto: la persona vetada de por vida puede apelar su veto desde el formulario público de apelación de veto, sin iniciar sesión. Si la apelación sale a su favor, se levanta el veto y la persona puede volver a registrarse con una cuenta nueva; la cuenta eliminada no se restaura. Si no procede, el veto se mantiene. Las apelaciones las resuelven KYVA ADMIN y el súper admin (CEO), y cada decisión queda registrada con quién la tomó, cuándo y por qué.",
      ],
    },
    {
      title: "17. Aviso de Privacidad y datos personales",
      body: [
        "KYVA trata tus datos personales conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (México). Recabamos los datos que nos proporcionas al registrarte y usar la plataforma (identificación, contacto, perfil profesional, documentos de verificación y registros de operaciones) con las finalidades de operar la plataforma, procesar pagos, prevenir fraude, dar cumplimiento a obligaciones legales y comunicarnos contigo sobre tu cuenta.",
        "KYVA no vende tus datos personales. Solo se comparten con los proveedores necesarios para operar (procesador de pagos, envío de correo y alojamiento), con la contraparte de tus contrataciones en la medida necesaria para prestar el servicio, y con autoridades cuando una obligación legal lo exija.",
        "Puedes ejercer tus derechos de acceso, rectificación, cancelación y oposición (ARCO), así como revocar tu consentimiento, desde tu cuenta o a través del centro de contacto. Las conversaciones y comprobantes de contratación permanecen accesibles para las partes aunque una membresía se cancele, por su naturaleza de registro de la operación.",
        "Las comunicaciones dentro de KYVA CONNECT están protegidas con cifrado; conserva tus credenciales y no compartas códigos de recuperación con nadie: KYVA nunca te los pedirá por chat o correo.",
      ],
    },
    {
      title: "18. Propiedad intelectual",
      body: [
        "La plataforma, su diseño, marcas (incluidos KYVA AGENCY y KUBI) y software son propiedad de KYVA o de sus licenciantes. No adquieres ningún derecho sobre ellos por usar la plataforma.",
        "El contenido que publicas sigue siendo tuyo. Cuando una contratación incluye la cláusula de cesión de propiedad intelectual y el pago se confirma, la propiedad intelectual del trabajo entregado se cede al Cliente en los términos de esa cláusula; sin esa cláusula, los derechos se rigen por lo acordado entre las partes y la legislación aplicable.",
      ],
    },
    {
      title: "19. Responsabilidad y límites",
      body: [
        "Los Profesionales son los únicos responsables de la prestación, calidad, licitud y resultados de los servicios que ofrecen, así como de contar con los permisos, licencias y cédulas que su actividad requiera. KYVA responde por la operación de la plataforma de intermediación, el procesamiento de pagos a través de KYVA PAY y los mecanismos de protección descritos en estos Términos.",
        "En la máxima medida permitida por la ley aplicable, KYVA no será responsable por daños indirectos, lucro cesante o pérdidas derivadas de acuerdos realizados fuera de la plataforma. Nada en estos Términos limita la responsabilidad que no pueda limitarse conforme a la legislación mexicana de protección al consumidor.",
        "La plataforma se ofrece «tal cual» en cuanto a disponibilidad técnica: KYVA trabaja para mantenerla disponible y segura, pero no garantiza operación ininterrumpida ni libre de errores. Los indicadores «en vivo» (calificaciones, contadores, disponibilidad) se alimentan de los registros reales de la plataforma y pueden reflejar retrasos breves de actualización.",
      ],
    },
    {
      title: "20. Modificaciones, ley aplicable y jurisdicción",
      body: [
        "KYVA podrá actualizar estos Términos cuando cambien las funciones o la ley. Los cambios se publicarán en esta página con su fecha de vigencia y, cuando sean sustanciales, se avisarán dentro de la plataforma. El uso continuado de la plataforma tras la publicación implica la aceptación de la versión vigente.",
        "Estos Términos se rigen por las leyes de los Estados Unidos Mexicanos. Para cualquier controversia, las partes se someten a los tribunales competentes de la Ciudad de México, sin perjuicio de los derechos que la Ley Federal de Protección al Consumidor otorga al consumidor para acudir a la PROFECO o a los tribunales de su domicilio.",
        "Si alguna cláusula se declara inválida, las demás conservarán su vigencia. La falta de ejercicio de un derecho no implica su renuncia.",
      ],
    },
    {
      title: "21. Contacto",
      body: [
        "Para cualquier duda sobre estos Términos, tu cuenta o tus datos personales, escríbenos desde el centro de contacto de la plataforma: es la vía oficial y cada mensaje queda registrado para su atención.",
      ],
    },
  ];
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <p className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent-strong)]">
        <Scale size={13} aria-hidden="true" /> Documento legal de la plataforma
      </p>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">Términos y Condiciones</h1>
      <p className="mt-3 max-w-3xl text-[15px] leading-relaxed text-[var(--dim)]">
        Estas son las reglas completas de KYVA AGENCY: qué es la plataforma, cómo funcionan las membresías, la
        contratación, los pagos, los reembolsos, las reseñas, la verificación y tus datos personales. Cada cláusula
        describe una regla que la plataforma aplica de verdad; si algo no está aquí, no lo prometemos.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" onClick={() => shell.go({ name: "contact" })} className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.35)] transition hover:opacity-95 active:scale-[0.98]">
          <Send size={15} aria-hidden="true" /> Ir al centro de contacto
        </button>
        <button type="button" onClick={() => shell.go({ name: "guarantee" })} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)]">Leer la Garantía KYVA</button>
        <button type="button" onClick={() => shell.go({ name: "help" })} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)]">Centro de ayuda</button>
      </div>

      <nav aria-label="Índice de los Términos y Condiciones" className="mt-10 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="text-sm font-extrabold uppercase tracking-wide text-[var(--faint)]">Índice</h2>
        <ol className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {sections.map((s, i) => (
            <li key={s.title}>
              <a href={`#terminos-${i + 1}`} className="text-sm font-semibold text-[var(--accent)] hover:underline">{s.title}</a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-8 space-y-8">
        {sections.map((s, i) => (
          <section key={s.title} id={`terminos-${i + 1}`} aria-labelledby={`terminos-h-${i + 1}`} className="scroll-mt-24">
            <h2 id={`terminos-h-${i + 1}`} className="text-xl font-extrabold text-[var(--text)]">{s.title}</h2>
            {s.body.map((p) => (
              <p key={p.slice(0, 48)} className="mt-3 text-[15px] leading-relaxed text-[var(--dim)]">{p}</p>
            ))}
          </section>
        ))}
      </div>

      <div className="mt-10 flex flex-wrap items-start gap-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-5">
        <Landmark size={19} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]">
          <span className="font-extrabold text-[var(--text)]">KYVA AGENCY</span> · El lugar donde la oferta encuentra su demanda.
          Este documento se publica dentro de la plataforma y su versión vigente es la que aparece en esta página.
        </p>
      </div>
    </div>
  );
}

// ---------------- Auth ----------------

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-7 shadow-[0_16px_40px_rgba(16,24,32,0.07)]">
        <Logo />
        <h1 className="mt-5 text-2xl font-extrabold text-[var(--text)]">{title}</h1>
        <p className="mt-1 text-sm text-[var(--dim)]">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

/** Google's multicolor "G" mark for the social sign-in button. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
    </svg>
  );
}

/**
 * "Continue with Google" entry point: asks the server for Google's
 * OAuth consent URL (issued only when the owner has saved his Google
 * Cloud client in KYVA ADMIN) and navigates this tab to it; Google
 * redirects back to this page with a one-time code that App exchanges
 * for the KYVA session. Until the client is configured the button
 * reports that state honestly instead of simulating a Google sign-in.
 */
function GoogleSignInButton() {
  const [note, setNote] = useState("");
  // The pending state is shown BEFORE any click, not just after one:
  // until the server confirms the owner's Google Cloud client is saved
  // in KYVA ADMIN, a visible note under the button says Google sign-in
  // is not connected yet (and the button carries the same text as its
  // hover title). Nothing about Google is simulated.
  const status = useQuery({ queryKey: ["googleAuthStatus"], queryFn: () => api.googleAuthStatus({}) });
  const googlePending = status.data?.configured !== true;
  const start = useMutation({
    mutationFn: async () =>
      await api.googleAuthStart({
        redirectUri: `${window.location.origin}${window.location.pathname}`,
      }),
    onSuccess: (r) => {
      if (!r.configured || !r.url) {
        setNote(t("google.note"));
        return;
      }
      // Same-tab redirect: Google blocks its consent screen inside
      // popups and embedded webviews, and a popup is exactly what the
      // old window.open relied on. Navigating this tab to Google and
      // letting Google redirect back (App exchanges the code on
      // return) is the flow Google supports everywhere.
      setNote(t("google.opened"));
      window.location.assign(r.url);
    },
    onError: () => setNote(t("google.note")),
  });
  return (
    <div className="mt-5">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-[var(--border)]" />
        <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--faint)]">{t("auth.or")}</span>
        <span className="h-px flex-1 bg-[var(--border)]" />
      </div>
      <button
        type="button"
        disabled={start.isPending}
        onClick={() => start.mutate()}
        title={googlePending ? t("google.pendingNote") : undefined}
        aria-describedby={googlePending ? "google-pending-note" : undefined}
        className="mt-3 flex w-full items-center justify-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-3 text-sm font-bold text-[var(--text)] shadow-[0_2px_10px_rgba(16,24,32,0.06)] transition hover:bg-[var(--surface-2)] active:scale-[0.99] disabled:opacity-60"
      >
        <GoogleMark /> {t("google.cta")}
      </button>
      {googlePending && (
        <p id="google-pending-note" className="mt-2.5 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--amber)]" role="note">
          {t("google.pendingNote")}
        </p>
      )}
      {note && <p className="mt-2.5 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--accent-strong)]" role="status">{note}</p>}
    </div>
  );
}

export function Login({ shell }: { shell: Shell }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const login = useMutation({
    mutationFn: async (creds: { email: string; password: string }) => await api.login(creds),
    onSuccess: (r, creds) => {
      if (r.suspended) {
        // Restricted session (appeal only): keep the token, show the
        // suspension screen instead of the dashboard.
        storeSessionToken(r.sessionToken);
        shell.go({ name: "suspended", userId: r.user.id });
        return;
      }
      // Restore (or create) this account's password-wrapped chat key
      // backup, so KYVA CONNECT history is readable on this device too.
      void syncChatKeyBackup(r.user.id, creds.password);
      shell.setUser(r.user, r.sessionToken);
      shell.go({ name: "dashboard" });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo iniciar sesión."),
  });
  return (
    <AuthShell title={t("auth.loginTitle")} subtitle={t("auth.loginSub")}>
      <form
        className="mt-6 grid gap-4"
        onSubmit={(e) => { e.preventDefault(); if (email.trim() && password) login.mutate({ email, password }); else setError(t("auth.fillError")); }}
      >
        <div>
          <label htmlFor="login-email" className="text-sm font-bold text-[var(--text)]">{t("auth.emailOrUsername")}</label>
          <input id="login-email" {...FIELDS.login.email} type="text" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </div>
        <div>
          <label htmlFor="login-pass" className="text-sm font-bold text-[var(--text)]">{t("auth.password")}</label>
          <PasswordField id="login-pass" fieldProps={FIELDS.login.password} autoComplete="current-password" value={password} onChange={setPassword} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </div>
        {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
        <button type="submit" disabled={login.isPending} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90">
          {login.isPending ? t("auth.loggingIn") : t("auth.loginTitle")}
        </button>
        <p className="text-center">
          <button type="button" onClick={() => shell.go({ name: "forgot" })} className="text-sm font-bold text-[var(--accent)] transition hover:underline">
            {t("forgot.link")}
          </button>
        </p>
      </form>
      <GoogleSignInButton />
      <p className="mt-4 text-center text-sm text-[var(--dim)]">
        {t("auth.noAccount")}{" "}
        <button type="button" onClick={() => shell.go({ name: "register" })} className="font-bold text-[var(--accent)]">{t("auth.registerFree")}</button>
      </p>
    </AuthShell>
  );
}

/** Reads a picked image file as base64 for an appeal-evidence upload (same JPG/PNG/WebP, ≤6 MB server validation as the rest of the platform). */
function fileToEvidence(file: File): Promise<{ dataBase64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const dataBase64 = dataUrl.split(",")[1] ?? "";
      if (!dataBase64) reject(new Error("No se pudo leer la imagen."));
      else resolve({ dataBase64, mimeType: file.type });
    };
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });
}

/**
 * Suspended-account screen (restricted session): the user sees WHY
 * they were suspended, their 30-day deadline, what happens if they
 * do not appeal, and files their ONE appeal with version + up to 3
 * evidence images. Nothing else in the app is reachable from here:
 * the restricted token only opens the three appeal actions.
 */
export function SuspendedAccount({ shell, userId }: { shell: Shell; userId: number }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["suspensionStatus", userId], queryFn: () => api.getSuspensionStatus({ userId }) });
  const myAppeal = useQuery({ queryKey: ["myAppeal", userId], queryFn: () => api.getMyAppeal({ userId }) });
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const submit = useMutation({
    mutationFn: async () => {
      const evidence = [];
      for (const f of files.slice(0, 3)) evidence.push(await fileToEvidence(f));
      return await api.submitAppeal({ userId, appealText: text.trim(), evidence });
    },
    onSuccess: () => {
      setNotice(t("appeal.submitted"));
      setError("");
      setText("");
      setFiles([]);
      qc.invalidateQueries({ queryKey: ["myAppeal", userId] });
      qc.invalidateQueries({ queryKey: ["suspensionStatus", userId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo enviar la apelación."),
  });
  const signOut = () => {
    clearSessionToken();
    try { localStorage.removeItem("kyva-user-id"); } catch { /* noop */ }
    shell.go({ name: "login" });
  };
  const s = status.data;
  const appeal = myAppeal.data?.appeal ?? null;
  const deadlinePassed = !!s?.appealDeadlineAt && new Date(s.appealDeadlineAt).getTime() <= Date.now();
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <p className="inline-flex items-center gap-2 rounded-full bg-[var(--red-soft)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--red)]">
        <TriangleAlert size={13} aria-hidden="true" /> {t("appeal.suspendedTitle")}
      </p>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-[var(--text)]">{t("appeal.suspendedTitle")}</h1>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("appeal.suspendedSub")} {t("appeal.restored")}</p>
      {s && (
        <dl className="mt-6 space-y-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-bold text-[var(--text)]">{t("appeal.reason")}</dt><dd className="text-[var(--dim)]">{s.suspensionReason || "—"}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt className="font-bold text-[var(--text)]">{t("appeal.deadline")}</dt><dd className="font-bold text-[var(--red)]">{s.appealDeadlineAt ? fmtDate(s.appealDeadlineAt) : "—"}</dd></div>
        </dl>
      )}
      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-extrabold text-[var(--text)]">{t("appeal.whatHappens")}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{t("appeal.whatHappensBody")}</p>
      </div>
      {appeal && (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="font-extrabold text-[var(--text)]">{t("appeal.status")}</h2>
          <p className="mt-1.5 text-sm text-[var(--dim)]">
            {appeal.status === "pending" ? t("appeal.pending") : appeal.status === "approved" ? t("appeal.approved") : appeal.status === "rejected" ? t("appeal.rejected") : appeal.status}
            {appeal.decisionNote ? ` — ${t("appeal.decisionNote")}: ${appeal.decisionNote}` : ""}
          </p>
          {appeal.evidenceUrls.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {appeal.evidenceUrls.map((u) => (
                <a key={u} href={u} target="_blank" rel="noreferrer"><img src={u} alt={t("appeal.evidenceTitle")} className="h-20 w-20 rounded-xl border border-[var(--border)] object-cover" /></a>
              ))}
            </div>
          )}
        </div>
      )}
      {!appeal && !deadlinePassed && (
        <form
          className="mt-6 grid gap-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5"
          onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 10) submit.mutate(); else setError(t("appeal.yourVersionPh")); }}
        >
          <h2 className="text-lg font-extrabold text-[var(--text)]">{t("appeal.yourVersion")}</h2>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder={t("appeal.yourVersionPh")} className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
          <div>
            <label htmlFor="appeal-evidence" className="text-sm font-bold text-[var(--text)]">{t("appeal.evidence")}</label>
            <input id="appeal-evidence" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 3))} className="mt-1 block w-full text-sm text-[var(--dim)]" />
            <p className="mt-1 text-xs text-[var(--faint)]">{t("appeal.evidenceHint")}</p>
            {files.length > 0 && <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{files.map((f) => f.name).join(", ")}</p>}
          </div>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          {notice && <p className="rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-semibold text-[#14704f]" role="status">{notice}</p>}
          <button type="submit" disabled={submit.isPending || text.trim().length < 10} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">
            {submit.isPending ? "Enviando…" : t("appeal.submit")}
          </button>
        </form>
      )}
      {deadlinePassed && !appeal && (
        <p className="mt-6 rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">El plazo de 30 días para apelar ya venció.</p>
      )}
      <button type="button" onClick={signOut} className="mt-6 text-sm font-bold text-[var(--accent)] hover:underline">{t("appeal.signOut")}</button>
    </div>
  );
}

/**
 * PUBLIC ban (veto) appeal — no session: the account was deleted
 * permanently, so the person appeals from this public form (same
 * anti-spam wall as Contáctanos: honeypot, timing trap, one-time
 * arithmetic CAPTCHA, rate limits) with up to 3 evidence images.
 */
export function BanAppeal({ shell }: { shell: Shell }) {
  const qc = useQueryClient();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [reason, setReason] = useState("");
  const [answer, setAnswer] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const mountedAt = useRef(Date.now());
  const challenge = useQuery({ queryKey: ["banChallenge"], queryFn: () => api.getContactChallenge({}) });
  const submit = useMutation({
    mutationFn: async () => {
      if (!challenge.data) throw new Error("Pide un reto anti-spam e inténtalo de nuevo.");
      const evidence = [];
      for (const f of files.slice(0, 3)) evidence.push(await fileToEvidence(f));
      return await api.submitBanAppeal({
        username, email, fullName, reason: reason.trim(), evidence,
        challengeToken: challenge.data.token, challengeAnswer: answer.trim(),
        website: "", formElapsedMs: Date.now() - mountedAt.current,
      });
    },
    onSuccess: () => {
      setNotice(t("appeal.banSubmitted"));
      setError("");
      setUsername(""); setEmail(""); setFullName(""); setReason(""); setAnswer(""); setFiles([]);
      qc.invalidateQueries({ queryKey: ["banChallenge"] });
    },
    onError: (e) => {
      setError(e instanceof Error ? e.message : "No se pudo enviar la apelación.");
      qc.invalidateQueries({ queryKey: ["banChallenge"] });
    },
  });
  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <p className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[var(--accent-strong)]">
        <Scale size={13} aria-hidden="true" /> {t("appeal.banTitle")}
      </p>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-[var(--text)]">{t("appeal.banTitle")}</h1>
      <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("appeal.banSub")} {t("appeal.banApprovedNote")}</p>
      <form
        className="mt-6 grid gap-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6"
        onSubmit={(e) => { e.preventDefault(); if (reason.trim().length >= 10 && fullName.trim().length >= 2 && email.includes("@")) submit.mutate(); else setError(t("appeal.banReasonPh")); }}
      >
        <div>
          <label htmlFor="ban-username" className="text-sm font-bold text-[var(--text)]">{t("appeal.username")}</label>
          <input id="ban-username" value={username} onChange={(e) => setUsername(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </div>
        <div>
          <label htmlFor="ban-email" className="text-sm font-bold text-[var(--text)]">{t("appeal.emailUsed")}</label>
          <input id="ban-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </div>
        <div>
          <label htmlFor="ban-name" className="text-sm font-bold text-[var(--text)]">{t("appeal.fullName")}</label>
          <input id="ban-name" value={fullName} onChange={(e) => setFullName(e.target.value)} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </div>
        <div>
          <label htmlFor="ban-reason" className="text-sm font-bold text-[var(--text)]">{t("appeal.banReason")}</label>
          <textarea id="ban-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={5} placeholder={t("appeal.banReasonPh")} className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]" />
        </div>
        <div>
          <label htmlFor="ban-evidence" className="text-sm font-bold text-[var(--text)]">{t("appeal.evidence")}</label>
          <input id="ban-evidence" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 3))} className="mt-1 block w-full text-sm text-[var(--dim)]" />
          <p className="mt-1 text-xs text-[var(--faint)]">{t("appeal.evidenceHint")}</p>
          {files.length > 0 && <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{files.map((f) => f.name).join(", ")}</p>}
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
          <p className="text-sm font-bold text-[var(--text)]">{t("appeal.captcha")}</p>
          {challenge.data ? (
            <p className="mt-1 text-lg font-extrabold text-[var(--text)]">{challenge.data.a} {challenge.data.op} {challenge.data.b} = ?</p>
          ) : (
            <p className="mt-1 text-sm text-[var(--dim)]">Cargando reto…</p>
          )}
          <input value={answer} onChange={(e) => setAnswer(e.target.value)} inputMode="numeric" placeholder="Respuesta" className="mt-2 w-40 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)]" />
          <button type="button" onClick={() => qc.invalidateQueries({ queryKey: ["banChallenge"] })} className="ml-2 text-sm font-bold text-[var(--accent)] hover:underline">{t("appeal.captchaNew")}</button>
        </div>
        {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
        {notice && <p className="rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-semibold text-[#14704f]" role="status">{notice}</p>}
        <button type="submit" disabled={submit.isPending || !challenge.data} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">
          {submit.isPending ? "Enviando…" : t("appeal.submit")}
        </button>
        <button type="button" onClick={() => shell.go({ name: "help" })} className="text-sm font-bold text-[var(--accent)] hover:underline">Volver a Ayuda</button>
      </form>
    </div>
  );
}

/**
 * "¿Se te olvidó la contraseña?" — secure account recovery in three
 * gated steps, all on this screen:
 *  1. The person asks for a code with their account email. The server
 *     answers identically whether or not the account exists (no
 *     enumeration); when it exists, the server generates a 6-digit
 *     code — stored only as a SHA-256 hash, valid 30 minutes, single
 *     use, dead after 5 failed attempts — and emails it to the
 *     account's registered address via Resend.
 *  2. The person enters the code and the server verifies it WITHOUT
 *     consuming it. Only a correct code unlocks step 3: the password
 *     form does not exist on this screen before that.
 *  3. The new password must pass the exact registration policy
 *     (composition checklist + server check) and differ from the
 *     previous one; saving consumes the code and clears the
 *     password-wrapped chat key backup, closing the previous session's
 *     keys. If email is not configured in KYVA ADMIN, this screen says
 *     so honestly and the request waits in the KYVA ADMIN queue as the
 *     manual backup — no fake "email sent" claim.
 */
export function ForgotPassword({ shell }: { shell: Shell }) {
  const status = useQuery({ queryKey: ["passwordRecoveryStatus"], queryFn: () => api.passwordRecoveryStatus({}) });
  const emailConfigured = status.data?.emailConfigured ?? null;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [email, setEmail] = useState("");
  const [reqError, setReqError] = useState("");
  const [code, setCode] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [resetError, setResetError] = useState("");
  const [done, setDone] = useState(false);
  useTopOnSwap(shell.top, [step]);
  useTopOnSwap(shell.top, [done]);
  const request = useMutation({
    mutationFn: async (addr: string) => await api.requestPasswordReset({ email: addr }),
    onSuccess: () => { setStep(2); setVerifyError(""); },
    onError: (e) => setReqError(e instanceof Error ? e.message : t("forgot.fillEmail")),
  });
  const verify = useMutation({
    mutationFn: async () => await api.verifyResetCode({ email: email.trim(), code: code.trim() }),
    onSuccess: () => { setStep(3); setResetError(""); },
    onError: (e) => setVerifyError(e instanceof Error ? e.message : t("forgot.fillCode")),
  });
  const reset = useMutation({
    mutationFn: async () => await api.resetPassword({ email: email.trim(), code: code.trim(), newPassword: newPw }),
    onSuccess: () => setDone(true),
    onError: (e) => setResetError(e instanceof Error ? e.message : t("forgot.fillCode")),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  return (
    <AuthShell title={t("forgot.title")} subtitle={t("forgot.sub")}>
      {done ? (
        <div className="mt-6">
          <p className="rounded-xl bg-[var(--green-soft)] px-4 py-3.5 text-sm font-bold text-[var(--green)]" role="status">
            {t("forgot.doneTitle")}
          </p>
          <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">{t("forgot.doneBody")}</p>
          <button type="button" onClick={() => shell.go({ name: "login" })} className="mt-5 w-full rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90">
            {t("forgot.goLogin")}
          </button>
        </div>
      ) : (
        <div className="mt-6 grid gap-6">
          <section aria-labelledby="forgot-s1">
            <h2 id="forgot-s1" className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
              <ShieldCheck size={16} className="text-[var(--accent)]" aria-hidden="true" /> {t("forgot.step1Title")}
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{t("forgot.step1Body")}</p>
            {emailConfigured === false && (
              <p className="mt-3 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--amber)]" role="status">
                {t("forgot.emailNotConfigured")}
              </p>
            )}
            <form
              className="mt-3 grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                setReqError("");
                if (!email.trim()) { setReqError(t("forgot.fillEmail")); return; }
                request.mutate(email.trim());
              }}
            >
              <div>
                <label htmlFor="forgot-email" className="text-sm font-bold text-[var(--text)]">{t("auth.email")}</label>
                <input id="forgot-email" {...FIELDS.requestPasswordReset.email} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
              </div>
              {reqError && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{reqError}</p>}
              <button type="submit" disabled={request.isPending} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-60">
                {request.isPending ? t("forgot.requesting") : step === 1 ? t("forgot.requestBtn") : t("forgot.resendBtn")}
              </button>
              {step >= 2 && (
                <div role="status">
                  <p className="rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-bold text-[var(--green)]">{t("forgot.requestedTitle")}</p>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{emailConfigured ? t("forgot.requestedBody") : t("forgot.requestedBodyManual")}</p>
                </div>
              )}
            </form>
          </section>

          {step >= 2 && (
            <section aria-labelledby="forgot-s2">
              <h2 id="forgot-s2" className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                <FileCheck2 size={16} className="text-[var(--accent)]" aria-hidden="true" /> {t("forgot.step2Title")}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{t("forgot.step2Body")}</p>
              {step === 3 ? (
                <p className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-bold text-[var(--green)]" role="status">
                  <Check size={16} aria-hidden="true" /> {t("forgot.verifiedTitle")}
                </p>
              ) : (
                <form
                  className="mt-3 grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setVerifyError("");
                    if (!/^\d{6}$/.test(code.trim())) { setVerifyError(t("forgot.fillCode")); return; }
                    verify.mutate();
                  }}
                >
                  <div>
                    <label htmlFor="forgot-code" className="text-sm font-bold text-[var(--text)]">{t("forgot.codeLabel")}</label>
                    <input id="forgot-code" {...FIELDS.verifyResetCode.code} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} className={`${inputCls} tracking-[0.3em]`} />
                  </div>
                  {verifyError && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{verifyError}</p>}
                  <button type="submit" disabled={verify.isPending} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-60">
                    {verify.isPending ? t("forgot.verifying") : t("forgot.verifyBtn")}
                  </button>
                </form>
              )}
            </section>
          )}

          {step === 3 && (
            <section aria-labelledby="forgot-s3">
              <h2 id="forgot-s3" className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
                <Lock size={16} className="text-[var(--accent)]" aria-hidden="true" /> {t("forgot.step3Title")}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{t("forgot.step3Body")}</p>
              <form
                className="mt-3 grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  setResetError("");
                  if (!passwordMeetsPolicy(newPw, 8)) { setResetError(t("pw.notMet")); return; }
                  if (newPw !== confirmPw) { setResetError(t("account.pwMismatch")); return; }
                  reset.mutate();
                }}
              >
                <div>
                  <label htmlFor="forgot-newpw" className="text-sm font-bold text-[var(--text)]">{t("account.newPw")}</label>
                  <PasswordField id="forgot-newpw" fieldProps={FIELDS.resetPassword.newPassword} autoComplete="new-password" value={newPw} onChange={setNewPw} className={inputCls} />
                </div>
                <PasswordChecklist password={newPw} minLength={8} />
                <div>
                  <label htmlFor="forgot-confirmpw" className="text-sm font-bold text-[var(--text)]">{t("account.confirmPw")}</label>
                  <PasswordField id="forgot-confirmpw" autoComplete="new-password" value={confirmPw} onChange={setConfirmPw} className={inputCls} />
                </div>
                {resetError && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{resetError}</p>}
                <button type="submit" disabled={reset.isPending} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-60">
                  {reset.isPending ? t("forgot.resetting") : t("forgot.resetBtn")}
                </button>
              </form>
            </section>
          )}

          <p className="text-center">
            <button type="button" onClick={() => shell.go({ name: "login" })} className="text-sm font-bold text-[var(--accent)] transition hover:underline">
              {t("forgot.backLogin")}
            </button>
          </p>
        </div>
      )}
    </AuthShell>
  );
}

/**
 * The administrator's own door, served on the /admin route and nowhere
 * else in the public site. Two states, both owner-only: while the
 * account has no password, an activation form (private one-time code +
 * the owner's new strong password); afterwards, a sign-in with the
 * unique username dilan.admin. No demo access, no public claim form.
 */
export function AdminLogin({ shell }: { shell: Shell }) {
  const status = useQuery({ queryKey: ["adminAuthStatus"], queryFn: () => api.adminAuthStatus({}) });
  const [username, setUsername] = useState("dilan.admin");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [error, setError] = useState("");
  const signIn = useMutation({
    mutationFn: async () => await api.adminLogin({ username, password }),
    onSuccess: (r) => { shell.setUser(r.user, r.sessionToken); shell.go({ name: "admin" }); },
    onError: (e) => setError(e instanceof Error ? e.message : t("adminlogin.error")),
  });
  const activate = useMutation({
    mutationFn: async () => await api.adminActivate({ code, newPassword: newPw }),
    onSuccess: (r) => { shell.setUser(r.user, r.sessionToken); shell.go({ name: "admin" }); },
    onError: (e) => setError(e instanceof Error ? e.message : t("adminlogin.error")),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  const labelCls = "text-sm font-bold text-[var(--text)]";
  return (
    <AuthShell title={t("adminlogin.title")} subtitle={t("adminlogin.sub")}>
      {status.isPending ? (
        <p className="mt-6 text-sm text-[var(--dim)]">{t("adminlogin.loading")}</p>
      ) : status.data?.activationRequired ? (
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newPw.length < 12) { setError(t("adminlogin.pwShort")); return; }
            if (!passwordMeetsPolicy(newPw, 12)) { setError(t("pw.notMet")); return; }
            if (newPw !== newPw2) { setError(t("adminlogin.pwMismatch")); return; }
            setError("");
            activate.mutate();
          }}
        >
          <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--amber)]" role="status">
            {t("adminlogin.activationNote")}
          </p>
          <div>
            <label htmlFor="admin-code" className={labelCls}>{t("adminlogin.code")}</label>
            <input id="admin-code" {...FIELDS.adminActivate.code} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={inputCls} placeholder="KYVA-______-______-______-______" />
          </div>
          <div>
            <label htmlFor="admin-newpw" className={labelCls}>{t("adminlogin.newPw")}</label>
            <PasswordField id="admin-newpw" fieldProps={FIELDS.adminActivate.newPassword} autoComplete="new-password" value={newPw} onChange={setNewPw} className={inputCls} />
          </div>
          <PasswordChecklist password={newPw} minLength={12} />
          <div>
            <label htmlFor="admin-newpw2" className={labelCls}>{t("adminlogin.newPw2")}</label>
            <PasswordField id="admin-newpw2" autoComplete="new-password" value={newPw2} onChange={setNewPw2} className={inputCls} />
          </div>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <button type="submit" disabled={activate.isPending} className="rounded-xl bg-[var(--navy)] py-3 text-sm font-bold text-white transition hover:opacity-90">
            {activate.isPending ? t("adminlogin.activating") : t("adminlogin.activate")}
          </button>
        </form>
      ) : (
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => { e.preventDefault(); setError(""); signIn.mutate(); }}
        >
          <div>
            <label htmlFor="admin-username" className={labelCls}>{t("auth.emailOrUsername")}</label>
            <input id="admin-username" {...FIELDS.adminLogin.username} type="text" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="admin-password" className={labelCls}>{t("auth.password")}</label>
            <PasswordField id="admin-password" fieldProps={FIELDS.adminLogin.password} autoComplete="current-password" value={password} onChange={setPassword} className={inputCls} />
          </div>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <button type="submit" disabled={signIn.isPending} className="rounded-xl bg-[var(--navy)] py-3 text-sm font-bold text-white transition hover:opacity-90">
            {signIn.isPending ? t("auth.loggingIn") : t("adminlogin.enter")}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export function SuperAdminLogin({ shell }: { shell: Shell }) {
  const status = useQuery({ queryKey: ["superAdminAuthStatus"], queryFn: () => api.superAdminAuthStatus({}) });
  const [username, setUsername] = useState("dilan.ceo");
  const [password, setPassword] = useState("");
  // The activation door is shared by both super admin accounts and
  // shows while EITHER still awaits activation — so an already
  // activated account (dia.admin, signed out) would otherwise never
  // reach the sign-in form while the CEO's account is still pending.
  // The activation form stays the default landing; this only opens
  // the sign-in form on demand for accounts that already have a
  // password.
  const [showSignIn, setShowSignIn] = useState(false);
  const [code, setCode] = useState("");
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  const [error, setError] = useState("");
  const signIn = useMutation({
    mutationFn: async () => await api.superAdminLogin({ username, password }),
    onSuccess: (r) => { shell.setUser(r.user, r.sessionToken); shell.go({ name: "superadmin" }); },
    onError: (e) => setError(e instanceof Error ? e.message : t("superlogin.error")),
  });
  const activate = useMutation({
    mutationFn: async () => await api.superAdminActivate({ code, newPassword: newPw }),
    onSuccess: (r) => { shell.setUser(r.user, r.sessionToken); shell.go({ name: "superadmin" }); },
    onError: (e) => setError(e instanceof Error ? e.message : t("superlogin.error")),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  const labelCls = "text-sm font-bold text-[var(--text)]";
  return (
    <AuthShell title={t("superlogin.title")} subtitle={t("superlogin.sub")}>
      {status.isPending ? (
        <p className="mt-6 text-sm text-[var(--dim)]">{t("superlogin.loading")}</p>
      ) : status.data?.activationRequired && !showSignIn ? (
        <>
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newPw.length < 12) { setError(t("superlogin.pwShort")); return; }
            if (!passwordMeetsPolicy(newPw, 12)) { setError(t("pw.notMet")); return; }
            if (newPw !== newPw2) { setError(t("superlogin.pwMismatch")); return; }
            setError("");
            activate.mutate();
          }}
        >
          <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-semibold leading-relaxed text-[var(--amber)]" role="status">
            {t("superlogin.activationNote")}
          </p>
          <div>
            <label htmlFor="super-code" className={labelCls}>{t("superlogin.code")}</label>
            <input id="super-code" {...FIELDS.superAdminActivate.code} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={inputCls} placeholder="KYVA-___-______-______-______" />
          </div>
          <div>
            <label htmlFor="super-newpw" className={labelCls}>{t("superlogin.newPw")}</label>
            <PasswordField id="super-newpw" fieldProps={FIELDS.superAdminActivate.newPassword} autoComplete="new-password" value={newPw} onChange={setNewPw} className={inputCls} />
          </div>
          <PasswordChecklist password={newPw} minLength={12} />
          <div>
            <label htmlFor="super-newpw2" className={labelCls}>{t("superlogin.newPw2")}</label>
            <PasswordField id="super-newpw2" autoComplete="new-password" value={newPw2} onChange={setNewPw2} className={inputCls} />
          </div>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <button type="submit" disabled={activate.isPending} className="rounded-xl bg-[var(--navy)] py-3 text-sm font-bold text-white transition hover:opacity-90">
            {activate.isPending ? t("superlogin.activating") : t("superlogin.activate")}
          </button>
        </form>
        <button type="button" onClick={() => { setError(""); setShowSignIn(true); }} className="mt-4 w-full text-center text-sm font-bold text-[var(--accent)] hover:underline">
          {t("superlogin.haveAccount")}
        </button>
        </>
      ) : (
        <>
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => { e.preventDefault(); setError(""); signIn.mutate(); }}
        >
          <div>
            <label htmlFor="super-username" className={labelCls}>{t("auth.emailOrUsername")}</label>
            <input id="super-username" {...FIELDS.superAdminLogin.username} type="text" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="super-password" className={labelCls}>{t("auth.password")}</label>
            <PasswordField id="super-password" fieldProps={FIELDS.superAdminLogin.password} autoComplete="current-password" value={password} onChange={setPassword} className={inputCls} />
          </div>
          {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
          <button type="submit" disabled={signIn.isPending} className="rounded-xl bg-[var(--navy)] py-3 text-sm font-bold text-white transition hover:opacity-90">
            {signIn.isPending ? t("auth.loggingIn") : t("superlogin.enter")}
          </button>
        </form>
        {status.data?.activationRequired && (
          <button type="button" onClick={() => { setError(""); setShowSignIn(false); }} className="mt-4 w-full text-center text-sm font-bold text-[var(--accent)] hover:underline">
            {t("superlogin.needActivation")}
          </button>
        )}
        </>
      )}
    </AuthShell>
  );
}

/** Custom KYVA role icons: 24×24 stroke SVGs in currentColor (KYVA blue
 * via the tile), one per role — client (person searching), professional
 * (briefcase), company (building). */
function RoleIcon({ kind }: { kind: "search" | "briefcase" | "building" }) {
  if (kind === "search") {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m15.3 15.3 4.2 4.2" />
        <circle cx="10.5" cy="8.6" r="1.7" />
        <path d="M7.4 14.2c.8-1.6 1.9-2.4 3.1-2.4s2.3.8 3.1 2.4" />
      </svg>
    );
  }
  if (kind === "briefcase") {
    return (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="7.5" width="18" height="12.5" rx="2.5" />
        <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5" />
        <path d="M3 12.5h18" />
      </svg>
    );
  }
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V21" />
      <path d="M14 9.5h3.5A1.5 1.5 0 0 1 19 11V21" />
      <path d="M2.5 21h19" />
      <path d="M7 8h1.5M10.5 8H12M7 11.5h1.5M10.5 11.5H12M7 15h1.5M10.5 15H12" />
      <path d="M16.5 13.5h1M16.5 17h1" />
    </svg>
  );
}

export function Register({ shell }: { shell: Shell }) {
  const [form, setForm] = useState({ name: "", email: "", password: "", phone: "", location: "" });
  const [referralCode, setReferralCode] = useState("");
  const [accountType, setAccountType] = useState<"client" | "professional" | "company">("client");
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  // Anti-bot honeypot: invisible to people, filled by form-scraping bots.
  const [hp, setHp] = useState("");
  // Anti-bot timing: how long the form was on screen before submitting.
  const mountedAt = useRef(Date.now());
  const register = useMutation({
    mutationFn: async () =>
      await api.register({ name: form.name, email: form.email, password: form.password, accountType, phone: form.phone, location: form.location, website: hp, formElapsedMs: Date.now() - mountedAt.current, referralCode: referralCode.trim() }),
    onSuccess: (r) => {
      // Brand-new account: wrap this device's chat key pair with the
      // password just chosen, so the history follows the account to
      // any future device signed in with this password.
      void syncChatKeyBackup(r.user.id, form.password);
      shell.setUser(r.user, r.sessionToken);
      shell.go(accountType === "client" ? { name: "dashboard" } : { name: "profileEdit" });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo crear la cuenta."),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  return (
    <AuthShell title={t("auth.registerTitle")} subtitle={t("auth.registerSub")}>
      {/* Role selector — vertical stack at every width: the auth shell is
        max-w-md, so a three-across row crushes titles at 390 px ("Profesion
        al"). One full-width row per role: 24 px KYVA-blue icon in a 44 px
        liquid-glass tile on the left, title + description on the right,
        56 px touch target, staggered entrance, icon pops on select and
        the selected card lifts with a blue border + soft background. */}
      <div className="mt-6 grid gap-2.5" role="group" aria-label="Tipo de cuenta">
        {([
          ["client", t("auth.roleClient"), t("auth.roleClientDesc"), "search"],
          ["professional", t("auth.roleProfessional"), t("auth.roleProfessionalDesc"), "briefcase"],
          ["company", t("auth.roleCompany"), t("auth.roleCompanyDesc"), "building"],
        ] as const).map(([key, label, desc, icon], i) => {
          const selected = accountType === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setAccountType(key)}
              aria-pressed={selected}
              style={{ animationDelay: `${i * 90}ms` }}
              className={`kyva-role-in flex min-h-[56px] w-full items-center gap-3 rounded-2xl border-2 px-3.5 py-3 text-left transition-all duration-300 ease-out active:scale-[0.98] ${selected ? "-translate-y-0.5 border-[var(--accent)] bg-[var(--accent-soft)] shadow-[0_10px_24px_rgba(36,107,253,0.18)]" : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]/50"}`}
            >
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border transition-all duration-300 ${selected ? "border-[var(--accent)] bg-[var(--accent)] text-white shadow-[0_6px_16px_rgba(36,107,253,0.35)]" : "border-[var(--border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]"}`}>
                <span key={selected ? "sel" : "unsel"} className={selected ? "kyva-role-pop block" : "block"}>
                  <RoleIcon kind={icon} />
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block whitespace-nowrap text-[15px] font-extrabold leading-tight text-[var(--text)]">{label}</span>
                <span className="block truncate text-xs font-medium leading-snug text-[var(--dim)]">{desc}</span>
              </span>
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full transition-all duration-300 ${selected ? "scale-100 bg-[var(--accent)] text-white" : "scale-50 bg-transparent text-transparent"}`} aria-hidden="true">
                <Check size={14} strokeWidth={3} />
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 rounded-xl bg-[var(--surface-2)] px-3.5 py-3 text-xs font-medium leading-relaxed text-[var(--dim)]">
        Elige cómo empiezas; podrás usar el otro rol cuando quieras. Solo recuerda la regla, sin sorpresas:
        cada rol tiene su propia membresía de $75 MXN al mes (precio final con IVA incluido). Si pagas la de un rol y luego quieres cambiar,
        podrás pagar también la del otro rol y conservar todo, o cambiar gratis borrando de forma permanente
        los datos del rol anterior (no podrán recuperarse). El cambio nunca es automático ni silencioso:
        siempre verás las dos opciones antes de confirmar.
      </p>
      <form
        className="mt-5 grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!accepted) { setError("Para continuar acepta los términos y el aviso de privacidad."); return; }
          if (form.name.trim().length < 2 || !form.email.includes("@")) {
            setError("Revisa tus datos: nombre y un correo válido.");
            return;
          }
          if (!passwordMeetsPolicy(form.password, 8)) {
            setError(t("pw.notMet"));
            return;
          }
          register.mutate();
        }}
      >
        {/* Honeypot anti-bot: hidden from people and assistive tech. */}
        <div className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden" aria-hidden="true">
          <label htmlFor="reg-website">Sitio web</label>
          <input id="reg-website" {...FIELDS.register.website} type="text" tabIndex={-1} autoComplete="off" value={hp} onChange={(e) => setHp(e.target.value)} />
        </div>
        <div>
          <label htmlFor="reg-name" className="text-sm font-bold text-[var(--text)]">{accountType === "company" ? "Nombre de la empresa o responsable" : "Nombre completo"}</label>
          <input id="reg-name" {...FIELDS.register.name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} autoComplete="name" />
        </div>
        <div>
          <label htmlFor="reg-email" className="text-sm font-bold text-[var(--text)]">Correo electrónico</label>
          <input id="reg-email" {...FIELDS.register.email} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputCls} autoComplete="email" />
        </div>
        <div>
          <label htmlFor="reg-referral" className="text-sm font-bold text-[var(--text)]">Código de invitación (opcional)</label>
          <input id="reg-referral" {...FIELDS.register.referralCode} value={referralCode} onChange={(e) => setReferralCode(e.target.value)} className={inputCls} placeholder="KYVA-XXXXXX" autoComplete="off" />
          <p className="mt-1 text-xs text-[var(--faint)]">Si alguien te invitó, escribe su código: en tu primera contratación ambos reciben $100 MXN reales en su KYVA WALLET y tú un descuento de $100 MXN.</p>
        </div>
        <div>
          <label htmlFor="reg-pass" className="text-sm font-bold text-[var(--text)]">Contraseña</label>
          <PasswordField id="reg-pass" fieldProps={FIELDS.register.password} value={form.password} onChange={(v) => setForm({ ...form, password: v })} className={inputCls} autoComplete="new-password" />
        </div>
        <PasswordChecklist password={form.password} minLength={8} />
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="reg-phone" className="text-sm font-bold text-[var(--text)]">Teléfono (opcional)</label>
            <input id="reg-phone" {...FIELDS.register.phone} type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputCls} autoComplete="tel" />
          </div>
          <div>
            <label htmlFor="reg-loc" className="text-sm font-bold text-[var(--text)]">Ubicación (opcional)</label>
            <input id="reg-loc" {...FIELDS.register.location} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={inputCls} placeholder="Ciudad, Estado" />
          </div>
        </div>
        <label className="flex cursor-pointer items-start gap-2.5 text-sm text-[var(--dim)]">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#2878b9]" />
          Acepto los términos de uso y el aviso de privacidad de KYVA AGENCY.
        </label>
        {error && <p className="rounded-lg bg-[var(--red-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
        <button type="submit" disabled={register.isPending} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white transition hover:bg-[#1f639a]">
          {register.isPending ? "Creando cuenta…" : "Crear cuenta gratis"}
        </button>
      </form>
      <GoogleSignInButton />
      <p className="mt-4 text-center text-sm text-[var(--dim)]">
        ¿Ya tienes cuenta?{" "}
        <button type="button" onClick={() => shell.go({ name: "login" })} className="font-bold text-[var(--accent)]">Inicia sesión</button>
      </p>
    </AuthShell>
  );
}

// ---------------- KYVA SUPPORT — sponsorships, collaborations, donations ----------------
// One transparent public door for backing KYVA. Tiers state exactly what
// each level includes and what sponsorship never buys; collaborations
// are mutual-help proposals; donations are voluntary, one-time, and
// their totals are published here from real records. KYVA ADMIN reviews
// every sponsorship/collaboration before anything goes public.

const TIER_BENEFITS = {
  aliado: ["support.tier.aliado.b1", "support.tier.aliado.b2", "support.tier.aliado.b3"],
  impulsor: ["support.tier.impulsor.b1", "support.tier.impulsor.b2", "support.tier.impulsor.b3", "support.tier.impulsor.b4"],
  principal: ["support.tier.principal.b1", "support.tier.principal.b2", "support.tier.principal.b3", "support.tier.principal.b4"],
} as const;
const TIER_FALLBACK: Record<string, number> = { aliado: 1500, impulsor: 4000, principal: 9000 };
type SupportKind = "sponsorship" | "collaboration" | "donation";
type TierId = keyof typeof TIER_BENEFITS;

function tierLabel(tier: string): string {
  return tier === "impulsor"
    ? t("support.tier.impulsor")
    : tier === "principal"
      ? t("support.tier.principal")
      : t("support.tier.aliado");
}

export function SupportPage({ shell: _shell }: { shell: Shell }) {
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ["supportInfo"], queryFn: () => api.supportInfo({}) });
  const formRef = useRef<HTMLDivElement | null>(null);
  const [kind, setKind] = useState<SupportKind>("sponsorship");
  const [tier, setTier] = useState<TierId>("aliado");
  const [amount, setAmount] = useState("100");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState("");
  const [message, setMessage] = useState("");
  const [donorPublic, setDonorPublic] = useState(true);
  const [website, setWebsite] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ reference: string } | null>(null);
  useTopOnSwap(_shell.top, [done]);

  // IVA (migración 0046): the tier price is the BASE; the sponsor pays
  // base + 16% IVA. Fallback computes the same split when the server
  // data has not loaded yet.
  const tierFor = (id: string) => {
    const t = info.data?.tiers.find((x) => x.id === id);
    const base = t?.priceMxn ?? TIER_FALLBACK[id] ?? 0;
    return {
      base,
      iva: t?.ivaMxn ?? Math.round(base * 0.16 * 100) / 100,
      total: t?.totalMxn ?? Math.round(base * 1.16 * 100) / 100,
    };
  };
  const priceFor = (id: string) => tierFor(id).total;
  const scrollToForm = () => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  const pickTier = (id: TierId) => { setKind("sponsorship"); setTier(id); setDone(null); scrollToForm(); };
  const pickDonation = (amt: number) => { setKind("donation"); setAmount(String(amt)); setDone(null); scrollToForm(); };

  const submit = useMutation({
    mutationFn: async () =>
      await api.submitSupport({
        kind,
        name: name.trim(),
        email: email.trim(),
        organization: org.trim(),
        tier: kind === "sponsorship" ? tier : "none",
        amountMxn: kind === "donation" ? Math.max(0, parseInt(amount, 10) || 0) : 0,
        message: message.trim(),
        donorPublic,
        website,
      }),
    onSuccess: (r) => {
      setDone({ reference: r.reference });
      setError("");
      qc.invalidateQueries({ queryKey: ["supportInfo"] });
    },
    onError: (e) => {
      setDone(null);
      setError(e instanceof Error ? e.message : t("support.error"));
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (name.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(t("support.error"));
      return;
    }
    if (kind === "donation" && (parseInt(amount, 10) || 0) < 10) {
      setError(t("support.error"));
      return;
    }
    submit.mutate();
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  const labelCls = "block text-[13px] font-bold text-[var(--text)]";
  const totals = info.data?.totals;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <div className="mx-auto max-w-3xl text-center">
        <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[11px] font-extrabold uppercase tracking-[0.24em] text-[var(--accent)]">
          <HandHeart size={14} aria-hidden="true" /> {t("support.kicker")}
        </p>
        <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-[40px] sm:leading-[1.1]">
          {cmsText("support.title", t("support.title"))}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--dim)]">{cmsText("support.subtitle", t("support.subtitle"))}</p>
      </div>

      {/* TRANSPARENCY TOTALS — real records, updated live */}
      <dl className="mx-auto mt-9 grid max-w-4xl grid-cols-2 gap-3 sm:grid-cols-4" aria-label={t("support.donatedTotal")}>
        {[
          { v: totals ? money(totals.donationsTotalMxn) : "—", l: t("support.donatedTotal") },
          { v: totals ? String(totals.donationsCount) : "—", l: t("support.donationsWord") },
          { v: totals ? String(totals.activeSponsors) : "—", l: t("support.sponsorsWord") },
          { v: totals ? String(totals.activeCollaborators) : "—", l: t("support.collaboratorsWord") },
        ].map((s, i) => (
          <div key={i} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-4 text-center">
            <dd className="text-xl font-extrabold text-[var(--text)]">{s.v}</dd>
            <dt className="mt-1 text-[11px] font-semibold leading-tight text-[var(--dim)]">{s.l}</dt>
          </div>
        ))}
      </dl>

      {/* SPONSORSHIP TIERS */}
      <section className="mt-14" aria-labelledby="tiers-h">
        <Reveal>
          <h2 id="tiers-h" className="text-[24px] font-extrabold tracking-tight text-[var(--text)] sm:text-[28px]">{t("support.tiersTitle")}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">{t("support.tiersBody")}</p>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {(Object.keys(TIER_BENEFITS) as TierId[]).map((id) => (
              <article
                key={id}
                className={`flex flex-col rounded-[26px] border bg-[var(--surface)] p-6 ${id === "impulsor" ? "border-[var(--accent)] shadow-[0_20px_44px_rgba(36,107,253,0.16)]" : "border-[var(--border)]"}`}
              >
                <h3 className="text-lg font-extrabold text-[var(--text)]">{t(`support.tier.${id}`)}</h3>
                <p className="mt-2">
                  <span className="text-[30px] font-extrabold leading-none text-[var(--text)]">{money(priceFor(id))}</span>
                  <span className="ml-1 text-sm font-bold text-[var(--dim)]">MXN{t("support.perMonth")}</span>
                </p>
                <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{t("iva.base")} {money(tierFor(id).base)} + {t("iva.iva")} {money2(tierFor(id).iva)} · {t("iva.included")}</p>
                <ul className="mt-4 flex-1 space-y-2.5">
                  {(TIER_BENEFITS[id] ?? []).map((k) => (
                    <li key={k} className="flex gap-2 text-sm leading-snug text-[var(--dim)]">
                      <Check size={16} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
                      <span>{t(k)}</span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => pickTier(id)}
                  className={`mt-6 rounded-full py-3 text-sm font-extrabold transition active:scale-95 ${id === "impulsor" ? "bg-[var(--accent)] text-white shadow-[0_10px_24px_rgba(36,107,253,0.4)] hover:opacity-90" : "border border-[var(--border)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"}`}
                >
                  {t("support.chooseTier")}
                </button>
              </article>
            ))}
          </div>
          <div className="mt-5 flex gap-3 rounded-[22px] bg-[var(--amber-soft)] p-5">
            <ShieldCheck size={22} className="shrink-0 text-[var(--amber)]" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-extrabold text-[var(--text)]">{t("support.noRankTitle")}</h3>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("support.noRankBody")}</p>
            </div>
          </div>
        </Reveal>
      </section>

      {/* COLLABORATE */}
      <section className="mt-14" aria-labelledby="collab-h">
        <Reveal>
          <h2 id="collab-h" className="flex items-center gap-2.5 text-[24px] font-extrabold tracking-tight text-[var(--text)] sm:text-[28px]">
            <Handshake size={24} className="text-[var(--accent)]" aria-hidden="true" /> {t("support.collabTitle")}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">{t("support.collabBody")}</p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {[
              { Icon: Megaphone, text: t("support.collab1") },
              { Icon: Landmark, text: t("support.collab2") },
              { Icon: Zap, text: t("support.collab3") },
              { Icon: Heart, text: t("support.collab4") },
            ].map(({ Icon, text }, i) => (
              <div key={i} className="flex gap-3 rounded-[22px] border border-[var(--border)] bg-[var(--surface)] p-5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Icon size={18} aria-hidden="true" />
                </span>
                <p className="text-sm leading-relaxed text-[var(--dim)]">{text}</p>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => { setKind("collaboration"); setDone(null); scrollToForm(); }}
            className="mt-5 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
          >
            {t("support.collabCta")} <ArrowRight size={15} aria-hidden="true" />
          </button>
        </Reveal>
      </section>

      {/* DONATE + WALLS */}
      <section className="mt-14 grid gap-4 lg:grid-cols-2" aria-labelledby="donate-h">
        <Reveal>
          <div className="relative h-full overflow-hidden rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-7">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -left-20 -top-20 h-64 w-64 rounded-full"
              style={{ background: "radial-gradient(circle, rgba(36,107,253,0.15) 0%, transparent 68%)" }}
            />
            <div className="relative">
              <h2 id="donate-h" className="flex items-center gap-2.5 text-[22px] font-extrabold tracking-tight text-[var(--text)]">
                <HandHeart size={23} className="text-[var(--accent)]" aria-hidden="true" /> {t("support.donateTitle")}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{t("support.donateBody")}</p>
              <div className="mt-5 flex flex-wrap gap-2">
                {[50, 100, 250, 500].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => pickDonation(amt)}
                    className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-white shadow-[0_8px_20px_rgba(36,107,253,0.35)] transition hover:opacity-90 active:scale-95"
                  >
                    {/* money() already includes "MXN" — no suffix. */}
                    {money(amt)}
                  </button>
                ))}
              </div>
              {info.data && info.data.donors.length > 0 && (
                <div className="mt-6">
                  <h3 className="text-xs font-extrabold uppercase tracking-[0.18em] text-[var(--dim)]">{t("support.donorsTitle")}</h3>
                  <ul className="mt-3 space-y-2">
                    {info.data.donors.slice(0, 5).map((d, i) => (
                      <li key={i} className="flex items-center justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-center gap-2 font-semibold text-[var(--text)]">
                          <Heart size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                          <span className="truncate">{d.name}</span>
                        </span>
                        <span className="shrink-0 font-extrabold text-[var(--text)]">{money(d.amountMxn)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </Reveal>
        <Reveal>
          <div className="h-full rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-7">
            <h2 className="flex items-center gap-2.5 text-[22px] font-extrabold tracking-tight text-[var(--text)]">
              <BadgeCheck size={23} className="text-[var(--green)]" aria-hidden="true" /> {t("support.wallTitle")}
            </h2>
            {info.data && info.data.sponsors.length > 0 ? (
              <ul className="mt-5 space-y-3">
                {info.data.sponsors.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3.5">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-extrabold text-[var(--text)]">{s.organization || s.name}</span>
                      {s.organization && <span className="block truncate text-xs font-medium text-[var(--dim)]">{s.name}</span>}
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--accent)]">
                      {tierLabel(s.tier)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm leading-relaxed text-[var(--dim)]">{t("support.wallEmpty")}</p>
            )}
          </div>
        </Reveal>
      </section>

      {/* THE FORM — one door for the three kinds of support */}
      <section className="mt-14" aria-labelledby="support-form-h">
        <Reveal>
          <div ref={formRef} className="scroll-mt-24 rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
            <h2 id="support-form-h" className="text-[22px] font-extrabold tracking-tight text-[var(--text)]">{t("support.formTitle")}</h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">{t("support.formBody")}</p>

            {done ? (
              <div className="mt-6 rounded-2xl bg-[var(--green-soft)] p-5 text-sm font-semibold leading-relaxed text-[var(--text)]" role="status">
                {kind === "donation"
                  ? `${t("support.okDonate")} ${done.reference}.`
                  : kind === "sponsorship"
                    ? t("support.okSponsor")
                    : t("support.okCollab")}
              </div>
            ) : (
              <form onSubmit={onSubmit} className="mt-6">
                <fieldset>
                  <legend className={labelCls}>{t("support.kind")}</legend>
                  <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("support.kind")}>
                    {([
                      { id: "sponsorship", label: t("support.kindSponsorship") },
                      { id: "collaboration", label: t("support.kindCollaboration") },
                      { id: "donation", label: t("support.kindDonation") },
                    ] as { id: SupportKind; label: string }[]).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={kind === o.id}
                        onClick={() => setKind(o.id)}
                        className={`rounded-full py-2.5 text-[13px] font-extrabold transition active:scale-95 ${kind === o.id ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)] text-[var(--dim)] hover:border-[var(--accent)] hover:text-[var(--accent)]"}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                {kind === "sponsorship" && (
                  <fieldset className="mt-5">
                    <legend className={labelCls}>{t("support.fTier")}</legend>
                    <div className="mt-2 grid gap-2 sm:grid-cols-3">
                      {(Object.keys(TIER_BENEFITS) as TierId[]).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setTier(id)}
                          aria-pressed={tier === id}
                          className={`rounded-2xl border px-4 py-3 text-left transition active:scale-[0.98] ${tier === id ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--border)] hover:border-[var(--accent)]"}`}
                        >
                          <span className="block text-sm font-extrabold text-[var(--text)]">{t(`support.tier.${id}`)}</span>
                          {/* money() already includes "MXN" — no suffix. */}
                          <span className="mt-0.5 block text-xs font-bold text-[var(--dim)]">{money(priceFor(id))}{t("support.perMonth")}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}

                {kind === "donation" && (
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="sup-amount" className={labelCls}>{t("support.fAmount")}</label>
                      <input
                        id="sup-amount"
                        {...FIELDS.submitSupport.amountMxn}
                        type="number"
                        inputMode="numeric"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <label className="flex items-end gap-2.5 pb-2.5 text-sm font-semibold text-[var(--text)]">
                      <input
                        type="checkbox"
                        checked={donorPublic}
                        onChange={(e) => setDonorPublic(e.target.checked)}
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      {t("support.fPublic")}
                    </label>
                  </div>
                )}

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="sup-name" className={labelCls}>{t("support.fName")}</label>
                    <input id="sup-name" {...FIELDS.submitSupport.name} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="name" />
                  </div>
                  <div>
                    <label htmlFor="sup-email" className={labelCls}>{t("support.fEmail")}</label>
                    <input id="sup-email" {...FIELDS.submitSupport.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoComplete="email" />
                  </div>
                </div>
                <div className="mt-4">
                  <label htmlFor="sup-org" className={labelCls}>{t("support.fOrg")}</label>
                  <input id="sup-org" {...FIELDS.submitSupport.organization} value={org} onChange={(e) => setOrg(e.target.value)} className={inputCls} autoComplete="organization" />
                </div>
                <div className="mt-4">
                  <label htmlFor="sup-msg" className={labelCls}>{t("support.fMessage")}</label>
                  <textarea
                    id="sup-msg"
                    {...FIELDS.submitSupport.message}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={t("support.fMessagePh")}
                    rows={4}
                    className={`${inputCls} resize-y`}
                  />
                </div>

                {/* Honeypot anti-bot: hidden from people and assistive tech. */}
                <div className="hidden" aria-hidden="true">
                  <input {...FIELDS.submitSupport.website} tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
                </div>

                {kind === "donation" && (
                  <p className="mt-4 flex items-start gap-2 text-xs font-semibold leading-relaxed text-[var(--dim)]">
                    <Lock size={14} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" /> {t("support.testNote")}
                  </p>
                )}
                {error && (
                  <p className="mt-4 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>
                )}
                <button
                  type="submit"
                  disabled={submit.isPending}
                  className="mt-6 w-full rounded-full bg-[var(--accent)] py-3.5 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-[0.99] disabled:opacity-60 sm:w-auto sm:px-8"
                >
                  {kind === "donation" ? t("support.submitDonate") : kind === "sponsorship" ? t("support.submitSponsor") : t("support.submitCollab")}
                </button>
              </form>
            )}
          </div>
        </Reveal>
      </section>
    </div>
  );
}

// ---------------- CONTACT US ----------------
// The public "Contáctanos" page: the ONLY door of KYVA's dedicated
// contact mailbox. The form is account-less, so it carries the full
// anti-spam wall the server enforces — honeypot field, timing trap,
// per-email/global rate limits, and a one-time arithmetic CAPTCHA the
// server issues (getContactChallenge) and consumes on the first
// submission attempt. The server stores every message first and then
// emails it to the contact mailbox; the success copy only claims the
// email went out when the server says it did (delivered).

type ContactSubject = "general" | "soporte" | "ventas" | "prensa" | "otro";

export function ContactPage({ shell }: { shell: Shell }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState<ContactSubject>("general");
  const [message, setMessage] = useState("");
  const [answer, setAnswer] = useState("");
  const [website, setWebsite] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ delivered: boolean } | null>(null);
  useTopOnSwap(shell.top, [done]);
  const [round, setRound] = useState(0);
  const mountedAt = useRef(Date.now());
  const prefilled = useRef(false);

  const challenge = useQuery({
    queryKey: ["contactChallenge", round],
    queryFn: () => api.getContactChallenge({}),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  // Signed-in visitors get their name/email prefilled once the session
  // resolves; whatever they already typed is never overwritten.
  useEffect(() => {
    if (shell.user && !prefilled.current) {
      prefilled.current = true;
      setName((v) => v || shell.user!.name);
      setEmail((v) => v || shell.user!.email);
    }
  }, [shell.user]);

  const newChallenge = () => {
    setAnswer("");
    setRound((r) => r + 1);
  };

  const submit = useMutation({
    mutationFn: async () =>
      await api.submitContactMessage({
        name: name.trim(),
        email: email.trim(),
        subject,
        message: message.trim(),
        challengeToken: challenge.data?.token ?? "",
        challengeAnswer: answer.trim(),
        website,
        formElapsedMs: Date.now() - mountedAt.current,
      }),
    onSuccess: (r) => {
      setDone({ delivered: r.delivered });
      setError("");
    },
    onError: (e) => {
      setDone(null);
      setError(e instanceof Error ? e.message : t("contact.error"));
      // Any failed attempt consumes the challenge server-side: always
      // offer a fresh one instead of letting the visitor retry a dead token.
      newChallenge();
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (
      name.trim().length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      message.trim().length < 10 ||
      answer.trim() === "" ||
      !challenge.data
    ) {
      setError(t("contact.error"));
      return;
    }
    submit.mutate();
  };

  const writeAnother = () => {
    setDone(null);
    setMessage("");
    setError("");
    mountedAt.current = Date.now();
    newChallenge();
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
  const labelCls = "block text-[13px] font-bold text-[var(--text)]";
  const ch = challenge.data;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <div className="mx-auto max-w-3xl text-center">
        <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[11px] font-extrabold uppercase tracking-[0.24em] text-[var(--accent)]">
          <Mail size={14} aria-hidden="true" /> {t("contact.kicker")}
        </p>
        <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-[40px] sm:leading-[1.1]">
          {t("contact.title")}
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-[15px] leading-relaxed text-[var(--dim)]">{t("contact.subtitle")}</p>
      </div>

      <div className="mx-auto mt-10 grid max-w-5xl gap-5 lg:grid-cols-[1fr_320px]">
        {/* THE FORM */}
        <div className="rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          {done ? (
            <div role="status">
              <div className="rounded-2xl bg-[var(--green-soft)] p-5">
                <p className="flex items-center gap-2 text-base font-extrabold text-[var(--text)]">
                  <Check size={19} className="text-[var(--green)]" aria-hidden="true" /> {t("contact.okTitle")}
                </p>
                <p className="mt-1.5 text-sm font-semibold leading-relaxed text-[var(--text)]">
                  {done.delivered ? t("contact.okSent") : t("contact.okQueued")}
                </p>
              </div>
              <button
                type="button"
                onClick={writeAnother}
                className="mt-5 rounded-full border border-[var(--border)] px-5 py-3 text-sm font-extrabold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
              >
                {t("contact.again")}
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit} noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="ct-name" className={labelCls}>{t("contact.fName")}</label>
                  <input id="ct-name" {...FIELDS.submitContactMessage.name} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="name" />
                </div>
                <div>
                  <label htmlFor="ct-email" className={labelCls}>{t("contact.fEmail")}</label>
                  <input id="ct-email" {...FIELDS.submitContactMessage.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoComplete="email" />
                </div>
              </div>
              <div className="mt-4">
                <label htmlFor="ct-subject" className={labelCls}>{t("contact.fSubject")}</label>
                <select
                  id="ct-subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value as ContactSubject)}
                  className={inputCls}
                >
                  {(["general", "soporte", "ventas", "prensa", "otro"] as ContactSubject[]).map((s) => (
                    <option key={s} value={s}>{t(`contact.subject.${s}`)}</option>
                  ))}
                </select>
              </div>
              <div className="mt-4">
                <label htmlFor="ct-message" className={labelCls}>{t("contact.fMessage")}</label>
                <textarea
                  id="ct-message"
                  {...FIELDS.submitContactMessage.message}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={t("contact.fMessagePh")}
                  rows={6}
                  className={`${inputCls} resize-y`}
                />
              </div>

              {/* CAPTCHA — server-issued, one-time arithmetic challenge */}
              <fieldset className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
                <legend className="flex items-center gap-1.5 px-1 text-[13px] font-bold text-[var(--text)]">
                  <ShieldCheck size={15} className="text-[var(--accent)]" aria-hidden="true" /> {t("contact.captchaTitle")}
                </legend>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="min-w-[7.5rem] text-center text-[26px] font-extrabold tabular-nums tracking-wide text-[var(--text)]" aria-live="polite">
                    {ch ? `${ch.a} ${ch.op} ${ch.b} = ?` : t("contact.captchaLoading")}
                  </p>
                  <div className="min-w-[8rem] flex-1">
                    <label htmlFor="ct-captcha" className="sr-only">{t("contact.captchaLabel")}</label>
                    <input
                      id="ct-captcha"
                      {...FIELDS.submitContactMessage.challengeAnswer}
                      inputMode="numeric"
                      autoComplete="off"
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-center text-lg font-extrabold tabular-nums text-[var(--text)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={newChallenge}
                    aria-label={t("contact.captchaNew")}
                    title={t("contact.captchaNew")}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border)] text-[var(--dim)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] active:scale-95"
                  >
                    <RefreshCw size={17} aria-hidden="true" className={challenge.isFetching ? "animate-spin" : ""} />
                  </button>
                </div>
                <p className="mt-2.5 text-xs font-medium leading-relaxed text-[var(--dim)]">{t("contact.captchaBody")}</p>
              </fieldset>

              {/* Honeypot anti-bot: hidden from people and assistive tech. */}
              <div className="hidden" aria-hidden="true">
                <input {...FIELDS.submitContactMessage.website} tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </div>

              {error && (
                <p className="mt-4 rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>
              )}
              <button
                type="submit"
                disabled={submit.isPending || !ch}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-extrabold text-white shadow-[0_12px_26px_rgba(36,107,253,0.4)] transition hover:opacity-90 active:scale-[0.99] disabled:opacity-60 sm:w-auto sm:px-8"
              >
                <Send size={15} aria-hidden="true" /> {t("contact.submit")}
              </button>
            </form>
          )}
        </div>

        {/* SIDE: what this inbox is (and is not) for */}
        <div className="space-y-4">
          <div className="rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-6">
            <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[var(--faint)]">{t("ceo.label")}</p>
            <p className="mt-2 text-[15px] font-extrabold text-[var(--text)]">{t("ceo.name")}</p>
            <p className="text-[13px] font-semibold text-[var(--dim)]">{t("ceo.title")} · {t("ceo.role")}</p>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--dim)]">{t("ceo.emailNote")}</p>
            <a href="mailto:dilanduranmtz@gmail.com" className="mt-1.5 inline-block break-all text-[13px] font-bold text-[var(--accent)]">
              dilanduranmtz@gmail.com
            </a>
          </div>
          <div className="rounded-[26px] border border-[var(--border)] bg-[var(--surface)] p-6">
            <h2 className="text-[15px] font-extrabold text-[var(--text)]">{t("contact.sideTitle")}</h2>
            <div className="mt-4 space-y-5">
              {[
                { tt: t("contact.side1T"), bb: t("contact.side1B"), cc: t("contact.side1C"), go: () => shell.go({ name: "forgot" }) },
                { tt: t("contact.side2T"), bb: t("contact.side2B"), cc: t("contact.side2C"), go: () => shell.go({ name: "explore" }) },
                { tt: t("contact.side3T"), bb: t("contact.side3B"), cc: t("contact.side3C"), go: () => shell.go({ name: "support" }) },
              ].map((x) => (
                <div key={x.tt}>
                  <p className="text-sm font-extrabold text-[var(--text)]">{x.tt}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">{x.bb}</p>
                  <button type="button" onClick={x.go} className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-bold text-[var(--accent)]">
                    {x.cc} <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
          <p className="flex gap-2.5 rounded-[26px] bg-[var(--accent-soft)] p-5 text-[13px] font-semibold leading-relaxed text-[var(--text)]">
            <Lock size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" /> {t("contact.onlyNote")}
          </p>
        </div>
      </div>
    </div>
  );
}
