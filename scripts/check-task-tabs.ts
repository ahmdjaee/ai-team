/** Uji logika tampilan tab tugas selain Kerja: Laporan, Diff, Live, dan Lampiran. Jalankan: bun scripts/check-task-tabs.ts */
import type { DocInfo } from "../web/api.ts";
import { fileName, formatFileSize, groupByFolder } from "../web/lib/attachments.ts";
import { diffFileDetail, diffStatusNote } from "../web/lib/diff-list.ts";
import { isChunkError, loadErrorText } from "../web/lib/load-error.ts";
import { liveAddress, liveBrowserLabel, liveStatusText, liveTabLabel } from "../web/lib/live-label.ts";
import { downloadName, exportUrl, isRenderedExport, projectExportItems, taskExportItems, type ExportItem } from "../web/lib/report-export.ts";
import { openFindingsText, reportSectionLabel, roundBodyWithoutTitle, settledFindingsText } from "../web/lib/report-summary.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Baris hasil laporan
expect("dua tingkat digabung dengan dan", openFindingsText(["major", "minor", "major"]), "2 major dan 1 minor masih terbuka");
expect("tiga tingkat berurut dari terberat", openFindingsText(["minor", "blocker", "major"]), "1 blocker, 1 major, dan 1 minor masih terbuka");
expect("satu tingkat", openFindingsText(["blocker"]), "1 blocker masih terbuka");
expect("tanpa temuan terbuka", openFindingsText([]), "Tidak ada temuan terbuka");
expect("menunggu dan selesai", settledFindingsText(1, 3), "1 menunggu uji ulang · 3 selesai");
expect("hanya selesai", settledFindingsText(0, 2), "2 selesai");
expect("keduanya nol", settledFindingsText(0, 0), "");
expect("label saklar Ringkasan", reportSectionLabel("main", 3), "Ringkasan");
expect("label saklar Temuan dengan hitungan", reportSectionLabel("findings", 3), "Temuan 3");
expect("label saklar Temuan kosong", reportSectionLabel("findings", 0), "Temuan 0");

// 2. Judul putaran tidak tampil dua kali, dan isi lain tidak hilang
expect("heading pembuka yang sama dibuang", roundBodyWithoutTitle("# Uji checkout\n\nIsi", "Uji checkout"), "\nIsi");
expect("penanda tebal dan kode diabaikan", roundBodyWithoutTitle("## Uji `T-1` **ulang**\nIsi", "Uji T-1 ulang"), "Isi");
expect("heading berpenutup #", roundBodyWithoutTitle("\n# Judul #\r\nIsi", "Judul"), "Isi");
expect("heading berbeda dipertahankan", roundBodyWithoutTitle("## Ringkasan\nIsi", "Laporan awal"), "## Ringkasan\nIsi");
expect("heading yang bukan pembuka dipertahankan", roundBodyWithoutTitle("Pengantar\n# Judul\nIsi", "Judul"), "Pengantar\n# Judul\nIsi");
expect("heading tingkat 3 dipertahankan", roundBodyWithoutTitle("### Judul\nIsi", "Judul"), "### Judul\nIsi");
expect("isi kosong", roundBodyWithoutTitle("", "Judul"), "");

// 3. Daftar berkas Diff
expect("berkas diubah tanpa keterangan", diffStatusNote("M"), undefined);
expect("berkas baru", diffStatusNote("A"), { text: "baru", tone: "green" });
expect("belum dilacak juga baru", diffStatusNote("U"), { text: "baru", tone: "green" });
expect("berkas dihapus", diffStatusNote("D"), { text: "dihapus", tone: "red" });
expect("ganti nama", diffStatusNote("R"), { text: "ganti nama", tone: "blue" });
expect("folder dan asal", diffFileDetail("app/Models", "staged"), "app/Models · staged");
expect("berkas akar hanya asal", diffFileDetail("", "unstaged"), "unstaged");
expect("belum dilacak tanpa asal", diffFileDetail("tests", "untracked"), "tests");
expect("perbandingan tanpa asal", diffFileDetail("tests", "compare"), "tests");

