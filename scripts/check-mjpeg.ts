/**
 * Uji pemisah bagian MJPEG dan pemutar aliran `playMjpeg` untuk aplikasi desktop (web/lib/mjpeg.ts).
 * Deterministik, tanpa browser dan tanpa biaya model: bun run check:mjpeg
 */
import { createPartSplitter, playMjpeg } from "../web/lib/mjpeg.ts";
import { isLiveImageBroken } from "../web/components/LiveView.tsx";

// Framing yang sama dengan server/browser/live.ts: header pembuka, lalu tiap frame diikuti
// CRLF dan header bagian berikutnya.
const BOUNDARY = "frame";
const encode = (text: string) => new TextEncoder().encode(text);
const HEADER = encode(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\n\r\n`);
const TAIL = encode(`\r\n--${BOUNDARY}\r\nContent-Type: image/jpeg\r\n\r\n`);

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// Pembangkit acak tetap supaya hasil uji selalu sama.
let seed = 0x2f6e2b1;
function random(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 0x100000000;
}
function bytes(length: number): Uint8Array {
  return Uint8Array.from({ length }, () => Math.floor(random() * 256));
}

const frames: Uint8Array[] = [
  bytes(1),
  bytes(300),
  // Isi yang mirip batas tetapi bukan batas: tidak boleh memotong frame.
  concat([bytes(40), encode("\r\n--fram"), bytes(40), encode("\r\n-\r\n--fra-me"), bytes(5)]),
  concat([encode("\r\n"), bytes(64), encode("\r\n")]),
  bytes(70_000),
  bytes(2),
];

const stream = concat([encode("pembuka yang diabaikan\r\n"), HEADER, ...frames.flatMap((frame) => [frame, TAIL])]);

function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

let failures = 0;
function check(name: string, chunkSizes: (remaining: number) => number): void {
  const got: Uint8Array[] = [];
  const feed = createPartSplitter(BOUNDARY, (body) => got.push(body));
  for (let offset = 0; offset < stream.length; ) {
    const size = Math.max(1, Math.min(stream.length - offset, chunkSizes(stream.length - offset)));
    feed(stream.subarray(offset, offset + size));
    offset += size;
  }
  const ok = got.length === frames.length && got.every((body, index) => equal(body, frames[index]!));
  if (!ok) failures += 1;
  const detail = ok ? "" : ` — ${got.length}/${frames.length} frame, panjang: ${got.map((body) => body.length).join(",")}`;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail}`);
}

check("satu chunk utuh", (remaining) => remaining);
for (const size of [1, 2, 3, 7, 13, 64, 1000, 16_384]) check(`chunk ${size} byte`, () => size);
check("chunk acak 1–5000 byte", () => 1 + Math.floor(random() * 5000));

