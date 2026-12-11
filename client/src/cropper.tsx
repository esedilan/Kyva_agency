// KYVA image cropper — one shared, dynamic crop step for every image
// the user uploads (profile photo, profile banner, KYVA CONNECT
// photos). The user drags to reposition and zooms with the slider; the
// visible frame is rendered to a canvas at the caller's output size
// and returned as JPEG base64 ready for the existing upload actions.
// Nothing leaves the device until the user confirms the crop.

import { useEffect, useRef, useState } from "react";
import { Check, Move, X, ZoomIn } from "lucide-react";

export type CroppedImage = { dataBase64: string; mimeType: string };

export function ImageCropper({
  file,
  aspect,
  outW,
  outH,
  title,
  hint,
  confirmLabel,
  cancelLabel,
  onDone,
  onCancel,
}: {
  file: File;
  /** Frame aspect ratio, width / height (1 = square, 16/9 ≈ 1.78). */
  aspect: number;
  outW: number;
  outH: number;
  title: string;
  hint: string;
  confirmLabel: string;
  cancelLabel: string;
  onDone: (img: CroppedImage) => void;
  onCancel: () => void;
}) {
  const [src, setSrc] = useState("");
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  // The frame size is MEASURED state, kept current by a
  // ResizeObserver — never read from the DOM during render. The old
  // code read frameRef.current.clientWidth mid-render: it is 0 on
  // the first paint and goes stale whenever the laid-out frame moves
  // (dialog open animation, rotation, keyboard), while the frame's
  // real height comes from CSS aspect-ratio — so the image's forced
  // pixel width and height were computed from a frame that did not
  // exist and the two axes drifted apart, stretching the photo in
  // one direction only (2026-12-10, bug 5).
  const [frameSize, setFrameSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setFrameSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const frameW = frameSize.w;
  const frameH = frameSize.h > 0 ? frameSize.h : frameW > 0 ? frameW / aspect : 0;
  const cover = nat && frameW > 0 ? Math.max(frameW / nat.w, frameH / nat.h) : 1;
  // ONE uniform scale drives both axes: the displayed width and
  // height are always the natural size times this same number, so
  // the photo can never stretch in a single direction at any zoom.
  const scale = cover * zoom;
  const dispW = nat ? nat.w * scale : 0;
  const dispH = nat ? nat.h * scale : 0;

  const clamp = (x: number, y: number) => ({
    x: Math.min(0, Math.max(frameW - dispW, x)),
    y: Math.min(0, Math.max(frameH - dispH, y)),
  });

  // Center the image the moment it (or the zoom) changes the geometry.
  useEffect(() => {
    if (!nat || frameW === 0) return;
    setOff((prev) => {
      const centered = { x: (frameW - dispW) / 2, y: (frameH - dispH) / 2 };
      if (prev.x === 0 && prev.y === 0) return centered;
      return clamp(prev.x, prev.y);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nat, frameW, zoom]);

  const confirm = () => {
    if (!nat || frameW === 0 || busy) return;
    setBusy(true);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = outW;
        canvas.height = outH;
        const cx = canvas.getContext("2d");
        if (!cx) { setBusy(false); return; }
        cx.drawImage(
          img,
          -off.x / scale, -off.y / scale, frameW / scale, frameH / scale,
          0, 0, outW, outH,
        );
        const dataUrl = canvas.toDataURL("image/jpeg", 0.87);
        const dataBase64 = dataUrl.split(",")[1] ?? "";
        if (dataBase64) onDone({ dataBase64, mimeType: "image/jpeg" });
        else setBusy(false);
      } catch {
        setBusy(false);
      }
    };
    img.onerror = () => setBusy(false);
    img.src = src;
  };

  return (
    <div className="fixed inset-0 z-[90] grid place-items-center px-3 py-6" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label={cancelLabel} onClick={onCancel} className="backdrop-in absolute inset-0 h-full w-full cursor-default bg-[#0b1220]/60 backdrop-blur-[3px]" />
      <div className="menu-in relative w-full max-w-[540px] rounded-[28px] border border-[var(--border)] bg-[var(--surface)] p-5 shadow-[0_32px_80px_rgba(9,13,19,0.45)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold tracking-tight text-[var(--text)]">{title}</h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-[var(--dim)]">
              <Move size={13} aria-hidden="true" /> {hint}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label={cancelLabel}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--dim)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div
          ref={frameRef}
          className="crop-stage relative mt-4 w-full touch-none select-none overflow-hidden rounded-3xl bg-[var(--surface-2)]"
          style={{ aspectRatio: String(aspect) }}
          onPointerDown={(e) => {
            dragRef.current = { px: e.clientX, py: e.clientY, ox: off.x, oy: off.y };
            (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            setOff(clamp(d.ox + (e.clientX - d.px), d.oy + (e.clientY - d.py)));
          }}
          onPointerUp={() => { dragRef.current = null; }}
          onPointerCancel={() => { dragRef.current = null; }}
        >
          {src && (
            <img
              src={src}
              alt=""
              draggable={false}
              onLoad={(e) => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              className="absolute max-w-none"
              style={{
                width: dispW || undefined,
                height: dispH || undefined,
                transform: `translate(${off.x}px, ${off.y}px)`,
              }}
            />
          )}
          {/* Rule-of-thirds guides over the crop frame. */}
          <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            <span className="absolute inset-y-0 left-1/3 w-px bg-white/25" />
            <span className="absolute inset-y-0 left-2/3 w-px bg-white/25" />
            <span className="absolute inset-x-0 top-1/3 h-px bg-white/25" />
            <span className="absolute inset-x-0 top-2/3 h-px bg-white/25" />
          </div>
        </div>

        <label className="mt-4 flex items-center gap-3 text-sm font-bold text-[var(--text)]">
          <ZoomIn size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span className="sr-only">{title} — zoom</span>
          <input
            type="range"
            min={1}
            max={3}
            step={0.01}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            aria-label="Zoom"
            className="w-full accent-[#246bfd]"
          />
        </label>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-extrabold text-[var(--text)] transition hover:bg-[var(--surface-2)] active:scale-[0.98]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy || !nat}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 py-3 text-sm font-extrabold text-white transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
          >
            <Check size={16} aria-hidden="true" /> {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
