/** Uji logika sidebar Opsi D (resize, grup prioritas, saringan, pencarian palette). Deterministik: bun run check:sidebar */
import { workTargets } from "../web/lib/finding-actions.ts";
import type { ProjectInfo, TaskListItem, TaskStatus } from "../web/api.ts";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  countGlobalActive,
  countGlobalAttention,
  filterSidebarTasks,
  formatRelativeAge,
  groupSidebarTasks,
  resolveHubProject,
  resolveStatusFilter,
  searchPalette,
  taskMetaEmphasis,
  taskStatusSummary,
} from "../web/lib/sidebar.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Batas lebar resize sidebar
expect("lebar default saat NaN/kosong", clampSidebarWidth(undefined), SIDEBAR_DEFAULT_WIDTH);
expect("lebar default saat string rusak", clampSidebarWidth("abc"), SIDEBAR_DEFAULT_WIDTH);
expect("clamp minimum 260px", clampSidebarWidth(180), SIDEBAR_MIN_WIDTH);
expect("clamp maksimum 440px", clampSidebarWidth(900), SIDEBAR_MAX_WIDTH);
expect("lebar valid dibulatkan", clampSidebarWidth(318.6), 319);
expect("string angka valid diterima", clampSidebarWidth("340"), 340);

const makeTask = (id: string, status: TaskStatus, extra: Partial<TaskListItem> = {}): TaskListItem => ({
  id,
  title: `Tugas ${id}`,
  role: "engineer",
  projectId: "ews",
  status,
  createdAt: "2026-12-09T10:00:00Z",
  updatedAt: "2026-12-09T10:00:00Z",
  costUsd: 0,
  assignments: [{ role: "engineer", startedAt: "2026-12-09T10:00:00Z", costUsd: 0 }],
  assetCount: 0,
  hasReport: false,
  ...extra,
});

const sample: TaskListItem[] = [
  makeTask("T-094", "waiting", { projectId: "ews", role: "engineer", title: "Validasi Overlay DFBP" }),
  makeTask("T-092", "needs_review", {
    projectId: "ews",
    role: "uiux",
    title: "Audit Periodic List",
    suggestedNext: { role: "qa", note: "uji ulang", at: "2026-12-09T10:00:00Z" },
  }),
  makeTask("T-093", "running", { projectId: "ews", role: "qa", live: true, assetCount: 6, title: "Uji login SSO" }),
  makeTask("T-089", "running", { projectId: "portal", role: "engineer", title: "Refactor auth middleware" }),
  makeTask("T-095", "queued", { projectId: "ews", role: "qa", title: "Antre ekspor PDF" }),
  makeTask("T-091", "done", { projectId: "ews", role: "reviewer", title: "Review PR #412" }),
  makeTask("T-088", "cancelled", { projectId: "portal", role: "devops", title: "Batal migrasi" }),
  makeTask("T-087", "failed", { projectId: "portal", role: "engineer", title: "Build staging gagal" }),
];

// Tujuan pintasan Kirim ke Kerja dari register.
expect("pilih tugas terakhir dalam project", workTargets(sample, "ews", "T-091").target?.id, "T-091");
expect("tugas terakhir lintas project harus memilih ulang", workTargets(sample, "ews", "T-089").target, undefined);
expect("tugas dibatalkan tidak bisa menerima draf", workTargets(sample, "portal", "T-088").tasks.map(t => t.id), ["T-089", "T-087"]);
expect("satu tugas yang bisa menerima draf dipilih langsung", workTargets(sample.slice(0, 4), "portal").target?.id, "T-089");
expect("tanpa tugas jangan lintas project", workTargets(sample, "kosong").tasks, []);

// 2. Pengelompokan prioritas
const grouped = groupSidebarTasks(sample);
expect(
  "grup Butuh Anda berisi waiting + needs_review + failed",
  grouped.attention.map((t) => t.id),
  ["T-094", "T-092", "T-087"],
);
expect(
  "grup Sedang Berjalan berisi running + queued",
  grouped.active.map((t) => t.id),
  ["T-093", "T-089", "T-095"],
);
expect(
  "grup Selesai berisi done + cancelled",
  grouped.done.map((t) => t.id),
  ["T-091", "T-088"],
);

// 3. Hitungan global lintas project
expect("hitungan global Butuh Anda", countGlobalAttention(sample), 3);
expect("hitungan global Sedang Berjalan", countGlobalActive(sample), 3);