// Frame terakhir tanpa batas penutup belum boleh keluar: batasnya belum terlihat.
{
  const got: number[] = [];
  const feed = createPartSplitter(BOUNDARY, (body) => got.push(body.length));
  feed(concat([HEADER, bytes(10), TAIL, bytes(20)]));
  const ok = got.length === 1 && got[0] === 10;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} frame yang belum ditutup batas ditahan`);
}

// ---------- playMjpeg & isLiveImageBroken ----------
function passFail(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitUntil(condition: () => boolean, timeoutMs = 1_500): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (condition()) return true;
    await wait(5);
  }
  return condition();
}

function mjpegResponse(chunks: Uint8Array[], keepOpen = false): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (!keepOpen) controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": `application/octet-stream; boundary=${BOUNDARY}` },
  });
}

function createFakeImage(mode: "auto-load" | "manual" = "auto-load") {
  const history: string[] = [];
  let currentSrc = "";
  const img = {
    onload: null as (() => void) | null,
    onerror: null as (() => void) | null,
    get src() {
      return currentSrc;
    },
    set src(value: string) {
      currentSrc = value;
      history.push(value);
      if (mode === "auto-load") {
        queueMicrotask(() => img.onload?.());
      }
    },
  };
  return { img: img as unknown as HTMLImageElement, raw: img, history };
}

function withBlobSpy<T>(run: (blobs: { created: string[]; revoked: Set<string> }) => Promise<T>): Promise<T> {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const created: string[] = [];
  const revoked = new Set<string>();
  let seq = 0;
  URL.createObjectURL = () => {
    seq += 1;
    const id = `blob:test-${seq}`;
    created.push(id);
    return id;
  };
  URL.revokeObjectURL = (value: string) => {
    revoked.add(value);
  };
  return run({ created, revoked }).finally(() => {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  });
}

// 1. Auto-reconnect ketika fetch awal gagal (mis. TypeError: Load failed) atau 404 lalu berhasil.
await withBlobSpy(async ({ created, revoked }) => {
  const { img, raw } = createFakeImage("auto-load");
  const urls: string[] = [];
  let calls = 0;
  let frameEvents = 0;
  const abort = new AbortController();
  const fakeFetch: typeof fetch = (async (input) => {
    urls.push(String(input));
    calls += 1;
    if (calls === 1) throw new TypeError("Load failed");
    if (calls === 2) return new Response("", { status: 404 });
    return mjpegResponse([HEADER, bytes(12), TAIL], true);
  }) as typeof fetch;

  const task = playMjpeg("/api/tasks/T-1/live?t=1&raw=1", img, abort.signal, {
    retryDelayMs: 10,
    maxRetryDelayMs: 20,
    stallTimeoutMs: 5_000,
    fetchFn: fakeFetch,
    onFrame: () => {
      frameEvents += 1;
    },
  });

  const loaded = await waitUntil(() => frameEvents === 1);
  const srcBeforeAbort = raw.src;
  const aliveBeforeAbort = srcBeforeAbort !== "" && !revoked.has(srcBeforeAbort);
  abort.abort();
  await task;

  passFail(
    "playMjpeg menyambung ulang setelah fetch error dan 404 lalu memanggil onFrame",
    loaded &&
      calls === 3 &&
      urls[0] === "/api/tasks/T-1/live?t=1&raw=1" &&
      urls[1]?.includes("_r=1") === true &&
      urls[2]?.includes("_r=2") === true &&
      aliveBeforeAbort &&
      created.every((id) => revoked.has(id)),
    { loaded, calls, urls, aliveBeforeAbort, created, revoked: [...revoked] },
  );
});

// 2. Saat stream putus di tengah loading frame, blob loading tidak langsung di-revoke (tidak membuat <img> rusak) dan stream menyambung ulang.
await withBlobSpy(async ({ created, revoked }) => {
  const { img, raw } = createFakeImage("manual");
  let calls = 0;
  let frameEvents = 0;
  const abort = new AbortController();
  const fakeFetch: typeof fetch = (async () => {
    calls += 1;
    if (calls === 1) return mjpegResponse([HEADER, bytes(16), TAIL], false); // langsung EOF!
    return mjpegResponse([HEADER, bytes(24), TAIL], true);
  }) as typeof fetch;

  const task = playMjpeg("/api/tasks/T-2/live?t=1&raw=1", img, abort.signal, {
    retryDelayMs: 15,
    maxRetryDelayMs: 30,
    stallTimeoutMs: 5_000,
    fetchFn: fakeFetch,
    onFrame: () => {
      frameEvents += 1;
    },
  });

  await waitUntil(() => created.length === 1);
  // Stream 1 sudah EOF sementara frame 1 masih menunggu onload — blob tidak boleh di-revoke!
  await wait(25);
  const firstBlob = created[0]!;
  const notRevokedWhileLoading = !revoked.has(firstBlob) && raw.src === firstBlob;
  raw.onload?.();
  await waitUntil(() => created.length === 2);
  raw.onload?.();
  const secondBlob = created[1]!;
  const swappedCleanly = frameEvents === 2 && revoked.has(firstBlob) && !revoked.has(secondBlob) && raw.src === secondBlob;
  abort.abort();
  await task;

  passFail(
    "playMjpeg tidak me-revoke blob loading saat stream EOF dan pulih di koneksi ulang",
    notRevokedWhileLoading && swappedCleanly && calls >= 2 && revoked.has(secondBlob),
    { notRevokedWhileLoading, swappedCleanly, calls, frameEvents, created, revoked: [...revoked] },
  );
});

// 3. Jika frame baru gagal decode (onerror), frame baik terakhir dipertahankan (tidak jadi alt text rusak).
await withBlobSpy(async ({ created, revoked }) => {
  const { img, raw } = createFakeImage("manual");
  const abort = new AbortController();
  const fakeFetch: typeof fetch = (async () =>
    mjpegResponse([HEADER, bytes(10), TAIL, bytes(10), TAIL], true)) as typeof fetch;

  const task = playMjpeg("/api/tasks/T-3/live?t=1&raw=1", img, abort.signal, {
    retryDelayMs: 10,
    stallTimeoutMs: 5_000,
    fetchFn: fakeFetch,
  });

  await waitUntil(() => created.length === 1);
  const goodBlob = created[0]!;
  raw.onload?.();
  await waitUntil(() => created.length === 2);
  const badBlob = created[1]!;
  raw.onerror?.();

  const preservedGood = raw.src === goodBlob && revoked.has(badBlob) && !revoked.has(goodBlob);
  abort.abort();
  await task;

  passFail(
    "playMjpeg mempertahankan frame baik terakhir saat frame baru gagal decode (onerror)",
    preservedGood && revoked.has(goodBlob),
    { preservedGood, src: raw.src, goodBlob, badBlob, revoked: [...revoked] },
  );
});

// 4. Deteksi aliran macet (stallTimeoutMs) memutus fetch diam-diam dan menyambung ulang.
await withBlobSpy(async () => {
  const { img } = createFakeImage("auto-load");
  let calls = 0;
  let frameEvents = 0;
  const abort = new AbortController();
  const fakeFetch: typeof fetch = (async (_input, init) => {
    calls += 1;
    if (calls === 1) {
      // Koneksi diam selamanya setelah header tanpa mengirim frame (mirip koneksi mati diam-diam).
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(HEADER);
          init?.signal?.addEventListener(
            "abort",
            () => {
              try {
                controller.error(new DOMException("Aborted", "AbortError"));
              } catch {
                // sudah tertutup
              }
            },
            { once: true },
          );
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": `application/octet-stream; boundary=${BOUNDARY}` },
      });
    }
    return mjpegResponse([HEADER, bytes(20), TAIL], true);
  }) as typeof fetch;

  const task = playMjpeg("/api/tasks/T-4/live?t=1&raw=1", img, abort.signal, {
    retryDelayMs: 10,
    stallTimeoutMs: 40,
    fetchFn: fakeFetch,
    onFrame: () => {
      frameEvents += 1;
    },
  });

  const recovered = await waitUntil(() => frameEvents === 1, 1_000);
  abort.abort();
  await task;

  passFail("playMjpeg menyambung ulang otomatis ketika aliran macet tanpa byte", recovered && calls === 2, {
    recovered,
    calls,
    frameEvents,
  });
});

// 5. Decode timeout membuka antrean kalau onload/onerror tidak pernah dipanggil webview.
await withBlobSpy(async ({ created }) => {
  const { img, raw } = createFakeImage("manual");
  let frameEvents = 0;
  const abort = new AbortController();
  const fakeFetch: typeof fetch = (async () =>
    mjpegResponse([HEADER, bytes(10), TAIL, bytes(12), TAIL], true)) as typeof fetch;

  const task = playMjpeg("/api/tasks/T-5/live?t=1&raw=1", img, abort.signal, {
    retryDelayMs: 10,
    stallTimeoutMs: 5_000,
    decodeTimeoutMs: 30,
    fetchFn: fakeFetch,
    onFrame: () => {
      frameEvents += 1;
    },
  });

  // Frame 1 sengaja tidak pernah memanggil onload; setelah decodeTimeoutMs frame 2 harus tetap dicat.
  const paintedSecond = await waitUntil(() => created.length === 2, 1_000);
  raw.onload?.();
  abort.abort();
  await task;

  passFail(
    "playMjpeg membuka antrean lewat decodeTimeoutMs jika onload tidak pernah datang",
    paintedSecond && frameEvents === 1,
    { paintedSecond, frameEvents, created },
  );
});

// 6. Helper pendeteksi <img> rusak untuk pemulihan fokus jendela.
{
  passFail(
    "isLiveImageBroken mengenali elemen kosong/rusak vs gambar valid",
    isLiveImageBroken(null) === true &&
      isLiveImageBroken({ src: "", complete: true, naturalWidth: 0 }) === true &&
      isLiveImageBroken({ src: "blob:x", complete: false, naturalWidth: 0 }) === true &&
      isLiveImageBroken({ src: "blob:x", complete: true, naturalWidth: 0 }) === true &&
      isLiveImageBroken({ src: "blob:x", complete: true, naturalWidth: 1280 }) === false,
  );
}

if (failures > 0) {
  console.error(`\n${failures} uji gagal`);
  process.exit(1);
}
console.log("\nsemua uji lolos");
