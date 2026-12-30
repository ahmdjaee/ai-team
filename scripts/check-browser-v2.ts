/**
 * Uji peningkatan QA Live Browser Fase 1 & Fase 2:
 * - bug fix: ref iframe basi (tanpa Invalid frame crash), inspect/text/scroll dengan ref & selector Playwright,
 *   select_option value="", antrean serial anti-balapan
 * - kecepatan: fail-fast disabled/readonly/Select2, open inline snapshot, batch multi-langkah,
 *   inline dialog & screenshot, kompresi pratinjau JPEG screenshot, cache snapshot aman mutasi
 * - akurasi: network inspector + body error 4xx/5xx ter-redaksi di console, penyelamatan toast fana
 *   (from: "last_action"), screenshot bertarget (ref/crop), compact/interactiveOnly snapshot, diagnostik no-change click
 *
 * Deterministik, Chromium sungguhan, tanpa model: bun run check:browser-v2
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-browser-v2-"));
process.env.DATA_DIR = sandbox;
process.env.WORKSPACE_DIR = join(sandbox, "workspace");

const { ensureDirs } = await import("../server/config.ts");
ensureDirs();
const { BrowserSession, createBrowserServer } = await import("../server/browser/mcp.ts");
const { compactSnapshot, diffSnapshots, formatChanges, hasTransientUi, inlineSnapshotForOpen, redactNetworkBody } = await import("../server/browser/outcome.ts");
const { createProject } = await import("../server/projects.ts");
const { assetsDir, createTask } = await import("../server/tasks.ts");

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${!ok && detail !== undefined ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 400)}` : ""}`);
}

/** Baca lebar/tinggi PNG dari header IHDR tanpa pustaka tambahan. */
function pngSize(buffer: Buffer): { width: number; height: number } | undefined {
  if (buffer.length < 24 || buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return undefined;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// ---------- 1. Unit test murni (tanpa browser) ----------
{
  const rows = Array.from({ length: 30 }, (_, i) => `    - row "Item ${i}" [ref=e${10 + i}]:\n      - cell "Item ${i}"`).join("\n");
  const snap = [
    "- main [ref=e1]:",
    '  - heading "Daftar" [level=1] [ref=e2]',
    '  - paragraph: "Penjelasan panjang yang hanya teks statis dekoratif"',
    "  - table [ref=e3]:",
    rows,
    '  - button "Kirim Akhir" [ref=e99]',
  ].join("\n");

  const collapsed = compactSnapshot(snap, { maxTableRows: 6 });
  check(
    "P1 compactSnapshot meringkas 30 baris tabel sambil mempertahankan baris awal, 2 akhir, dan tombol bawah",
    collapsed.includes('row "Item 0"') &&
      collapsed.includes('row "Item 29"') &&
      !collapsed.includes('row "Item 15"') &&
      collapsed.includes("24 baris tabel lain diringkas") &&
      collapsed.includes('button "Kirim Akhir" [ref=e99]'),
    collapsed.slice(0, 400),
  );

  const interactive = compactSnapshot(snap, { interactiveOnly: true, maxTableRows: 6 });
  check(
    "P2 compactSnapshot(interactiveOnly) membuang paragraf statis dan menyimpan heading + tombol",
    !interactive.includes("Penjelasan panjang") &&
      interactive.includes('heading "Daftar"') &&
      interactive.includes('button "Kirim Akhir" [ref=e99]'),
    interactive,
  );

  const smallInline = inlineSnapshotForOpen('- button "OK" [ref=e2]', 6_000);
  const mediumInline = inlineSnapshotForOpen(snap + "\n" + '  - paragraph: "teks panjang"\n'.repeat(300), 2_000);
  const hugeInline = inlineSnapshotForOpen(Array.from({ length: 400 }, (_, i) => `- button "Tombol ${i}" [ref=e${i}]`).join("\n"), 500);
  check(
    "P3 inlineSnapshotForOpen: kecil apa adanya, sedang dipadatkan, raksasa dilewati",
    smallInline?.compacted === false && mediumInline?.compacted === true && hugeInline === undefined,
    { small: smallInline?.compacted, medium: mediumInline?.compacted, huge: hugeInline },
  );

  const redacted = redactNetworkBody('{"error":"gagal","password":"rahasia123","access_token":"tok_abc","msg":"Bearer eyJhbGciOiJIUzI1NiJ9.xyz"}');
  check(
    "P4 redactNetworkBody menyamarkan password, token, dan Bearer tanpa menghapus pesan galat",
    redacted.includes('"error":"gagal"') &&
      !redacted.includes("rahasia123") &&
      !redacted.includes("tok_abc") &&
      !redacted.includes("eyJhbGciOiJIUzI1NiJ9") &&
      redacted.includes("••••••"),
    redacted,
  );

  check(
    "P5 hasTransientUi mengenali alert/dialog/tooltip baru dan mengabaikan tombol biasa",
    hasTransientUi([{ kind: "+", lines: ['alert [ref=e5]: "Tersimpan"'], order: 1 }]) === true &&
      hasTransientUi([{ kind: "+", lines: ['button "Baru" [ref=e6]'], order: 1 }]) === false,
  );

  // P6: wrapper `generic` yang baru muncul/hilang di sekitar `<main>` saat portal/toast ditempel ke body
  const beforePortal = ['- main [ref=e2]:', '  - heading "Judul" [level=1] [ref=e3]'].join("\n");
  const afterPortal = [
    "- generic [ref=e1]:",
    "  - main [ref=e2]:",
    '    - heading "Judul" [level=1] [ref=e3]',
    '  - alert [ref=e9]: "Banner galat!"',
  ].join("\n");
  const portalAdd = formatChanges(diffSnapshots(beforePortal, afterPortal)).text;
  const portalRemove = formatChanges(diffSnapshots(afterPortal, beforePortal)).text;
  check(
    "P6 diffSnapshots portal di body melaporkan +/− alert saja, bukan membungkus ulang seluruh <main>",
    portalAdd === '+ alert [ref=e9]: "Banner galat!"' && portalRemove === '− alert [ref=e9]: "Banner galat!"',
    { portalAdd, portalRemove },
  );
}

// ---------- 2. Fixture HTTP + Chromium sungguhan ----------
const MANY_ROWS = Array.from({ length: 60 }, (_, i) => `<tr><td>Baris ${i}</td><td>Nilai ${i}</td><td><button type="button">Detail ${i}</button></td></tr>`).join("");

const PAGE = `<!doctype html><meta charset="utf-8"><title>Fixture V2</title>
<style>
  body { margin: 0; font: 14px sans-serif; padding: 16px; }
  .scrollbox { width: 320px; overflow-x: auto; border: 1px solid #ccc; }
  .wide { width: 900px; height: 40px; }
  .spacer { height: 2200px; }
  #card-bottom { width: 220px; height: 80px; background: #dbeafe; border: 2px solid #2563eb; padding: 12px; box-sizing: border-box; }
</style>
<main>
  <h1>Pengujian V2</h1>
  <form id="f" onsubmit="return false">
    <label>Nama <input id="nama" type="text"></label>
    <label>Email <input id="email" type="email"></label>
    <label>Catatan <input id="catatan" type="text" maxlength="6"></label>
    <label>Terkunci <input id="ro" type="text" readonly value="tidak berubah"></label>
    <label>Status
      <select id="status">
        <option value="">-- Pilih --</option>
        <option value="aktif">Aktif</option>
        <option value="arsip">Arsip</option>
      </select>
    </label>
    <label><input id="agree" type="checkbox"> Setuju syarat</label>
    <select id="s2-native" class="select2-hidden-accessible" style="display:none">
      <option value="1">Admin</option>
      <option value="2">Staf</option>
    </select>
    <span class="select2-container">
      <span class="select2-selection">
        <span class="select2-selection__rendered" id="select2-s2-native-container" role="textbox" aria-readonly="true">Admin</span>
      </span>
    </span>
    <button type="button" id="submit-btn">Kirim Form</button>
    <button type="button" id="disabled-btn" disabled>Tombol Mati</button>
    <button type="button" id="aria-disabled-btn" aria-disabled="true">Tombol Aria Disabled</button>
    <button type="button" id="noop-btn">Tombol Diam</button>
    <button type="button" id="del-btn">Hapus Item</button>
    <button type="button" id="toast-btn">Munculkan Toast Fana</button>
    <button type="button" id="api-422-btn">Kirim API 422</button>
    <button type="button" id="api-200-btn">Cek Kuota API</button>
    <button type="button" id="nav-btn">Pindah Halaman</button>
    <p id="out"></p>
  </form>
  <div class="scrollbox"><div class="wide" id="wide-inner">Lebar sekali</div></div>
  <iframe id="fr" src="/bingkai" title="Bingkai Uji" style="height:60px"></iframe>
  <div class="spacer"></div>
  <div id="card-bottom">Kartu Jauh Di Bawah</div>
</main>
<script>
  const out = document.getElementById('out');
  document.getElementById('submit-btn').onclick = () => {
    if (!confirm('Kirim data ini?')) return;
    out.textContent = 'Terkirim: ' + document.getElementById('nama').value + '|' + document.getElementById('status').value + '|' + document.getElementById('agree').checked;
  };
  document.getElementById('del-btn').onclick = () => {
    if (confirm('Yakin hapus?')) out.textContent = 'Item terhapus';
  };
  document.getElementById('toast-btn').onclick = () => {
    const t = document.createElement('div');
    t.id = 'ephemeral-toast';
    t.setAttribute('role', 'alert');
    t.style.cssText = 'position:fixed;top:12px;right:12px;padding:12px 16px;background:#dc2626;color:#fff;font-weight:bold';
    t.textContent = 'Banner galat sementara!';
    document.body.append(t);
    setTimeout(() => t.remove(), 900);
  };
  document.getElementById('api-422-btn').onclick = () => {
    fetch('/api/validate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":""}' }).catch(() => {});
  };
  document.getElementById('api-200-btn').onclick = () => {
    fetch('/api/quota').catch(() => {});
  };
  document.getElementById('nav-btn').onclick = () => {
    location.href = '/tujuan';
  };
</script>`;

const LONG_TABLE = `<!doctype html><meta charset="utf-8"><title>Tabel Panjang</title>
<main>
  <h1>Tabel Panjang</h1>
  <p>${"Paragraf statis penjelasan sangat panjang. ".repeat(40)}</p>
  <table><tbody>${MANY_ROWS}</tbody></table>
  <button id="akhir" type="button">Kirim Akhir</button>
</main>`;

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  const html = (body: string) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(body);
  };
  if (url === "/bingkai") return html(`<button id="fr-btn">Tombol Dalam Bingkai</button>`);
  if (url === "/tujuan") return html(`<title>Halaman Tujuan</title><h1>Sudah Pindah</h1>`);
  if (url === "/panjang") return html(LONG_TABLE);
  if (url === "/api/validate") {
    res.writeHead(422, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ errors: { email: ["Email wajib diisi"] }, token: "rahasia-api-999" }));
    return;
  }
  if (url === "/api/quota") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, reason: "kuota bulanan habis" }));
    return;
  }
  return html(PAGE);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> };
