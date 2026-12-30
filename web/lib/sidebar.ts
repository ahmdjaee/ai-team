/**
 * Logika murni sidebar: isi rel ikon, tujuan pil project, batas lebar resize, pengelompokan prioritas tugas, saringan
 * status/bot/project, hitungan notifikasi lintas-project, dan pencarian Command Palette.
 * Dites deterministik tanpa DOM di `scripts/check-sidebar.ts`.
 */
import { ROLE_SHORT, type ProjectInfo, type RoleId, type Slots, type TaskListItem, type TaskStatus } from "../api.ts";
import { ENGINE_SHORT } from "./engines.ts";
import { keepFilters, projectPath } from "./paths.ts";

export const SIDEBAR_DEFAULT_WIDTH = 292;
export const SIDEBAR_MIN_WIDTH = 260;
export const SIDEBAR_MAX_WIDTH = 440;
export const SIDEBAR_COLLAPSED_WIDTH = 52;

/** Tab status ringkas di bawah Select Project. */
export type SidebarStatusTab = "all" | "attention" | "active";

/** Kode 2 huruf yang padat untuk baris tugas sidebar. */
export const ROLE_CODE: Record<RoleId, string> = {
  qa: "QA",
  engineer: "EN",
  devops: "DO",
  uiux: "UX",
  reviewer: "RV",
};

/** Pastikan lebar sidebar hasil drag atau localStorage selalu berada dalam rentang aman. */
export function clampSidebarWidth(value: unknown): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(num)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, num)));
}

export function isAttentionStatus(status: TaskStatus): boolean {
  return status === "waiting" || status === "needs_review" || status === "failed";
}

export function isActiveStatus(status: TaskStatus): boolean {
  return status === "running" || status === "queued";
}

export function isDoneStatus(status: TaskStatus): boolean {
  return status === "done" || status === "cancelled";
}

/**
 * Nilai parameter URL `?status=` bisa berupa tab ringkas (`attention`, `active`) maupun status
 * spesifik lama (`waiting`, `running`, `done`, …).
 */
export function resolveStatusFilter(raw: string | null): { tab: SidebarStatusTab; exact?: TaskStatus } {
  if (!raw) return { tab: "all" };
  if (raw === "attention") return { tab: "attention" };
  if (raw === "active") return { tab: "active" };
  const exactStatuses: TaskStatus[] = ["queued", "running", "waiting", "needs_review", "done", "failed", "cancelled"];
  if (exactStatuses.includes(raw as TaskStatus)) {
    const exact = raw as TaskStatus;
    return {
      tab: isAttentionStatus(exact) ? "attention" : isActiveStatus(exact) ? "active" : "all",
      exact,
    };
  }
  return { tab: "all" };
}

export function filterSidebarTasks(
  tasks: TaskListItem[],
  filter: {
    project?: string;
    role?: RoleId | "";
    tab?: SidebarStatusTab;
    exactStatus?: TaskStatus;
  },
): TaskListItem[] {
  return tasks.filter((task) => {
    if (filter.project && task.projectId !== filter.project) return false;
    if (filter.role && task.role !== filter.role) return false;
    if (filter.exactStatus) return task.status === filter.exactStatus;
    if (filter.tab === "attention") return isAttentionStatus(task.status);
    if (filter.tab === "active") return isActiveStatus(task.status);
    return true;
  });
}

/** Aktivitas terbaru naik ke atas, tanpa prioritas berdasarkan status. */
export function sortSidebarTasks(tasks: TaskListItem[]): TaskListItem[] {
  return [...tasks].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id, undefined, { numeric: true }),
  );
}

export type SidebarTaskGroups = {
  attention: TaskListItem[];
  active: TaskListItem[];
  done: TaskListItem[];
};

/** Kelompokkan daftar tugas berdasarkan urgensi: Butuh Anda → Sedang Berjalan → Selesai. */
export function groupSidebarTasks(tasks: TaskListItem[]): SidebarTaskGroups {
  const attention: TaskListItem[] = [];
  const active: TaskListItem[] = [];
  const done: TaskListItem[] = [];
  for (const task of tasks) {
    if (isAttentionStatus(task.status)) attention.push(task);
    else if (isActiveStatus(task.status)) active.push(task);
    else done.push(task);
  }
  return { attention, active, done };
}

