import { memo, useEffect, useRef, useState } from "react";
import type { LiveState, StoredEvent } from "../api.ts";
import { isDesktop } from "../desktop.ts";
import { playMjpeg } from "../lib/mjpeg.ts";
import { requestControl } from "../realtime.ts";
import { Button } from "./Button.tsx";
import { FullscreenButton, useFullscreen } from "./FullscreenButton.tsx";
import { LiveControl } from "./LiveControl.tsx";
import { LiveOverlay } from "./LiveOverlay.tsx";

/** Aksi browser terakhir dari thread — tidak perlu data tambahan dari server. */
export function lastBrowserAction(events: StoredEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event?.type === "tool" && event.name.startsWith("mcp__browser__")) {
      const name = event.name.replace("mcp__browser__", "browser.");
      const input = JSON.stringify(event.input);
      return `${name} ${input === "{}" ? "" : input}`.trim();
    }
  }
  return undefined;
}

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
const BROWSER_RETRY_MS = 1_000;

/** Gambar dianggap belum/gagal tampil kalau belum punya `src` atau gagal didekode (`naturalWidth === 0`). */
export function isLiveImageBroken(
  element: Pick<HTMLImageElement, "src" | "complete" | "naturalWidth"> | null,
): boolean {
  return !element || !element.src || !element.complete || element.naturalWidth === 0;
}

