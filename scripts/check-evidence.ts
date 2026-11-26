/**
 * Uji asal bukti (putaran mana yang memiliki tiap screenshot) dan tautan bukti di teks laporan.
 * Tanpa model, tanpa server: bun run check:evidence
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// recap.ts ikut memuat tasks.ts/config.ts; arahkan ke folder sementara supaya data sungguhan tidak tersentuh.
const dataDir = mkdtempSync(join(tmpdir(), "ai-team-evidence-"));
process.env.DATA_DIR = dataDir;

const { evidenceOrigins } = await import("../server/evidence.ts");
const { reportRounds } = await import("../server/recap.ts");
const { renderMarkdown } = await import("../web/markdown.ts");

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok   " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

type Origins = ReturnType<typeof evidenceOrigins>;
const pick = (items: Origins, name: string) => items.find((item) => item.name === name);
const roundOf = (items: Origins, name: string) => {
  const item = pick(items, name);
  return item ? [item.round ?? null, item.via ?? null] : "hilang";
};

const report = [
  "# Uji login",
  "",
  "- **Hasil:** GAGAL",
  "",
  "## Cakupan uji",
  "| # | Kasus | Hasil | Bukti |",
  "|---|-------|-------|-------|",
  "| 1 | Login benar | lulus | `./assets/login-ok.png` |",
  "| 2 | Dashboard | lulus | admin-monitoring-dashboard |",
  "",
  "## Temuan",
  "### T-1 · Tombol simpan mati · major · ref F-012",
  "- **Bukti:** `![](./assets/save-broken.png)`",
  "",
  "### T-2 · Teks terpotong · minor",
  "- **Bukti:** `./assets/x-1.png`",
  "",
  "## Uji ulang F-012 — QA · 2026-11-24",
  "- **Hasil:** LULUS",
  "| F-012 | sudah tidak muncul | `./assets/retest-save.png` (bandingkan `./assets/save-broken.png`) |",
  "Lihat juga retest-x-1.png dan x-1-b.png, serta halaman login.",
  "",
].join("\n");
const rounds = reportRounds(report);
expect("contoh laporan punya dua putaran", rounds.length, 2);

const at = (minute: number): string => new Date(Date.UTC(2026, 10, 24, 8, minute)).toISOString();
const assignments = [
  { role: "qa" as const, startedAt: at(0) },
  { role: "engineer" as const, startedAt: at(20) },
  { role: "qa" as const, startedAt: at(40) },
];
const assets = [
  { name: "login-ok.png", takenAt: at(1) },
  { name: "admin-monitoring-dashboard.png", takenAt: at(2) },
  { name: "save-broken.png", takenAt: at(3) },
  { name: "x-1.png", takenAt: at(4) },
  { name: "tidak-disebut-awal.png", takenAt: at(5) },
  { name: "retest-save.png", takenAt: at(41) },
  { name: "retest-x-1.png", takenAt: at(42) },
  { name: "x-1-b.png", takenAt: at(43) },
  { name: "login.png", takenAt: at(44) },
  { name: "engineer-shot.png", takenAt: at(25) },
  { name: "sebelum-run.png", takenAt: new Date(Date.UTC(2026, 10, 23)).toISOString() },
  { name: "tanpa-waktu.png" },
];
const items = evidenceOrigins({ rounds, assets, assignments });

expect("semua aset dikembalikan", items.length, assets.length);
expect("nama lengkap disebut → putaran itu", roundOf(items, "login-ok.png"), [0, "mention"]);
expect("stem tanpa .png cocok", roundOf(items, "admin-monitoring-dashboard.png"), [0, "mention"]);
expect("disebut di dua putaran → putaran pertama", roundOf(items, "save-broken.png"), [0, "mention"]);
expect("x-1 hanya dari sebutannya sendiri", roundOf(items, "x-1.png"), [0, "mention"]);
expect("retest-x-1 tidak tertukar dengan x-1", roundOf(items, "retest-x-1.png"), [1, "mention"]);
expect("x-1-b tidak tertukar dengan x-1", roundOf(items, "x-1-b.png"), [1, "mention"]);
expect("stem satu kata tidak dicocokkan", roundOf(items, "login.png"), [1, "run"]);
expect("tidak disebut, satu run dengan gambar yang disebut → tebakan run", roundOf(items, "tidak-disebut-awal.png"), [0, "run"]);
expect("run tanpa gambar yang disebut → tidak terlacak", roundOf(items, "engineer-shot.png"), [null, null]);
expect("run tidak terlacak tetap tercatat", pick(items, "engineer-shot.png")?.run, { role: "engineer", startedAt: at(20) });
expect("diambil sebelum run pertama → tanpa run", pick(items, "sebelum-run.png")?.run ?? null, null);
expect("tanpa waktu berkas → tanpa run", pick(items, "tanpa-waktu.png")?.run ?? null, null);
expect("blok temuan ber-ref → id register", pick(items, "save-broken.png")?.findings, ["F-012"]);
expect("blok temuan tanpa ref → nomor T-n", pick(items, "x-1.png")?.findings, ["T-2"]);
expect("bukan di blok temuan → tanpa temuan", pick(items, "login-ok.png")?.findings, []);
expect(
  "urutan: putaran, posisi sebutan, tebakan run menurut waktu, lalu yang tidak terlacak menurut waktu",
  items.map((item) => item.name),
  [
    "login-ok.png",
    "admin-monitoring-dashboard.png",
    "save-broken.png",
    "x-1.png",
    "tidak-disebut-awal.png",
    "retest-save.png",
    "retest-x-1.png",
    "x-1-b.png",
    "login.png",
    "sebelum-run.png",
    "engineer-shot.png",
    "tanpa-waktu.png",
  ],
);

// Seri suara run → putaran terakhir.
const tie = evidenceOrigins({
  rounds: reportRounds("# A\n\n- **Hasil:** LULUS\n`./assets/a-1.png`\n\n## Uji ulang\n- **Hasil:** LULUS\n`./assets/b-1.png`\n"),
  assets: [
    { name: "a-1.png", takenAt: at(1) },
    { name: "b-1.png", takenAt: at(2) },
    { name: "c-1.png", takenAt: at(3) },
  ],
  assignments: [{ role: "qa", startedAt: at(0) }],
});
expect("suara seri → putaran terakhir", roundOf(tie, "c-1.png"), [1, "run"]);

// Nama lengkap aset lain menang atas stem: `a-b` (berkas tanpa ekstensi gambar tidak ada, jadi pakai dua ekstensi).
const clash = evidenceOrigins({
  rounds: reportRounds("# A\n\n- **Hasil:** LULUS\nlihat a-b.png\n"),
  assets: [{ name: "a-b.png" }, { name: "a-b.jpg" }],
  assignments: [],
});
expect("sebutan lengkap memilih berkas yang tepat", roundOf(clash, "a-b.png"), [0, "mention"]);
expect("ekstensi lain tidak ikut tercocokkan", roundOf(clash, "a-b.jpg"), [null, null]);

expect("tanpa laporan → semua tidak terlacak", evidenceOrigins({ rounds: [], assets: [{ name: "a-b.png" }], assignments: [] })[0]?.round ?? null, null);

// Tautan bukti di teks laporan.
const html = renderMarkdown("Bukti: `./assets/a-b.png`, `![](./assets/c-d.png)`, `assets/e.jpg`, `npm run build`, `./assets/notes.md`", "T-9");
expect("kode ./assets jadi tautan", html.includes('<a href="/api/tasks/T-9/assets/a-b.png" target="_blank" rel="noreferrer" data-asset-ref="a-b.png"><code>./assets/a-b.png</code></a>'), true);
expect("kode ![](./assets/…) jadi tautan dengan path asli", html.includes('href="/api/tasks/T-9/assets/c-d.png"') && html.includes("<code>![](./assets/c-d.png)</code></a>"), true);
expect("kode assets/… tanpa ./ jadi tautan", html.includes('href="/api/tasks/T-9/assets/e.jpg"'), true);
expect("kode biasa tetap kode", html.includes("<code>npm run build</code>") && !html.includes('data-asset-ref="npm'), true);
expect("berkas bukan gambar tidak ditautkan", html.includes("<code>./assets/notes.md</code>") && !html.includes("notes.md\"><code>"), true);
expect("tanpa taskId tetap kode", renderMarkdown("`./assets/a-b.png`").includes("<code>./assets/a-b.png</code>") && !renderMarkdown("`./assets/a-b.png`").includes("<a "), true);
expect("gambar markdown biasa tetap gambar", renderMarkdown("![x](./assets/a-b.png)", "T-9").includes('<img src="/api/tasks/T-9/assets/a-b.png"'), true);

rmSync(dataDir, { recursive: true, force: true });
console.log(failed === 0 ? "\nSemua uji bukti lulus." : `\n${failed} uji bukti GAGAL.`);
process.exit(failed === 0 ? 0 : 1);
