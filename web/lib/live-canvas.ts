/**
 * Pemutar aliran frame JPEG biner lewat WebSocket langsung ke `<canvas>`.
 *
 * Keunggulan dibanding MJPEG multipart di `<img>`:
 * - Berfungsi identik di Chrome, Firefox, dan WebKitGTK (aplikasi desktop) — menutup WS langsung
 *   menghentikan screencast tanpa trik `fetch` + `createPartSplitter` maupun churn `URL.createObjectURL`.
 * - Frame yang datang saat frame sebelumnya masih didekode dilewati (hanya frame TERBARU yang
 *   diantrekan), jadi tampilan tidak pernah tertinggal dari real-time dan frame akhir selalu tampil.
 * - Mendukung `createImageBitmap` (decode off-thread, `bitmap.close()` bebas kebocoran memori GPU)
 *   dengan fallback `HTMLImageElement` bila runtime webview tidak mendukungnya.
 */

export type DecodedFrame = {
  width: number;
  height: number;
  draw(ctx: CanvasRenderingContext2D): void;
  close(): void;
};

export type LiveCanvasSocket = {
  binaryType: BinaryType;
  onopen: ((ev: any) => void) | null;
  onmessage: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
  onclose: ((ev: any) => void) | null;
  close(): void;
};

export type PlayLiveCanvasOptions = {
  onFrame?: () => void;
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  /** Server mengirim `{"op":"hb"}` tiap 25 dtk; selama ini tanpa pesan apa pun = koneksi mati diam-diam. */
  stallTimeoutMs?: number;
  /** Override konstruktor WebSocket (untuk unit test). */
  createSocket?: (url: string) => LiveCanvasSocket;
  /** Override dekoder frame (untuk unit test tanpa browser). */
  decodeFrame?: (data: ArrayBuffer) => Promise<DecodedFrame>;
};

const DEFAULT_RETRY_DELAY_MS = 300;
const DEFAULT_MAX_RETRY_DELAY_MS = 5_000;
const DEFAULT_STALL_TIMEOUT_MS = 60_000;

export function liveStreamUrl(taskId: string): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/api/ws/live/${encodeURIComponent(taskId)}`;
}

/**
 * Belum ada frame yang tampak di `canvas`. Ukurannya tidak bisa dijadikan tanda (bawaannya 300×150, bukan 0), jadi yang
 * dilihat satu titik di tengah: frame JPEG selalu pekat, sedangkan canvas yang belum digambar atau kehilangan isinya
 * tembus pandang.
 */
export function isCanvasBlank(
  canvas: { width: number; height: number; getContext(id: "2d"): Pick<CanvasRenderingContext2D, "getImageData"> | null } | null,
): boolean {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return true;
  const middle = canvas.getContext("2d")?.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1);
  return !middle || middle.data[3] === 0;
}

async function decodeWithImage(blob: Blob): Promise<DecodedFrame> {
  const objectUrl = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("gagal decode JPEG"));
      img.src = objectUrl;
    });
    return {
      width: img.naturalWidth,
      height: img.naturalHeight,
      draw(ctx) {
        ctx.drawImage(img, 0, 0);
      },
      close() {
        URL.revokeObjectURL(objectUrl);
      },
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

async function defaultDecodeFrame(data: ArrayBuffer): Promise<DecodedFrame> {
  const blob = new Blob([data], { type: "image/jpeg" });
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw(ctx) {
          ctx.drawImage(bitmap, 0, 0);
        },
        close() {
          bitmap.close();
        },
      };
    } catch {
      // Fallback bila webview gagal decode lewat createImageBitmap
    }
  }
  return decodeWithImage(blob);
}

function abortableWait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const onAbort = () => {
      clearTimeout(timer);
      done();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function toArrayBuffer(data: unknown): Promise<ArrayBuffer | undefined> {
  if (data instanceof ArrayBuffer) return Promise.resolve(data);
  if (ArrayBuffer.isView(data)) {
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return Promise.resolve(view.slice().buffer);
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    return data.arrayBuffer();
  }
  return Promise.resolve(undefined);
}

/**
 * Sambungkan aliran WebSocket biner `/api/ws/live/:taskId` ke `<canvas>` hingga `signal` dibatalkan.
 * Frame terakhir tetap terpampang selama sambungan ulang sementara.
 */
export async function playLiveCanvas(
  url: string,
  canvas: { width: number; height: number; getContext(id: "2d"): CanvasRenderingContext2D | null },
  signal: AbortSignal,
  options: PlayLiveCanvasOptions = {},
): Promise<void> {
  if (signal.aborted) return;

  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  const stallTimeoutMs = options.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  const createSocket = options.createSocket ?? ((target) => new WebSocket(target));
  const decodeFrame = options.decodeFrame ?? defaultDecodeFrame;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let decoding = false;
  let queued: ArrayBuffer | undefined;

  const paint = async (buffer: ArrayBuffer): Promise<void> => {
    if (signal.aborted) return;
    decoding = true;
    let frame: DecodedFrame | undefined;
    try {
      frame = await decodeFrame(buffer);
      if (!signal.aborted && frame.width > 0 && frame.height > 0) {
        if (canvas.width !== frame.width) canvas.width = frame.width;
        if (canvas.height !== frame.height) canvas.height = frame.height;
        frame.draw(ctx);
        options.onFrame?.();
      }
    } catch {
      // Frame rusak dilewati; frame valid sebelumnya tetap terpampang di canvas.
    } finally {
      frame?.close();
      decoding = false;
      if (queued && !signal.aborted) {
        const next = queued;
        queued = undefined;
        void paint(next);
      }
    }
  };

  const enqueue = (buffer: ArrayBuffer) => {
    if (signal.aborted || buffer.byteLength === 0) return;
    if (decoding) queued = buffer;
    else void paint(buffer);
  };

  let attempt = 0;
  while (!signal.aborted) {
    let gotActivity = false;
    await new Promise<void>((resolve) => {
      let finished = false;
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      let ws: LiveCanvasSocket | undefined;

      const finish = () => {
        if (finished) return;
        finished = true;
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = undefined;
        signal.removeEventListener("abort", onAbort);
        if (ws) {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          try {
            ws.close();
          } catch {
            // sudah tertutup
          }
        }
        resolve();
      };

      const onAbort = () => {
        queued = undefined;
        finish();
      };
      signal.addEventListener("abort", onAbort, { once: true });

      const armStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = stallTimeoutMs > 0 ? setTimeout(finish, stallTimeoutMs) : undefined;
      };

      let sock: LiveCanvasSocket;
      try {
        sock = createSocket(url);
        sock.binaryType = "arraybuffer";
        ws = sock;
      } catch {
        finish();
        return;
      }

      armStall();
      sock.onopen = () => {
        if (finished) return;
        attempt = 0;
        armStall();
      };
      sock.onmessage = (event) => {
        if (finished || signal.aborted) return;
        armStall();
        if (typeof event.data === "string") {
          // Heartbeat teks `{"op":"hb"}` menandakan sambungan hidup walau halaman diam.
          gotActivity = true;
          return;
        }
        gotActivity = true;
        attempt = 0;
        void toArrayBuffer(event.data).then((buf) => {
          if (buf) enqueue(buf);
        });
      };
      sock.onerror = () => finish();
      sock.onclose = () => finish();
    });

    if (signal.aborted) break;
    const delay = gotActivity ? retryDelayMs : Math.min(maxRetryDelayMs, retryDelayMs * 2 ** attempt);
    if (!gotActivity) attempt += 1;
    await abortableWait(delay, signal);
  }
}
