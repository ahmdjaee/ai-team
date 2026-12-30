/**
 * Uji peningkatan QA Live Browser Fase 3:
 * - Frame dedup + WebSocket biner `/api/ws/live/:taskId` + backpressure + `<canvas>` player (`playLiveCanvas`)
 * - Adaptive screencast quality + toolbar takeover (`nav`, `goto`, `saveBrowserSessionFor` tanpa deadlock)
 * - Generator & preview `.xlsx` OOXML (termasuk `sharedStrings`, rich-text, sparse columns, `sizeKb`, HTML palsu)
 * - Multi-tab (`tabs`, `open({ newTab: true })`, `click({ keepPopup: true })`, auto-switch saat popup tutup diri, batas 4 tab)
 * - Profil sesi login (`session` memory & project `storageState`, `0600`, pagar `Read`/`Write`/`Bash`)
 * - Annotated `view` (`overlay: "grid"` & `overlay: "refs"`, pembersihan DOM & isolasi screencast)
 *
 * Deterministik, Chromium sungguhan, tanpa model dan tanpa menyentuh data asli: bun run check:browser-v3
 */
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { chromium } from "playwright";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-v3-"));
process.env.DATA_DIR = sandbox;
process.env.WORKSPACE_DIR = join(sandbox, "workspace");
process.env.PORT = "4320";

const { CONFIG, ensureDirs } = await import("../server/config.ts");
ensureDirs();
const { LiveHub, live } = await import("../server/browser/live.ts");
const { control } = await import("../server/browser/control.ts");
const {
  BrowserSession,
  castProfileFor,
  createBrowserServer,
  ownerInput,
  saveBrowserSessionFor,
} = await import("../server/browser/mcp.ts");
const { makeXlsx, previewXlsx } = await import("../server/browser/xlsx.ts");
const { attachRealtime } = await import("../server/realtime.ts");
const { createProject, deleteProject } = await import("../server/projects.ts");
const { createTask, taskDir } = await import("../server/tasks.ts");
const { classifyCommand } = await import("../server/policy.ts");
const { protectedCommandPaths } = await import("../server/protected.ts");
const { decideTool } = await import("../server/engines/antigravity/permissions.ts");
const { isCanvasBlank, playLiveCanvas } = await import("../web/lib/live-canvas.ts");
const { normalizeTakeoverUrl } = await import("../web/components/LiveView.tsx");
const { toolPhrase } = await import("../web/activity.ts");

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate: () => boolean | Promise<boolean>, ms = 2_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await predicate()) return true;
    await wait(10);
  }
  return await predicate();
}

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> };
type ToolServer = { instance: { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<ToolResult> }> } };
const textOf = (result: ToolResult) =>
  result.content
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");

class FakeMjpegViewer extends EventEmitter {
  readonly chunks: Buffer[] = [];
  writableLength = 0;
  write(chunk: Buffer): boolean {
    this.chunks.push(chunk);
    return true;
  }
}

const fakeJpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(600, n), Buffer.from([0xff, 0xd9])]);

// ---------- 1. LiveHub frame dedup + binary WS + playLiveCanvas ----------
{
  const hub = new LiveHub({ idleGraceMs: 30 });
  const demands: boolean[] = [];
  hub.onDemand("T-DEDUP", (watched) => demands.push(watched));
  hub.setState("T-DEDUP", { active: true });

  const binaryReceived: Buffer[] = [];
  const offBin = hub.subscribeBinary("T-DEDUP", { send: (buf) => binaryReceived.push(buf) });
  const mjpeg = new FakeMjpegViewer();
  const offMjpeg = hub.subscribe("T-DEDUP", mjpeg);

  const first = hub.publishFrame("T-DEDUP", fakeJpeg(1));
  const dup = hub.publishFrame("T-DEDUP", fakeJpeg(1));
  const second = hub.publishFrame("T-DEDUP", fakeJpeg(2));

  check(
    "L1 LiveHub dedup melewati frame identik saat segar, tetap kirim frame baru",
    first === true && dup === false && second === true && binaryReceived.length === 2 && mjpeg.chunks.length === 3,
    { first, dup, second, bin: binaryReceived.length, mjpeg: mjpeg.chunks.length },
  );

  // Berbagi onDemand: MJPEG keluar sementara binary tetap aktif → screencast tidak mati.
  offMjpeg();
  await wait(50);
  check("L2 onDemand tetap menyala selama penonton biner masih aktif", demands.join() === "true" && hub.viewerCount("T-DEDUP") === 1, demands);

  offBin();
  await wait(50);
  check("L2b penonton terakhir pergi → onDemand mati setelah jeda", demands.join() === "true,false", demands);

  // Setelah idle (fresh dibersihkan), frame dengan byte sama tetap dikirim ke penonton baru.
  const afterIdle: Buffer[] = [];
  const offAfter = hub.subscribeBinary("T-DEDUP", { send: (buf) => afterIdle.push(buf) });
  const resent = hub.publishFrame("T-DEDUP", fakeJpeg(2));
  check("L1b sesudah idle frame segar selalu dikirim walau byte sama dengan frame lama", resent === true && afterIdle.length === 1);
  offAfter();

  // Backpressure pada penonton biner: lewati frame saat antrean penuh, kirim frame TERBARU begitu surut.
  const slowFrames: Buffer[] = [];
  let backlog = 2 * 1024 * 1024;
  const offSlow = hub.subscribeBinary("T-SLOW", {
    get bufferedAmount() {
      return backlog;
    },
    send: (buf) => slowFrames.push(buf),
  });
  hub.setState("T-SLOW", { active: true });
  hub.publishFrame("T-SLOW", fakeJpeg(10));
  hub.publishFrame("T-SLOW", fakeJpeg(11));
  hub.publishFrame("T-SLOW", fakeJpeg(12));
  const whileBacklogged = slowFrames.length;
  backlog = 0;
  await waitFor(() => slowFrames.length === 1, 500);
  check(
    "L3 backpressure penonton biner melewatkan frame menumpuk lalu mengirim frame terbaru begitu surut",
    whileBacklogged === 0 && slowFrames.length === 1 && slowFrames[0]!.equals(fakeJpeg(12)),
    { whileBacklogged, got: slowFrames.length },
  );
  offSlow();
}

