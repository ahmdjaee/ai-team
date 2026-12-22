/**
 * Pemutar aliran MJPEG lewat fetch, untuk webview aplikasi desktop.
 *
 * Di browser biasa aliran `multipart/x-mixed-replace` cukup dipasang di `<img src>`. WebKitGTK juga
 * menampilkannya, tetapi tidak pernah menutup sambungannya — tidak saat `src` dikosongkan, tidak saat
 * elemennya dilepas — sehingga server terus menganggap ada penonton dan screencast bot tidak pernah
 * berhenti. fetch bisa dibatalkan dengan pasti, jadi di sana bagian-bagiannya dipisah sendiri dan
 * tiap frame dipasang ke `<img>` yang sama sebagai blob.
 *
 * WebKit memutus fetch ke respons bertipe multipart, jadi alirannya diminta dengan `?raw=1`: isi yang
 * sama, bertipe `application/octet-stream`, dengan batas bagian tetap di parameter `boundary`.
 */

function indexOf(buffer: Uint8Array, pattern: Uint8Array, from: number): number {
  const last = buffer.length - pattern.length;
  outer: for (let i = Math.max(0, from); i <= last; i += 1) {
    for (let j = 0; j < pattern.length; j += 1) {
      if (buffer[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const HEADER_END = new Uint8Array([13, 10, 13, 10]);

/**
 * Memisahkan aliran multipart menjadi badan tiap bagian. Sebuah bagian dianggap selesai begitu
 * batas berikutnya terlihat; server menulis batas itu tepat di belakang setiap frame.
 */
export function createPartSplitter(boundary: string, onPart: (body: Uint8Array) => void): (chunk: Uint8Array) => void {
  const open = new TextEncoder().encode(`--${boundary}`);
  const next = new TextEncoder().encode(`\r\n--${boundary}`);
  let buffer = new Uint8Array(0);
  // -1 = belum berada di dalam badan bagian; selain itu indeks awal badan di `buffer`.
  let body = -1;
  let scanned = 0;

  return (chunk) => {
    const merged = new Uint8Array(buffer.length + chunk.length);
    merged.set(buffer);
    merged.set(chunk, buffer.length);
    buffer = merged;

    for (;;) {
      if (body < 0) {
        const start = indexOf(buffer, open, 0);
        if (start < 0) {
          // Sisakan ekor yang mungkin awal batas yang terpotong di antara dua chunk.
          buffer = buffer.slice(Math.max(0, buffer.length - open.length));
          return;
        }
        const end = indexOf(buffer, HEADER_END, start + open.length);
        if (end < 0) {
          buffer = buffer.slice(start);
          return;
        }
        body = end + HEADER_END.length;
        scanned = body;
      }
      const stop = indexOf(buffer, next, scanned);
      if (stop < 0) {
        // Jangan memindai ulang byte yang sudah diperiksa pada chunk berikutnya.
        scanned = Math.max(body, buffer.length - next.length + 1);
        return;
      }
      if (stop > body) onPart(buffer.slice(body, stop));
      // Batas itu sekaligus pembuka bagian berikutnya (lewati CRLF di depannya).
      buffer = buffer.slice(stop + 2);
      body = -1;
    }
  };
}

export type PlayMjpegOptions = {
  /** Dipanggil setiap kali frame berhasil dimuat ke `image`. */
  onFrame?: () => void;
  /** Jeda awal sebelum menyambung ulang setelah aliran putus atau gagal (ms). */
  retryDelayMs?: number;
  /** Jeda maksimum antar percobaan sambung ulang (ms). */
  maxRetryDelayMs?: number;
  /** Batas diam tanpa byte dari server sebelum sambungan dianggap mati dan disambung ulang (ms). */
  stallTimeoutMs?: number;
  /** Batas tunggu decode satu frame sebelum antrean dibuka lagi (ms). */
  decodeTimeoutMs?: number;
  /** Override fetch (dipakai unit test). */
  fetchFn?: typeof fetch;
};

const DEFAULT_RETRY_DELAY_MS = 300;
const DEFAULT_MAX_RETRY_DELAY_MS = 5_000;
/** Heartbeat server datang tiap 10 detik; lebih dari 25 detik sunyi = koneksi mati diam-diam. */
const DEFAULT_STALL_TIMEOUT_MS = 25_000;
const DEFAULT_DECODE_TIMEOUT_MS = 5_000;

function withRetryParam(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  return `${url}${url.includes("?") ? "&" : "?"}_r=${attempt}`;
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

/**
 * Memutar aliran ke `image` sampai `signal` dibatalkan. Kalau sambungan putus, macet, atau gagal
 * (mis. setelah jendela desktop disembunyikan lalu dibuka lagi), ia menyambung ulang sendiri dengan
 * jeda eksponensial sambil mempertahankan frame terakhir yang berhasil tampil. Frame yang datang
 * saat frame sebelumnya masih didekode dilewati, kecuali yang terbaru — tampilan tidak pernah
 * tertinggal dari aliran.
 */
export async function playMjpeg(
  url: string,
  image: HTMLImageElement,
  signal: AbortSignal,
  options: PlayMjpegOptions = {},
): Promise<void> {
  if (signal.aborted) return;

  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
  const stallTimeoutMs = options.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;
  const decodeTimeoutMs = options.decodeTimeoutMs ?? DEFAULT_DECODE_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? fetch;

  let shown: string | undefined;
  let loading: string | undefined;
  let queued: Uint8Array | undefined;
  let decodeTimer: ReturnType<typeof setTimeout> | undefined;

  const clearDecodeTimer = () => {
    if (decodeTimer) clearTimeout(decodeTimer);
    decodeTimer = undefined;
  };

  const cleanupMedia = () => {
    clearDecodeTimer();
    image.onload = null;
    image.onerror = null;
    queued = undefined;
    const toRevoke = new Set<string>();
    if (shown) toRevoke.add(shown);
    if (loading) toRevoke.add(loading);
    shown = undefined;
    loading = undefined;
    for (const objectUrl of toRevoke) URL.revokeObjectURL(objectUrl);
  };

  // Blob frame yang sedang tampil baru dilepas saat pemutaran dibatalkan (elemen diganti atau
  // dilepas). Kalau sambungan putus sementara, frame terakhir tetap tampil sampai frame baru siap.
  signal.addEventListener("abort", cleanupMedia, { once: true });

  const paint = (frame: Uint8Array) => {
    if (signal.aborted) return;
    const next = URL.createObjectURL(new Blob([frame as BlobPart], { type: "image/jpeg" }));
    loading = next;
    clearDecodeTimer();

    const pumpQueued = () => {
      if (queued && !signal.aborted) {
        const pending = queued;
        queued = undefined;
        paint(pending);
      }
    };

    const onLoad = () => {
      if (loading !== next) return;
      clearDecodeTimer();
      loading = undefined;
      if (signal.aborted) {
        URL.revokeObjectURL(next);
        return;
      }
      if (shown && shown !== next) URL.revokeObjectURL(shown);
      shown = next;
      options.onFrame?.();
      pumpQueued();
    };

    const onError = () => {
      if (loading !== next) return;
      clearDecodeTimer();
      loading = undefined;
      URL.revokeObjectURL(next);
      // Pertahankan frame baik terakhir supaya <img> tidak berubah jadi teks alt rusak.
      if (shown && !signal.aborted) {
        image.onload = null;
        image.onerror = null;
        image.src = shown;
      }
      pumpQueued();
    };

    if (decodeTimeoutMs > 0) {
      decodeTimer = setTimeout(() => {
        if (loading !== next) return;
        decodeTimer = undefined;
        loading = undefined;
        if (signal.aborted) {
          URL.revokeObjectURL(next);
          return;
        }
        if (shown && shown !== next) URL.revokeObjectURL(shown);
        shown = next;
        pumpQueued();
      }, decodeTimeoutMs);
    }

    image.onload = onLoad;
    image.onerror = onError;
    image.src = next;
  };

  let attempt = 0;
  let fetchCount = 0;
  try {
    while (!signal.aborted) {
      const attemptAbort = new AbortController();
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      const cancelAttempt = () => {
        attemptAbort.abort();
        if (reader) void reader.cancel().catch(() => undefined);
      };
      signal.addEventListener("abort", cancelAttempt, { once: true });
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const armStall = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = stallTimeoutMs > 0 ? setTimeout(cancelAttempt, stallTimeoutMs) : undefined;
      };
      let gotFrame = false;

      try {
        armStall();
        const target = withRetryParam(url, fetchCount);
        fetchCount += 1;
        const response = await fetchFn(target, { signal: attemptAbort.signal, cache: "no-store" });
        const boundary = /boundary=("?)([^";]+)\1/i.exec(response.headers.get("content-type") ?? "")?.[2];
        if (response.ok && response.body && boundary) {
          armStall();
          const feed = createPartSplitter(boundary, (frame) => {
            gotFrame = true;
            attempt = 0;
            if (signal.aborted) return;
            if (loading) queued = frame;
            else paint(frame);
          });
          reader = response.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done || signal.aborted) break;
            if (value) {
              armStall();
              feed(value);
            }
          }
        }
      } catch {
        // Sambungan putus, macet, atau gagal sementara: lanjut ke percobaan ulang kecuali dibatalkan.
      } finally {
        if (stallTimer) clearTimeout(stallTimer);
        signal.removeEventListener("abort", cancelAttempt);
        if (reader) void reader.cancel().catch(() => undefined);
      }

      if (signal.aborted) break;
      const delay = gotFrame ? retryDelayMs : Math.min(maxRetryDelayMs, retryDelayMs * 2 ** attempt);
      if (!gotFrame) attempt += 1;
      await abortableWait(delay, signal);
    }
  } finally {
    signal.removeEventListener("abort", cleanupMedia);
    if (signal.aborted) cleanupMedia();
  }
}
