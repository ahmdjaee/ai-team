/** Uji logika baris tab: navigasi papan ketik, tab yang bisa difokus, dan format hitungan. Deterministik: bun run check:tabs */
import { formatTabCount, nextTabIndex, tabDotClass, tabOptionLabel, tabsFit, tabStopId } from "../web/lib/tabs.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Navigasi panah
expect("panah kanan ke tab berikutnya", nextTabIndex(0, 3, "ArrowRight"), 1);
expect("panah kanan di ujung berputar ke awal", nextTabIndex(2, 3, "ArrowRight"), 0);
expect("panah kiri ke tab sebelumnya", nextTabIndex(2, 3, "ArrowLeft"), 1);
expect("panah kiri di awal berputar ke ujung", nextTabIndex(0, 3, "ArrowLeft"), 2);
expect("Home ke tab pertama", nextTabIndex(2, 3, "Home"), 0);
expect("End ke tab terakhir", nextTabIndex(0, 3, "End"), 2);
expect("satu tab tetap di tempat", [nextTabIndex(0, 1, "ArrowRight"), nextTabIndex(0, 1, "ArrowLeft")], [0, 0]);
expect("tombol lain dibiarkan", ["Enter", " ", "Tab", "ArrowDown", "a"].map((key) => nextTabIndex(0, 3, key)), [null, null, null, null, null]);
expect("daftar kosong tidak punya tujuan", nextTabIndex(0, 0, "ArrowRight"), null);

// 2. Tab yang dicapai tombol Tab
const tabs = [
  { id: "work", label: "Kerja" },
  { id: "report", label: "Laporan", count: 4 },
];
expect("tab aktif yang bisa difokus", tabStopId(tabs, "report"), "report");
expect("value di luar daftar jatuh ke tab pertama", tabStopId(tabs, "settings"), "work");
expect("daftar kosong tanpa tab fokus", tabStopId([], "work"), undefined);

// 3. Format hitungan
expect("hitungan biasa", formatTabCount(24), "24");
expect("nol dan kosong tidak tampil", [formatTabCount(0), formatTabCount(undefined)], [null, null]);
expect("angka rusak tidak tampil", [formatTabCount(Number.NaN), formatTabCount(-3), formatTabCount(Infinity)], [null, null, null]);
expect("ribuan memakai titik", [formatTabCount(999), formatTabCount(1234), formatTabCount(1234567)], ["999", "1.234", "1.234.567"]);

// 4. Warna titik
expect("tanpa titik", [tabDotClass(undefined), tabDotClass(false)], [null, null]);
expect("titik berlangsung merah, titik isi biru", [tabDotClass(true), tabDotClass("mark")], ["bg-live-dot", "bg-accent"]);

// 5. Muat atau tidak: judul boleh menyusut sampai lebar minimumnya
expect("muat apa adanya", tabsFit({ natural: 380, own: 380, title: 400, titleMin: 128 }), true);
expect("muat setelah judul menyusut", tabsFit({ natural: 380, own: 90, title: 420, titleMin: 128 }), true);
expect("tidak muat walau judul sudah minimum", tabsFit({ natural: 380, own: 300, title: 128, titleMin: 128 }), false);
expect("judul lebih sempit dari minimumnya tidak mengurangi ruang", tabsFit({ natural: 100, own: 100, title: 90, titleMin: 128 }), true);
expect("label pilihan memuat hitungan", [tabOptionLabel({ id: "a", label: "Kerja" }), tabOptionLabel({ id: "b", label: "Diff", count: 1234 })], ["Kerja", "Diff 1.234"]);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian baris tab lulus.");