// L4: WebSocket biner `/api/ws/live/:taskId` lewat server realtime sungguhan
{
  const proj = createProject({ name: "Uji live WS" });
  const t = createTask({ title: "ws live", description: "uji", role: "qa", projectId: proj.id });
  const srv = createServer();
  const rt = attachRealtime(srv);
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = (srv.address() as AddressInfo).port;

  const openWs = (path: string, headers?: Record<string, string>) =>
    new Promise<{ opened: boolean; ws: WebSocket; frames: Buffer[] }>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers } as never);
      ws.binaryType = "arraybuffer";
      const frames: Buffer[] = [];
      ws.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) frames.push(Buffer.from(ev.data));
      };
      ws.onopen = () => resolve({ opened: true, ws, frames });
      ws.onerror = () => resolve({ opened: false, ws, frames });
    });

  const evil = await openWs(`/api/ws/live/${t.id}`, { Origin: "http://evil.example" });
  const missing = await openWs("/api/ws/live/T-TIDAK-ADA", { Origin: "http://127.0.0.1:4320" });
  const valid = await openWs(`/api/ws/live/${t.id}`, { Origin: "http://127.0.0.1:4320" });

  live.setState(t.id, { active: true });
  live.publishFrame(t.id, fakeJpeg(7));
  live.publishFrame(t.id, fakeJpeg(7)); // dedup
  live.publishFrame(t.id, fakeJpeg(8));
  await waitFor(() => valid.frames.length >= 2, 1_000);

  check(
    "L4 /api/ws/live/:taskId menolak Origin asing & tugas tak dikenal, dan mengalirkan JPEG biner murni",
    !evil.opened &&
      !missing.opened &&
      valid.opened &&
      valid.frames.length === 2 &&
      valid.frames[0]!.equals(fakeJpeg(7)) &&
      valid.frames[1]!.equals(fakeJpeg(8)),
    { evil: evil.opened, missing: missing.opened, valid: valid.opened, count: valid.frames.length },
  );
  valid.ws.close();
  rt.close();
  srv.close();
}

// L4: canvas yang belum digambar (300×150 tembus pandang) dikenali sebagai kosong, supaya disambung ulang
{
  const canvasOf = (width: number, height: number, alpha: number) => ({
    width,
    height,
    getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, alpha]) }) as unknown as ImageData }),
  });
  check(
    "L4 isCanvasBlank: belum digambar = kosong, frame hitam pekat = terisi",
    isCanvasBlank(null) && isCanvasBlank(canvasOf(0, 0, 255)) && isCanvasBlank(canvasOf(300, 150, 0)) && !isCanvasBlank(canvasOf(1280, 800, 255)),
  );
}

// L5: Unit test `playLiveCanvas` (coalescing frame, heartbeat, reconnect, cleanup)
{
  const drawn: number[] = [];
  let closedBitmaps = 0;
  let frameCallbacks = 0;
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage: () => undefined }) as unknown as CanvasRenderingContext2D,
  };
  const sockets: Array<{
    binaryType: BinaryType;
    onopen: ((ev: any) => void) | null;
    onmessage: ((ev: any) => void) | null;
    onerror: ((ev: any) => void) | null;
    onclose: ((ev: any) => void) | null;
    closed: boolean;
    close(): void;
  }> = [];
  const pendingDecodes: Array<() => void> = [];

  const abort = new AbortController();
  const run = playLiveCanvas("ws://127.0.0.1/api/ws/live/T-X", fakeCanvas, abort.signal, {
    retryDelayMs: 15,
    maxRetryDelayMs: 30,
    stallTimeoutMs: 5_000,
    createSocket: () => {
      const sock = {
        binaryType: "blob" as BinaryType,
        onopen: null as ((ev: any) => void) | null,
        onmessage: null as ((ev: any) => void) | null,
        onerror: null as ((ev: any) => void) | null,
        onclose: null as ((ev: any) => void) | null,
        closed: false,
        close() {
          this.closed = true;
        },
      };
      sockets.push(sock);
      queueMicrotask(() => sock.onopen?.({}));
      return sock;
    },
    decodeFrame: (buf) =>
      new Promise((resolve) => {
        const id = new Uint8Array(buf)[0] ?? 0;
        pendingDecodes.push(() =>
          resolve({
            width: 1280,
            height: 800,
            draw: () => drawn.push(id),
            close: () => {
              closedBitmaps += 1;
            },
          }),
        );
      }),
    onFrame: () => {
      frameCallbacks += 1;
    },
  });

  await waitFor(() => sockets.length === 1);
  const s1 = sockets[0]!;
  // Kirim heartbeat teks (harus diabaikan dekoder) lalu burst 3 frame saat frame #1 masih didekode.
  s1.onmessage?.({ data: '{"op":"hb"}' });
  s1.onmessage?.({ data: new Uint8Array([1]).buffer });
  s1.onmessage?.({ data: new Uint8Array([2]).buffer });
  s1.onmessage?.({ data: new Uint8Array([3]).buffer });
  await waitFor(() => pendingDecodes.length === 1);
  pendingDecodes.shift()!();
  await waitFor(() => pendingDecodes.length === 1);
  pendingDecodes.shift()!();
  await waitFor(() => drawn.length === 2);

  // Putus koneksi → harus menyambung ulang otomatis.
  s1.onclose?.({});
  await waitFor(() => sockets.length === 2);
  sockets[1]!.onmessage?.({ data: new Uint8Array([4]).buffer });
  await waitFor(() => pendingDecodes.length === 1);
  pendingDecodes.shift()!();
  await waitFor(() => drawn.length === 3);

  abort.abort();
  await run;
  check(
    "L5 playLiveCanvas menggabungkan frame burst (1→3, skip 2), mengabaikan hb teks, menyambung ulang, dan menutup bitmap",
    JSON.stringify(drawn) === "[1,3,4]" &&
      closedBitmaps === 3 &&
      frameCallbacks === 3 &&
      fakeCanvas.width === 1280 &&
      fakeCanvas.height === 800 &&
      sockets[1]!.closed === true,
    { drawn, closedBitmaps, frameCallbacks, width: fakeCanvas.width },
  );

  check(
    "L6 normalizeTakeoverUrl menormalisasi host polos dan menolak skema berbahaya",
    normalizeTakeoverUrl("localhost:3000/login") === "http://localhost:3000/login" &&
      normalizeTakeoverUrl("https://app.example/a") === "https://app.example/a" &&
      normalizeTakeoverUrl("javascript:alert(1)") === undefined &&
      normalizeTakeoverUrl("file:///etc/passwd") === undefined,
  );
  check(
    "L6b toolPhrase mengenali tool baru tabs & session",
    toolPhrase("mcp__browser__tabs", { action: "switch" }).includes("Mengelola tab") &&
      toolPhrase("mcp__browser__session", { action: "save", name: "admin" }).includes("admin"),
  );
}