/**
 * Tab Live. Keadaannya (`live`) didorong server lewat WebSocket — tidak ada polling. Gambarnya
 * aliran MJPEG biasa di <img> (hingga 60 fps; di aplikasi desktop dibaca lewat fetch, lihat
 * lib/mjpeg.ts), diputus saat tab browser disembunyikan supaya server tidak terus mengirim frame;
 * tanpa penonton screencast di Chromium berhenti sendiri.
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
  // Naikkan kunci secara sinkron saat transisi `false -> true` supaya tidak terjadi double-mount /
  // double-fetch ke server ketika jendela aplikasi dibuka kembali dari tray.
  const [prevConnected, setPrevConnected] = useState(connected);
  const [streamKey, setStreamKey] = useState(1);
  if (connected !== prevConnected) {
    setPrevConnected(connected);
    if (connected) setStreamKey((key) => key + 1);
  }

  const streamId = `${taskId}:${streamKey}`;
  const [readyStream, setReadyStream] = useState<string>();
  const frameReady = connected && readyStream === streamId;

  // Ambil alih: `mine` = tab ini yang memintanya. Kendali sungguhan dipegang server (per sambungan),
  // jadi begitu server melaporkan tidak ada yang memegang, tanda lokal ikut padam.
  const held = live.controlledSince !== undefined;
  const [mine, setMine] = useState(false);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlError, setControlError] = useState<string>();
  const controlling = held && mine;
  useEffect(() => {
    if (!held) setMine(false);
  }, [held]);
  // Pindah tugas / tutup tab Live sambil memegang kendali: kembalikan ke agen, jangan biarkan ia menunggu.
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

  const streamUrl = `/api/tasks/${encodeURIComponent(taskId)}/live?t=${streamKey}`;
  const image = useRef<HTMLImageElement>(null);
  const startedAt = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = undefined;
    }
    const element = image.current;
    if (!connected) return;
    startedAt.current = Date.now();
    if (isDesktop) {
      // WebKitGTK tidak pernah menutup aliran multipart di <img>; di aplikasi desktop alirannya
      // dibaca lewat fetch supaya bisa diputus dengan pasti.
      if (!element) return;
      const abort = new AbortController();
      void playMjpeg(`${streamUrl}&raw=1`, element, abort.signal, {
        onFrame: () => setReadyStream(streamId),
      });
      return () => abort.abort();
    }
    // Chrome tidak selalu memutus aliran multipart saat <img> dilepas dari DOM; src kosong memaksanya.
    return () => {
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = undefined;
      }
      if (element) element.src = "";
    };
  }, [streamUrl, streamId, connected]);

  // Di WebKitGTK (terutama Wayland), menyembunyikan lalu menampilkan jendela kadang tidak memicu
  // `visibilitychange` atau membuat permukaan <img> kosong; cek ulang saat jendela kembali fokus.
  useEffect(() => {
    if (!connected) return;
    const recoverIfBroken = () => {
      if (document.hidden) return;
      if (Date.now() - startedAt.current < FOCUS_RECONNECT_GRACE_MS) return;
      if (isLiveImageBroken(image.current)) {
        setStreamKey((key) => key + 1);
      }
    };
    window.addEventListener("focus", recoverIfBroken);
    window.addEventListener("pageshow", recoverIfBroken);
    return () => {
      window.removeEventListener("focus", recoverIfBroken);
      window.removeEventListener("pageshow", recoverIfBroken);
    };
  }, [connected]);

  const scheduleBrowserReconnect = () => {
    if (isDesktop || retryTimer.current) return;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = undefined;
      setStreamKey((key) => key + 1);
    }, BROWSER_RETRY_MS);
  };

  return (
    <div
      data-fullscreen={fullscreen ? "true" : undefined}
      className={fullscreen ? "fixed inset-0 z-40 flex flex-col bg-page px-4 py-3" : "flex h-full flex-col px-6 py-5"}
    >
      <div className="flex items-center gap-3 text-xs">
        <span
          className={`flex items-center gap-1.5 rounded px-2 py-0.5 ${
            live.active ? "bg-tag-red text-tag-red-ink" : "bg-hover text-muted"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${live.active ? "animate-pulse bg-tag-red-ink" : "bg-faint"}`} />
          {live.active ? "LIVE" : "tidak aktif"}
        </span>
        <span className="truncate font-mono text-muted" title={live.url}>
          {live.url ?? "—"}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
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
          {showStream && !isDesktop && (
            <a
              href={`/api/tasks/${encodeURIComponent(taskId)}/live`}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-line-strong px-2 py-1 text-ink hover:bg-hover"
            >
              Buka di tab baru
            </a>
          )}
          <FullscreenButton active={fullscreen} onToggle={toggleFullscreen} />
        </div>
      </div>

      {(held || controlError) && (
        <p
          className={`mt-2 rounded-lg px-3 py-1.5 text-xs ${
            controlError ? "bg-tag-red text-tag-red-ink" : "bg-tag-yellow text-tag-yellow-ink"
          }`}
        >
          {controlError
            ? `Tidak bisa mengubah kendali: ${controlError}`
            : controlling
              ? "Anda memegang kendali. Klik, gulung, dan ketik langsung di gambar; tool browser bot menunggu. Isi ketikan Anda tidak dikirim ke bot — hanya jumlah karakternya."
              : "Kendali browser sedang dipegang di tab lain; tool browser bot menunggu. Tekan Ambil alih untuk memindahkannya ke sini."}
        </p>
      )}

      <div className="relative mt-3 min-h-0 flex-1 overflow-hidden rounded-xl border border-line bg-sunken">
        {showStream ? (
          connected && (
            <>
              <img
                ref={image}
                key={streamId}
                src={isDesktop ? undefined : streamUrl}
                alt="Tampilan browser bot secara langsung"
                onLoad={isDesktop ? undefined : () => setReadyStream(streamId)}
                onError={isDesktop ? undefined : scheduleBrowserReconnect}
                className={`h-full w-full object-contain ${frameReady ? "" : "opacity-0"}`}
              />
              {!frameReady && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center px-6 text-center text-xs text-faint">
                  Menyambungkan tampilan live…
                </div>
              )}
              {live.active &&
                (controlling && live.viewport ? (
                  <LiveControl taskId={taskId} viewport={live.viewport} />
                ) : (
                  <LiveOverlay taskId={taskId} viewport={live.viewport} />
                ))}
            </>
          )
        ) : (
          <div className="grid h-full place-items-center px-6 text-center text-sm text-faint">
            <div>
              <p>Browser sedang tidak berjalan.</p>
              <p className="mt-1 text-xs text-faint">
                Panel ini menyala sendiri begitu bot membuka halaman. Hanya tugas QA dan UI/UX yang memakai browser.
              </p>
            </div>
          </div>
        )}
      </div>

      <p className="mt-2 truncate font-mono text-[11px] text-muted" title={lastAction}>
        {lastAction ? `aksi terakhir: ${lastAction}` : "belum ada aksi browser"}
      </p>
    </div>
  );
});