/** Ringkasan singkat alasan perhatian atau status berjalan pada baris meta tugas. */
export function taskStatusSummary(task: TaskListItem): { text: string; tone: "yellow" | "orange" | "red" | "blue" | "muted" } {
  if (task.status === "waiting") {
    const assigned = task.assignments.at(-1)?.engine;
    const engine = assigned && assigned !== "claude" ? ` · ${ENGINE_SHORT[assigned]}` : "";
    return { text: `butuh Anda${engine}`, tone: "yellow" };
  }
  if (task.status === "needs_review") {
    if (task.suggestedNext) return { text: `usul operan → ${ROLE_SHORT[task.suggestedNext.role]}`, tone: "orange" };
    return { text: "perlu dibaca", tone: "orange" };
  }
  if (task.status === "failed") return { text: "gagal", tone: "red" };
  if (task.status === "running") {
    if (task.live) return { text: task.assetCount > 0 ? `live · ${task.assetCount} bukti` : "live", tone: "red" };
    return { text: "dikerjakan", tone: "blue" };
  }
  if (task.status === "queued") return { text: "antre", tone: "muted" };
  if (task.status === "cancelled") return { text: "dibatalkan", tone: "muted" };
  return { text: "selesai", tone: "muted" };
}

/** Teks yang sudah diwakili titik penanda atau tidak perlu perhatian; di daftar tugas hanya menambah ramai. */
const QUIET_STATUS = new Set(["perlu dibaca", "dikerjakan", "selesai"]);

/** Teks status di baris daftar tugas. `undefined` = tidak ditulis; "butuh Anda" cukup lewat titik kuning. */
export function taskRowStatus(task: TaskListItem): string | undefined {
  if (task.status === "waiting") return undefined;
  const { text } = taskStatusSummary(task);
  return QUIET_STATUS.has(text) ? undefined : text;
}

export type TaskMetaEmphasis = "red" | "muted" | "faint";

/**
 * Penekanan warna teks status pada baris meta sidebar agar daftar panjang tetap tenang:
 * hanya failed dan live yang diberi warna; sisanya netral.
 */
export function taskMetaEmphasis(task: TaskListItem): TaskMetaEmphasis {
  if (task.status === "failed") return "red";
  if (task.status === "running" && task.live) return "red";
  if (task.status === "needs_review" && task.suggestedNext) return "muted";
  if (task.status === "running") return "muted";
  return "faint";
}

export function countGlobalAttention(tasks: TaskListItem[]): number {
  let count = 0;
  for (const task of tasks) if (isAttentionStatus(task.status)) count += 1;
  return count;
}

export function countGlobalActive(tasks: TaskListItem[]): number {
  let count = 0;
  for (const task of tasks) if (isActiveStatus(task.status)) count += 1;
  return count;
}