// ---------- 2. Server lokal uji (XLSX, multi-tab, session auth, annotated view) ----------

/** Buat berkas `.xlsx` dengan sharedStrings + rich-text + sparse col + 2 sheet untuk uji preview realistis. */
function makeRichSharedStringsXlsx(): Buffer {
  // Pakai builder ZIP minimal lewat zlib agar benar-benar menguji jalur sharedStrings.xml (bukan inlineStr saja).
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const byte of b) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const files: Array<[string, string]> = [
    [
      "xl/workbook.xml",
      '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Ringkasan" sheetId="1" r:id="rId1"/><sheet name="Detail" sheetId="2" r:id="rId2"/></sheets></workbook>',
    ],
    [
      "xl/_rels/workbook.xml.rels",
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    ],
    [
      "xl/sharedStrings.xml",
      '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Kode</t></si><si><r><t>Nama </t></r><r><t>&amp; Divisi</t></r></si><si><t>Status</t></si><si><t>INV-01</t></si><si><t>Finance &amp; Ops</t></si><si><t>Lunas</t></si></sst>',
    ],
    [
      "xl/worksheets/sheet1.xml",
      '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>150000</v></c><c r="D2" t="s"><v>5</v></c></row>' +
        "</sheetData></worksheet>",
    ],
  ];
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const payload = deflateRawSync(data);
    const sum = crc(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(sum, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, payload);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(sum, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + payload.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const richXlsx = makeRichSharedStringsXlsx();

const appServer = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const cookies = Object.fromEntries(
    (req.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim().split("="))
      .filter((kv): kv is [string, string] => kv.length === 2),
  );

  if (url.pathname === "/ekspor.xlsx") {
    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="laporan-keuangan.xlsx"',
    });
    res.end(richXlsx);
    return;
  }
  if (url.pathname === "/palsu.xlsx") {
    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="error.xlsx"',
    });
    res.end("<!doctype html><html><body><h1>500 Internal Server Error</h1></body></html>");
    return;
  }
  if (url.pathname === "/rusak.xlsx") {
    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="rusak.xlsx"',
    });
    res.end(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03]));
    return;
  }
  if (url.pathname === "/login") {
    const role = url.searchParams.get("role") ?? "guest";
    const secretToken = `SECRET_COOKIE_${role.toUpperCase()}_99999`;
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": `sid=${secretToken}; Path=/; HttpOnly`,
    });
    res.end(`<!doctype html><title>Login ${role}</title><script>localStorage.setItem("role", ${JSON.stringify(role)}); localStorage.setItem("secretLs", "LS_TOKEN_${role}_88888");</script><h1>Logged in as ${role}</h1>`);
    return;
  }
  if (url.pathname === "/whoami") {
    const sid = cookies.sid ?? "none";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><title>WhoAmI</title><h1 id="out"></h1><script>document.getElementById("out").textContent = "cookie=" + ${JSON.stringify(sid)} + " | ls=" + (localStorage.getItem("role") || "none");</script>`);
    return;
  }
  if (url.pathname === "/merah") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      '<!doctype html><title>Halaman Merah</title><body style="margin:0;background:rgb(255,0,0)">' +
        '<a href="/biru">Ke Biru</a> ' +
        '<a href="/popup" target="_blank">Popup OAuth</a> ' +
        '<a href="/blank" target="_blank">Target Blank</a>' +
        '<button id="btn-ok" style="position:fixed;left:120px;top:140px;width:140px;height:40px" onclick="document.title=\'tombol-kena\'">Simpan Data</button>' +
        '<input id="inp-nama" aria-label="Nama Lengkap" style="position:fixed;left:120px;top:210px;width:220px;height:32px">' +
        "</body>",
    );
    return;
  }
  if (url.pathname === "/hapus") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(
      '<!doctype html><title>Hapus</title><button id="simpan">Simpan</button>' +
        '<button id="hapus" onclick="if (confirm(\'Hapus semua data?\')) document.title = \'TERHAPUS\'">Hapus</button>' +
        '<button id="toast" onclick="const t = document.createElement(\'div\'); t.setAttribute(\'role\', \'alert\'); t.textContent = \'Tersimpan!\'; document.body.append(t); setTimeout(() => t.remove(), 1500)">Toast</button>' +
        '<label id="lbl" for="kota">Kota</label><input id="kota"><label id="lbl2"><span id="dalam">Sandi</span><input id="sandi" type="password"></label>',
    );
    return;
  }
  if (url.pathname === "/beku") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><title>Beku</title><button id="beku" onclick="setTimeout(() => { for (;;); }, 0)">Bekukan</button>');
    return;
  }
  if (url.pathname === "/biru") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><title>Halaman Biru</title><body style="margin:0;background:rgb(0,0,255)"><h1>Biru</h1></body>');
    return;
  }
  if (url.pathname === "/popup") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end('<!doctype html><title>Popup SSO</title><h1>Login SSO</h1><button onclick="window.close()">Tutup Popup</button>');
    return;
  }
  if (url.pathname === "/blank") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><title>Tab Eksternal</title><h1>Eksternal</h1>");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end("<!doctype html><title>Beranda</title><h1>Beranda</h1>");
});
await new Promise<void>((resolve) => appServer.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;

const project = createProject({ name: "Uji Fase 3" });
const task = createTask({ title: "uji fase 3", description: "uji", role: "qa", projectId: project.id });
const session = new BrowserSession(() => task.id);
const mcp = createBrowserServer(session, () => task.id) as unknown as ToolServer;
const call = (name: string, args: Record<string, unknown>, extra: unknown = {}) =>
  mcp.instance._registeredTools[name]!.handler(args, extra);

const decoderBrowser = await chromium.launch({ headless: true });
const decoderPage = await decoderBrowser.newPage();
async function pixelColor(jpeg: Buffer | undefined): Promise<string> {
  if (!jpeg) return "none";
  const [r = 0, g = 0, b = 0] = await decoderPage.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${b64}`;
    await img.decode();
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(20, 20, 1, 1).data.slice(0, 3)];
  }, jpeg.toString("base64"));
  if (r > 200 && g < 80 && b < 80) return "merah";
  if (b > 200 && r < 80 && g < 80) return "biru";
  return `rgb(${r},${g},${b})`;
}