type ToolServer = { instance: { _registeredTools: Record<string, { handler: (args: unknown, extra: unknown) => Promise<ToolResult> }> } };
const textOf = (result: ToolResult) => result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
const imageOf = (result: ToolResult) => result.content.find((part) => part.type === "image");

const project = createProject({ name: "Uji V2" });
const TASK = createTask({ title: "uji browser v2", description: "uji", role: "qa", projectId: project.id }).id;
const session = new BrowserSession(() => TASK);
const tools = createBrowserServer(session, () => TASK) as unknown as ToolServer;
async function call(name: string, args: Record<string, unknown>): Promise<{ result: ToolResult; text: string; ms: number }> {
  const start = performance.now();
  const result = await tools.instance._registeredTools[name]!.handler(args, {});
  return { result, text: textOf(result), ms: Math.round(performance.now() - start) };
}
const refOf = (text: string, pattern: RegExp): string | undefined => text.match(pattern)?.[1];

try {
  // B10: open menyertakan inline snapshot ber-ref
  const opened = await call("open", { url: `${base}/`, width: 1440, height: 900 });
  const page = await session.getPage();
  const namaRef = refOf(opened.text, /textbox "Nama" \[ref=(e\d+)\]/);
  const emailRef = refOf(opened.text, /textbox "Email" \[ref=(e\d+)\]/);
  const catatanRef = refOf(opened.text, /textbox "Catatan" \[ref=(e\d+)\]/);
  const roRef = refOf(opened.text, /textbox "Terkunci" \[ref=(e\d+)\]/);
  const statusRef = refOf(opened.text, /combobox "Status" \[ref=(e\d+)\]/);
  const agreeRef = refOf(opened.text, /checkbox "Setuju syarat" \[ref=(e\d+)\]/);
  const submitRef = refOf(opened.text, /button "Kirim Form" \[ref=(e\d+)\]/);
  const frameBtnRef = refOf(opened.text, /button "Tombol Dalam Bingkai" \[ref=(f\d+e\d+)\]/);
  check(
    "B10 open langsung menyertakan snapshot ringkas ber-ref tanpa perlu snapshot terpisah",
    !opened.result.isError && Boolean(namaRef && statusRef && submitRef && frameBtnRef) && !opened.text.includes("Panggil snapshot untuk ref-nya."),
    opened.text.slice(0, 500),
  );

  const openedNoSnap = await call("open", { url: `${base}/`, includeSnapshot: false });
  check(
    "B10b open({ includeSnapshot: false }) tidak menempelkan struktur halaman",
    !openedNoSnap.result.isError && !openedNoSnap.text.includes("[ref=e"),
    openedNoSnap.text,
  );

  // Buka ulang agar ref segar (Playwright 1.64+ memberi prefix f<N>e<M> sesudah navigasi ulang)
  const freshOpen = await call("open", { url: `${base}/`, width: 1440, height: 900 });
  const rNama = refOf(freshOpen.text, /textbox "Nama" \[ref=((?:f\d+)?e\d+)\]/);
  const rEmail = refOf(freshOpen.text, /textbox "Email" \[ref=((?:f\d+)?e\d+)\]/);
  const rCatatan = refOf(freshOpen.text, /textbox "Catatan" \[ref=((?:f\d+)?e\d+)\]/);
  const rRo = refOf(freshOpen.text, /textbox "Terkunci" \[ref=((?:f\d+)?e\d+)\]/);
  const rStatus = refOf(freshOpen.text, /combobox "Status" \[ref=((?:f\d+)?e\d+)\]/);
  const rAgree = refOf(freshOpen.text, /checkbox "Setuju syarat" \[ref=((?:f\d+)?e\d+)\]/);
  const rSubmit = refOf(freshOpen.text, /button "Kirim Form" \[ref=((?:f\d+)?e\d+)\]/);
  const rDel = refOf(freshOpen.text, /button "Hapus Item" \[ref=((?:f\d+)?e\d+)\]/);
  const rDis = refOf(freshOpen.text, /button "Tombol Mati" \[disabled\] \[ref=((?:f\d+)?e\d+)\]/);
  const rAriaDis = refOf(freshOpen.text, /button "Tombol Aria Disabled" \[disabled\] \[ref=((?:f\d+)?e\d+)\]/);
  const rFrameBtn = refOf(freshOpen.text, /button "Tombol Dalam Bingkai" \[ref=(f\d+e\d+)\]/);

  // B1: ref iframe basi tidak crash "Invalid frame in aria-ref selector"
  const badFrame = await call("click", { ref: "f999e12" });
  check(
    "B1 ref iframe basi menghasilkan pesan ramah (bukan Invalid frame crash)",
    badFrame.result.isError === true && !badFrame.text.includes("Invalid frame") && badFrame.text.includes("tidak ada lagi di halaman"),
    badFrame.text,
  );

  // B2: inspect, text, scroll menerima ref dan selector Playwright (:has-text, :visible) serta iframe ref
  const insPw = await call("inspect", { selector: 'button:has-text("Kirim Form")' });
  const txtPw = await call("text", { selector: 'button:has-text("Kirim Form"):visible' });
  const insRef = await call("inspect", { ref: rSubmit });
  const txtFrame = await call("text", { ref: rFrameBtn });
  const scrollRef = await call("scroll", { selector: 'div:has-text("Lebar sekali")', to: "right" });
  check(
    "B2 inspect/text/scroll mendukung ref, selector Playwright (:has-text/:visible), dan ref iframe",
    !insPw.result.isError &&
      insPw.text.includes("Kirim Form") &&
      !txtPw.result.isError &&
      txtPw.text.includes("Kirim Form") &&
      !insRef.result.isError &&
      insRef.text.includes("Kirim Form") &&
      !txtFrame.result.isError &&
      txtFrame.text.includes("Tombol Dalam Bingkai") &&
      !scrollRef.result.isError &&
      scrollRef.text.includes("mentok kanan"),
    { insPw: insPw.text.slice(0, 120), txtPw: txtPw.text, txtFrame: txtFrame.text, scrollRef: scrollRef.text },
  );

  // B3: text({}) tanpa selector membaca isi utama halaman
  const bodyText = await call("text", {});
  check("B3 text({}) tanpa selector membaca isi main/body halaman", !bodyText.result.isError && bodyText.text.includes("Pengujian V2"), bodyText.text.slice(0, 200));

  // B4: select_option menerima value kosong ""
  await call("select_option", { ref: rStatus, value: "aktif" });
  const clearSelect = await call("select_option", { ref: rStatus, value: "" });
  check(
    'B4 select_option({ value: "" }) memilih opsi placeholder kosong',
    !clearSelect.result.isError && (await page.inputValue("#status")) === "",
    { text: clearSelect.text, val: await page.inputValue("#status") },
  );

  // B5: fail-fast disabled click (< 1,5 s bukan 5 s)
  const disClick = await call("click", { ref: rDis });
  check(
    `B5 fail-fast klik tombol disabled (${disClick.ms} ms, dulu >5000 ms)`,
    disClick.result.isError === true && disClick.ms < 1_500 && disClick.text.includes("disabled"),
    { ms: disClick.ms, text: disClick.text },
  );

  // B6: fail-fast readonly fill (< 1,5 s bukan 5 s)
  const roFill = await call("fill", { ref: rRo, value: "coba" });
  check(
    `B6 fail-fast isi field read-only (${roFill.ms} ms, dulu >5000 ms)`,
    roFill.result.isError === true && roFill.ms < 1_500 && roFill.text.includes("read-only"),
    { ms: roFill.ms, text: roFill.text },
  );

  // B7: fail-fast Select2 wrapper menunjuk <select> aslinya + opsinya
  const s2Fill = await call("fill", { selector: "#select2-s2-native-container", value: "Staf" });
  check(
    `B7 fail-fast Select2 (${s2Fill.ms} ms) menunjuk #s2-native dan opsinya`,
    s2Fill.result.isError === true && s2Fill.ms < 800 && s2Fill.text.includes("Select2") && s2Fill.text.includes("#s2-native") && s2Fill.text.includes("Staf"),
    { ms: s2Fill.ms, text: s2Fill.text },
  );

  // B12: batch multi-langkah + dialog inline + screenshot inline
  const batched = await call("batch", {
    steps: [
      { action: "fill", ref: rNama, value: "Budi" },
      { action: "fill", ref: rEmail, value: "budi@contoh.id" },
      { action: "fill", ref: rCatatan, value: "123456789" },
      { action: "select_option", ref: rStatus, value: "aktif" },
      { action: "check", ref: rAgree, checked: true },
      { action: "click", ref: rSubmit },
    ],
    dialog: "accept",
    screenshot: "batch-form-ok",
  });
  const batchPng = join(assetsDir(TASK), "batch-form-ok.png");
  check(
    "B12 batch: 6 langkah + dialog accept + maxlength note + screenshot inline dalam 1 panggilan",
    !batched.result.isError &&
      batched.text.includes("6/6 langkah") &&
      batched.text.includes("Terkirim: Budi|aktif|true") &&
      batched.text.includes('nilai field sekarang "123456"') &&
      batched.text.includes("./assets/batch-form-ok.png") &&
      existsSync(batchPng) &&
      Boolean(imageOf(batched.result)),
    batched.text,
  );

  // B12b: batch berhenti rapi saat langkah ke-2 gagal, melaporkan langkah 1 berhasil
  const batchFail = await call("batch", {
    steps: [
      { action: "fill", ref: rNama, value: "Sari" },
      { action: "fill", ref: rRo, value: "gagal" },
      { action: "fill", ref: rEmail, value: "tidak-dijalankan@contoh.id" },
    ],
  });
  check(
    "B12b batch gagal sebagian: langkah 1 tercatat, langkah 2 gagal jelas, langkah 3 tidak jalan",
    batchFail.result.isError === true &&
      batchFail.text.includes("1/3 langkah") &&
      batchFail.text.includes("Gagal pada langkah 2") &&
      (await page.inputValue("#nama")) === "Sari" &&
      (await page.inputValue("#email")) === "budi@contoh.id",
    batchFail.text,
  );

  // B8: antrean serial anti-balapan pada pemanggilan paralel
  const [p1, p2, p3] = await Promise.all([
    call("fill", { ref: rNama, value: "Satu" }),
    call("fill", { ref: rNama, value: "Dua" }),
    call("fill", { ref: rNama, value: "Tiga" }),
  ]);
  check(
    "B8 serialisasi BrowserSession: pemanggilan paralel berjalan berurutan tanpa balapan",
    !p1.result.isError && !p2.result.isError && !p3.result.isError && (await page.inputValue("#nama")) === "Tiga",
    { val: await page.inputValue("#nama") },
  );

  // B13: inline dialog + inline screenshot pada click
  const inlineDel = await call("click", { ref: rDel, dialog: "accept", screenshot: "hapus-inline" });
  check(
    "B13 click dengan dialog + screenshot inline berjalan dalam 1 panggilan",
    !inlineDel.result.isError &&
      inlineDel.text.includes("Item terhapus") &&
      existsSync(join(assetsDir(TASK), "hapus-inline.png")) &&
      Boolean(imageOf(inlineDel.result)),
    inlineDel.text,
  );

  // B14: penyelamatan toast fana lewat screenshot({ from: "last_action" })
  const toastClick = await call("click", { selector: "#toast-btn" });
  await new Promise((r) => setTimeout(r, 1_100)); // tunggu sampai toast 900 ms hilang dari DOM
  const toastStillInDom = await page.locator("#ephemeral-toast").count();
  const rescued = await call("screenshot", { name: "toast-terselamatkan", from: "last_action" });
  const rescuedPath = join(assetsDir(TASK), "toast-terselamatkan.png");
  check(
    "B14 screenshot({ from: 'last_action' }) menyelamatkan bukti PNG toast yang sudah hilang dari DOM",
    !toastClick.result.isError &&
      toastClick.text.includes("Banner galat sementara!") &&
      toastStillInDom === 0 &&
      !rescued.result.isError &&
      existsSync(rescuedPath) &&
      pngSize(readFileSync(rescuedPath)) !== undefined,
    { toastText: toastClick.text, toastStillInDom, rescued: rescued.text, png: existsSync(rescuedPath) ? pngSize(readFileSync(rescuedPath)) : null },
  );

  // B9: screenshot menyimpan PNG penuh di disk, mengirim JPEG downscaled ke LLM (dan returnImage: false)
  const fullShot = await call("screenshot", { name: "halaman-1440" });
  const fullShotPath = join(assetsDir(TASK), "halaman-1440.png");
  const fullShotImg = imageOf(fullShot.result);
  const fullShotDims = pngSize(readFileSync(fullShotPath));
  const silentShot = await call("screenshot", { name: "tanpa-gambar", returnImage: false });
  check(
    "B9 screenshot: disk tetap PNG 1440×900 penuh, LLM menerima JPEG downscaled; returnImage:false tanpa gambar",
    !fullShot.result.isError &&
      fullShotDims?.width === 1440 &&
      fullShotDims?.height === 900 &&
      fullShotImg?.mimeType === "image/jpeg" &&
      !silentShot.result.isError &&
      imageOf(silentShot.result) === undefined &&
      existsSync(join(assetsDir(TASK), "tanpa-gambar.png")),
    { fullShotDims, mime: fullShotImg?.mimeType, silentHasImg: Boolean(imageOf(silentShot.result)) },
  );

  // B15: screenshot bertarget (ref/selector scroll ke tengah + crop: true)
  await page.evaluate(() => window.scrollTo(0, 0));
  const cropped = await call("screenshot", { name: "kartu-bawah-crop", selector: "#card-bottom", crop: true });
  const cropDims = pngSize(readFileSync(join(assetsDir(TASK), "kartu-bawah-crop.png")));
  check(
    "B15 screenshot({ selector, crop: true }) menggulung elemen jauh di bawah dan memotong tepat sesuai kotaknya",
    !cropped.result.isError &&
      cropDims !== undefined &&
      Math.abs(cropDims.width - 220) <= 2 &&
      Math.abs(cropDims.height - 80) <= 2 &&
      (await page.evaluate(() => window.scrollY)) > 1_000,
    { cropDims, scrollY: await page.evaluate(() => window.scrollY) },
  );

  // B16: network tool + console body 4xx/5xx ter-redaksi
  await call("click", { selector: "#api-422-btn" });
  await call("click", { selector: "#api-200-btn" });
  const netErr = await call("network", { status: "error" });
  const netQuota = await call("network", { url: "/api/quota", status: 200 });
  const cons = await call("console", {});
  check(
    "B16 network & console menampilkan method, status, body JSON ter-redaksi (422 & 200)",
    !netErr.result.isError &&
      netErr.text.includes("[422] POST /api/validate") &&
      netErr.text.includes("Email wajib diisi") &&
      !netErr.text.includes("rahasia-api-999") &&
      netErr.text.includes("••••••") &&
      !netQuota.result.isError &&
      netQuota.text.includes("[200] GET /api/quota") &&
      netQuota.text.includes("kuota bulanan habis") &&
      cons.text.includes("[http 422] POST") &&
      cons.text.includes("Email wajib diisi") &&
      !cons.text.includes("rahasia-api-999"),
    { netErr: netErr.text, netQuota: netQuota.text, cons: cons.text },
  );

  // B17: aria-disabled fail-fast + diagnostik klik tanpa perubahan (fokus berpindah & request jaringan)
  const ariaDisClick = await call("click", { ref: rAriaDis });
  const noChangeFocus = await call("click", { selector: "#noop-btn" });
  const noChangeNet = await call("click", { selector: "#api-200-btn" });
  check(
    `B17 fail-fast aria-disabled (${ariaDisClick.ms} ms) & diagnostik klik tanpa perubahan (fokus + jaringan)`,
    ariaDisClick.result.isError === true &&
      ariaDisClick.ms < 1_500 &&
      ariaDisClick.text.includes("disabled") &&
      noChangeFocus.text.includes("Tidak ada perubahan") &&
      noChangeFocus.text.includes("fokus berpindah") &&
      noChangeNet.text.includes("Tidak ada perubahan") &&
      noChangeNet.text.includes("request jaringan"),
    { ariaDisMs: ariaDisClick.ms, ariaDisText: ariaDisClick.text, noChangeFocus: noChangeFocus.text, noChangeNet: noChangeNet.text },
  );

  // B18: cache snapshot tidak menghasilkan diff palsu saat DOM berubah di luar aksi
  await page.evaluate(() => {
    const p = document.createElement("p");
    p.textContent = "Muncul dari latar";
    document.querySelector("main")!.append(p);
  });
  const afterBgMutation = await call("click", { selector: "#noop-btn" });
  check(
    "B18 cache snapshot mendeteksi mutasi DOM latar sehingga tidak melaporkan perubahan palsu pada klik berikutnya",
    !afterBgMutation.text.includes("Muncul dari latar"),
    afterBgMutation.text,
  );

  // B12c: batch berhenti otomatis bila langkah tengah memicu navigasi
  const batchNav = await call("batch", {
    steps: [
      { action: "click", selector: "#nav-btn" },
      { action: "fill", selector: "#nama", value: "harus-dilewati" },
    ],
  });
  check(
    "B12c batch berhenti otomatis saat halaman berpindah sebelum langkah selesai",
    !batchNav.result.isError && batchNav.text.includes("dilewati karena halaman berpindah") && page.url().endsWith("/tujuan"),
    batchNav.text,
  );

  // B11: snapshot auto-ringkas tabel panjang + mode interactiveOnly
  await call("open", { url: `${base}/panjang`, includeSnapshot: false });
  const autoCompact = await call("snapshot", { maxChars: 2_500 });
  const onlyInteractive = await call("snapshot", { interactiveOnly: true });
  check(
    "B11 snapshot halaman bertabel panjang otomatis meringkas baris sehingga tombol bawah tetap terbaca",
    !autoCompact.result.isError &&
      autoCompact.text.includes("baris tabel lain diringkas") &&
      autoCompact.text.includes('button "Kirim Akhir"') &&
      !onlyInteractive.result.isError &&
      !onlyInteractive.text.includes("Paragraf statis penjelasan") &&
      onlyInteractive.text.includes('button "Kirim Akhir"'),
    { autoLen: autoCompact.text.length, hasEnd: autoCompact.text.includes("Kirim Akhir"), interactiveLen: onlyInteractive.text.length },
  );
} finally {
  await session.close();
  server.close();
}

rmSync(sandbox, { recursive: true, force: true });
if (failed > 0) {
  console.error(`\n${failed} pengujian gagal`);
  process.exit(1);
}
console.log("\nSemua pengujian browser v2 lulus.");
process.exit(0);