export function formatRelativeAge(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "baru saja";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}j` : `${Math.round(hours / 24)}h`;
}

/**
 * Tentukan project tujuan tombol `Hub` di sidebar:
 * 1) project yang sedang dipilih di filter Select,
 * 2) kalau "Semua project", pakai project milik tugas yang sedang dibuka,
 * 3) kalau belum ada tugas terbuka, pakai project pertama yang tersedia.
 */
export function resolveHubProject(
  projects: ProjectInfo[],
  filterProject?: string,
  selectedTaskProjectId?: string,
): ProjectInfo | undefined {
  if (filterProject) {
    const exact = projects.find((project) => project.id === filterProject);
    if (exact) return exact;
  }
  if (selectedTaskProjectId) {
    const fromTask = projects.find((project) => project.id === selectedTaskProjectId);
    if (fromTask) return fromTask;
  }
  return projects[0];
}

export function projectLabel(project: ProjectInfo): string {
  return project.archived ? `${project.name} (arsip)` : project.name;
}

/** Isi pemilih project. `hint` ikut dicari, jadi project bisa ditemukan lewat folder kerjanya. */
export function projectOptions(projects: ProjectInfo[]): Array<{ value: string; label: string; hint: string; badge?: string }> {
  return [
    { value: "", label: "Semua project", hint: `${projects.length} project` },
    ...projects.map((project) => ({
      value: project.id,
      label: projectLabel(project),
      hint: project.workspaceDir,
      badge: String(project.taskCount),
    })),
  ];
}

/** Tombol di rel ikon: hanya hal global, kecuali `new-task` yang pindah ke sini saat panel dilipat. */
export type RailItem =
  | "toggle"
  | "new-project"
  | "new-task"
  | "search"
  | "inbox"
  | "active"
  | "memory"
  | "analytics"
  | "settings"
  | "theme";

/** Isi rel dari atas ke bawah. Antar grup di `top` ada garis pemisah; `bottom` menempel di dasar rel. */
export function railLayout(collapsed: boolean): { top: RailItem[][]; bottom: RailItem[] } {
  return {
    top: [
      ["toggle"],
      collapsed ? ["new-project", "new-task"] : ["new-project"],
      ["search", "inbox", "active", "memory"],
    ],
    bottom: ["analytics", "settings", "theme"],
  };
}

/** Halaman yang dibuka tiap ikon rel; ikon lain menjalankan aksi, bukan pindah halaman. */
export const RAIL_PATH: Partial<Record<RailItem, string>> = {
  "new-task": "/tasks/new",
  inbox: "/inbox",
  active: "/active",
  memory: "/memory",
  analytics: "/analytics",
  settings: "/settings",
};

export type RailState = {
  collapsed: boolean;
  inboxUnreadCount: number;
  activeCount: number;
  slots?: Slots;
  /** Nama tema yang sedang dipakai, mis. "Ikut sistem". */
  themeLabel: string;
  /** Project yang dipilih di panel; kosong saat "Semua project". */
  projectName?: string;
  /** Alasan tugas baru belum bisa dibuat, mis. belum ada akun. */
  newTaskBlocked?: string;
};

/** Teks tooltip Tugas baru, di panel maupun di rel. Kalau tombolnya terkunci, yang tampil alasannya. */
export function newTaskTooltip(projectName?: string, blocked?: string): string {
  return blocked ?? (projectName ? `Tugas baru di ${projectName}` : "Tugas baru");
}

export function railTooltip(item: RailItem, state: RailState): string {
  switch (item) {
    case "toggle":
      return state.collapsed ? "Buka sidebar · Ctrl+B" : "Lipat sidebar · Ctrl+B";
    case "new-project":
      return "Project baru";
    case "new-task":
      return newTaskTooltip(state.projectName, state.newTaskBlocked);
    case "search":
      return "Cari tugas dan perintah · Ctrl+P";
    case "inbox":
      return state.inboxUnreadCount > 0 ? `Kotak Masuk · ${state.inboxUnreadCount} belum dibaca` : "Kotak Masuk";
    case "active":
      return [
        "Sedang berjalan",
        state.activeCount > 0 ? `${state.activeCount} bot aktif` : "tidak ada bot aktif",
        ...(state.slots ? [`${state.slots.inUse} dari ${state.slots.max} slot`] : []),
        ...(state.slots?.workspaceBusy ? ["workspace terkunci"] : []),
      ].join(" · ");
    case "memory":
      return "Memori global · dibaca semua bot";
    case "analytics":
      return "Analitik dan biaya";
    case "settings":
      return "Pengaturan";
    case "theme":
      return `Tema · ${state.themeLabel.toLowerCase()}`;
  }
}

/** Nama aksesibel ikon rel. Sengaja terpisah dari tooltip supaya nama lama tetap dikenali pembaca layar dan uji. */
export function railLabel(item: RailItem, state: RailState): string {
  switch (item) {
    case "toggle":
      return state.collapsed ? "Buka sidebar (Ctrl+B)" : "Lipat sidebar";
    case "new-project":
      return "Buat project baru";
    case "new-task":
      return "Tugas baru";
    case "search":
      return "Buka pencarian cepat";
    case "inbox":
      return state.inboxUnreadCount > 0 ? `Kotak Masuk (${state.inboxUnreadCount} belum dibaca)` : "Kotak Masuk";
    case "active":
      return state.activeCount > 0 ? `Sedang Berjalan (${state.activeCount} aktif)` : "Sedang Berjalan";
    case "memory":
      return "Memori Global";
    case "analytics":
      return "Analitik dan Biaya";
    case "settings":
      return "Pengaturan";
    case "theme":
      return `Tema: ${state.themeLabel}`;
  }
}

/**
 * Tujuan pil Hub dan Memori project di dasar panel. Pil menyala hanya kalau halaman yang terbuka memang tujuannya,
 * jadi saat melihat project lain keduanya padam. `target` berasal dari `resolveHubProject`.
 */
export function projectPills(
  target: ProjectInfo | undefined,
  pathname: string,
  search: URLSearchParams | string,
): { hub: { to: string; active: boolean }; memory: { to: string; active: boolean } } | undefined {
  if (!target) return undefined;
  const query = new URLSearchParams(keepFilters(search));
  query.set("tab", "memory");
  const open = pathname === projectPath(target.id);
  const onMemory = new URLSearchParams(search).get("tab") === "memory";
  return {
    hub: { to: projectPath(target.id, search), active: open && !onMemory },
    memory: { to: `${projectPath(target.id)}?${query.toString()}`, active: open && onMemory },
  };
}

/** Saring tugas & project untuk Command Palette berdasarkan kata kunci. */
export function searchPalette(
  query: string,
  tasks: TaskListItem[],
  projects: ProjectInfo[],
  maxTasks = 6,
): { tasks: TaskListItem[]; projects: ProjectInfo[] } {
  const needle = query.trim().toLowerCase();
  const projectNames = new Map(projects.map((p) => [p.id, p.name]));
  const matchedTasks = (
    needle
      ? tasks.filter((t) =>
          `${t.id} ${t.title} ${ROLE_SHORT[t.role]} ${ROLE_CODE[t.role]} ${projectNames.get(t.projectId) ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
      : tasks
  ).slice(0, maxTasks);

  const matchedProjects = needle
    ? projects.filter((p) => `${p.name} ${p.id} ${p.workspaceDir}`.toLowerCase().includes(needle))
    : projects;

  return { tasks: matchedTasks, projects: matchedProjects };
}

