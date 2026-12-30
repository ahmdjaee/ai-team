import { memo, useEffect, useRef, useState } from "react";
import { api, type LiveState } from "../api.ts";
import { isDesktop } from "../desktop.ts";
import { lastBrowserAction } from "../lib/live-action.ts";
import { liveStreamUrl, playLiveCanvas } from "../lib/live-canvas.ts";
import { liveBrowserLabel, liveStatusText, liveTabLabel } from "../lib/live-label.ts";
import { requestControl, sendInput } from "../realtime.ts";
import { Button } from "./Button.tsx";
import { FullscreenButton, useFullscreen } from "./FullscreenButton.tsx";
import { LiveControl } from "./LiveControl.tsx";
import { LiveOverlay } from "./LiveOverlay.tsx";
import { GlobeIcon } from "./composer/ComposerIcons.tsx";
import { ArrowUpRightIcon } from "./SidebarIcons.tsx";
import { TabTools } from "./TabTools.tsx";
import { Tooltip } from "./Tooltip.tsx";

export { lastBrowserAction };

function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const onChange = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return hidden;
}

const FOCUS_RECONNECT_GRACE_MS = 1_000;

/** Gambar dianggap belum/gagal tampil kalau belum punya `src` atau gagal didekode (`naturalWidth === 0`). */
export function isLiveImageBroken(
  element: Pick<HTMLImageElement, "src" | "complete" | "naturalWidth"> | null,
): boolean {
  return !element || !element.src || !element.complete || element.naturalWidth === 0;
}

