// KYVA PWA — the install + push card.
//
// One component, two sizes: the full card lives in Mi cuenta (install
// KYVA as an app, turn push on/off per device, send a test alert, see
// how many devices are subscribed), and a compact banner tops the
// notification center, where the offer belongs contextually. All
// state is real: installability comes from the browser's own
// beforeinstallprompt, push state from the live PushSubscription and
// the server's subscription count.

import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bell, BellRing, CheckCircle2, Download, Send, Smartphone } from "lucide-react";
import { api } from "./api";
import { t } from "./i18n";
import {
  canInstall,
  disablePush,
  enablePush,
  getPushState,
  isIOS,
  isStandalone,
  onInstallAvailabilityChange,
  promptInstall,
  type PushState,
} from "./pwa";

export function AppInstallCard({ userId, compact = false }: { userId: number; compact?: boolean }) {
  const [installed, setInstalled] = useState<boolean>(() => isStandalone());
  const [installable, setInstallable] = useState<boolean>(() => canInstall());
  const [ios, setIos] = useState<boolean>(false);
  const [pushState, setPushState] = useState<PushState | null>(null);
  const [devices, setDevices] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refreshPush = async () => {
    const s = await getPushState(userId);
    setPushState(s.state);
    setDevices(s.devices);
  };

  useEffect(() => {
    setIos(isIOS());
    void refreshPush();
    const off = onInstallAvailabilityChange(() => {
      setInstalled(isStandalone());
      setInstallable(canInstall());
    });
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const test = useMutation({
    mutationFn: async () => await api.sendTestPush({ userId }),
    onSuccess: (r) => {
      if (r.devices === 0) setNotice(t("pwa.testNone"));
      else if (r.sent === 0) setNotice(t("pwa.testFailed"));
      else setNotice(t("pwa.testSent"));
    },
    onError: () => setNotice(t("pwa.testFailed")),
  });

  const onEnable = async () => {
    setBusy(true);
    setNotice("");
    try {
      await enablePush(userId);
    } catch (e) {
      if (e instanceof Error && e.message === "denied") setPushState("denied");
      else if (e instanceof Error && e.message === "unsupported") setPushState("unsupported");
    }
    await refreshPush();
    setBusy(false);
  };

  const onDisable = async () => {
    setBusy(true);
    setNotice("");
    try {
      await disablePush(userId);
    } catch {
      /* state refresh below reports the truth either way */
    }
    await refreshPush();
    setBusy(false);
  };

  const onInstall = async () => {
    const ok = await promptInstall();
    if (ok) setInstalled(true);
    setInstallable(canInstall());
  };

  if (compact) {
    // The banner steps aside once everything is already on: app
    // installed and this device subscribed — nothing left to offer.
    if (installed && pushState === "on") return null;
    if (pushState === "unsupported" || pushState === "denied") return null;
    return (
      <div className="mt-6 flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--accent)] bg-[var(--accent-soft)] p-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--surface)] text-[var(--accent)]">
          <BellRing size={19} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold text-[var(--text)]">{t("pwa.bannerTitle")}</span>
          <span className="block text-sm leading-snug text-[var(--dim)]">{t("pwa.bannerBody")}</span>
        </span>
        {pushState === "off" && (
          <button
            type="button"
            disabled={busy}
            onClick={onEnable}
            className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? t("pwa.working") : t("pwa.enable")}
          </button>
        )}
        {pushState === "on" && !installed && installable && (
          <button
            type="button"
            onClick={onInstall}
            className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90"
          >
            {t("pwa.install")}
          </button>
        )}
        {notice && <p className="w-full text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      </div>
    );
  }

  return (
    <section aria-labelledby="pwa-h" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <h2 id="pwa-h" className="flex items-center gap-2 text-lg font-extrabold text-[var(--text)]">
        <Smartphone size={18} className="text-[var(--accent)]" aria-hidden="true" /> {t("pwa.title")}
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{t("pwa.body")}</p>

      <div className="mt-4">
        {installed ? (
          <p className="flex items-start gap-2 rounded-lg bg-[var(--green-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--green)]" role="status">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {t("pwa.installed")}
          </p>
        ) : installable ? (
          <button
            type="button"
            onClick={onInstall}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white transition hover:opacity-90"
          >
            <Download size={16} aria-hidden="true" /> {t("pwa.install")}
          </button>
        ) : ios ? (
          <p className="rounded-lg bg-[var(--surface-2)] px-3 py-2.5 text-sm font-semibold leading-relaxed text-[var(--dim)]">{t("pwa.iosSteps")}</p>
        ) : null}
      </div>

      <div className="mt-5 border-t border-[var(--border)] pt-5">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-[var(--text)]">
          <Bell size={16} className="text-[var(--accent)]" aria-hidden="true" /> {t("pwa.pushTitle")}
        </h3>
        {pushState === "unsupported" && (
          <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-semibold leading-relaxed text-[var(--amber)]" role="note">{t("pwa.unsupported")}</p>
        )}
        {pushState === "denied" && (
          <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-semibold leading-relaxed text-[var(--amber)]" role="note">{t("pwa.denied")}</p>
        )}
        {(pushState === "on" || pushState === "off") && (
          <>
            <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-[var(--dim)]">
              <span className={`h-2.5 w-2.5 rounded-full ${pushState === "on" ? "bg-[var(--green)]" : "bg-[var(--faint)]"}`} aria-hidden="true" />
              {pushState === "on" ? t("pwa.pushOn") : t("pwa.pushOff")}
              {devices > 0 && <span>· {t("pwa.devices")} {devices}</span>}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {pushState === "off" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onEnable}
                  className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  <BellRing size={16} aria-hidden="true" /> {busy ? t("pwa.working") : t("pwa.enable")}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={test.isPending}
                    onClick={() => { setNotice(""); test.mutate(); }}
                    className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    <Send size={16} aria-hidden="true" /> {test.isPending ? t("pwa.testing") : t("pwa.test")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onDisable}
                    className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-bold text-[var(--red)] transition hover:opacity-80 disabled:opacity-50"
                  >
                    {t("pwa.disable")}
                  </button>
                </>
              )}
            </div>
          </>
        )}
        {notice && <p className="mt-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2.5 text-sm font-semibold text-[var(--accent-strong)]" role="status">{notice}</p>}
      </div>
    </section>
  );
}
