/** Uji logika sidebar (rel ikon, pil project, resize, grup prioritas, saringan, pencarian palette). Deterministik: bun run check:sidebar */
import { readFileSync } from "node:fs";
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
  sortSidebarTasks,
  isTaskUnread,
  markTaskSeen,
  newTaskTooltip,
  projectOptions,
  projectPills,
  pruneTaskSeen,
  railLabel,
  railLayout,
  railTooltip,
  resolveHubProject,
  resolveStatusFilter,
  searchPalette,
  taskMetaEmphasis,
  taskRowMarker,
  taskRowStatus,
  taskStatusSummary,
  type RailItem,
  type RailState,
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

// Aktivitas terbaru didahulukan; status tidak menentukan prioritas.
const initialOrder = sortSidebarTasks(sample).map(t => t.id);
for (const status of ["queued", "running", "waiting", "needs_review", "done", "failed", "cancelled"] as const) {
  const updated = sample.map(t => ({ ...t, status })).reverse();
  expect(`urutan tetap saat status ${status}`, sortSidebarTasks(updated).map(t => t.id), initialOrder);
}
expect("tugas baru masuk di atas", sortSidebarTasks([
  ...sample, makeTask("T-100", "queued", { createdAt: "2026-12-15T12:00:00Z", updatedAt: "2026-12-15T12:00:00Z" }),
])[0]?.id, "T-100");

const recentActivity = sample.map(t => t.id === "T-088"
  ? { ...t, updatedAt: "2026-12-16T00:01:00Z" }
  : t);
expect("chat lama dengan aktivitas terbaru naik ke atas", sortSidebarTasks(recentActivity)[0]?.id, "T-088");
expect("urutan respons server tidak memengaruhi urutan aktivitas",
  sortSidebarTasks([...recentActivity].reverse()).map(t => t.id),
  sortSidebarTasks(recentActivity).map(t => t.id));
expect("pengurutan tidak mengubah array asal", sample.map(t => t.id),
  ["T-094", "T-092", "T-093", "T-089", "T-095", "T-091", "T-088", "T-087"]);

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
expect("butuh Anda tidak ditulis di daftar, cukup titik", [taskRowStatus(makeTask("T-1", "waiting")), taskRowMarker(makeTask("T-1", "waiting"), false)?.label], [undefined, "Butuh Anda"]);
expect("status rutin tidak ditulis di daftar", (["needs_review", "running", "done"] as const).map((status) => taskRowStatus(makeTask("T-1", status))), [undefined, undefined, undefined]);
expect("status lain tetap ditulis di daftar", [taskRowStatus(makeTask("T-1", "failed")), taskRowStatus(makeTask("T-1", "cancelled")), taskRowStatus(sample[1]!), taskRowStatus(sample[2]!)], ["gagal", "dibatalkan", "usul operan → QA", "live · 6 bukti"]);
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

// 10. Dot notifikasi unread ala WA
const baseline = Date.parse("2026-12-09T10:00:00Z");
const seen0 = { baseline, byId: {} as Record<string, number> };
const oldTask = makeTask("T-101", "needs_review", { updatedAt: "2026-12-09T09:59:00Z" });
const freshTask = makeTask("T-102", "needs_review", { updatedAt: "2026-12-09T10:05:00Z" });
const runningFresh = makeTask("T-103", "running", { updatedAt: "2026-12-09T10:05:00Z" });
const cancelledFresh = makeTask("T-104", "cancelled", { updatedAt: "2026-12-09T10:05:00Z" });
expect("tugas lama sebelum baseline tidak unread", isTaskUnread(oldTask, seen0), false);
expect("tugas baru setelah baseline unread bila belum dibuka", isTaskUnread(freshTask, seen0), true);
expect("tugas sedang dibuka tidak pernah unread", isTaskUnread(freshTask, seen0, "T-102"), false);
expect("tugas masih running belum unread", isTaskUnread(runningFresh, seen0), false);
expect("tugas dibatalkan tidak unread", isTaskUnread(cancelledFresh, seen0), false);
const seen1 = markTaskSeen(seen0, "T-102", freshTask.updatedAt, Date.parse("2026-12-09T10:06:00Z"));
expect("setelah dibuka tidak unread lagi", isTaskUnread(freshTask, seen1), false);
expect("markTaskSeen ulang tanpa perubahan mengembalikan referensi sama", markTaskSeen(seen1, "T-102", freshTask.updatedAt, Date.parse("2026-12-09T10:06:00Z")) === seen1, true);
const repliedAgain = { ...freshTask, updatedAt: "2026-12-09T10:10:00Z" };
expect("balasan baru setelah dibuka memunculkan dot lagi", isTaskUnread(repliedAgain, seen1), true);
expect("pruneTaskSeen menghapus ID yang sudah tidak ada", Object.keys(pruneTaskSeen(seen1, new Set(["T-101"])).byId), []);

