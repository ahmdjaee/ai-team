/** Uji logika halaman Project: tab, kepala, tabel tugas, dan ringkasan report. Deterministik: bun scripts/check-project-page.ts */
import type { Finding, ProjectReport, TaskSummary } from "../web/api.ts";
import { projectHeaderText, projectNewTaskPath, projectTabs, resolveProjectTab } from "../web/lib/project-header.ts";
import {
  areaRows,
  curatorDetails,
  curatorStamp,
  openCountsText,
  reportVerdict,
  resolveReportSection,
  summaryFindings,
  withReportSection,
} from "../web/lib/project-report.ts";
import { projectTaskRows, readTaskFilter, taskFilterOptions } from "../web/lib/project-tasks.ts";
import { formatTabCount } from "../web/lib/tabs.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Baris tab
const tabs = projectTabs({ tasks: 24, reports: 0 });
expect("urutan tab", tabs.map((tab) => tab.label), ["Konteks", "Memori", "Tugas", "Report", "Setelan"]);
expect("hitungan hanya di Tugas dan Report", tabs.map((tab) => tab.count), [undefined, undefined, 24, 0, undefined]);
expect("hitungan 0 tidak tampil", formatTabCount(tabs[3]?.count), null);
expect("?tab=settings membuka Setelan", resolveProjectTab("settings"), "settings");
expect("?tab=recap tetap membuka Report", resolveProjectTab("recap"), "recap");
expect("?tab= tidak dikenal jatuh ke Konteks", resolveProjectTab("laporan"), "context");
expect("tanpa ?tab= membuka Konteks", resolveProjectTab(null), "context");

// 2. Kepala halaman
expect("biaya dan yang menunggu", projectHeaderText({ costUsd: 178, taskCount: 24, waitingCount: 2 }), {
  cost: "$178.00 total",
  waiting: "2 butuh Anda",
  title: "24 tugas · 2 butuh Anda · Biaya $178.0000",
});
expect("project kosong tanpa teks", projectHeaderText({ costUsd: 0, taskCount: 0, waitingCount: 0 }), {
  cost: "",
  waiting: "",
  title: "0 tugas",
});
expect("Tugas baru memakai project ini, bukan saringan sidebar", projectNewTaskPath("toko", "tab=tasks&project=hr"), "/tasks/new?project=toko");
expect("id project di-encode", projectNewTaskPath("a&b", ""), "/tasks/new?project=a%26b");

// 3. Tabel tugas
const task = (id: string, extra: Partial<TaskSummary>): TaskSummary => ({
  id,
  title: `Tugas ${id}`,
  role: "qa",
  projectId: "toko",
  status: "done",
  createdAt: "2026-12-20T10:00:00Z",
  updatedAt: "2026-12-20T10:00:00Z",
  costUsd: 0,
  assignments: [],
  assetCount: 0,
  hasReport: false,
  ...extra,
});
const tasks = [
  task("T-9", { status: "done", role: "engineer", costUsd: 6.634 }),
  task("T-10", { status: "done" }),
  task("T-11", { status: "running", updatedAt: "2026-12-29T10:00:00Z", costUsd: 0.0611 }),
];
const none = { status: "", role: "" };
const rows = projectTaskRows(tasks, none);
expect("terakhir diubah di atas, seri diurutkan nomor", rows.map((row) => row.id), ["T-11", "T-10", "T-9"]);
expect("biaya ringkas, strip kalau nol", rows.map((row) => row.cost), ["$0.061", "–", "$6.63"]);
expect("biaya penuh di keterangan", rows.map((row) => row.costTitle), ["$0.0611", undefined, "$6.6340"]);
expect("hanya yang belum selesai ditebalkan", rows.map((row) => row.strong), [true, false, false]);
expect("nama bot", rows.map((row) => row.roleLabel), ["QA", "QA", "Engineer"]);
expect("saring status", projectTaskRows(tasks, { status: "done", role: "" }).length, 2);
expect("saring status dan bot", projectTaskRows(tasks, { status: "done", role: "qa" }).map((row) => row.id), ["T-10"]);
expect("urutan data asal tidak diubah", tasks.map((item) => item.id), ["T-9", "T-10", "T-11"]);
expect("saringan sidebar tidak ikut menyaring tabel", readTaskFilter(new URLSearchParams("status=done&role=qa")), none);
expect("saringan tabel dibaca dari URL", readTaskFilter(new URLSearchParams("taskStatus=done&taskRole=qa")), { status: "done", role: "qa" });
const options = taskFilterOptions(tasks, { status: "failed", role: "" });
expect("pilihan status: yang ada + yang sedang dipilih", options.status.map((item) => item.value), ["", "running", "done", "failed"]);
expect("pilihan bot menurut nama", options.role.map((item) => item.label), ["Semua bot", "Engineer", "QA"]);