// 4. Filter project, role, tab, dan status exact
expect(
  "filter project=ews + tab=attention",
  filterSidebarTasks(sample, { project: "ews", tab: "attention" }).map((t) => t.id),
  ["T-094", "T-092"],
);
expect(
  "filter project=ews + tab=active + role=qa",
  filterSidebarTasks(sample, { project: "ews", tab: "active", role: "qa" }).map((t) => t.id),
  ["T-093", "T-095"],
);
expect(
  "filter exactStatus=failed tetap jalan",
  filterSidebarTasks(sample, { exactStatus: "failed" }).map((t) => t.id),
  ["T-087"],
);

// 5. Resolve parameter URL ?status=
expect("URL status kosong → all", resolveStatusFilter(null), { tab: "all" });
expect("URL status=attention", resolveStatusFilter("attention"), { tab: "attention" });
expect("URL status=active", resolveStatusFilter("active"), { tab: "active" });
expect("URL status=waiting (lama)", resolveStatusFilter("waiting"), { tab: "attention", exact: "waiting" });
expect("URL status=unknown diabaikan", resolveStatusFilter("tidak-sah"), { tab: "all" });

// 6. Ringkasan status baris tugas
expect("alasan waiting + Gemini", taskStatusSummary(makeTask("T-1", "waiting", { assignments: [{ role: "engineer", engine: "antigravity", startedAt: "", costUsd: 0 }] })), {
  text: "butuh Anda · Gemini",
  tone: "yellow",
});
expect("alasan usul operan", taskStatusSummary(sample[1]!), { text: "usul operan → QA", tone: "orange" });
expect("alasan live dengan bukti", taskStatusSummary(sample[2]!), { text: "live · 6 bukti", tone: "red" });
expect("alasan antre", taskStatusSummary(sample[4]!), { text: "antre", tone: "muted" });

// 6b. Penekanan warna teks meta sidebar (tenang untuk rutin, berwarna hanya untuk mendesak)
expect("meta waiting kuning", taskMetaEmphasis(sample[0]!), "yellow");
expect("meta needs_review usul operan muted", taskMetaEmphasis(sample[1]!), "muted");
expect("meta needs_review perlu dibaca faint", taskMetaEmphasis(makeTask("T-2", "needs_review")), "faint");
expect("meta live merah", taskMetaEmphasis(sample[2]!), "red");
expect("meta running non-live muted", taskMetaEmphasis(sample[3]!), "muted");
expect("meta queued faint", taskMetaEmphasis(sample[4]!), "faint");
expect("meta failed merah", taskMetaEmphasis(sample[7]!), "red");

// 7. Umur relatif
const base = Date.parse("2026-12-09T12:00:00Z");
expect("umur < 1m", formatRelativeAge("2026-12-09T11:59:45Z", base), "baru saja");
expect("umur menit", formatRelativeAge("2026-12-09T11:45:00Z", base), "15m");
expect("umur jam", formatRelativeAge("2026-12-09T09:00:00Z", base), "3j");
expect("umur hari", formatRelativeAge("2026-12-07T12:00:00Z", base), "2h");

// 8. Pencarian Command Palette
const projects: ProjectInfo[] = [
  { id: "ews", name: "EWS Staging", workspaceDir: "/var/www/ews-app", taskCount: 5, waitingCount: 2, reviewCount: 1, costUsd: 0, createdAt: "", updatedAt: "" },
  { id: "portal", name: "Portal Internal", workspaceDir: "/var/www/portal-int", taskCount: 3, waitingCount: 0, reviewCount: 0, costUsd: 0, createdAt: "", updatedAt: "" },
];
const resOverlay = searchPalette("overlay", sample, projects);
expect("palette cari tugas by judul", resOverlay.tasks.map((t) => t.id), ["T-094"]);
expect("palette tidak cocok project", resOverlay.projects.length, 0);
const resPortal = searchPalette("portal", sample, projects);
expect("palette cari lintas judul & nama project", resPortal.tasks.map((t) => t.id), ["T-089", "T-088", "T-087"]);
expect("palette cari project by nama", resPortal.projects.map((p) => p.id), ["portal"]);
expect("palette cari project by workspaceDir", searchPalette("ews-app", sample, projects).projects.map((p) => p.id), ["ews"]);

// 9. Resolve target tombol Hub
expect("Hub pakai filterProject kalau dipilih", resolveHubProject(projects, "portal", "ews")?.id, "portal");
expect("Hub pakai project tugas terbuka saat Semua project", resolveHubProject(projects, "", "portal")?.id, "portal");
expect("Hub jatuh ke project pertama saat tidak ada tugas terbuka", resolveHubProject(projects, "", undefined)?.id, "ews");
expect("Hub kosong bila belum ada project", resolveHubProject([], "", undefined), undefined);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian sidebar lulus.");