// 11. Isi rel ikon
expect("rel saat terbuka: tanpa Tugas baru", railLayout(false), {
  top: [["toggle"], ["new-project"], ["search", "inbox", "active", "memory"]],
  bottom: ["analytics", "settings", "theme"],
});
expect("rel saat terlipat: Tugas baru tepat di bawah Project baru", railLayout(true), {
  top: [["toggle"], ["new-project", "new-task"], ["search", "inbox", "active", "memory"]],
  bottom: ["analytics", "settings", "theme"],
});

// 12. Tooltip dan nama aksesibel rel
const rail: RailState = {
  collapsed: false,
  inboxUnreadCount: 3,
  activeCount: 2,
  slots: { inUse: 2, max: 5, runners: 0, workspaceBusy: false },
  themeLabel: "Ikut sistem",
};
const quiet: RailState = { ...rail, inboxUnreadCount: 0, activeCount: 0, slots: { inUse: 0, max: 5, runners: 0, workspaceBusy: false } };
expect("tooltip Kotak Masuk dengan jumlah", railTooltip("inbox", rail), "Kotak Masuk · 3 belum dibaca");
expect("tooltip Kotak Masuk tanpa yang belum dibaca", railTooltip("inbox", quiet), "Kotak Masuk");
expect("tooltip Sedang berjalan memuat bot dan slot", railTooltip("active", rail), "Sedang berjalan · 2 bot aktif · 2 dari 5 slot");
expect("tooltip Sedang berjalan saat sepi", railTooltip("active", quiet), "Sedang berjalan · tidak ada bot aktif · 0 dari 5 slot");
expect("tooltip Sedang berjalan sebelum data slot datang", railTooltip("active", { ...rail, slots: undefined }), "Sedang berjalan · 2 bot aktif");
expect("tooltip Sedang berjalan saat workspace terkunci",
  railTooltip("active", { ...rail, slots: { inUse: 2, max: 5, runners: 0, workspaceBusy: true } }),
  "Sedang berjalan · 2 bot aktif · 2 dari 5 slot · workspace terkunci");
expect("tooltip lipat", railTooltip("toggle", rail), "Lipat sidebar · Ctrl+B");
expect("tooltip buka", railTooltip("toggle", { ...rail, collapsed: true }), "Buka sidebar · Ctrl+B");
expect("tooltip cari menyebut Ctrl+P", railTooltip("search", rail), "Cari tugas dan perintah · Ctrl+P");
expect("tooltip tema", railTooltip("theme", rail), "Tema · ikut sistem");
expect("tooltip Tugas baru menyebut project", newTaskTooltip("Toko Online"), "Tugas baru di Toko Online");
expect("tooltip Tugas baru saat Semua project", newTaskTooltip(undefined), "Tugas baru");
expect("tooltip Tugas baru di rel sama dengan di panel", railTooltip("new-task", { ...rail, projectName: "Toko Online" }), "Tugas baru di Toko Online");
expect("tooltip Tugas baru terkunci menjelaskan alasannya",
  railTooltip("new-task", { ...rail, projectName: "Toko Online", newTaskBlocked: "Tambahkan akun dulu" }), "Tambahkan akun dulu");