// 4. Report
expect("kesimpulan belum siap", reportVerdict("x\n- **Kesimpulan:** Belum siap\n"), "BELUM SIAP");
expect("kesimpulan dengan catatan tidak terbaca SIAP", reportVerdict("**Kesimpulan**: SIAP DENGAN CATATAN"), "SIAP DENGAN CATATAN");
expect("tanpa kesimpulan", reportVerdict("Belum dikurasi"), undefined);
expect("bawaan Ringkasan", resolveReportSection(new URLSearchParams("tab=recap")), "summary");
expect("?section=findings membuka Temuan", resolveReportSection(new URLSearchParams("tab=recap&section=findings")), "findings");
expect("tautan satu temuan membuka Temuan", resolveReportSection(new URLSearchParams("tab=recap&finding=F-012")), "findings");
expect("ke Ringkasan melepas rujukan temuan", withReportSection(new URLSearchParams("tab=recap&section=findings&finding=F-012"), "summary").toString(), "tab=recap");
expect("ke Temuan menyimpan parameter lain", withReportSection(new URLSearchParams("tab=recap&project=toko"), "findings").toString(), "tab=recap&project=toko&section=findings");
expect("hitungan terbuka", openCountsText({ blocker: 2, major: 8 }), "2 blocker, 8 major, dan 0 minor terbuka");

const curator: ProjectReport["curator"] = { running: false, costUsd: 0, runs: 0, pending: 0, inProgress: [], inbox: 0 };
expect("belum pernah dikurasi", curatorStamp(curator), "Belum pernah dikurasi");
expect("sedang berjalan mengalahkan jadwal", curatorStamp({ running: true, scheduledAt: "2026-12-29T10:00:00Z" }), "Kurator sedang merapikan report…");
expect("terjadwal", curatorStamp({ running: false, scheduledAt: "2026-12-29T10:00:00Z" }).startsWith("Kurasi otomatis dijadwalkan 29 Des"), true);
expect("diperbarui", curatorStamp({ running: false, lastRunAt: "2026-12-29T10:00:00Z" }).startsWith("Diperbarui 29 Des"), true);
expect("kurator tanpa akun", curatorDetails(curator), "Belum ada akun AI untuk kurator");
expect("antrean dan biaya kurator", curatorDetails({ ...curator, engine: "claude", pending: 2, inbox: 1, costUsd: 0.5 }), "Kurator di Claude · 2 laporan belum dikurasi · 1 catatan memori menunggu · biaya kurator $0.5000");
expect("Gemini tanpa biaya diberi tahu", curatorDetails({ ...curator, engine: "antigravity" }).endsWith("(Gemini tidak melaporkan biaya)"), true);

const finding = (id: string, status: Finding["status"], severity: Finding["severity"], area?: string): Finding =>
  ({ id, status, severity, area, title: id, occurrences: [], createdAt: "", updatedAt: "" }) as unknown as Finding;
const findings = [
  finding("F-021", "open", "blocker", "Checkout"),
  finding("F-018", "open", "blocker", "Checkout"),
  finding("F-012", "open", "major", "Akun"),
  finding("F-009", "needs_retest", "blocker", "Checkout"),
  finding("F-003", "fixed", "minor"),
  finding("F-002", "wontfix", "minor", "Lama"),
];
const summary = summaryFindings(findings);
expect("yang menghalangi: blocker terbuka saja", summary.blocking.map((item) => item.id), ["F-018", "F-021"]);
expect("menunggu uji ulang tidak dihitung dua kali", summary.retest.map((item) => item.id), ["F-009"]);
expect("jumlah di saklar Temuan = yang masih terbuka", summary.open, 4);
expect("per area: terbanyak di atas, area ditutup dilewati", areaRows(findings), [
  { area: "Checkout", open: 2, retest: 1, fixed: 0 },
  { area: "Akun", open: 1, retest: 0, fixed: 0 },
  { area: "Tanpa area", open: 0, retest: 0, fixed: 1 },
]);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian halaman Project lulus.");
