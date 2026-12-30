import { useEffect, useRef, useState } from "react";
import { api, type BrowserSessionMeta, type LiveState } from "../api.ts";
import { liveStreamUrl, playLiveCanvas } from "../lib/live-canvas.ts";
import { requestControl, sendInput, subscribe } from "../realtime.ts";
import { FIELD_HELP, FIELD_INPUT_MONO, FIELD_LABEL, noticeClass } from "../lib/project-form.ts";
import { Button } from "./Button.tsx";
import { LiveControl } from "./LiveControl.tsx";
import { normalizeTakeoverUrl } from "./LiveView.tsx";
import { Tooltip } from "./Tooltip.tsx";

/**
 * Dialog browser interaktif untuk login manual (SSO, 2FA, captcha, multi-peran) lalu menyimpan
 * cookie & localStorage sebagai profil sesi project.
 *
 * Sengaja lebih lebar dari dialog lain (480 px): halaman login tampil dan dikendalikan di dalamnya, dan
 * pada 480 px teksnya tidak terbaca.
 */
export function SessionCaptureDialog({
  projectId,
  initialUrl,
  initialProfile,
  onSaved,
  onClose,
}: {
  projectId: string;
  initialUrl?: string;
  /** Jika diisi, sesi dimulai dari profil yang sudah ada (mis. untuk memperbarui login). */
  initialProfile?: string;
  onSaved: (session: BrowserSessionMeta) => void;
  onClose: () => void;
}) {
  const [captureId, setCaptureId] = useState<string>();
  const [live, setLive] = useState<LiveState>({ active: false });
  const [starting, setStarting] = useState(true);
  const [error, setError] = useState<string>();
  const [frameReady, setFrameReady] = useState(false);
  const [controlling, setControlling] = useState(false);

  const [urlDraft, setUrlDraft] = useState(initialUrl ?? "");
  const [urlFocused, setUrlFocused] = useState(false);
  const [profileName, setProfileName] = useState(initialProfile ?? "admin");
  const [saving, setSaving] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const captureRef = useRef<string | undefined>(undefined);
  const closedRef = useRef(false);

  useEffect(() => {
    if (!urlFocused && live.url && live.url !== "about:blank") {
      setUrlDraft(live.url);
    }
  }, [live.url, urlFocused]);

  // Mulai browser interaktif saat dialog dibuka, tutup otomatis saat dialog dilepas.
  useEffect(() => {
    let active = true;
    closedRef.current = false;
    setStarting(true);
    setError(undefined);

    void api
      .startSessionCapture(projectId, { url: initialUrl, profile: initialProfile })
      .then((started) => {
        if (!active) {
          void api.stopSessionCapture(projectId, started.captureId).catch(() => undefined);
          return;
        }
        captureRef.current = started.captureId;
        setCaptureId(started.captureId);
        setLive(started.live);
        setStarting(false);
      })
      .catch((cause: Error) => {
        if (!active) return;
        setError(cause.message || "Gagal membuka browser login.");
        setStarting(false);
      });

    const stopNow = () => {
      const id = captureRef.current;
      if (!id || closedRef.current) return;
      closedRef.current = true;
      captureRef.current = undefined;
      void fetch(`/api/projects/${encodeURIComponent(projectId)}/sessions/capture/${encodeURIComponent(id)}`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => undefined);
    };

    window.addEventListener("beforeunload", stopNow);
    return () => {
      active = false;
      window.removeEventListener("beforeunload", stopNow);
      stopNow();
    };
  }, [projectId, initialUrl, initialProfile]);

  // Berlangganan status Live dan ambil kendali otomatis segera setelah tersambung.
  useEffect(() => {
    if (!captureId) return;
    let alive = true;
    const take = () => {
      void requestControl(captureId, "take").then((answer) => {
        if (!alive) return;
        if (answer.ok) setControlling(true);
        else if (answer.error) setError(answer.error);
      });
    };
    const off = subscribe<LiveState & { type: "live" }>(
      `capture:${captureId}`,
      (event) => {
        if (event.type === "live") setLive(event);
      },
      { onReady: take },
    );
    return () => {
      alive = false;
      off();
      void requestControl(captureId, "release");
    };
  }, [captureId]);

  // Streaming frame JPEG biner ke <canvas>.
  useEffect(() => {
    const element = canvasRef.current;
    if (!captureId || !element) return;
    setFrameReady(false);
    const abort = new AbortController();
    void playLiveCanvas(liveStreamUrl(captureId), element, abort.signal, {
      onFrame: () => setFrameReady(true),
    });
    return () => abort.abort();
  }, [captureId]);

  const handleClose = () => {
    const id = captureRef.current;
    if (id && !closedRef.current) {
      closedRef.current = true;
      captureRef.current = undefined;
      void api.stopSessionCapture(projectId, id).catch(() => undefined);
    }
    onClose();
  };

  const submitUrl = (event: React.FormEvent) => {
    event.preventDefault();
    if (!captureId) return;
    const target = normalizeTakeoverUrl(urlDraft);
    if (!target) return;
    sendInput(captureId, { t: "goto", url: target });
    setUrlDraft(target);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    const id = captureRef.current;
    const name = profileName.trim();
    if (!id || !name || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const result = await api.saveSessionCapture(projectId, id, { name, close: true });
      closedRef.current = true;
      captureRef.current = undefined;
      onSaved(result.session);
    } catch (cause) {
      setError((cause as Error).message || "Gagal menyimpan profil sesi.");
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Login dan simpan profil sesi browser"
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
      // Klik yang meleset ke latar tidak boleh membuang login yang sedang berjalan; menutup hanya lewat ✕ atau Batal.
    >
      <div
        className="flex h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-line bg-raised shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 px-6 pb-3 pt-5">
          <div className="min-w-0">
            <h3 className="truncate text-[13px] font-semibold text-ink">
              {initialProfile ? `Perbarui sesi “${initialProfile}”` : "Login & simpan profil sesi"}
            </h3>
            <p className="mt-1 text-xs leading-5 text-muted">
              Login di layar di bawah, lalu simpan agar bot QA &amp; UI/UX bisa langsung memakainya.
            </p>
          </div>
          <Tooltip label="Tutup">
            <button
              type="button"
              onClick={handleClose}
              aria-label="Tutup dialog login sesi"
              className="-mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <svg viewBox="0 0 12 12" fill="none" aria-hidden="true" className="h-3 w-3">
                <path d="m2 2 8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          </Tooltip>
        </header>

        {/* Bilah navigasi browser */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-6 pb-3 text-xs">
          <div className="flex shrink-0 items-center gap-1">
            <Tooltip label="Kembali">
              <button
                type="button"
                disabled={!captureId || !controlling}
                onClick={() => captureId && sendInput(captureId, { t: "nav", action: "back" })}
                aria-label="Kembali"
                className="grid h-7 w-7 place-items-center rounded-md text-muted hover:text-ink hover:bg-hover disabled:opacity-40"
              >
                ←
              </button>
            </Tooltip>
            <Tooltip label="Maju">
              <button
                type="button"
                disabled={!captureId || !controlling}
                onClick={() => captureId && sendInput(captureId, { t: "nav", action: "forward" })}
                aria-label="Maju"
                className="grid h-7 w-7 place-items-center rounded-md text-muted hover:text-ink hover:bg-hover disabled:opacity-40"
              >
                →
              </button>
            </Tooltip>
            <Tooltip label="Muat ulang">
              <button
                type="button"
                disabled={!captureId || !controlling}
                onClick={() => captureId && sendInput(captureId, { t: "nav", action: "reload" })}
                aria-label="Muat ulang"
                className="grid h-7 w-7 place-items-center rounded-md text-muted hover:text-ink hover:bg-hover disabled:opacity-40"
              >
                ↻
              </button>
            </Tooltip>
          </div>
          <form onSubmit={submitUrl} className="flex min-w-[14rem] flex-1 items-center gap-1.5">
            <input
              type="text"
              value={urlDraft}
              onChange={(event) => setUrlDraft(event.target.value)}
              onFocus={() => setUrlFocused(true)}
              onBlur={() => setUrlFocused(false)}
              placeholder="https://staging.contoh.id/login"
              aria-label="URL halaman login"
              className="h-7 min-w-0 flex-1 rounded-md border border-line-strong bg-page px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
            <Button type="submit" variant="secondary" size="xs" disabled={!captureId || !controlling}>
              Buka
            </Button>
          </form>
        </div>

        {error && (
          <p className={`mx-6 my-3 ${noticeClass("err")}`}>{error}</p>
        )}

        {/* Layar browser interaktif */}
        <div className="relative min-h-0 flex-1 overflow-hidden bg-sunken">
          {starting ? (
            <div className="grid h-full place-items-center px-6 text-center text-xs text-muted">
              Menyiapkan browser Chromium…
            </div>
          ) : captureId ? (
            <>
              <canvas
                ref={canvasRef}
                aria-label="Browser login interaktif"
                className={`h-full w-full object-contain ${frameReady ? "" : "opacity-0"}`}
              />
              {!frameReady && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-xs text-faint">
                  Memuat tampilan browser…
                </div>
              )}
              {controlling && live.viewport && <LiveControl taskId={captureId} viewport={live.viewport} />}
            </>
          ) : (
            <div className="grid h-full place-items-center px-6 text-center text-xs text-muted">
              Browser tidak aktif.
            </div>
          )}
        </div>

        {/* Footer: nama profil & simpan */}
        <form
          onSubmit={(event) => void handleSave(event)}
          className="flex flex-wrap items-end gap-4 border-t border-line px-6 py-4"
        >
          <div className="min-w-0 flex-1 basis-64">
            <label className="block max-w-72">
              <span className={FIELD_LABEL}>Nama profil</span>
              <input
                type="text"
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
                placeholder="mis. admin, staff, sso"
                maxLength={40}
                disabled={saving}
                spellCheck={false}
                className={FIELD_INPUT_MONO}
              />
            </label>
            <p className={FIELD_HELP}>Cookie &amp; localStorage disimpan lokal (chmod 0600); bot tidak pernah bisa membaca nilainya.</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" type="button" variant="secondary" onClick={handleClose} disabled={saving}>
              Batal
            </Button>
            <Button size="sm" type="submit" disabled={!captureId || !profileName.trim() || saving}>
              {saving ? "Menyimpan…" : "Simpan sesi"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