/** Normalisasi input URL di address bar takeover: tambahkan `http://` jika tanpa skema. */
export function normalizeTakeoverUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(trimmed)) {
    // Tolak skema non-http (javascript:, file:, data:, mailto:, dll.), tetapi biarkan host:port (mis. localhost:3000).
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))/.test(trimmed)) return undefined;
    candidate = `http://${trimmed}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * Tab Live. Keadaannya (`live`) didorong server lewat WebSocket `/api/ws`, sedangkan aliran gambar
 * diterima sebagai frame JPEG biner lewat WebSocket `/api/ws/live/:taskId` dan digambar langsung ke
 * `<canvas>` (identik di browser biasa dan desktop WebKitGTK, tanpa overhead multipart/blob churn).
 * Diputus otomatis saat tab disembunyikan sehingga screencast Chromium ikut mati.
 */
export const LiveView = memo(function LiveView({
  taskId,
  live,
  lastAction,
}: {
  taskId: string;
  live: LiveState;
  lastAction?: string;
}) {
  const showStream = live.active || Boolean(live.hasFrame);
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const hidden = useDocumentHidden();
  const connected = showStream && !hidden;
  const [prevConnected, setPrevConnected] = useState(connected);
  const [streamKey, setStreamKey] = useState(1);
  if (connected !== prevConnected) {
    setPrevConnected(connected);
    if (connected) setStreamKey((key) => key + 1);
  }

  const streamId = `${taskId}:${streamKey}`;
  const [readyStream, setReadyStream] = useState<string>();
  const frameReady = connected && readyStream === streamId;

  // Ambil alih: `mine` = tab ini yang memintanya. Kendali sungguhan dipegang server (per sambungan).
  const held = live.controlledSince !== undefined;
  const [mine, setMine] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlError, setControlError] = useState<string>();
  const controlling = held && mine;
  useEffect(() => {
    if (!held) setMine(false);
  }, [held]);

  const mineRef = useRef(false);
  mineRef.current = controlling;
  useEffect(
    () => () => {
      if (mineRef.current) void requestControl(taskId, "release");
    },
    [taskId],
  );
  const toggleControl = async () => {
    setControlBusy(true);
    setControlError(undefined);
    const action = controlling ? "release" : "take";
    const answer = await requestControl(taskId, action);
    setControlBusy(false);
    if (!answer.ok) setControlError(answer.error ?? "gagal");
    else setMine(action === "take");
  };

  // Toolbar takeover: address bar & simpan profil sesi (untuk SSO/2FA).
  const [urlDraft, setUrlDraft] = useState(live.url ?? "");
  const [urlFocused, setUrlFocused] = useState(false);
  useEffect(() => {
    if (!urlFocused) setUrlDraft(live.url ?? "");
  }, [live.url, urlFocused]);

  const [sessionOpen, setSessionOpen] = useState(false);
  const [sessionName, setSessionName] = useState("sso");
  const [sessionSaving, setSessionSaving] = useState(false);
  const [sessionFeedback, setSessionFeedback] = useState<{ ok: boolean; text: string }>();

  useEffect(() => {
    if (!controlling) {
      setSessionOpen(false);
      setSessionFeedback(undefined);
    }
  }, [controlling]);

  const submitUrl = (event: React.FormEvent) => {
    event.preventDefault();
    const target = normalizeTakeoverUrl(urlDraft);
    if (!target) return;
    sendInput(taskId, { t: "goto", url: target });
    setUrlDraft(target);
  };

  const saveSession = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = sessionName.trim();
    if (!trimmed) return;
    setSessionSaving(true);
    setSessionFeedback(undefined);
    try {
      const saved = await api.saveLiveSession(taskId, trimmed);
      setSessionFeedback({ ok: true, text: `Sesi “${saved.name}” tersimpan (${saved.cookies} cookie)` });
      setSessionOpen(false);
    } catch (error) {
      setSessionFeedback({ ok: false, text: error instanceof Error ? error.message : "Gagal menyimpan sesi" });
    } finally {
      setSessionSaving(false);
    }
  };

  const canvas = useRef<HTMLCanvasElement>(null);
  const startedAt = useRef(0);

  useEffect(() => {
    const element = canvas.current;
    if (!connected || !element) return;
    startedAt.current = Date.now();
    const abort = new AbortController();
    void playLiveCanvas(liveStreamUrl(taskId), element, abort.signal, {
      onFrame: () => setReadyStream(streamId),
    });
    return () => abort.abort();
  }, [taskId, streamId, connected]);

  // Di WebKitGTK (Wayland), permukaan <canvas> bisa kosong setelah jendela keluar dari tray:
  // sambungkan ulang bila fokus kembali dan belum ada frame tergambar.
  useEffect(() => {
    if (!connected) return;
    const recoverIfBlank = () => {
      if (document.hidden) return;
      if (Date.now() - startedAt.current < FOCUS_RECONNECT_GRACE_MS) return;
      const element = canvas.current;
      if (!element || element.width === 0 || element.height === 0) {
        setStreamKey((key) => key + 1);
      }
    };
    window.addEventListener("focus", recoverIfBlank);
    window.addEventListener("pageshow", recoverIfBlank);
    return () => {
      window.removeEventListener("focus", recoverIfBlank);
      window.removeEventListener("pageshow", recoverIfBlank);
    };
  }, [connected]);

  const tabLabel = liveTabLabel(live);
  const browser = <span className="whitespace-nowrap text-[11px] tabular-nums text-faint">{liveBrowserLabel(live)}</span>;
  const tools = (
    <>
      {live.active && (
        <Button
          variant={controlling ? "primary" : "secondary"}
          size="xs"
          disabled={controlBusy}
          onClick={() => void toggleControl()}
          title={
            controlling
              ? "Kembalikan browser ke bot; tool browser-nya lanjut dengan ringkasan apa yang Anda lakukan"
              : "Klik dan ketik sendiri di browser bot; tool browser bot menunggu sampai Anda menyerahkannya kembali"
          }
        >
          {controlling ? "Serahkan ke bot" : "Ambil alih"}
        </Button>
      )}
      <FullscreenButton active={fullscreen} onToggle={toggleFullscreen} />
    </>
  );

  return (
    <div
      data-fullscreen={fullscreen ? "true" : undefined}
      className={fullscreen ? "fixed inset-0 z-40 flex flex-col bg-page px-4 py-3" : "flex h-full flex-col px-6 pb-3 pt-2"}
    >
      {/* Layar penuh menutupi baris alat, jadi isinya pindah ke baris sendiri di dalamnya. */}
      {fullscreen ? (
        <div className="mb-3 flex items-center justify-end gap-2">
          {browser}
          {tools}
        </div>
      ) : (
        <TabTools end={tools}>{browser}</TabTools>
      )}

      {(held || controlError) && (
        <p
          className={`mb-3 rounded-lg px-3 py-2 text-xs ${
            controlError ? "bg-tag-red text-tag-red-ink" : "bg-tag-yellow text-tag-yellow-ink"
          }`}
        >
          {controlError
            ? `Tidak bisa mengubah kendali: ${controlError}`
            : controlling
              ? "Anda memegang kendali (kualitas gambar ditingkatkan). Klik, gulung, dan ketik langsung di layar; tool browser bot menunggu. Isi ketikan Anda tidak dikirim ke bot — hanya jumlah karakternya."
              : "Kendali browser sedang dipegang di tab lain; tool browser bot menunggu. Tekan Ambil alih untuk memindahkannya ke sini."}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line">
        {controlling && live.active ? (
          <div
            data-takeover-toolbar
            className="flex min-h-10 shrink-0 flex-wrap items-center gap-1.5 border-b border-line bg-panel px-2 py-1.5 text-xs"
          >
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => sendInput(taskId, { t: "nav", action: "back" })}
                title="Kembali (Back)"
                aria-label="Kembali"
                className="grid h-7 w-7 place-items-center rounded-md border border-line bg-page text-ink hover:bg-hover"
              >
                ←
              </button>
              <button
                type="button"
                onClick={() => sendInput(taskId, { t: "nav", action: "forward" })}
                title="Maju (Forward)"
                aria-label="Maju"
                className="grid h-7 w-7 place-items-center rounded-md border border-line bg-page text-ink hover:bg-hover"
              >
                →
              </button>
              <button
                type="button"
                onClick={() => sendInput(taskId, { t: "nav", action: "reload" })}
                title="Muat ulang halaman (Reload)"
                aria-label="Muat ulang"
                className="grid h-7 w-7 place-items-center rounded-md border border-line bg-page text-ink hover:bg-hover"
              >
                ↻
              </button>
            </div>
            <form onSubmit={submitUrl} className="flex min-w-[12rem] flex-1 items-center gap-1.5">
              <input
                type="text"
                value={urlDraft}
                onChange={(event) => setUrlDraft(event.target.value)}
                onFocus={() => setUrlFocused(true)}
                onBlur={() => setUrlFocused(false)}
                placeholder="https://…"
                aria-label="URL browser"
                className="h-7 min-w-0 flex-1 rounded-md border border-line bg-page px-2 font-mono text-xs text-ink outline-none focus:border-accent"
              />
              <Button type="submit" variant="secondary" size="xs">
                Buka
              </Button>
            </form>
            {sessionOpen ? (
              <form onSubmit={(event) => void saveSession(event)} className="flex shrink-0 items-center gap-1">
                <input
                  type="text"
                  value={sessionName}
                  onChange={(event) => setSessionName(event.target.value)}
                  placeholder="nama profil, mis. admin"
                  aria-label="Nama profil sesi"
                  maxLength={40}
                  autoFocus
                  className="h-7 w-36 rounded-md border border-line bg-page px-2 font-mono text-[11px] text-ink outline-none focus:border-accent"
                />
                <Button type="submit" variant="primary" size="xs" disabled={sessionSaving || !sessionName.trim()}>
                  {sessionSaving ? "Menyimpan…" : "Simpan"}
                </Button>
                <Button type="button" variant="ghost" size="xs" onClick={() => setSessionOpen(false)}>
                  Batal
                </Button>
              </form>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  setSessionFeedback(undefined);
                  setSessionOpen(true);
                }}
                title="Simpan cookie & login browser sekarang ke project supaya tugas QA berikutnya bisa langsung memakainya tanpa login ulang"
              >
                Simpan sesi
              </Button>
            )}
            {sessionFeedback && (
              <span
                className={`shrink-0 rounded px-2 py-0.5 text-[10.5px] ${
                  sessionFeedback.ok ? "bg-tag-green text-tag-green-ink" : "bg-tag-red text-tag-red-ink"
                }`}
              >
                {sessionFeedback.text}
              </span>
            )}
          </div>
        ) : (
          <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-line bg-panel pl-3 pr-1.5 text-[11px] text-muted">
            <GlobeIcon className="h-3.5 w-3.5 shrink-0 text-faint" />
            <span className="min-w-0 flex-1 truncate font-mono" title={live.url}>
              {live.url ?? "—"}
            </span>
            {tabLabel && <span className="shrink-0 tabular-nums text-faint">{tabLabel}</span>}
            {showStream && !isDesktop && (
              <Tooltip label="Buka di tab baru" side="bottom">
                <a
                  href={`/api/tasks/${encodeURIComponent(taskId)}/live`}
                  target="_blank"
                  rel="noreferrer"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink"
                >
                  <ArrowUpRightIcon className="h-3.5 w-3.5" />
                </a>
              </Tooltip>
            )}
          </div>
        )}

        <div className="relative min-h-0 flex-1 overflow-hidden bg-sunken">
          {showStream ? (
            connected && (
              <>
                <canvas
                  ref={canvas}
                  key={streamId}
                  aria-label="Tampilan browser bot secara langsung"
                  className={`h-full w-full object-contain ${frameReady ? "" : "opacity-0"}`}
                />
                {!frameReady && (
                  <div className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-[11px] text-faint">
                    Menyambungkan tampilan live…
                  </div>
                )}
                {live.active &&
                  (controlling && live.viewport ? (
                    <LiveControl taskId={taskId} viewport={live.viewport} />
                  ) : (
                    <LiveOverlay taskId={taskId} viewport={live.viewport} url={live.url} />
                  ))}
              </>
            )
          ) : (
            <div className="grid h-full place-items-center px-6 text-center text-sm text-faint">
              <div>
                <p>Browser sedang tidak berjalan.</p>
                <p className="mt-1 text-[11px] text-faint">
                  Panel ini menyala sendiri begitu bot membuka halaman. Hanya tugas QA dan UI/UX yang memakai browser.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="mt-2 flex h-7 shrink-0 items-center gap-2.5 text-[11px] text-muted">
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${live.active ? "bg-live-dot motion-safe:animate-pulse" : "bg-line-strong"}`}
        />
        <span className="min-w-0 truncate" title={lastAction}>
          {liveStatusText(lastAction)}
        </span>
      </div>
    </div>
  );
});
