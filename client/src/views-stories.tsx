// KYVA STORIES — casos de éxito de profesionales.
// · FEED: un solo feed de VIDEOS verticales estilo TikTok (un video por
//   pantalla, snap, autoplay del visible, doble toque para dar like,
//   flechas y teclado en escritorio) — igual en móvil y en escritorio.
// · CASO: cada caso de éxito tiene su propia mini landing page (ruta
//   "story"): tema, historia completa, resultado, el documento PDF
//   incrustado cuando lo hay, y vistas + likes actualizándose EN VIVO
//   por sondeo, como el resto de contadores de la plataforma.
// · Todos los casos (video, imagen, PDF, texto) viven en la parrilla
//   "Todos los casos" y se abren en su página de caso.
// Todo lo publicado pasó la moderación automática del servidor.
// Espaciado: rejilla de 8px — separaciones de 8, 16, 24, 32… y sin
// scroll horizontal (el feed es full-bleed solo dentro de su contenedor).

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
ArrowLeft, ArrowUpRight, BadgeCheck, Bookmark, ChevronDown, ChevronUp, Eye, FileText, Heart,
Image as ImageIcon, Pause, Play, ShieldCheck, Trash2, Type, Upload, Video, Volume2,
VolumeX, X,
} from "lucide-react";
import { PdfViewer } from "@hatch/space-sdk/pdf";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import type { Shell } from "./types";
import { Avatar, Chip, EmptyState, FIELDS, ShareButtons, fmtDate } from "./ui";
import { categoryImage } from "./catimg";
import { t } from "./i18n";

type Story = ApiResponse<typeof api, "listSuccessStories">["stories"][number];
type Tab = "feed" | "all" | "upload" | "mine" | "moderation";
type MediaFilter = "" | "video" | "image" | "pdf" | "text";

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)]";
const labelCls = "text-sm font-bold text-[var(--text)]";

function mediaKindIcon(type: string, size = 14) {
  if (type === "video") return <Video size={size} aria-hidden="true" />;
  if (type === "image") return <ImageIcon size={size} aria-hidden="true" />;
  if (type === "pdf") return <FileText size={size} aria-hidden="true" />;
  return <Type size={size} aria-hidden="true" />;
}

/** The text a success case travels with when its author (or any
 * visitor) shares it to other social networks: what the case is,
 * who achieved it, and its topic — the link itself is KYVA's public
 * address, added by ShareButtons. */
function storyShareText(s: Story): string {
  const who = s.businessName || s.providerName;
  const result = s.resultText ? ` · ${t("stories.result")}: ${s.resultText}` : "";
  return `${t("share.storyText")}: “${s.title}” — ${who} · ${s.category}${result}`;
}

function mediaKindLabel(type: string) {
  if (type === "video") return t("stories.typeVideo");
  if (type === "image") return t("stories.typeImage");
  if (type === "pdf") return t("stories.typePdf");
  return t("stories.typeText");
}

/** Applies a patch to one story in EVERY cached list/detail so a like
 * or a live counter refresh lands everywhere at once. */
function patchStoryCaches(qc: QueryClient, id: number, patch: (s: Story) => Story) {
  qc.setQueriesData<{ stories: Story[] }>({ queryKey: ["stories"] }, (old) =>
    old ? { ...old, stories: old.stories.map((x) => (x.id === id ? patch(x) : x)) } : old,
  );
  qc.setQueriesData<{ story: Story | null }>({ queryKey: ["story"] }, (old) =>
    old?.story && old.story.id === id ? { ...old, story: patch(old.story) } : old,
  );
}

/** Like/unlike with an optimistic flip; the server count reconciles on
 * success and a full refetch repairs on error. */
function useStoryLike(shell: Shell, onNotice: (msg: string) => void) {
  const qc = useQueryClient();
  const user = shell.user;
  return useMutation({
    mutationFn: async (s: Story) => {
      if (!user) { shell.requireAuth(); throw new Error(""); }
      return await api.toggleStoryLike({ userId: user.id, storyId: s.id });
    },
    onMutate: async (s) => {
      patchStoryCaches(qc, s.id, (x) => ({
        ...x,
        likedByMe: !x.likedByMe,
        likesCount: Math.max(0, x.likesCount + (x.likedByMe ? -1 : 1)),
      }));
    },
    onSuccess: (r, s) => {
      patchStoryCaches(qc, s.id, (x) => ({ ...x, likedByMe: r.liked, likesCount: r.likesCount }));
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: ["stories"] });
      qc.invalidateQueries({ queryKey: ["story"] });
      if (e instanceof Error && e.message) onNotice(e.message);
    },
  });
}

/** Captures a JPEG poster frame from a picked video file, in-browser,
 * so the server can vision-moderate the video's content and the feed
 * has a cover while the clip loads. Returns null when capture fails —
 * the text moderation still applies on its own. */
async function capturePoster(file: File): Promise<{ dataBase64: string; mimeType: string } | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: { dataBase64: string; mimeType: string } | null) => {
      if (!done) { done = true; resolve(v); }
    };
    try {
      const url = URL.createObjectURL(file);
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.src = url;
      v.addEventListener("loadeddata", () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); });
      v.addEventListener("seeked", () => {
        try {
          const c = document.createElement("canvas");
          c.width = v.videoWidth || 720;
          c.height = v.videoHeight || 1280;
          c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
          c.toBlob(async (b) => {
            URL.revokeObjectURL(url);
            if (!b) return finish(null);
            const r = await fileToBase64(new File([b], "poster.jpg", { type: "image/jpeg" }));
            finish({ dataBase64: r.dataBase64, mimeType: "image/jpeg" });
          }, "image/jpeg", 0.82);
        } catch { URL.revokeObjectURL(url); finish(null); }
      });
      v.addEventListener("error", () => { URL.revokeObjectURL(url); finish(null); });
      setTimeout(() => finish(null), 5000);
    } catch { finish(null); }
  });
}