try {
  // ---------- 3. XLSX generator & download preview ----------
  {
    const mkDefault = await call("make_file", { name: "uji.xlsx" });
    const defaultPath = join(taskDir(task.id), "uploads", "uji.xlsx");
    const defaultParsed = previewXlsx(readFileSync(defaultPath));
    check(
      "X1 make_file .xlsx membuat berkas OOXML valid yang terbaca previewXlsx",
      !mkDefault.isError &&
        existsSync(defaultPath) &&
        defaultParsed.sheets[0] === "Sheet1" &&
        defaultParsed.rowCount === 4 &&
        defaultParsed.previewRows[1]?.[1] === "Ani Wijaya",
      { text: textOf(mkDefault), defaultParsed },
    );

    await call("make_file", {
      name: "kustom.xlsx",
      text: "kode,produk,harga\nA1,Buku Tulis,25000\nA2,Pena Gel,5000",
    });
    const customParsed = previewXlsx(readFileSync(join(taskDir(task.id), "uploads", "kustom.xlsx")));
    check(
      "X2 make_file .xlsx dengan teks CSV kustom menulis baris & angka yang tepat",
      customParsed.rowCount === 3 &&
        customParsed.previewRows[0]?.join("|") === "kode|produk|harga" &&
        customParsed.previewRows[1]?.join("|") === "A1|Buku Tulis|25000",
      customParsed,
    );

    await call("make_file", { name: "besar.xlsx", sizeKb: 256 });
    const bigPath = join(taskDir(task.id), "uploads", "besar.xlsx");
    const bigBuf = readFileSync(bigPath);
    const bigParsed = previewXlsx(bigBuf);
    check(
      "X3 make_file .xlsx dengan sizeKb: 256 mencapai ≥ 256 KB dan tetap OOXML valid",
      bigBuf.length >= 256 * 1024 && bigParsed.rowCount === 4 && bigParsed.previewRows[1]?.[1] === "Ani Wijaya",
      { bytes: bigBuf.length, bigParsed },
    );

    // Unduh .xlsx realistis (sharedStrings + rich-text + sparse col + 2 sheet)
    await call("open", { url: `${base}/` });
    const dlXlsx = await call("open", { url: `${base}/ekspor.xlsx` });
    const dlText = textOf(dlXlsx);
    check(
      "X4 unduhan .xlsx menampilkan daftar sheet, jumlah baris, dan cuplikan sharedStrings + rich-text + sparse column",
      !dlXlsx.isError &&
        dlText.includes("Sheet (2): Ringkasan, Detail") &&
        dlText.includes("2 baris") &&
        dlText.includes("Nama & Divisi") &&
        dlText.includes("Finance & Ops") &&
        dlText.includes("150000"),
      dlText,
    );

    const dlFake = await call("open", { url: `${base}/palsu.xlsx` });
    check(
      "X5 halaman error HTML yang menyamar sebagai .xlsx langsung ketahuan",
      textOf(dlFake).includes("HTML (padahal namanya .xlsx"),
      textOf(dlFake),
    );

    const dlBroken = await call("open", { url: `${base}/rusak.xlsx` });
    check(
      "X6 berkas ZIP .xlsx rusak melaporkan pratinjau gagal tanpa crash",
      !dlBroken.isError && textOf(dlBroken).includes("Pratinjau .xlsx gagal"),
      textOf(dlBroken),
    );

    // Pastikan juga makeXlsx langsung tanpa padBytes memproduksi ZIP valid
    const direct = makeXlsx({ rows: [["a", 1], ["b", 2]], sheetName: "Data" });
    check("X1b makeXlsx sheetName kustom terbaca", previewXlsx(direct).sheets[0] === "Data");
  }

  // ---------- 4. Adaptive screencast + Takeover nav/goto + saveSession tanpa deadlock ----------
  {
    await call("open", { url: `${base}/merah` });
    const frames: Buffer[] = [];
    const offView = live.subscribeBinary(task.id, { send: (buf) => frames.push(buf) });
    await waitFor(() => frames.length >= 1, 2_000);
    check("A1 profil screencast bawaan adalah passive", castProfileFor(task.id) === "passive");

    control.take(task.id, "owner-tab");
    check("A1b saat owner ambil alih profil screencast beralih ke control", castProfileFor(task.id) === "control");

    // Tool agen mulai saat owner memegang kendali (menunggu di dalam antrean serial).
    const waitingTool = call("text", { selector: "body" });
    await wait(120);

    // Owner menavigasi pakai toolbar: goto → back → forward → reload, lalu klik "Simpan sesi" tanpa deadlock!
    ownerInput(task.id, { t: "goto", url: `${base}/biru` });
    await waitFor(() => session.requirePage().url() === `${base}/biru`, 3_000);
    ownerInput(task.id, { t: "goto", url: "file:///etc/passwd" }); // harus diabaikan!
    await wait(150);
    const stayedAfterBadGoto = session.requirePage().url() === `${base}/biru`;

    ownerInput(task.id, { t: "nav", action: "back" });
    await waitFor(() => session.requirePage().url() === `${base}/merah`, 3_000);
    ownerInput(task.id, { t: "nav", action: "forward" });
    await waitFor(() => session.requirePage().url() === `${base}/biru`, 3_000);
    ownerInput(task.id, { t: "nav", action: "reload" });
    await wait(250);

    // Simpan sesi lewat endpoint owner WHILE tool agen masih menunggu di antrean serial — tidak boleh deadlock!
    const savedWhileHeld = await Promise.race([
      saveBrowserSessionFor(task.id, "owner-sso"),
      wait(2_000).then(() => undefined),
    ]);
    check(
      "A4 saveBrowserSessionFor berjalan tanpa deadlock saat owner memegang kendali & tool agen menunggu",
      savedWhileHeld?.name === "owner-sso" && savedWhileHeld.scope === "project",
      savedWhileHeld,
    );

    control.release(task.id, "owner-tab");
    check("A1c saat kendali dikembalikan profil screencast kembali passive", castProfileFor(task.id) === "passive");

    const afterReturn = await waitingTool;
    const report = textOf(afterReturn);
    check(
      "A2/A3 ownerInput goto/back/forward/reload berfungsi, menolak skema file://, dan tercatat di ringkasan",
      stayedAfterBadGoto &&
        report.includes("membuka") &&
        report.includes("kembali ke halaman sebelumnya") &&
        report.includes("maju ke halaman berikutnya") &&
        report.includes("memuat ulang halaman"),
      { stayedAfterBadGoto, report },
    );
    offView();
  }

  // ---------- 5. Multi-tab & screencast mengikuti tab aktif ----------
  {
    await call("open", { url: `${base}/merah` });
    const frames: Buffer[] = [];
    const offView = live.subscribeBinary(task.id, { send: (buf) => frames.push(buf) });
    await waitFor(async () => (await pixelColor(frames.at(-1))) === "merah", 2_000);

    const openTab2 = await call("open", { url: `${base}/biru`, newTab: true });
    check(
      "T1 open({ newTab: true }) membuka tab #2 dan memperbarui live.view tabCount/tabIndex",
      !openTab2.isError && live.view(task.id).tabCount === 2 && live.view(task.id).tabIndex === 2,
      live.view(task.id),
    );
    // Screencast harus otomatis berpindah ke tab biru!
    let sawBlue = false;
    const deadline = Date.now() + 2_500;
    while (Date.now() < deadline) {
      if ((await pixelColor(frames.at(-1))) === "biru") {
        sawBlue = true;
        break;
      }
      await wait(40);
    }
    check("T6 screencast Live otomatis mengikuti perpindahan tab aktif (biru)", sawBlue, await pixelColor(frames.at(-1)));

    const listed = await call("tabs", { action: "list" });
    check("T2 tabs list menampilkan kedua tab dengan penanda aktif", textOf(listed).includes("[1]") && textOf(listed).includes("[2] (aktif)"), textOf(listed));

    await call("tabs", { action: "switch", index: 1 });
    check("T2b tabs switch memindahkan tab aktif ke #1", live.view(task.id).tabIndex === 1 && session.requirePage().url() === `${base}/merah`);

    // Default click pada target=_blank (tanpa keepPopup) tetap menutup popup (kompatibel A13)
    const defaultBlank = await call("click", { text: "Target Blank" });
    check(
      "T4 click target=_blank bawaan tetap melaporkan dan menutup tab baru",
      textOf(defaultBlank).includes("Tab baru dibuka") && (await session.listTabs()).length === 2,
      textOf(defaultBlank),
    );

    // click dengan keepPopup: true mempertahankan & mengaktifkan popup sebagai tab #3
    const kept = await call("click", { text: "Popup OAuth", keepPopup: true });
    check(
      "T3 click({ keepPopup: true }) mempertahankan & mengaktifkan popup sebagai tab #3",
      !kept.isError &&
        textOf(kept).includes("diaktifkan [tab #3]") &&
        (await session.listTabs()).length === 3 &&
        session.requirePage().url() === `${base}/popup`,
      textOf(kept),
    );

    // Popup menutup dirinya sendiri (window.close()) → otomatis kembali ke tab sebelumnya tanpa mematikan Live!
    await call("click", { text: "Tutup Popup" });
    check(
      "T3b saat popup menutup dirinya sendiri (window.close), sesi otomatis kembali ke tab yang tersisa & Live tetap aktif",
      (await session.listTabs()).length === 2 && live.view(task.id).active === true,
      { tabs: await session.listTabs(), live: live.view(task.id) },
    );

    // Batas maksimal 4 tab
    await call("tabs", { action: "new", url: `${base}/` });
    await call("tabs", { action: "new", url: `${base}/` });
    const fifth = await call("tabs", { action: "new", url: `${base}/` });
    check("T5 batas maksimal 4 tab ditolak dengan pesan jelas", fifth.isError === true && textOf(fifth).includes("maksimal 4"), textOf(fifth));

    // Tutup kembali hingga 1 tab, lalu uji penolakan menutup tab terakhir
    // Tab aktif yang paling akhir: yang aktif sesudahnya harus tab di sebelah kirinya, sesuai jawaban tool.
    await call("tabs", { action: "switch", index: 3 });
    await call("open", { url: `${base}/biru` });
    await call("tabs", { action: "switch", index: 4 });
    const closedLast = await call("tabs", { action: "close" });
    await wait(150);
    const afterClose = await session.listTabs();
    check(
      "T7 menutup tab aktif paling akhir mengaktifkan tab yang disebut tool",
      textOf(closedLast).includes("Tab aktif sekarang #3") && afterClose.findIndex((tab) => tab.active) === 2 && session.requirePage().url() === `${base}/biru` && live.view(task.id).tabIndex === 3,
      { text: textOf(closedLast), afterClose },
    );
    await call("tabs", { action: "close" });
    await call("tabs", { action: "close" });
    const closeLast = await call("tabs", { action: "close" });
    check(
      "T5b menutup tab terakhir ditolak dengan saran memakai tool close",
      closeLast.isError === true && textOf(closeLast).includes("close") && live.view(task.id).tabCount === undefined,
      textOf(closeLast),
    );
    offView();
  }

  // ---------- 6. Session Profiles (storageState) & Security ----------
  {
    await call("open", { url: `${base}/login?role=admin` });
    const saveAdmin = await call("session", { action: "save", name: "admin", scope: "memory" });
    check(
      "S1/S2 simpan profil admin di memori tanpa membocorkan nilai cookie/localStorage",
      !saveAdmin.isError &&
        textOf(saveAdmin).includes("“admin”") &&
        !textOf(saveAdmin).includes("SECRET_COOKIE") &&
        !textOf(saveAdmin).includes("LS_TOKEN"),
      textOf(saveAdmin),
    );

    await call("session", { action: "clear", url: `${base}/whoami` });
    const clearedWho = await call("text", { selector: "#out" });
    check("S1b session clear membersihkan cookie & localStorage", textOf(clearedWho).includes("cookie=none | ls=none"), textOf(clearedWho));

    await call("open", { url: `${base}/login?role=reviewer` });
    await call("session", { action: "save", name: "reviewer", scope: "memory" });

    // Pindah kembali ke admin → cookie & localStorage admin harus aktif lagi!
    const loadAdminOnly = await call("session", { action: "load", name: "admin" });
    const loadAdmin = await call("session", { action: "load", name: "admin", url: `${base}/whoami` });
    const adminWho = await call("text", { selector: "#out" });
    const metaLine = textOf(loadAdmin).split("\n")[0] ?? "";
    check(
      "S1c session load memulihkan cookie HttpOnly & localStorage peran admin secara instan tanpa bocor di metadata",
      !loadAdminOnly.isError &&
        !textOf(loadAdminOnly).includes("SECRET_COOKIE") &&
        !loadAdmin.isError &&
        !metaLine.includes("SECRET_COOKIE") &&
        textOf(adminWho).includes("SECRET_COOKIE_ADMIN_99999") &&
        textOf(adminWho).includes("ls=admin"),
      { load: textOf(loadAdmin), who: textOf(adminWho) },
    );

    // Simpan ke project scope (persisten di disk 0600) & muat dari BrowserSession BARU pada tugas kedua di project sama!
    const saveProj = await call("session", { action: "save", name: "admin-persisten", scope: "project" });
    const savedFile = join(CONFIG.browserSessionsDir, project.id, "admin-persisten.json");
    const mode = existsSync(savedFile) ? statSync(savedFile).mode & 0o777 : 0;
    check(
      "S3 profil project tersimpan di CONFIG.browserSessionsDir dengan izin 0600",
      !saveProj.isError && existsSync(savedFile) && mode === 0o600,
      { text: textOf(saveProj), mode: mode.toString(8) },
    );

    const task2 = createTask({ title: "tugas kedua", description: "uji", role: "qa", projectId: project.id });
    const session2 = new BrowserSession(() => task2.id);
    const mcp2 = createBrowserServer(session2, () => task2.id) as unknown as ToolServer;
    const call2 = (name: string, args: Record<string, unknown>) => mcp2.instance._registeredTools[name]!.handler(args, {});
    try {
      const loaded2 = await call2("session", { action: "load", name: "admin-persisten", scope: "project", url: `${base}/whoami` });
      const who2 = await call2("text", { selector: "#out" });
      check(
        "S3b BrowserSession baru di tugas kedua langsung terautentikasi dari profil project",
        !loaded2.isError && textOf(who2).includes("SECRET_COOKIE_ADMIN_99999") && textOf(who2).includes("ls=admin"),
        textOf(who2),
      );
    } finally {
      await session2.close();
    }

    // Security: agen tidak boleh membaca/menulis file profil sesi lewat Read/Write/Bash di mode apa pun!
    const agyReadAsk = decideTool({
      role: "qa",
      mode: "auto",
      name: "read_file",
      args: { Path: savedFile },
      workspaceDir: CONFIG.workspaceDir,
      taskDir: taskDir(task.id),
      commandVerdict: () => ({ decision: "pass", message: "" }),
    });
    const agyWriteAuto = decideTool({
      role: "engineer",
      mode: "auto",
      name: "write_file",
      args: { Path: savedFile, Content: "{}" },
      workspaceDir: CONFIG.workspaceDir,
      taskDir: taskDir(task.id),
      commandVerdict: () => ({ decision: "pass", message: "" }),
    });
    const bashAbs = classifyCommand(`cat ${savedFile}`, {
      workspaceDir: CONFIG.workspaceDir,
      protectedPaths: protectedCommandPaths(),
    });
    const bashRel = classifyCommand(`cat ../${basename(sandbox)}/browser-sessions/x/admin.json`, {
      workspaceDir: CONFIG.workspaceDir,
      protectedPaths: protectedCommandPaths(),
    });
    check(
      "S5 keamanan: Read/Write/Bash terhadap browser-sessions ditolak keras di semua mode",
      agyReadAsk.decision === "deny" &&
        agyWriteAuto.decision === "deny" &&
        bashAbs.decision === "deny" &&
        bashRel.decision === "deny",
      { agyReadAsk, agyWriteAuto, bashAbs, bashRel },
    );

    // Browser sendiri juga tidak boleh jadi jalan membaca berkas itu
    const before = session.requirePage().url();
    const refused = await Promise.all([
      call("open", { url: `file://${savedFile}` }),
      call("open", { url: `view-source:file://${savedFile}`, newTab: true }),
      call("open", { url: "data:text/html,x" }),
      call("tabs", { action: "new", url: `FILE://${savedFile}` }),
      call("session", { action: "load", name: "admin", url: `file://${savedFile}` }),
      call("session", { action: "clear", url: `file://${savedFile}` }),
    ]);
    check(
      "S5b file:// dan skema lain ditolak di open, tabs, dan session, tanpa mengubah tab atau sesi",
      refused.every((result) => result.isError && textOf(result).includes("http")) && session.requirePage().url() === before && (await session.listTabs()).length === 1,
      refused.map(textOf),
    );

    const again = await call("session", { action: "save", name: "admin-persisten", scope: "project" });
    const forced = await call("session", { action: "save", name: "admin-persisten", scope: "project", overwrite: true });
    check("S6 profil project tidak tertimpa tanpa overwrite", again.isError === true && textOf(again).includes("overwrite") && !forced.isError, [textOf(again), textOf(forced)]);
    await call("session", { action: "save", name: "admin-persisten" });
    const memoryOnly = await call("session", { action: "delete", name: "admin-persisten" });
    const hint = await call("session", { action: "delete", name: "admin-persisten" });
    check(
      "S7 session delete tanpa scope hanya menghapus salinan memori",
      !memoryOnly.isError && hint.isError === true && textOf(hint).includes('scope: "project"') && existsSync(savedFile),
      [textOf(memoryOnly), textOf(hint)],
    );

    const del = await call("session", { action: "delete", name: "admin-persisten", scope: "project" });
    check("S4 session delete menghapus profil di disk", !del.isError && !existsSync(savedFile), textOf(del));

    // Pastikan deleteProject juga membersihkan sisa profil project
    const tempProj = createProject({ name: "Sementara Hapus" });
    const tempTask = createTask({ title: "temp", description: "uji", role: "qa", projectId: tempProj.id });
    const tempSess = new BrowserSession(() => tempTask.id);
    await tempSess.getPage();
    await tempSess.saveSession("temp-role", "project");
    const tempDir = join(CONFIG.browserSessionsDir, tempProj.id);
    const existed = existsSync(tempDir);
    await tempSess.close();
    deleteProject(tempProj.id);
    check("S4b deleteProject ikut menghapus folder profil sesi browser project", existed && !existsSync(tempDir));
  }

  // ---------- 6b. Opsi dialog, label, frame aksi terakhir ----------
  {
    const title = () => session.requirePage().title();
    await call("open", { url: `${base}/hapus` });
    await call("click", { selector: "#simpan", dialog: "accept" });
    await call("click", { selector: "#hapus" });
    const afterUnused = await title();
    await call("click", { selector: "#tidak-ada", dialog: "accept" });
    await call("click", { selector: "#hapus" });
    const afterFailed = await title();
    check("D1 dialog: accept yang tidak terpakai tidak bocor ke klik berikutnya", afterUnused === "Hapus" && afterFailed === "Hapus", { afterUnused, afterFailed });
    await call("dialog", { action: "accept" });
    await call("click", { selector: "#simpan", dialog: "dismiss" });
    await call("click", { selector: "#hapus" });
    check("D2 keputusan dari tool `dialog` tetap menunggu dialog berikutnya", (await title()) === "TERHAPUS", await title());

    const labelled = await call("fill", { selector: "#lbl", value: "Bandung" });
    const nested = await call("fill", { selector: "#dalam", value: "rahasia-123" });
    const values = await session.requirePage().evaluate(() => [(document.getElementById("kota") as HTMLInputElement).value, (document.getElementById("sandi") as HTMLInputElement).value]);
    check("D3 fill pada <label> mengisi kontrol pasangannya", !labelled.isError && !nested.isError && values.join() === "Bandung,rahasia-123", { labelled: textOf(labelled), nested: textOf(nested), values });
    check("D3b isi password lewat label tidak ikut tertulis", !textOf(nested).includes("rahasia-123"), textOf(nested));

    await call("click", { selector: "#toast" });
    const fresh = await call("screenshot", { name: "toast", from: "last_action" });
    await call("click", { selector: "#simpan" });
    const stale = await call("screenshot", { name: "basi", from: "last_action" });
    await call("click", { selector: "#toast" });
    await call("open", { url: `${base}/biru` });
    const moved = await call("screenshot", { name: "basi", from: "last_action" });
    check(
      "D4 frame aksi terakhir tidak pernah berasal dari aksi atau halaman sebelumnya",
      !fresh.isError && textOf(fresh).includes("lalu)") && stale.isError === true && moved.isError === true,
      [fresh, stale, moved].map(textOf),
    );
  }

  // ---------- 6c. Halaman yang main thread-nya membeku ----------
  {
    const frozenSession = new BrowserSession(() => undefined);
    const frozen = createBrowserServer(frozenSession, () => undefined) as unknown as ToolServer;
    const run = (name: string, args: Record<string, unknown>) => frozen.instance._registeredTools[name]!.handler(args, {});
    await run("open", { url: `${base}/beku` });
    const clicking = run("click", { selector: "#beku" });
    await wait(600);
    const began = Date.now();
    const closed = await Promise.race([run("close", {}), wait(10_000).then(() => undefined)]);
    const took = Date.now() - began;
    const clicked = await Promise.race([clicking, wait(10_000).then(() => undefined)]);
    check("F1 close tetap jalan saat tool lain macet di halaman beku", closed !== undefined && !closed.isError && took < 6_000, { took, closed });
    check("F2 tool yang macet ikut selesai setelah browser ditutup", clicked !== undefined, clicked);
    const reopened = await run("open", { url: `${base}/biru` });
    check("F3 browser bisa dipakai lagi sesudahnya", !reopened.isError && textOf(reopened).includes("Halaman Biru"), textOf(reopened));
    await frozenSession.close();
  }

  // ---------- 7. Annotated view (grid & refs) ----------
  {
    await call("open", { url: `${base}/merah`, width: 1280, height: 800 });
    const page = session.requirePage();
    const seqBefore = await page.evaluate(() => (globalThis as Record<string, unknown>).__aiTeamDomSeq);

    const liveFramesDuringView: Buffer[] = [];
    const offLive = live.subscribeBinary(task.id, { send: (buf) => liveFramesDuringView.push(buf) });
    await waitFor(() => liveFramesDuringView.length >= 1, 1_500);
    const beforeCount = liveFramesDuringView.length;

    const plain = await call("view", { overlay: "none" });
    const grid = await call("view", { overlay: "grid" });
    const overlayAfterGrid = await page.evaluate(() => Boolean(document.getElementById("__ai_team_view_overlay")));
    const plainImg = plain.content.find((c) => c.type === "image")?.data ?? "";
    const gridImg = grid.content.find((c) => c.type === "image")?.data ?? "";
    check(
      "V1 view({ overlay: 'grid' }) menghasilkan gambar ber-grid berbeda dari polos & membersihkan overlay dari DOM",
      !grid.isError && gridImg.length > 0 && gridImg !== plainImg && overlayAfterGrid === false && textOf(grid).includes("overlay: grid"),
      { overlayAfterGrid, same: gridImg === plainImg },
    );

    const refsView = await call("view", { overlay: "refs" });
    const refsText = textOf(refsView);
    const refsImg = refsView.content.find((c) => c.type === "image")?.data ?? "";
    const overlayAfterRefs = await page.evaluate(() => Boolean(document.getElementById("__ai_team_view_overlay")));
    const saveRef = /^((?:f\d+)?e\d+):.*Simpan Data/m.exec(refsText)?.[1];
    check(
      "V2 view({ overlay: 'refs' }) memberi lencana [eN] + legenda tombol Simpan Data & membersihkan DOM",
      !refsView.isError && refsImg.length > 0 && refsImg !== plainImg && overlayAfterRefs === false && Boolean(saveRef),
      { saveRef, overlayAfterRefs, refsText },
    );

    const seqAfter = await page.evaluate(() => (globalThis as Record<string, unknown>).__aiTeamDomSeq);
    check(
      "V3 overlay annotated view tidak menaikkan __aiTeamDomSeq dan tidak membocorkan frame overlay ke Live",
      seqAfter === seqBefore && liveFramesDuringView.length === beforeCount,
      { seqBefore, seqAfter, liveDelta: liveFramesDuringView.length - beforeCount },
    );

    // Klik langsung ref yang dibaca dari legenda view({ overlay: "refs" })!
    const clickedRef = saveRef ? await call("click", { ref: saveRef }) : { isError: true, content: [] };
    check(
      "V2b ref dari legenda view({ overlay: 'refs' }) langsung bisa diklik dengan akurat",
      !clickedRef.isError && (await page.title()) === "tombol-kena",
      { title: await page.title(), text: textOf(clickedRef) },
    );
    offLive();
  }
} finally {
  await session.close();
  await decoderBrowser.close();
  appServer.close();
}

rmSync(sandbox, { recursive: true, force: true });
if (failed > 0) {
  console.error(`${failed} pengujian gagal`);
  process.exit(1);
}
console.log("Semua pengujian Fase 3 lulus.");
process.exit(0);