// 4. Tab Live
expect("alamat dipisah: situs dan jalur", ["http://ai-team.local/tasks/T-136/live", "https://toko.test:8443/?q=1", "https://toko.test/", "about:blank"].map(liveAddress), [
  { host: "ai-team.local", path: "/tasks/T-136/live" },
  { host: "toko.test:8443", path: "/?q=1" },
  { host: "toko.test", path: "" },
  { host: "about:blank", path: "" },
]);
expect("browser dengan ukuran", liveBrowserLabel({ active: true, viewport: { width: 1440, height: 900 } }), "Chromium · 1440 × 900");
expect("browser tanpa ukuran", liveBrowserLabel({ active: true }), "Chromium");
expect("browser mati walau ukurannya tersisa", liveBrowserLabel({ active: false, viewport: { width: 1440, height: 900 } }), "Browser tidak aktif");
expect("satu tab tidak diberi keterangan", liveTabLabel({ tabCount: 1, tabIndex: 1 }), undefined);
expect("beberapa tab", liveTabLabel({ tabCount: 3, tabIndex: 2 }), "Tab 2/3");
expect("indeks tab belum ada", liveTabLabel({ tabCount: 2 }), "Tab 1/2");
expect("status tanpa aksi", liveStatusText(undefined), "Belum ada aksi browser");
expect("status dengan aksi", liveStatusText("browser.click"), "Aksi terakhir: browser.click");

// 5. Lampiran
const doc = (path: string): DocInfo => ({ path, size: 1, mtime: "2026-12-29T00:00:00.000Z" });
expect(
  "dikelompokkan per folder menurut urutan server",
  groupByFolder([doc("a.md"), doc("uploads/b.csv"), doc("c.md"), doc("uploads/x/d.md")]).map((group) => [group.folder, group.docs.map((item) => item.path)]),
  [["", ["a.md", "c.md"]], ["uploads/", ["uploads/b.csv"]], ["uploads/x/", ["uploads/x/d.md"]]],
);
expect("tanpa lampiran", groupByFolder([]), []);
expect("nama berkas di folder", fileName("uploads/x/d.md"), "d.md");
expect("nama berkas di akar", fileName("d.md"), "d.md");
expect("ukuran byte", formatFileSize(512), "512 B");
expect("ukuran KB", formatFileSize(4_200), "4 KB");
expect("ukuran MB", formatFileSize(1_572_864), "1.5 MB");

// Menu Ekspor (tugas dan project memakai komponen yang sama)
const taskExports = taskExportItems({ report: "/t/report", findings: "/t/findings" });
expect("ekspor tugas", taskExports.map((item) => [item.label, item.url]), [
  ["Laporan PDF", "/t/report.pdf"],
  ["Laporan HTML", "/t/report.html"],
  ["Temuan PDF", "/t/findings.pdf"],
  ["Temuan Markdown", "/t/findings.md"],
]);
const projectExports = projectExportItems({ report: "/p/report", findings: "/p/findings" });
expect("ekspor project", projectExports.map((item) => [item.label, item.url]), [
  ["Report PDF", "/p/report.pdf"],
  ["Report HTML", "/p/report.html"],
  ["Report Markdown", "/p/report.md"],
  ["Temuan PDF", "/p/findings.pdf"],
  ["Temuan Markdown", "/p/findings.md"],
]);
/** Isi berkas tanpa akhiran formatnya. */
const contents = (items: ExportItem[], pdf: boolean) => new Set(items.filter((item) => item.url.endsWith(".pdf") === pdf).map((item) => item.url.replace(/\.\w+$/, "")));
expect("setiap ekspor punya versi PDF", [taskExports, projectExports].map((items) => [...contents(items, false)].every((base) => contents(items, true).has(base))), [true, true]);
expect("tiap pilihan ekspor punya keterangan", [...taskExports, ...projectExports].every((item) => item.description.length > 0), true);
expect("pilihan dikenal memberi alamat unduhan", exportUrl(projectExports, "findings-md"), "/p/findings.md");
expect("pilihan tak dikenal tidak mengunduh apa pun", exportUrl(taskExports, "report-md"), undefined);
expect("hanya PDF yang ditunggu", taskExports.map((item) => isRenderedExport(item.url)), [true, false, true, false]);
expect("nama berkas dari server", [downloadName('attachment; filename="laporan-T-1.pdf"', "x"), downloadName("attachment; filename*=UTF-8''r%C3%A9.pdf", "x"), downloadName(null, "x.pdf")], ["laporan-T-1.pdf", "ré.pdf", "x.pdf"]);

// Bagian yang gagal dimuat (berkas halaman lama hilang setelah rilis)
expect(
  "kegagalan unduh dikenali di Chromium, Firefox, dan WebKit",
  [
    "Failed to fetch dynamically imported module: http://127.0.0.1/assets/Settings-abc.js",
    "error loading dynamically imported module: http://127.0.0.1/assets/Settings-abc.js",
    "Importing a module script failed.",
    "Cannot read properties of undefined (reading 'map')",
  ].map((message) => isChunkError(new TypeError(message))),
  [true, true, true, false],
);
expect("kesalahan lain menyebut pesannya", loadErrorText(new Error("data rusak")).detail, "data rusak");

if (failed) {
  console.error(`\n${failed} pemeriksaan gagal`);
  process.exit(1);
}
console.log("\nsemua lolos");