/** Status baca tiap sesi chat untuk dot notifikasi ala WhatsApp di sidebar (persisten di localStorage). */
export const SEEN_TASKS_KEY = "ai-team-seen-tasks";

export type TaskSeenState = {
  /** Titik awal saat fitur aktif: tugas lama sebelum baseline dianggap sudah dibaca. */
  baseline: number;
  /** Waktu terakhir (ms epoch) tiap tugas dibuka atau dibaca. */
  byId: Record<string, number>;
};

export function readTaskSeen(now = Date.now()): TaskSeenState {
  try {
    const raw = localStorage.getItem(SEEN_TASKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { baseline?: unknown; byId?: unknown };
      if (typeof parsed.baseline === "number" && Number.isFinite(parsed.baseline)) {
        const byId: Record<string, number> = {};
        if (parsed.byId && typeof parsed.byId === "object") {
          for (const [id, value] of Object.entries(parsed.byId as Record<string, unknown>)) {
            if (typeof value === "number" && Number.isFinite(value)) byId[id] = value;
          }
        }
        return { baseline: parsed.baseline, byId };
      }
    }
  } catch {
    // Abaikan storage yang tidak tersedia atau korup.
  }
  const initial: TaskSeenState = { baseline: now, byId: {} };
  writeTaskSeen(initial);
  return initial;
}

export function writeTaskSeen(state: TaskSeenState): void {
  try {
    localStorage.setItem(SEEN_TASKS_KEY, JSON.stringify(state));
  } catch {
    // Abaikan bila quota penuh atau private mode.
  }
}

/** Tandai tugas sudah dibuka; mengembalikan referensi sama bila tidak berubah. */
export function markTaskSeen(
  state: TaskSeenState,
  taskId: string,
  updatedAt?: string,
  now = Date.now(),
): TaskSeenState {
  const updatedMs = updatedAt ? Date.parse(updatedAt) : NaN;
  const target = Math.max(now, Number.isFinite(updatedMs) ? updatedMs : 0, state.baseline);
  if ((state.byId[taskId] ?? 0) >= target) return state;
  return { baseline: state.baseline, byId: { ...state.byId, [taskId]: target } };
}

/** Buang entri tugas yang sudah dihapus agar localStorage tetap ringkas. */
export function pruneTaskSeen(state: TaskSeenState, liveTaskIds: ReadonlySet<string>): TaskSeenState {
  let changed = false;
  const nextById: Record<string, number> = {};
  for (const [id, ts] of Object.entries(state.byId)) {
    if (liveTaskIds.has(id)) nextById[id] = ts;
    else changed = true;
  }
  return changed ? { baseline: state.baseline, byId: nextById } : state;
}

/** Dot notifikasi hanya tampil untuk sesi yang punya pembaruan baru dan belum dibuka. */
export function isTaskUnread(task: TaskListItem, seen: TaskSeenState, selectedId?: string): boolean {
  if (selectedId === task.id) return false;
  if (task.status === "queued" || task.status === "running" || task.status === "cancelled") return false;
  const updatedMs = Date.parse(task.updatedAt);
  if (!Number.isFinite(updatedMs)) return false;
  const seenMs = Math.max(seen.baseline, seen.byId[task.id] ?? 0);
  return updatedMs > seenMs;
}

export type TaskRowMarker = { kind: "attention" | "failed" | "unread" | "running"; label: string };

/** Satu titik di kanan judul baris tugas. Yang paling mendesak menang: butuh Anda → belum dibuka → sedang berjalan. */
export function taskRowMarker(task: TaskListItem, unread: boolean): TaskRowMarker | undefined {
  if (task.status === "waiting") return { kind: "attention", label: "Butuh Anda" };
  if (unread) return { kind: task.status === "failed" ? "failed" : "unread", label: "Belum dibuka" };
  if (task.status === "running") return { kind: "running", label: "Sedang berjalan" };
  return undefined;
}