function StorySlide({
  story, shell, isActive, muted, onToggleMute, onLike, onOpenCase,
}: {
  story: Story;
  shell: Shell;
  isActive: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onLike: (s: Story) => void;
  onOpenCase: (s: Story) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const userPaused = useRef(false);
  const flashTimer = useRef<number | undefined>(undefined);
  const burstTimer = useRef<number | undefined>(undefined);
  const [flash, setFlash] = useState<"play" | "pause" | null>(null);
  const [burst, setBurst] = useState(false);
  const [progress, setProgress] = useState(0);
  const hasVideo = story.mediaType === "video" && !!story.mediaUrl;

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (isActive) { if (!userPaused.current) v.play().catch(() => { /* autoplay policies: muted start is set */ }); }
    else { v.pause(); }
  }, [isActive, story.id]);
  useEffect(() => () => { window.clearTimeout(flashTimer.current); window.clearTimeout(burstTimer.current); }, []);

  const showFlash = (kind: "play" | "pause") => {
    setFlash(kind);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 550);
  };
  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { userPaused.current = false; void v.play().catch(() => { /* noop */ }); showFlash("play"); }
    else { userPaused.current = true; v.pause(); showFlash("pause"); }
  };
  const doubleLike = () => {
    if (!story.likedByMe) onLike(story);
    setBurst(true);
    window.clearTimeout(burstTimer.current);
    burstTimer.current = window.setTimeout(() => setBurst(false), 900);
  };

  const cover = story.thumbUrl || (story.mediaType === "image" ? story.mediaUrl : "") || categoryImage(story.category);
  return (
    <article
      data-story-slide={story.id}
      className="relative h-full w-full shrink-0 snap-start snap-always overflow-hidden bg-[#05080d]"
      aria-label={story.title}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          src={story.mediaUrl}
          poster={story.thumbUrl || undefined}
          className="absolute inset-0 h-full w-full object-cover"
          loop
          muted={muted}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onDoubleClick={doubleLike}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.duration > 0) setProgress(v.currentTime / v.duration);
          }}
        />
      ) : story.mediaType === "text" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-[linear-gradient(150deg,#101820,#163b5c_55%,#246bfd)] px-8">
          <p className="text-center font-serif text-[clamp(1.3rem,3.2vw,2rem)] italic leading-snug text-white/95">
            “{story.description || story.title}”
          </p>
        </div>
      ) : (
        <>
          <img src={cover} alt={story.title} className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
          <button
            type="button"
            onClick={() => onOpenCase(story)}
            aria-label={`${t("stories.viewCase")}: ${story.title}`}
            className="absolute inset-0 h-full w-full"
          />
        </>
      )}

      {/* Play/pause flash + double-tap heart burst */}
      {flash && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm">
            {flash === "play" ? <Play size={26} /> : <Pause size={26} />}
          </span>
        </span>
      )}
      {burst && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
          <Heart size={88} className="heart-burst text-[var(--red)] drop-shadow-[0_10px_30px_rgba(0,0,0,0.45)]" fill="currentColor" />
        </span>
      )}

      {/* Legibility gradient, bottom only — the media stays the hero. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-[linear-gradient(to_top,rgba(5,8,13,0.88),rgba(5,8,13,0.35)_55%,transparent)]" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-[linear-gradient(to_bottom,rgba(5,8,13,0.45),transparent)]" aria-hidden="true" />

      {/* Top row: tema · ejemplo · sello de moderación */}
      <div className="absolute inset-x-0 top-0 flex flex-wrap items-center gap-2 p-4 pr-16">
        <span className="inline-flex items-center gap-1 rounded-full bg-black/45 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-md">
          {mediaKindIcon(story.mediaType, 12)} {t("stories.topic")}: {story.category}
        </span>
        {story.isExample && (
          <span className="rounded-full bg-[var(--amber)] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide text-[#231a00]">
            {t("stories.example")}
          </span>
        )}
        <span className="inline-flex items-center gap-1 rounded-full bg-black/45 px-3 py-1 text-[11px] font-bold text-emerald-300 backdrop-blur-md">
          <ShieldCheck size={12} aria-hidden="true" /> {t("stories.verifiedAuto")}
        </span>
      </div>
      {hasVideo && (
        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? "Activar sonido" : "Silenciar"}
          className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md transition active:scale-90"
        >
          {muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
        </button>
      )}

      {/* Right rail: like · vistas · perfil */}
      <div className="absolute bottom-32 right-4 flex flex-col items-center gap-4">
        <button
          type="button"
          onClick={() => onLike(story)}
          aria-label={story.likedByMe ? "Quitar me gusta" : "Me gusta"}
          aria-pressed={story.likedByMe}
          className="flex flex-col items-center gap-1 text-white transition active:scale-90"
        >
          <span className={`grid h-12 w-12 place-items-center rounded-full backdrop-blur-md ${story.likedByMe ? "bg-[var(--red)]" : "bg-black/45"}`}>
            <Heart size={20} fill={story.likedByMe ? "currentColor" : "none"} aria-hidden="true" />
          </span>
          <span className="text-[11px] font-bold drop-shadow">{story.likesCount}</span>
        </button>
        <span className="flex flex-col items-center gap-1 text-white" aria-label={`${story.viewsCount} ${t("stories.views")}`}>
          <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 backdrop-blur-md">
            <Eye size={19} aria-hidden="true" />
          </span>
          <span className="text-[11px] font-bold drop-shadow">{story.viewsCount}</span>
        </span>
        <button
          type="button"
          onClick={() => story.profileId > 0 && shell.go({ name: "professional", profileId: story.profileId })}
          aria-label={`${t("stories.viewProfile")}: ${story.businessName || story.providerName}`}
          className="rounded-full ring-2 ring-white/80 transition active:scale-90"
        >
          <Avatar name={story.providerName} size={48} src={story.avatarUrl} />
        </button>
        <span className="flex flex-col items-center gap-1 text-white">
          <ShareButtons text={storyShareText(story)} variant="icon" dropUp />
          <span className="text-[11px] font-bold drop-shadow">{t("share.cta")}</span>
        </span>
      </div>

      {/* Bottom info block — on phones it reserves the bottom
          menu's height (pb-24) so the caption and the Ver caso
          button never hide under the now-always-visible nav bar. */}
      <div className="absolute inset-x-0 bottom-0 p-4 pb-24 pr-24 text-white lg:pb-4">
        <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold">
          {story.businessName || story.providerName}
          {story.credentialsReviewed && (
            <span className="inline-flex items-center gap-1 text-emerald-300" title="KYVA VERIFIED · Cédula profesional comprobada">
              <BadgeCheck size={15} aria-hidden="true" />
              <span className="text-[10px] font-extrabold uppercase tracking-wide">Verified</span>
            </span>
          )}
          {story.isVip && <span className="rounded-full bg-amber-400/90 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-[#231a00]">VIP</span>}
          {story.isPro && <span className="rounded-full bg-white/90 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-[#101820]">PRO</span>}
        </p>
        <h3 className="mt-2 text-[17px] font-extrabold leading-tight">{story.title}</h3>
        {story.mediaType !== "text" && story.description && (
          <p className="mt-1 line-clamp-2 max-w-[52ch] text-[13px] leading-relaxed text-white/85">{story.description}</p>
        )}
        {story.resultText && (
          <p className="mt-2 inline-flex max-w-full items-start gap-2 rounded-xl bg-white/12 px-3 py-2 text-[12.5px] font-bold leading-snug backdrop-blur-md">
            <Play size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span><span className="text-white/60">{t("stories.result")}: </span>{story.resultText}</span>
          </p>
        )}
        <div className="mt-4">
          <button
            type="button"
            onClick={() => onOpenCase(story)}
            className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[12px] font-extrabold text-[#101820] shadow-[0_10px_24px_rgba(0,0,0,0.35)] transition active:scale-95"
          >
            {story.mediaType === "pdf" ? <FileText size={13} aria-hidden="true" /> : <ArrowUpRight size={13} aria-hidden="true" />}
            {t("stories.viewCase")}
          </button>
        </div>
      </div>

      {/* Video progress, TikTok-style, glued to the bottom edge */}
      {hasVideo && (
        <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20" aria-hidden="true">
          <div className="h-full bg-[linear-gradient(90deg,var(--accent),#7fb0ff)] transition-[width] duration-200 ease-linear" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </article>
  );
}

export function SuccessStories({ shell }: { shell: Shell }) {
  const qc = useQueryClient();
  const user = shell.user;
  const viewerId = user?.id ?? 0;
  const isAdmin = user?.accountType === "admin";
  const [tab, setTab] = useState<Tab>("feed");
  const [filter, setFilter] = useState<MediaFilter>("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [muted, setMuted] = useState(true);
  const [pdfStory, setPdfStory] = useState<Story | null>(null);
  const [notice, setNotice] = useState("");
  const feedRef = useRef<HTMLDivElement>(null);
  const viewedRef = useRef<Set<number>>(new Set());

  // The feed is ONE feed and it is for videos (TikTok-style). Counters
  // poll every 8s so views and likes stay live while you watch.
  const feed = useQuery({
    queryKey: ["stories", viewerId, "video"],
    queryFn: () => api.listSuccessStories({ viewerId, mediaType: "video" }),
    refetchInterval: tab === "feed" ? 8000 : false,
  });
  const stories = feed.data?.stories ?? [];

  const like = useStoryLike(shell, setNotice);
  const openCase = useCallback((s: Story) => shell.go({ name: "story", storyId: s.id }), [shell]);

  // Feed visibility: track the active slide, count a view once per
  // story per visit, and (via StorySlide) autoplay only the active one.
  useEffect(() => {
    const root = feedRef.current;
    if (!root || tab !== "feed") return;
    const slides = root.querySelectorAll<HTMLElement>("[data-story-slide]");
    const obs = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) {
            const id = Number((en.target as HTMLElement).dataset.storySlide ?? 0);
            const idx = stories.findIndex((s) => s.id === id);
            if (idx >= 0) setActiveIdx(idx);
            if (id > 0 && !viewedRef.current.has(id)) {
              viewedRef.current.add(id);
              void api.recordStoryView({ storyId: id }).catch(() => { /* counters are best-effort */ });
            }
          }
        }
      },
      { root, threshold: 0.6 },
    );
    slides.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [stories, tab]);

  const scrollBySlide = useCallback((dir: 1 | -1) => {
    const root = feedRef.current;
    if (!root) return;
    root.scrollBy({ top: dir * root.clientHeight, behavior: "smooth" });
  }, []);

  // Desktop keyboard navigation, TikTok-style (↑ / ↓ between videos).
  useEffect(() => {
    if (tab !== "feed") return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) return;
      if (e.key === "ArrowDown") { e.preventDefault(); scrollBySlide(1); }
      if (e.key === "ArrowUp") { e.preventDefault(); scrollBySlide(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, scrollBySlide]);

  const active = stories[activeIdx];

  const tabBtn = (key: Tab, label: string) => (
    <button
      key={key}
      type="button"
      onClick={() => setTab(key)}
      aria-pressed={tab === key}
      className={`whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-bold transition active:scale-95 ${tab === key ? "bg-[var(--navy)] text-white shadow" : "bg-[var(--surface-2)] text-[var(--dim)] hover:text-[var(--text)]"}`}
    >
      {label}
    </button>
  );
  const tabs = (
    <>
      {tabBtn("feed", t("stories.tabFeed"))}
      {tabBtn("all", t("stories.tabAll"))}
      {tabBtn("upload", t("stories.tabUpload"))}
      {user && tabBtn("mine", t("stories.tabMine"))}
      {isAdmin && tabBtn("moderation", t("stories.tabModeration"))}
    </>
  );

  if (tab === "feed") {
    return (
      <div className="mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-7xl flex-col px-4">
        {/* Slim toolbar: brand + tabs + position — the video is the page. */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 py-4">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-[var(--accent)]">{t("stories.kicker")}</p>
          <div className="no-scrollbar -mr-4 ml-auto flex max-w-full gap-2 overflow-x-auto pr-4" role="group" aria-label={t("stories.title")}>
            {tabs}
          </div>
        </div>
        {notice && (
          <p className="mb-4 shrink-0 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--text)]" role="status">{notice}</p>
        )}

        {/* Stage: centered video column + desktop arrows + case panel.
            Full-bleed on phones (-mx-4 inside the padded container),
            never wider than the screen: no horizontal scroll. */}
        <div className="-mx-4 flex min-h-0 flex-1 justify-center gap-4 pb-4 sm:mx-0">
          <div className="relative h-full w-full sm:max-w-[440px]">
            {feed.isPending ? (
              <div className="h-full animate-pulse bg-[var(--surface-2)] sm:rounded-[24px]" aria-hidden="true" />
            ) : stories.length === 0 ? (
              <div className="flex h-full items-center justify-center px-4">
                <EmptyState title={t("stories.title")} body={t("stories.emptyVideoFeed")}>
                  <button type="button" onClick={() => setTab("all")} className="rounded-xl bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white transition active:scale-95">
                    {t("stories.tabAll")}
                  </button>
                </EmptyState>
              </div>
            ) : (
              <div
                ref={feedRef}
                className="no-scrollbar h-full snap-y snap-mandatory overflow-y-auto overscroll-contain bg-[#05080d] sm:rounded-[24px] sm:shadow-[0_30px_70px_rgba(9,13,19,0.35)]"
                aria-label={t("stories.tabFeed")}
              >
                {stories.map((s, i) => (
                  <div key={s.id} className="h-full">
                    <StorySlide
                      story={s}
                      shell={shell}
                      isActive={i === activeIdx}
                      muted={muted}
                      onToggleMute={() => setMuted(!muted)}
                      onLike={(st) => like.mutate(st)}
                      onOpenCase={openCase}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Desktop up/down arrows, TikTok-style */}
          {stories.length > 1 && (
            <div className="hidden flex-col items-center justify-center gap-4 lg:flex">
              <button
                type="button"
                onClick={() => scrollBySlide(-1)}
                disabled={activeIdx <= 0}
                aria-label="Video anterior"
                className="grid h-12 w-12 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--text)] shadow transition hover:bg-[var(--surface)] active:scale-90 disabled:opacity-40"
              >
                <ChevronUp size={20} aria-hidden="true" />
              </button>
              <span className="text-xs font-extrabold text-[var(--faint)]" aria-live="polite">{activeIdx + 1} / {stories.length}</span>
              <button
                type="button"
                onClick={() => scrollBySlide(1)}
                disabled={activeIdx >= stories.length - 1}
                aria-label="Video siguiente"
                className="grid h-12 w-12 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--text)] shadow transition hover:bg-[var(--surface)] active:scale-90 disabled:opacity-40"
              >
                <ChevronDown size={20} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Desktop side panel: the active case, in short — the full
              story lives on its own page (Ver caso completo). */}
          <aside className="hidden w-[360px] shrink-0 overflow-y-auto xl:block" aria-live="polite">
            {active && (
              <div className="rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex items-center gap-4">
                  <button type="button" onClick={() => active.profileId > 0 && shell.go({ name: "professional", profileId: active.profileId })} className="rounded-full transition active:scale-95" aria-label={`${t("stories.viewProfile")}: ${active.businessName || active.providerName}`}>
                    <Avatar name={active.providerName} size={56} src={active.avatarUrl} />
                  </button>
                  <div className="min-w-0">
                    <p className="truncate text-base font-extrabold text-[var(--text)]">{active.businessName || active.providerName}</p>
                    <p className="truncate text-xs font-semibold text-[var(--faint)]">{t("stories.topic")}: {active.category} · {fmtDate(active.createdAt)}</p>
                  </div>
                  {active.isExample && <Chip tone="amber">{t("stories.example")}</Chip>}
                </div>
                <h2 className="mt-4 text-2xl font-extrabold leading-tight text-[var(--text)]">{active.title}</h2>
                {active.description && <p className="mt-2 line-clamp-4 whitespace-pre-line text-sm leading-relaxed text-[var(--dim)]">{active.description}</p>}
                {active.resultText && (
                  <p className="mt-4 rounded-2xl bg-[var(--green-soft)] px-4 py-3 text-sm font-bold text-[#14704f]">
                    {t("stories.result")}: {active.resultText}
                  </p>
                )}
                {active.clientLabel && <p className="mt-2 text-xs font-semibold text-[var(--faint)]">{t("stories.client")}: {active.clientLabel}</p>}
                <div className="mt-6 flex flex-wrap gap-2">
                  <button type="button" onClick={() => openCase(active)} className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-white transition active:scale-95">
                    <ArrowUpRight size={15} aria-hidden="true" /> {t("stories.viewCase")}
                  </button>
                  {active.profileId > 0 && (
                    <button type="button" onClick={() => shell.go({ name: "professional", profileId: active.profileId })} className="rounded-xl bg-[var(--surface-2)] px-4 py-2 text-sm font-bold text-[var(--text)] transition active:scale-95">
                      {t("stories.viewProfile")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => like.mutate(active)}
                    aria-pressed={active.likedByMe}
                    className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition active:scale-95 ${active.likedByMe ? "bg-[var(--red)] text-white" : "bg-[var(--surface-2)] text-[var(--text)]"}`}
                  >
                    <Heart size={15} fill={active.likedByMe ? "currentColor" : "none"} aria-hidden="true" /> {active.likesCount}
                  </button>
                  <ShareButtons text={storyShareText(active)} />
                </div>
                <p className="mt-6 flex items-center gap-2 text-xs font-semibold text-[var(--faint)]">
                  <ShieldCheck size={13} className="text-[var(--green)]" aria-hidden="true" /> {t("stories.verifiedAuto")} · {active.viewsCount} {t("stories.views")}
                  <span className="ml-auto inline-flex items-center gap-2 font-bold text-[var(--green)]">
                    <span className="dot-ring h-2 w-2 rounded-full bg-[var(--green)]" aria-hidden="true" /> {t("stories.live")}
                  </span>
                </p>
              </div>
            )}
          </aside>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.22em] text-[var(--accent)]">{t("stories.kicker")}</p>
          <h1 className="mt-1 text-3xl font-extrabold text-[var(--text)]">{t("stories.title")}</h1>
          <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-[var(--dim)]">{t("stories.sub")}</p>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("stories.title")}>
          {tabs}
        </div>
      </header>

      {notice && (
        <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--text)]" role="status">{notice}</p>
      )}
      <p className="mt-4 flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-xs font-medium leading-relaxed text-[var(--dim)]">
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
        <span>{t("stories.modNote")} {t("stories.exampleNote")}</span>
      </p>

      {tab === "all" && (
        <AllStories shell={shell} viewerId={viewerId} filter={filter} onFilter={setFilter} onOpenPdf={setPdfStory} onLike={(s) => like.mutate(s)} />
      )}
      {tab === "upload" && (
        <UploadStory shell={shell} onDone={(msg) => { setNotice(msg); qc.invalidateQueries({ queryKey: ["stories"] }); qc.invalidateQueries({ queryKey: ["myStories"] }); }} />
      )}
      {tab === "mine" && user && (
        <MyStories shell={shell} userId={user.id} onOpenPdf={setPdfStory} />
      )}
      {tab === "moderation" && isAdmin && user && (
        <ModerationQueue adminId={user.id} onOpenPdf={setPdfStory} />
      )}

      {pdfStory?.mediaUrl && (
        <PdfModal story={pdfStory} onClose={() => setPdfStory(null)} />
      )}
    </div>
  );
}

function PdfModal({ story, onClose }: { story: Story; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-[#0b1220]/60 p-0 backdrop-blur-sm sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={story.title}>
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[24px] bg-[var(--surface)] shadow-2xl sm:rounded-[24px]">
        <div className="flex items-center gap-4 border-b border-[var(--border)] px-4 py-4">
          <FileText size={18} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-sm font-extrabold text-[var(--text)]">{story.title}</p>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--text)] transition active:scale-90">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <PdfViewer
            src={story.mediaUrl}
            ariaLabel={story.title}
            labels={{
              loading: "Cargando documento…",
              loadError: "No se pudo cargar el documento.",
              pageError: "No se pudo mostrar esta página.",
              previousPage: "Página anterior",
              nextPage: "Página siguiente",
              pageIndicator: (p, total) => `Página ${p} de ${total}`,
              navigationAriaLabel: "Páginas del documento",
              pageAriaLabel: (p) => `Página ${p} del documento`,
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** The case's own mini landing page: tema, historia completa,
 * resultado, documento PDF incrustado y contadores EN VIVO. */
export function StoryDetail({ shell, storyId }: { shell: Shell; storyId: number }) {
  const viewerId = shell.user?.id ?? 0;
  const [notice, setNotice] = useState("");
  const q = useQuery({
    queryKey: ["story", storyId, viewerId],
    queryFn: () => api.getSuccessStory({ storyId, viewerId }),
    refetchInterval: 5000,
  });
  const story = q.data?.story ?? null;
  const like = useStoryLike(shell, setNotice);
  const qc = useQueryClient();
  const saveStory = useMutation({
    mutationFn: async () => await api.toggleSaveItem({ userId: viewerId, kind: "story", targetId: storyId }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["story", storyId, viewerId] }); qc.invalidateQueries({ queryKey: ["likesAndSaves"] }); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "No se pudo guardar."),
  });
  const viewedRef = useRef(0);

  // Opening the case page counts as a view (once per visit).
  useEffect(() => {
    if (story && viewedRef.current !== story.id) {
      viewedRef.current = story.id;
      void api.recordStoryView({ storyId: story.id }).catch(() => { /* counters are best-effort */ });
    }
  }, [story]);

  const backBtn = (
    <button
      type="button"
      onClick={() => shell.go({ name: "stories" })}
      className="inline-flex items-center gap-2 rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-bold text-[var(--text)] transition active:scale-95"
    >
      <ArrowLeft size={15} aria-hidden="true" /> {t("stories.back")}
    </button>
  );

  if (q.isPending) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-4">
        {backBtn}
        <div className="mt-6 h-[60dvh] animate-pulse rounded-[24px] bg-[var(--surface-2)]" aria-hidden="true" />
      </div>
    );
  }
  if (!story) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-4">
        {backBtn}
        <div className="mt-6">
          <EmptyState title={t("stories.title")} body={t("stories.notFound")} />
        </div>
      </div>
    );
  }

  const cover = story.thumbUrl || (story.mediaType === "image" ? story.mediaUrl : "") || categoryImage(story.category);
  return (
    <div className="mx-auto max-w-3xl px-4 pb-24 pt-4 sm:pt-6 lg:pb-8">
      {backBtn}
      {notice && (
        <p className="mt-4 rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-semibold text-[var(--text)]" role="status">{notice}</p>
      )}

      <article className="mt-6">
        {/* Hero del caso */}
        {story.mediaType === "video" && story.mediaUrl ? (
          <video
            src={story.mediaUrl}
            poster={story.thumbUrl || undefined}
            className="max-h-[72dvh] w-full rounded-[24px] bg-black shadow-[0_30px_70px_rgba(9,13,19,0.3)]"
            controls
            autoPlay
            muted
            loop
            playsInline
          />
        ) : story.mediaType === "text" ? (
          <div className="flex min-h-64 items-center justify-center rounded-[24px] bg-[linear-gradient(150deg,#101820,#163b5c_55%,#246bfd)] px-8 py-12">
            <p className="text-center font-serif text-[clamp(1.4rem,3.4vw,2.1rem)] italic leading-snug text-white/95">
              “{story.description || story.title}”
            </p>
          </div>
        ) : (
          <img src={cover} alt={story.title} className="max-h-[64dvh] w-full rounded-[24px] object-cover shadow-[0_30px_70px_rgba(9,13,19,0.25)]" />
        )}

        {/* Tema + formato + sellos */}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-[11px] font-extrabold uppercase tracking-wide text-[var(--accent-strong)]">
            {t("stories.topic")}: {story.category}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-3 py-1 text-[11px] font-bold text-[var(--dim)]">
            {mediaKindIcon(story.mediaType, 12)} {mediaKindLabel(story.mediaType)}
          </span>
          {story.isExample && <Chip tone="amber">{t("stories.example")}</Chip>}
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-soft)] px-3 py-1 text-[11px] font-bold text-[#14704f]">
            <ShieldCheck size={12} aria-hidden="true" /> {t("stories.verifiedAuto")}
          </span>
        </div>

        <h1 className="mt-4 text-3xl font-extrabold leading-tight text-[var(--text)] sm:text-4xl">{story.title}</h1>
        <p className="mt-2 text-sm font-semibold text-[var(--faint)]">{fmtDate(story.createdAt)}</p>

        {/* Contadores EN VIVO: vistas y likes por sondeo (5 s) */}
        <div className="mt-6 flex flex-wrap items-center gap-4 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-4">
          <span className="inline-flex items-center gap-2 text-sm font-extrabold text-[var(--text)]" aria-label={`${story.viewsCount} ${t("stories.views")}`}>
            <Eye size={18} className="text-[var(--accent)]" aria-hidden="true" /> {story.viewsCount}
            <span className="font-semibold text-[var(--faint)]">{t("stories.views")}</span>
          </span>
          <button
            type="button"
            onClick={() => like.mutate(story)}
            aria-pressed={story.likedByMe}
            aria-label={story.likedByMe ? "Quitar me gusta" : "Me gusta"}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-extrabold transition active:scale-95 ${story.likedByMe ? "bg-[var(--red)] text-white" : "bg-[var(--surface-2)] text-[var(--text)]"}`}
          >
            <Heart size={16} fill={story.likedByMe ? "currentColor" : "none"} aria-hidden="true" /> {story.likesCount}
            <span className="font-semibold opacity-70">{t("stories.likes")}</span>
          </button>
          {viewerId > 0 && (
            <button
              type="button"
              onClick={() => saveStory.mutate()}
              disabled={saveStory.isPending}
              aria-pressed={story.savedByMe}
              aria-label={story.savedByMe ? t("stories.unsave") : t("stories.save")}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-extrabold transition active:scale-95 ${story.savedByMe ? "bg-[var(--navy)] text-white" : "bg-[var(--surface-2)] text-[var(--text)]"}`}
            >
              <Bookmark size={16} fill={story.savedByMe ? "currentColor" : "none"} aria-hidden="true" />
              {story.savedByMe ? t("stories.saved") : t("stories.save")}
            </button>
          )}
          <ShareButtons text={storyShareText(story)} />
          <span className="ml-auto inline-flex items-center gap-2 text-xs font-bold text-[var(--green)]">
            <span className="dot-ring h-2 w-2 rounded-full bg-[var(--green)]" aria-hidden="true" /> {t("stories.live")}
          </span>
        </div>

        {/* La historia completa */}
        {story.mediaType !== "text" && story.description && (
          <p className="mt-8 whitespace-pre-line text-base leading-relaxed text-[var(--text)]">{story.description}</p>
        )}
        {story.resultText && (
          <p className="mt-6 rounded-[24px] bg-[var(--green-soft)] px-6 py-4 text-base font-bold leading-relaxed text-[#14704f]">
            {t("stories.result")}: {story.resultText}
          </p>
        )}
        {story.clientLabel && (
          <p className="mt-4 text-sm font-semibold text-[var(--faint)]">{t("stories.client")}: {story.clientLabel}</p>
        )}
        {/* The tagged client, when the professional tagged one: the
            client was notified with a direct link to this case. */}
        {story.taggedClientId > 0 && story.taggedClientName && (
          <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1.5 text-sm font-bold text-[var(--accent-strong)]">
            <BadgeCheck size={15} aria-hidden="true" /> {t("stories.taggedWith")} {story.taggedClientName}
          </p>
        )}
        {story.isExample && (
          <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-xs font-medium leading-relaxed text-[var(--dim)]">{t("stories.exampleNote")}</p>
        )}

        {/* El documento del caso, incrustado en la página. Aparece
            SIEMPRE que el caso tenga un PDF: cuando el caso ES un
            documento (su media principal) o cuando trae un PDF
            adjunto, sea video, imagen o texto. */}
        {((story.mediaType === "pdf" && story.mediaUrl) || story.docUrl) && (
          <section className="mt-8" aria-label={t("stories.documentTitle")}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
              <FileText size={18} className="text-[var(--accent)]" aria-hidden="true" /> {t("stories.documentTitle")}
            </h2>
            <div className="mt-4 overflow-hidden rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-4">
              <PdfViewer
                src={story.mediaType === "pdf" && story.mediaUrl ? story.mediaUrl : story.docUrl}
                ariaLabel={story.title}
                labels={{
                  loading: "Cargando documento…",
                  loadError: "No se pudo cargar el documento.",
                  pageError: "No se pudo mostrar esta página.",
                  previousPage: "Página anterior",
                  nextPage: "Página siguiente",
                  pageIndicator: (p, total) => `Página ${p} de ${total}`,
                  navigationAriaLabel: "Páginas del documento",
                  pageAriaLabel: (p) => `Página ${p} del documento`,
                }}
              />
            </div>
          </section>
        )}

        {/* El profesional detrás del caso */}
        <section className="mt-8 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-6" aria-label={story.businessName || story.providerName}>
          <div className="flex flex-wrap items-center gap-4">
            <Avatar name={story.providerName} size={56} src={story.avatarUrl} />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-base font-extrabold text-[var(--text)]">
                {story.businessName || story.providerName}
                {story.credentialsReviewed && (
                  <span className="inline-flex items-center gap-1 text-[var(--green)]" title="KYVA VERIFIED · Cédula profesional comprobada">
                    <BadgeCheck size={16} aria-hidden="true" />
                    <span className="text-[10px] font-extrabold uppercase tracking-wide">Verified</span>
                  </span>
                )}
                {story.isVip && <span className="rounded-full bg-amber-400/90 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-[#231a00]">VIP</span>}
                {story.isPro && <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-[var(--text)]">PRO</span>}
              </p>
              <p className="mt-1 text-sm font-semibold text-[var(--faint)]">{t("stories.topic")}: {story.category}</p>
            </div>
            {story.profileId > 0 && (
              <button
                type="button"
                onClick={() => shell.go({ name: "professional", profileId: story.profileId })}
                className="rounded-xl bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white transition active:scale-95"
              >
                {t("stories.viewProfile")}
              </button>
            )}
          </div>
        </section>
      </article>
    </div>
  );
}

function AllStories({ shell, viewerId, filter, onFilter, onOpenPdf: _onOpenPdf, onLike }: {
  shell: Shell;
  viewerId: number;
  filter: MediaFilter;
  onFilter: (f: MediaFilter) => void;
  onOpenPdf: (s: Story) => void;
  onLike: (s: Story) => void;
}) {
  const all = useQuery({
    queryKey: ["stories", viewerId, filter],
    queryFn: () => api.listSuccessStories({ viewerId, mediaType: filter }),
    refetchInterval: 8000,
  });
  const stories = all.data?.stories ?? [];
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar por formato">
        {([["", "Todos"], ["video", t("stories.typeVideo")], ["image", t("stories.typeImage")], ["pdf", t("stories.typePdf")], ["text", t("stories.typeText")]] as Array<[MediaFilter, string]>).map(([k, label]) => (
          <button
            key={k || "all"}
            type="button"
            onClick={() => onFilter(k)}
            aria-pressed={filter === k}
            className={`rounded-full px-3 py-2 text-xs font-bold transition active:scale-95 ${filter === k ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto inline-flex items-center gap-2 text-xs font-bold text-[var(--green)]" aria-live="polite">
          <span className="dot-ring h-2 w-2 rounded-full bg-[var(--green)]" aria-hidden="true" /> {t("stories.live")}
        </span>
      </div>

      {all.isPending ? (
        <div className="mt-4 h-64 animate-pulse rounded-[24px] bg-[var(--surface-2)]" aria-hidden="true" />
      ) : stories.length === 0 ? (
        <div className="mt-4"><EmptyState title={t("stories.title")} body={t("stories.emptyFeed")} /></div>
      ) : (
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {stories.map((s) => {
            const cover = s.thumbUrl || (s.mediaType === "image" ? s.mediaUrl : "") || categoryImage(s.category);
            return (
              <li key={s.id} className="overflow-hidden rounded-[24px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_14px_36px_rgba(16,24,32,0.08)]">
                {s.mediaType === "text" ? (
                  <button type="button" onClick={() => shell.go({ name: "story", storyId: s.id })} aria-label={`${t("stories.viewCase")}: ${s.title}`} className="flex h-48 w-full items-center justify-center bg-[linear-gradient(150deg,#101820,#163b5c_55%,#246bfd)] px-6">
                    <p className="line-clamp-4 text-center font-serif text-[15px] italic leading-snug text-white/95">“{s.description || s.title}”</p>
                  </button>
                ) : (
                  <button type="button" onClick={() => shell.go({ name: "story", storyId: s.id })} aria-label={`${t("stories.viewCase")}: ${s.title}`} className="relative block h-48 w-full">
                    <img src={cover} alt={s.title} className="h-full w-full object-cover" loading="lazy" />
                    <span className="absolute left-4 top-4 inline-flex items-center gap-1 rounded-full bg-black/50 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-md">
                      {mediaKindIcon(s.mediaType, 12)} {mediaKindLabel(s.mediaType)}
                    </span>
                    {s.mediaType === "video" && (
                      <span className="absolute inset-0 grid place-items-center" aria-hidden="true">
                        <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md"><Play size={19} aria-hidden="true" /></span>
                      </span>
                    )}
                    {s.isExample && <span className="absolute right-4 top-4 rounded-full bg-[var(--amber)] px-3 py-1 text-[10px] font-extrabold uppercase tracking-wide text-[#231a00]">{t("stories.example")}</span>}
                  </button>
                )}
                <div className="p-4">
                  <p className="flex items-center gap-2 text-xs font-bold text-[var(--faint)]">
                    <Avatar name={s.providerName} size={24} src={s.avatarUrl} />
                    <span className="min-w-0 flex-1 truncate">{s.businessName || s.providerName}</span>
                    {s.credentialsReviewed && <BadgeCheck size={14} className="shrink-0 text-[var(--green)]" aria-hidden="true" />}
                  </p>
                  <h3 className="mt-2 line-clamp-2 text-[15px] font-extrabold leading-snug text-[var(--text)]">{s.title}</h3>
                  <p className="mt-1 text-xs font-bold text-[var(--accent-strong)]">{t("stories.topic")}: {s.category}</p>
                  {s.resultText && <p className="mt-1 line-clamp-2 text-[13px] font-semibold text-[var(--dim)]">{t("stories.result")}: {s.resultText}</p>}
                  <div className="mt-4 flex items-center gap-2">
                    <button type="button" onClick={() => shell.go({ name: "story", storyId: s.id })} className="inline-flex items-center gap-1 rounded-lg bg-[var(--navy)] px-3 py-2 text-xs font-bold text-white transition active:scale-95">
                      {s.mediaType === "pdf" ? <FileText size={13} aria-hidden="true" /> : <ArrowUpRight size={13} aria-hidden="true" />} {t("stories.viewCase")}
                    </button>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--faint)]" aria-label={`${s.viewsCount} ${t("stories.views")}`}>
                      <Eye size={13} aria-hidden="true" /> {s.viewsCount}
                    </span>
                    <button
                      type="button"
                      onClick={() => onLike(s)}
                      aria-pressed={s.likedByMe}
                      aria-label="Me gusta"
                      className={`ml-auto inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-bold transition active:scale-95 ${s.likedByMe ? "bg-[var(--red)] text-white" : "bg-[var(--surface-2)] text-[var(--text)]"}`}
                    >
                      <Heart size={13} fill={s.likedByMe ? "currentColor" : "none"} aria-hidden="true" /> {s.likesCount}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function UploadStory({ shell, onDone }: { shell: Shell; onDone: (msg: string) => void }) {
  const user = shell.user;
  const [mediaType, setMediaType] = useState<"video" | "image" | "pdf" | "text">("video");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [clientLabel, setClientLabel] = useState("");
  const [resultText, setResultText] = useState("");
  const [contractId, setContractId] = useState(0);
  const [taggedClientId, setTaggedClientId] = useState(0);
  const [media, setMedia] = useState<{ dataBase64: string; mimeType: string; fileName: string } | null>(null);
  const [thumb, setThumb] = useState<{ dataBase64: string; mimeType: string } | null>(null);
  const [doc, setDoc] = useState<{ dataBase64: string; mimeType: string; fileName: string } | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);

  const contracts = useQuery({
    queryKey: ["storyContracts", user?.id ?? 0],
    queryFn: () => api.listContracts({ userId: user!.id }),
    enabled: !!user,
  });
  const myContracts = (contracts.data?.contracts ?? []).filter((c) => c.professionalId === user?.id);
  // Clients this professional can tag: only clients of their COMPLETED
  // contracts. Tagging notifies the client with a direct link.
  const taggable = useQuery({
    queryKey: ["taggableClients", user?.id ?? 0],
    queryFn: () => api.listTaggableClients({ userId: user!.id }),
    enabled: !!user,
  });

  const create = useMutation({
    mutationFn: async () => await api.createSuccessStory({
      userId: user!.id, title, description, category, clientLabel, resultText, contractId, taggedClientId, mediaType,
      media: media ?? undefined, thumb: thumb ?? undefined, document: doc ?? undefined,
    }),
    onSuccess: (r) => {
      setTitle(""); setDescription(""); setClientLabel(""); setResultText(""); setMedia(null); setThumb(null); setDoc(null); setContractId(0); setTaggedClientId(0);
      onDone(r.status === "flagged" ? t("stories.flaggedOk") : t("stories.publishedOk"));
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No se pudo publicar el caso."),
  });

  if (!user) {
    return (
      <div className="mt-4">
        <EmptyState title={t("stories.tabUpload")} body={t("stories.loginToUpload")}>
          <button type="button" onClick={() => shell.go({ name: "login" })} className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-white">
            {t("nav.login")}
          </button>
        </EmptyState>
      </div>
    );
  }
  if (!shell.profile) {
    return (
      <div className="mt-4">
        <EmptyState title={t("stories.tabUpload")} body={t("stories.needProfile")}>
          <button type="button" onClick={() => shell.go({ name: "profileEdit" })} className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-white">
            {t("stories.createProfile")}
          </button>
        </EmptyState>
      </div>
    );
  }

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setReading(true);
    try {
      const f = await fileToBase64(file);
      setMedia({ dataBase64: f.dataBase64, mimeType: file.type || f.mimeType, fileName: file.name });
      if (mediaType === "video") {
        const poster = await capturePoster(file);
        setThumb(poster);
      }
    } catch {
      setError("No se pudo leer el archivo. Inténtalo de nuevo.");
    } finally {
      setReading(false);
    }
  };
  const pickThumb = async (file: File | undefined) => {
    if (!file) return;
    try {
      const f = await fileToBase64(file);
      setThumb({ dataBase64: f.dataBase64, mimeType: file.type || f.mimeType });
    } catch { setError("No se pudo leer la portada."); }
  };
  const pickDoc = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setReading(true);
    try {
      const f = await fileToBase64(file);
      setDoc({ dataBase64: f.dataBase64, mimeType: file.type || f.mimeType, fileName: file.name });
    } catch {
      setError("No se pudo leer el documento. Inténtalo de nuevo.");
    } finally {
      setReading(false);
    }
  };

  const accept = mediaType === "video" ? "video/mp4,video/webm,video/quicktime" : mediaType === "pdf" ? "application/pdf" : "image/jpeg,image/png,image/webp";
  const pickLabel = mediaType === "video" ? t("stories.pickVideo") : mediaType === "pdf" ? t("stories.pickPdf") : t("stories.pickImage");

  return (
    <form
      className="mx-auto mt-4 max-w-2xl rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim().length < 5) { setError("El título necesita al menos 5 caracteres."); return; }
        if (mediaType !== "text" && !media) { setError(pickLabel); return; }
        setError("");
        create.mutate();
      }}
    >
      <div role="group" aria-label={t("stories.type")} className="grid grid-cols-4 gap-2">
        {([["video", t("stories.typeVideo"), Video], ["image", t("stories.typeImage"), ImageIcon], ["pdf", t("stories.typePdf"), FileText], ["text", t("stories.typeText"), Type]] as const).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => { setMediaType(k); setMedia(null); setThumb(null); setDoc(null); }}
            aria-pressed={mediaType === k}
            className={`flex flex-col items-center gap-2 rounded-2xl px-2 py-3 text-[11px] font-bold transition active:scale-95 ${mediaType === k ? "bg-[var(--navy)] text-white" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}
          >
            <Icon size={17} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      <div className="mt-6 grid gap-4">
        <div>
          <label htmlFor="story-title" className={labelCls}>{t("stories.fTitle")}</label>
          <input id="story-title" {...FIELDS.createSuccessStory.title} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("stories.fTitlePh")} className={inputCls} />
        </div>
        <div>
          <label htmlFor="story-desc" className={labelCls}>{t("stories.fDesc")}</label>
          <textarea id="story-desc" {...FIELDS.createSuccessStory.description} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("stories.fDescPh")} rows={4} className={inputCls} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="story-result" className={labelCls}>{t("stories.fResult")}</label>
            <input id="story-result" {...FIELDS.createSuccessStory.resultText} value={resultText} onChange={(e) => setResultText(e.target.value)} placeholder={t("stories.fResultPh")} className={inputCls} />
          </div>
          <div>
            <label htmlFor="story-client" className={labelCls}>{t("stories.fClient")}</label>
            <input id="story-client" {...FIELDS.createSuccessStory.clientLabel} value={clientLabel} onChange={(e) => setClientLabel(e.target.value)} placeholder={t("stories.fClientPh")} className={inputCls} />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="story-cat" className={labelCls}>{t("stories.fCategory")}</label>
            <input id="story-cat" {...FIELDS.createSuccessStory.category} value={category} onChange={(e) => setCategory(e.target.value)} placeholder={shell.profile.category} className={inputCls} />
          </div>
          <div>
            <label htmlFor="story-contract" className={labelCls}>{t("stories.fContract")}</label>
            <select id="story-contract" value={contractId} onChange={(e) => setContractId(Number(e.target.value))} className={inputCls}>
              <option value={0}>{t("stories.fContractNone")}</option>
              {myContracts.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
          </div>
        </div>
        {(taggable.data?.clients?.length ?? 0) > 0 && (
          <div>
            <label htmlFor="story-tag" className={labelCls}>{t("stories.fTag")}</label>
            <select id="story-tag" value={taggedClientId} onChange={(e) => setTaggedClientId(Number(e.target.value))} className={inputCls}>
              <option value={0}>{t("stories.fTagNone")}</option>
              {taggable.data!.clients.map((c) => (
                <option key={c.userId} value={c.userId}>{c.name}</option>
              ))}
            </select>
            <p className="mt-1 text-xs leading-relaxed text-[var(--faint)]">{t("stories.fTagNote")}</p>
          </div>
        )}

        {mediaType !== "text" && (
          <div>
            <span className={labelCls}>{pickLabel}</span>
            <label className="mt-1 flex cursor-pointer items-center gap-4 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] px-4 py-4 text-sm font-semibold text-[var(--dim)] transition hover:border-[var(--accent)]">
              <Upload size={17} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{media ? media.fileName : pickLabel}</span>
              <input type="file" accept={accept} className="sr-only" aria-label={pickLabel} onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
        )}
        {mediaType !== "pdf" && (
          <div>
            <span className={labelCls}>{t("stories.fDoc")}</span>
            <label className="mt-1 flex cursor-pointer items-center gap-4 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] px-4 py-4 text-sm font-semibold text-[var(--dim)] transition hover:border-[var(--accent)]">
              <FileText size={17} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{doc ? doc.fileName : t("stories.fDocPick")}</span>
              <input type="file" accept="application/pdf" className="sr-only" aria-label={t("stories.fDoc")} onChange={(e) => { void pickDoc(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {doc && (
              <button type="button" onClick={() => setDoc(null)} className="mt-2 text-xs font-bold text-[var(--red)] transition active:scale-95">
                {t("stories.fDocRemove")}
              </button>
            )}
          </div>
        )}
        {(mediaType === "video" || mediaType === "pdf") && (
          <div>
            <span className={labelCls}>{mediaType === "video" ? "Portada del video (opcional; si subes un video, tomamos un fotograma automáticamente)" : "Portada del documento (opcional)"}</span>
            <label className="mt-1 flex cursor-pointer items-center gap-4 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-sm font-semibold text-[var(--dim)] transition hover:border-[var(--accent)]">
              <ImageIcon size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{thumb ? "Portada lista ✓" : "Elegir imagen de portada"}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Portada" onChange={(e) => { void pickThumb(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
        )}

        <p className="flex items-start gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-3 text-xs font-medium leading-relaxed text-[var(--dim)]">
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--green)]" aria-hidden="true" />
          <span>{t("stories.modNote")}</span>
        </p>
        {error && <p className="rounded-xl bg-[var(--red-soft)] px-4 py-3 text-sm font-semibold text-[var(--red)]" role="alert">{error}</p>}
        <button type="submit" disabled={create.isPending || reading} className="rounded-xl bg-[var(--accent)] py-3 text-sm font-bold text-white shadow-[0_10px_24px_rgba(36,107,253,0.35)] transition hover:opacity-90 disabled:opacity-60">
          {create.isPending ? t("stories.publishing") : t("stories.publish")}
        </button>
      </div>
    </form>
  );
}

function MyStories({ shell, userId, onOpenPdf }: { shell: Shell; userId: number; onOpenPdf: (s: Story) => void }) {
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ["myStories", userId], queryFn: () => api.mySuccessStories({ userId }) });
  const del = useMutation({
    mutationFn: async (storyId: number) => await api.deleteSuccessStory({ userId, storyId }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["myStories", userId] }); qc.invalidateQueries({ queryKey: ["stories"] }); },
  });
  const stories = mine.data?.stories ?? [];
  if (mine.isPending) return <div className="mt-4 h-48 animate-pulse rounded-[24px] bg-[var(--surface-2)]" aria-hidden="true" />;
  if (stories.length === 0) return <div className="mt-4"><EmptyState title={t("stories.tabMine")} body={t("stories.emptyMine")} /></div>;
  return (
    <ul className="mx-auto mt-4 grid max-w-4xl gap-4">
      {stories.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center gap-4 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] p-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-2)] text-[var(--dim)]">{mediaKindIcon(s.mediaType, 17)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-extrabold text-[var(--text)]">{s.title}</span>
            <span className="block text-xs text-[var(--faint)]">{t("stories.topic")}: {s.category} · {fmtDate(s.createdAt)} · {s.viewsCount} {t("stories.views")} · {s.likesCount} ♥</span>
            {s.status !== "published" && s.moderationReason && (
              <span className="mt-1 block text-xs font-semibold text-[var(--amber)]">{t("stories.modReason")}: {s.moderationReason}</span>
            )}
          </span>
          <Chip tone={s.status === "published" ? "green" : s.status === "flagged" ? "amber" : "red"}>
            {s.status === "published" ? t("stories.statusPublished") : s.status === "flagged" ? t("stories.statusFlagged") : t("stories.statusRejected")}
          </Chip>
          {s.status === "published" && (
            <button type="button" onClick={() => shell.go({ name: "story", storyId: s.id })} className="rounded-lg bg-[var(--navy)] px-3 py-2 text-xs font-bold text-white">{t("stories.viewCase")}</button>
          )}
          {s.mediaType === "pdf" && s.mediaUrl && (
            <button type="button" onClick={() => onOpenPdf(s)} className="rounded-lg bg-[var(--surface-2)] px-3 py-2 text-xs font-bold text-[var(--text)]">{t("stories.openPdf")}</button>
          )}
          <button
            type="button"
            onClick={() => del.mutate(s.id)}
            disabled={del.isPending}
            aria-label={`${t("stories.delete")}: ${s.title}`}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--red-soft)] px-3 py-2 text-xs font-bold text-[var(--red)] disabled:opacity-60"
          >
            <Trash2 size={13} aria-hidden="true" /> {t("stories.delete")}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ModerationQueue({ adminId, onOpenPdf }: { adminId: number; onOpenPdf: (s: Story) => void }) {
  const qc = useQueryClient();
  const queue = useQuery({ queryKey: ["storyQueue", adminId], queryFn: () => api.adminStoryQueue({ adminId }) });
  const decide = useMutation({
    mutationFn: async (args: { storyId: number; decision: "approved" | "rejected" }) => await api.adminModerateStory({ adminId, storyId: args.storyId, decision: args.decision }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["storyQueue", adminId] }); qc.invalidateQueries({ queryKey: ["stories"] }); },
  });
  const stories = queue.data?.stories ?? [];
  if (queue.isPending) return <div className="mt-4 h-48 animate-pulse rounded-[24px] bg-[var(--surface-2)]" aria-hidden="true" />;
  if (stories.length === 0) return <div className="mt-4"><EmptyState title={t("stories.tabModeration")} body={t("stories.modQueueEmpty")} /></div>;
  return (
    <ul className="mx-auto mt-4 grid max-w-4xl gap-4">
      {stories.map((s) => (
        <li key={s.id} className="rounded-[24px] border border-[var(--amber)] bg-[var(--surface)] p-4">
          <p className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-[var(--text)]">
            {mediaKindIcon(s.mediaType, 15)} {s.title}
            <span className="text-xs font-semibold text-[var(--faint)]">· {s.businessName || s.providerName} · {fmtDate(s.createdAt)}</span>
          </p>
          {s.description && <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{s.description}</p>}
          <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs font-semibold text-[var(--amber)]">{t("stories.modReason")}: {s.moderationReason}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {s.mediaType === "pdf" && s.mediaUrl && (
              <button type="button" onClick={() => onOpenPdf(s)} className="rounded-lg bg-[var(--surface-2)] px-4 py-2 text-xs font-bold text-[var(--text)]">{t("stories.openPdf")}</button>
            )}
            {(s.mediaType === "image" || s.mediaType === "video") && (s.thumbUrl || s.mediaUrl) && (
              <a href={s.thumbUrl || s.mediaUrl} target="_blank" rel="noreferrer" className="rounded-lg bg-[var(--surface-2)] px-4 py-2 text-xs font-bold text-[var(--text)]">Ver archivo</a>
            )}
            <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ storyId: s.id, decision: "approved" })} className="rounded-lg bg-[var(--green)] px-4 py-2 text-xs font-bold text-white disabled:opacity-60">{t("stories.approve")}</button>
            <button type="button" disabled={decide.isPending} onClick={() => decide.mutate({ storyId: s.id, decision: "rejected" })} className="rounded-lg bg-[var(--red-soft)] px-4 py-2 text-xs font-bold text-[var(--red)] disabled:opacity-60">{t("stories.reject")}</button>
          </div>
        </li>
      ))}
    </ul>
  );
}