const railItems = (collapsed: boolean): RailItem[] => [...railLayout(collapsed).top.flat(), ...railLayout(collapsed).bottom];
expect("nama aksesibel rel saat terbuka", railItems(false).map((item) => railLabel(item, rail)), [
  "Lipat sidebar", "Buat project baru", "Buka pencarian cepat", "Kotak Masuk (3 belum dibaca)",
  "Sedang Berjalan (2 aktif)", "Memori Global", "Analitik dan Biaya", "Pengaturan", "Tema: Ikut sistem",
]);
expect("nama aksesibel saat terlipat dan sepi",
  (["toggle", "new-task", "inbox", "active"] as const).map((item) => railLabel(item, { ...quiet, collapsed: true })),
  ["Buka sidebar (Ctrl+B)", "Tugas baru", "Kotak Masuk", "Sedang Berjalan"]);

// 13. Tujuan pil Hub dan Memori project
expect("pil project terpilih membawa saringan", projectPills(projects[1], "/tasks/T-1", "project=portal&role=qa&doc=x"), {
  hub: { to: "/projects/portal?project=portal&role=qa", active: false },
  memory: { to: "/projects/portal?project=portal&role=qa&tab=memory", active: false },
});
expect("pil saat Semua project mengikuti project tugas yang terbuka",
  projectPills(resolveHubProject(projects, "", "portal"), "/tasks/T-089", ""), {
    hub: { to: "/projects/portal", active: false },
    memory: { to: "/projects/portal?tab=memory", active: false },
  });
expect("pil saat Semua project tanpa tugas terbuka memakai project pertama",
  projectPills(resolveHubProject(projects, "", undefined), "/inbox", "")?.memory.to, "/projects/ews?tab=memory");
expect("tanpa project tidak ada pil", projectPills(undefined, "/inbox", ""), undefined);
const activePills = (pathname: string, search: string) => {
  const pills = projectPills(projects[0], pathname, search);
  return [pills?.hub.active, pills?.memory.active];
};
expect("Hub menyala di halaman project", activePills("/projects/ews", "tab=recap"), [true, false]);
expect("Memori project menyala di tab memori", activePills("/projects/ews", "tab=memory"), [false, true]);
expect("kedua pil padam di halaman project lain", activePills("/projects/portal", "tab=memory"), [false, false]);

// 13b. Puncak panel: tulisan AI TEAM dengan "AI" di dalam blok, setinggi kepala halaman
const componentSource = (name: string): string => readFileSync(new URL(`../web/components/${name}`, import.meta.url), "utf8");
expect("tulisan AI TEAM: blok di AI, dan terbaca utuh oleh pembaca layar", [/bg-ink [^"]*text-page">AI<\/span>/, /<h1 aria-label="AI TEAM"/].map((part) => part.test(componentSource("SidebarPanel.tsx"))), [true, true]);
expect("puncak panel setinggi kepala halaman dan bergaris bawah", [
  /data-sidebar-topbar className="flex h-14 [^"]*border-b border-line /.test(componentSource("SidebarPanel.tsx")),
  /<header className="[^"]*flex h-14 [^"]*border-b border-line /.test(componentSource("PageHeader.tsx")),
], [true, true]);

// 14. Titik penanda baris tugas
expect("waiting menang atas belum dibuka", taskRowMarker(makeTask("T-1", "waiting"), true)?.kind, "attention");
expect("belum dibuka", taskRowMarker(makeTask("T-1", "done"), true)?.kind, "unread");
expect("gagal belum dibuka", taskRowMarker(makeTask("T-1", "failed"), true)?.kind, "failed");
expect("sedang berjalan", taskRowMarker(makeTask("T-1", "running"), false)?.kind, "running");
expect("sudah dibaca tanpa penanda", taskRowMarker(makeTask("T-1", "done"), false), undefined);

// 15. Isi pemilih project
expect("pemilih project: Semua project lalu daftar project, tanpa butir Project baru",
  projectOptions([projects[0]!, { ...projects[1]!, archived: true }]), [
    { value: "", label: "Semua project", hint: "2 project" },
    { value: "ews", label: "EWS Staging", hint: "/var/www/ews-app", badge: "5" },
    { value: "portal", label: "Portal Internal (arsip)", hint: "/var/www/portal-int", badge: "3" },
  ]);
expect("pemilih project tanpa project tetap punya Semua project", projectOptions([]).map((o) => o.value), [""]);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian sidebar lulus.");
