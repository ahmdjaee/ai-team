import type {
  AccountView,
  AttentionEvent,
  ClaudeSource,
  AutonomyMode,
  ContextUsage,
  Effort,
  EngineId,
  GatewayView,
  ModelOption,
  OpencodeLoginView,
  ProviderId,
  RoleId,
  ServiceEngineId,
  StoredEvent,
  UiEvent,
  WorkerStatus,
} from "../server/types.ts";
import type { GuardrailSettings, ModelDefaults, ModelKey, Settings, SettingsPatch } from "../server/settings.ts";
import type {
  Assignment,
  GuardrailPause,
  PipelineStep,
  Review,
  Task,
  TaskCheckpoint,
  TaskPipeline,
  TaskStatus,
  TaskSummary,
  TaskWorktree,
} from "../server/tasks.ts";
import type { Project } from "../server/projects.ts";
import type { AskDefaults, AskMessage } from "../server/agent/ask.ts";
import type { DeletedRef } from "../server/deleted-tasks.ts";
import type {
  DeletedRecapEntry,
  ProjectRecap,
  RecapEntry,
  RecapFinding,
  RecapSeverity,
  RecapTone,
  RecapTotals,
  RecapVerdict,
} from "../server/recap.ts";

export type {
  AskDefaults,
  AskMessage,
  Assignment,
  AttentionEvent,
  AutonomyMode,
  ContextUsage,
  EngineId,
  ServiceEngineId,
  GuardrailPause,
  GuardrailSettings,
  PipelineStep,
  Project,
  RoleId,
  Review,
  Settings,
  StoredEvent,
  Task,
  TaskCheckpoint,
  TaskPipeline,
  TaskStatus,
  TaskSummary,
  TaskWorktree,
  UiEvent,
  WorkerStatus,
};
export type { Playbook, PlaybookScope } from "../server/playbooks.ts";
export type { QuotaAlert, UsageAnalytics } from "../server/analytics.ts";
export type { WorktreeStatus } from "../server/worktree.ts";

export type { AccountView, ClaudeSource, Effort, GatewayView, ModelDefaults, ModelKey, ModelOption, OpencodeLoginView, ProviderId };
export type { AgentUsage, UsageWindow } from "../server/accounts/usage.ts";
export type { CleanupResult, CleanupTarget, StorageSummary } from "../server/maintenance.ts";
export type { SessionMeta as BrowserSessionMeta } from "../server/browser/sessions.ts";
export type { SearchHit, SearchHitKind } from "../server/search.ts";

/** Pengaturan dari server plus nilai `.env` yang berlaku kalau model/penalaran dikosongkan. */
export type SettingsView = Settings & { defaults: ModelDefaults };

export type EngineInfo = {
  id: EngineId;
  label: string;
  available: boolean;
  reason?: string;
  version?: string;
  models?: ModelOption[];
  defaultModel?: string;
  checkedAt?: string;
};

export const EFFORT_LABEL: Record<Effort, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  xhigh: "Sangat tinggi",
  max: "Maksimal",
};
export type { DeletedRecapEntry, DeletedRef, ProjectRecap, RecapEntry, RecapFinding, RecapSeverity, RecapTone, RecapTotals, RecapVerdict };
export type { CoverageCell, CoverageState, ExternalTrackerRef, Finding, FindingSeverity, FindingStatus, UnlinkedFinding } from "../server/findings.ts";
export type { DbEngine, ProjectDbView } from "../server/db/config.ts";
export type { CustomRole, CustomRolePreset, RoleCapability, RoleTone } from "../server/custom-roles.ts";
export type { ProjectTrackerView, SaveTrackerInput } from "../server/tracker/config.ts";
export type { ImportedTrackerItem } from "../server/tracker/format.ts";
export type { CuratorStatus } from "../server/agent/curator.ts";

export type { ReportRound } from "../server/recap.ts";
export type { EvidenceItem, EvidenceRun } from "../server/evidence.ts";
export type { TaskFinding, TaskUnlinkedFinding } from "../server/task-report.ts";

export type TaskReportView = {
  hasReport: boolean;
  verdict: RecapVerdict | null;
  rounds: import("../server/recap.ts").ReportRound[];
  /** Gambar bukti beserta putaran asalnya. */
  evidence: import("../server/evidence.ts").EvidenceItem[];
  /** Tugas dihapus yang masih dirujuk kemunculan temuan tugas ini. */
  deletedTasks?: Record<string, DeletedRef>;
  opened: import("../server/task-report.ts").TaskFinding[];
  resolved: import("../server/task-report.ts").TaskFinding[];
  unlinked: import("../server/task-report.ts").TaskUnlinkedFinding[];
};

export type CurationLogItem = {
  at: string;
  by: string;
  action: string;
  target?: string;
  detail: string;
  revertible: boolean;
};

export type ProjectReport = {
  projectId: string;
  generatedAt: string;
  state: string;
  findings: import("../server/findings.ts").Finding[];
  unlinked: import("../server/findings.ts").UnlinkedFinding[];
  counts: Record<string, number>;
  coverage: import("../server/findings.ts").CoverageCell[];
  /** Tugas dihapus yang masih dirujuk register, cakupan, atau rekap — diberi label "dihapus". */
  deletedTasks: Record<string, DeletedRef>;
  curator: import("../server/agent/curator.ts").CuratorStatus;
  log: CurationLogItem[];
  recap: ProjectRecap;
};

/** Project + angka ringkas untuk pemilih sidebar dan halaman Project. */
export type ProjectInfo = Project & {
  /** Workspace efektif (folder sendiri kalau diisi, kalau tidak folder bawaan aplikasi). */
  workspaceDir: string;
  ownWorkspaceDir?: string;
  taskCount: number;
  waitingCount: number;
  reviewCount: number;
  costUsd: number;
};

export type ProjectDetail = { project: ProjectInfo; context: string; memory: string; tasks: TaskSummary[] };

export type RoleInfo = {
  id: RoleId;
  title: string;
  shortLabel?: string;
  code?: string;
  tone?: import("../server/custom-roles.ts").RoleTone;
  custom?: boolean;
  capability?: import("../server/custom-roles.ts").RoleCapability;
  blurb: string;
  /** Model Claude yang berlaku (Pengaturan, lalu `.env`). */
  model: string;
  effort: Effort;
  engine: EngineId;
  producesReport: boolean;
  usesBrowser: boolean;
};

export type Slots = { inUse: number; max: number; runners: number; workspaceBusy: boolean };

/** Keadaan tab Live; didorong server (event `live` di WebSocket) dan ikut di detail tugas. */
export type LiveState = {
  active: boolean;
  url?: string;
  title?: string;
  hasFrame?: boolean;
  /** Ukuran viewport halaman bot (px CSS), untuk memetakan koordinat ke gambar Live. */
  viewport?: { width: number; height: number };
  /** Owner memegang kendali browser sejak (ms epoch); agen menunggu. */
  controlledSince?: number;
  /** Jumlah tab terbuka (hanya diisi saat > 1). */
  tabCount?: number;
  /** Indeks tab aktif 1-based (hanya diisi saat > 1). */
  tabIndex?: number;
};

/** Aksi bot di browser untuk overlay Live (topik `live:<id>`); lihat server/browser/live.ts. */
export type BrowserAction = {
  kind: "open" | "click" | "fill" | "press" | "hover" | "select" | "scroll" | "upload" | "shot" | "read";
  label: string;
  box?: { x: number; y: number; width: number; height: number };
  point?: { x: number; y: number };
  text?: string;
  key?: string;
  at: number;
};

export type TaskListItem = TaskSummary & { live?: boolean };

/** Lampiran: berkas teks lain di folder tugas, selain report.md dan gambar bukti. */
export type DocInfo = { path: string; size: number; mtime: string };
export type DocContent = DocInfo & { text?: string; truncated?: boolean; binary?: boolean };

export type TaskDetail = {
  task: Task;
  project?: { id: string; name: string; workspaceDir: string };
  events: StoredEvent[];
  /** Masih ada event lebih lama di server daripada jendela yang dikirim. */
  eventsHasMore?: boolean;
  openRequests: UiEvent[];
  runnerStatus: WorkerStatus;
  assets: string[];
  docs: DocInfo[];
  report: string | null;
  /** Ada isinya atau tidak — dipakai untuk menandai tab Catatan. */
  hasNotes: boolean;
  live: LiveState;
  mode: AutonomyMode;
};

function docUrl(id: string, path: string, raw = false): string {
  return `/api/tasks/${encodeURIComponent(id)}/doc${raw ? "/raw" : ""}?path=${encodeURIComponent(path)}`;
}

/** Tautan unduh lampiran apa adanya (dipakai di href, bukan lewat fetch). */
export function docRawUrl(id: string, path: string): string {
  return docUrl(id, path, true);
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export type TaskDraft = { text: string; attachments: string[] };

export function attachmentUrl(taskId: string, file: string): string {
  return `/api/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(file)}`;
}

const IMAGE_FILE_RE = /\.(png|jpe?g|webp|gif)$/i;
export const isImageFile = (name: string): boolean => IMAGE_FILE_RE.test(name);

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { "content-type": "application/json" } : undefined,
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(detail.error ?? `${response.status} ${response.statusText}`, response.status);
  }
  return (await response.json()) as T;
}

export const api = {
  roles: () =>
    request<{ workspaceDir: string; targetUrl: string; slots: Slots; roles: RoleInfo[] }>("/api/roles"),

  tasks: (filter?: { role?: RoleId | ""; status?: TaskStatus | ""; project?: string }) => {
    const params = new URLSearchParams();
    if (filter?.role) params.set("role", filter.role);
    if (filter?.status) params.set("status", filter.status);
    if (filter?.project) params.set("project", filter.project);
    const query = params.toString();
    return request<{ tasks: TaskListItem[]; slots: Slots }>(`/api/tasks${query ? `?${query}` : ""}`);
  },
  /** `events` membatasi jendela transcript; `before` mengambil yang lebih lama dari seq itu. */
  task: (id: string, opts?: { events?: number; before?: number }) => {
    const params = new URLSearchParams();
    if (opts?.events !== undefined) params.set("events", String(opts.events));
    if (opts?.before !== undefined) params.set("before", String(opts.before));
    const query = params.toString();
    return request<TaskDetail>(`/api/tasks/${id}${query ? `?${query}` : ""}`);
  },
  /** Detail tanpa transcript — untuk menyegarkan header/tab tanpa menarik ribuan event. */
  taskMeta: (id: string) => request<TaskDetail>(`/api/tasks/${id}?events=0`),
  /** Hanya teks report.md — jauh lebih ringan daripada api.task() untuk menampilkan laporan. */
  taskReport: (id: string) => request<{ text: string | null }>(`/api/tasks/${id}/report`),
  taskReportView: (id: string) => request<TaskReportView>(`/api/tasks/${encodeURIComponent(id)}/report-view`),
  /** Alamat ekspor tanpa akhiran; formatnya (`.pdf`, `.html`, `.md`) ditambahkan `web/lib/report-export.ts`. */
  taskExportUrls: (id: string) => ({
    report: `/api/tasks/${encodeURIComponent(id)}/report`,
    findings: `/api/tasks/${encodeURIComponent(id)}/findings`,
  }),
  taskDoc: (id: string, path: string) => request<DocContent>(docUrl(id, path)),
  taskNotes: (id: string) => request<{ text: string }>(`/api/tasks/${id}/notes`),
  askHistory: (id: string) =>
    request<{ messages: AskMessage[]; busy: boolean; costUsd: number; defaults: AskDefaults }>(
      `/api/tasks/${id}/ask`,
    ),
  ask: (id: string, body: { text: string; engine?: EngineId; model?: string }) =>
    request<{ message: AskMessage }>(`/api/tasks/${id}/ask`, { method: "POST", body: JSON.stringify(body) }),
  clearAsk: (id: string) => request<{ ok: true }>(`/api/tasks/${id}/ask`, { method: "DELETE" }),
  stopAsk: (id: string) => request<{ ok: true; stopped: boolean }>(`/api/tasks/${id}/ask/stop`, { method: "POST" }),
  saveTaskNotes: (id: string, text: string) =>
    request<{ text: string }>(`/api/tasks/${id}/notes`, { method: "PUT", body: JSON.stringify({ text }) }),
  appendFindings: (taskId: string, projectId: string, ids: string[], status: string) =>
    request<TaskDraft>(`/api/tasks/${encodeURIComponent(taskId)}/draft/findings`, {
      method: "POST", body: JSON.stringify({ projectId, ids, status }),
    }),
  appendDraft: (taskId: string, text: string) =>
    request<TaskDraft>(`/api/tasks/${encodeURIComponent(taskId)}/draft/append`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  taskDraft: (id: string) => request<TaskDraft>(`/api/tasks/${id}/draft`),
  /** Satu berkas, body mentah — bukan lewat `request` karena itu selalu memasang content-type JSON. */
  uploadAttachment: async (id: string, file: File) => {
    const response = await fetch(`/api/tasks/${encodeURIComponent(id)}/attachments?name=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string };
      const message = response.status === 413 ? "berkas lebih dari 25 MB" : (detail.error ?? `${response.status} ${response.statusText}`);
      throw new ApiError(message, response.status);
    }
    return (await response.json()) as { file: string; size: number; image: boolean };
  },
  deleteAttachment: (id: string, file: string) =>
    request<{ ok: true }>(`/api/tasks/${encodeURIComponent(id)}/attachments/${encodeURIComponent(file)}`, { method: "DELETE" }),
  engines: (refresh = false) => request<{ engines: EngineInfo[] }>(`/api/engines${refresh ? "?refresh=1" : ""}`),
  /** Tanpa `title`, server memberi judul dari pesan pertama lalu judul otomatis menyusul. */
  createTask: (body: {
    title?: string;
    description: string;
    role: RoleId;
    projectId: string;
    targetUrl?: string;
    engine?: EngineId;
    model?: string;
    /** Jalankan tugas Engineer/DevOps pada git worktree & branch terpisah. */
    useWorktree?: boolean;
    /** Rantai tahapan handoff semi-otomatis (opsional). */
    pipeline?: { name?: string; steps: PipelineStep[] };
    /** Tahan pesan pembuka sampai lampiran terunggah dan `startTask` dipanggil. */
    hold?: boolean;
  }) =>
    request<{ task: Task }>("/api/tasks", { method: "POST", body: JSON.stringify(body) }),
  startTask: (id: string, attachments: string[] = []) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${id}/start`, { method: "POST", body: JSON.stringify({ attachments }) }),
  /** `targetUrl` hanya kalau URL uji di kotak chat diganti; bot diberi tahu di pesan ini. */
  message: (id: string, text: string, attachments: string[] = [], targetUrl?: string) =>
    request<{ ok: true }>(`/api/tasks/${id}/message`, { method: "POST", body: JSON.stringify({ text, attachments, targetUrl }) }),
  interrupt: (id: string) => request<{ ok: true }>(`/api/tasks/${id}/interrupt`, { method: "POST" }),
  cancel: (id: string) => request<{ ok: true }>(`/api/tasks/${id}/cancel`, { method: "POST" }),
  /** `confirm` harus sama persis dengan ID tugas — server menolak kalau tidak. `discardWork`: buang juga isi worktree yang belum di-merge. */
  deleteTask: (id: string, confirm: string, discardWork = false) =>
    request<{ ok: true; projectId: string }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: "DELETE",
      body: JSON.stringify({ confirm, ...(discardWork ? { discardWork } : {}) }),
    }),
  handoff: (
    id: string,
    body: { role: RoleId; note?: string; engine?: EngineId; model?: string; targetUrl?: string; attachments?: string[] },
  ) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${id}/handoff`, { method: "POST", body: JSON.stringify(body) }),
  review: (id: string, body: { status: "approved" | "changes_requested"; comment: string; sendBackToAgent: boolean }) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${id}/review`, { method: "POST", body: JSON.stringify(body) }),

  approve: (id: string, body: { decision: "allow" | "deny"; message?: string; remember?: boolean }) =>
    request<{ ok: true }>(`/api/approvals/${id}`, { method: "POST", body: JSON.stringify(body) }),
  answer: (id: string, answers: Record<string, string>) =>
    request<{ ok: true }>(`/api/questions/${id}`, { method: "POST", body: JSON.stringify({ answers }) }),

  renameTask: (id: string, title: string) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${id}/title`, {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  setMode: (id: string, mode: AutonomyMode) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${id}/mode`, { method: "POST", body: JSON.stringify({ mode }) }),
  taskWorktree: (id: string) =>
    request<{ worktree: TaskWorktree | null; status: import("../server/worktree.ts").WorktreeStatus | null; unsaved?: { files: number; commits: number } }>(
      `/api/tasks/${encodeURIComponent(id)}/worktree`,
    ),
  mergeTaskWorktree: (id: string, body?: { commitMessage?: string; removeAfter?: boolean }) =>
    request<{ ok: true; result: { targetBranch: string; autoCommitted: boolean; mergeCommit?: string; removed: boolean }; task: Task }>(
      `/api/tasks/${encodeURIComponent(id)}/worktree/merge`,
      { method: "POST", body: JSON.stringify(body ?? {}) },
    ),
  removeTaskWorktree: (id: string, opts?: { force?: boolean; deleteBranch?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.force) params.set("force", "1");
    if (opts?.deleteBranch === false) params.set("deleteBranch", "0");
    const qs = params.toString();
    return request<{ ok: true; task: Task }>(`/api/tasks/${encodeURIComponent(id)}/worktree${qs ? `?${qs}` : ""}`, {
      method: "DELETE",
    });
  },
  restoreCheckpoint: (taskId: string, checkpointId: string) =>
    request<{ ok: true; removedFiles: number; backup?: TaskCheckpoint; task: Task }>(
      `/api/tasks/${encodeURIComponent(taskId)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      { method: "POST" },
    ),
  advancePipeline: (
    taskId: string,
    body?: { note?: string; engine?: EngineId; model?: string; targetUrl?: string },
  ) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${encodeURIComponent(taskId)}/pipeline/advance`, {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  setTaskPipeline: (taskId: string, pipeline: { name?: string; steps: PipelineStep[]; current?: number } | null) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${encodeURIComponent(taskId)}/pipeline`, {
      method: "PUT",
      body: JSON.stringify(pipeline === null ? { pipeline: null } : pipeline),
    }),
  continueGuardrail: (taskId: string, body?: { extraCostUsd?: number; message?: string }) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${encodeURIComponent(taskId)}/guardrail/continue`, {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  playbooks: (opts?: { projectId?: string; scope?: "global" | "project" }) => {
    const params = new URLSearchParams();
    if (opts?.projectId) params.set("project", opts.projectId);
    if (opts?.scope) params.set("scope", opts.scope);
    const qs = params.toString();
    return request<{ playbooks: import("../server/playbooks.ts").Playbook[] }>(`/api/playbooks${qs ? `?${qs}` : ""}`);
  },
  savePlaybook: (body: {
    id?: string;
    scope: "global" | "project";
    projectId?: string;
    slug: string;
    title: string;
    description?: string;
    role?: RoleId;
    prompt: string;
    pipeline?: PipelineStep[];
  }) =>
    request<{ playbook: import("../server/playbooks.ts").Playbook }>("/api/playbooks", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deletePlaybook: (id: string, opts: { scope: "global" | "project"; projectId?: string }) => {
    const params = new URLSearchParams({ scope: opts.scope });
    if (opts.projectId) params.set("project", opts.projectId);
    return request<{ ok: true }>(`/api/playbooks/${encodeURIComponent(id)}?${params.toString()}`, { method: "DELETE" });
  },
  usageAnalytics: (days = 30) =>
    request<{
      analytics: import("../server/analytics.ts").UsageAnalytics;
      quotaAlerts: import("../server/analytics.ts").QuotaAlert[];
    }>(`/api/analytics/usage?days=${encodeURIComponent(String(days))}`),
  quotaAlerts: () => request<{ alerts: import("../server/analytics.ts").QuotaAlert[] }>("/api/analytics/quota-alerts"),
  /** Simpan profil sesi login browser aktif tugas ini ke project (untuk dipakai ulang tugas QA berikutnya). */
  saveLiveSession: (id: string, name: string) =>
    request<{ ok: true; name: string; cookies: number; origins: number; savedAt: string }>(
      `/api/tasks/${encodeURIComponent(id)}/live/session`,
      { method: "POST", body: JSON.stringify({ name }) },
    ),
  settings: () => request<SettingsView>("/api/settings"),
  saveSettings: (patch: SettingsPatch) =>
    request<SettingsView>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),
  storage: () => request<import("../server/maintenance.ts").StorageSummary>("/api/maintenance/storage"),
  cleanStorage: (target: import("../server/maintenance.ts").CleanupTarget = "all") =>
    request<import("../server/maintenance.ts").CleanupResult>("/api/maintenance/clean", {
      method: "POST",
      body: JSON.stringify({ target }),
    }),

  accounts: () => request<{ accounts: AccountView[] }>("/api/accounts"),
  /** Pemakaian satu agen; `force` = baca ulang tanpa cache server. */
  accountsUsage: (provider: ProviderId, force?: boolean) =>
    request<{ usage: import("../server/accounts/usage.ts").AgentUsage[] }>(`/api/accounts/usage?provider=${provider}${force ? "&force=1" : ""}`),
  startLogin: (provider: ProviderId) =>
    request<{ account: AccountView }>(`/api/accounts/${provider}/login`, { method: "POST" }),
  submitLoginCode: (provider: ProviderId, code: string) =>
    request<{ account: AccountView }>(`/api/accounts/${provider}/login/code`, { method: "POST", body: JSON.stringify({ code }) }),
  /** Batalkan login yang berjalan, atau tutup hasil login yang sudah selesai. */
  closeLogin: (provider: ProviderId) => request<{ account: AccountView }>(`/api/accounts/${provider}/login`, { method: "DELETE" }),
  /** Akun OpenCode: `free` memakai model gratis; yang lain memulai login kode perangkat (lihat `account.opencodeLogin`). */
  connectOpencode: (target: "free" | "opencode" | "openai") =>
    request<{ account: AccountView }>("/api/accounts/opencode/connect", { method: "POST", body: JSON.stringify({ target }) }),
  cancelOpencodeConnect: () => request<{ account: AccountView }>("/api/accounts/opencode/connect", { method: "DELETE" }),
  checkAccount: (provider: ProviderId) => request<{ account: AccountView }>(`/api/accounts/${provider}/check`, { method: "POST" }),
  logoutAccount: (provider: ProviderId) => request<{ account: AccountView }>(`/api/accounts/${provider}/logout`, { method: "POST" }),
  /** Tambah/ubah gateway Claude; server mengujinya ke `/v1/models` dulu. Token kosong saat mengubah = token lama. */
  saveGateway: (input: { baseUrl: string; token?: string; activate?: boolean }) =>
    request<{ account: AccountView }>("/api/accounts/claude/gateway", { method: "PUT", body: JSON.stringify(input) }),
  checkGateway: () => request<{ account: AccountView }>("/api/accounts/claude/gateway/check", { method: "POST" }),
  removeGateway: () => request<{ account: AccountView }>("/api/accounts/claude/gateway", { method: "DELETE" }),
  /** Akun yang dipakai bot Claude: login claude.ai atau gateway. */
  setClaudeSource: (source: ClaudeSource) =>
    request<{ account: AccountView }>("/api/accounts/claude/source", { method: "POST", body: JSON.stringify({ source }) }),

  projects: () => request<{ projects: ProjectInfo[] }>("/api/projects"),
  project: (id: string) => request<ProjectDetail>(`/api/projects/${encodeURIComponent(id)}`),
  projectRecap: (id: string) => request<ProjectRecap>(`/api/projects/${encodeURIComponent(id)}/recap`),
  projectReport: (id: string) => request<ProjectReport>(`/api/projects/${encodeURIComponent(id)}/report`),
  projectExportUrls: (id: string) => ({
    report: `/api/projects/${encodeURIComponent(id)}/report`,
    findings: `/api/projects/${encodeURIComponent(id)}/findings`,
  }),
  curate: (id: string) => request<{ ok: true }>(`/api/projects/${encodeURIComponent(id)}/curate`, { method: "POST" }),
  patchFinding: (id: string, fid: string, body: { status?: string; note?: string; verified?: boolean; mergeInto?: string }) =>
    request<{ ok: true; finding: import("../server/findings.ts").Finding; logAt?: string }>(`/api/projects/${encodeURIComponent(id)}/findings/${encodeURIComponent(fid)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  revertCuration: (id: string, entry: { at: string; action?: string; target?: string; updatedAt?: string }) =>
    request<{ ok: true; detail: string }>(`/api/projects/${encodeURIComponent(id)}/curation-log/revert`, {
      method: "POST",
      body: JSON.stringify(entry),
    }),
  createProject: (body: { name: string; targetUrl?: string; workspaceDir?: string }) =>
    request<{ project: ProjectInfo }>("/api/projects", { method: "POST", body: JSON.stringify(body) }),
  patchProject: (
    id: string,
    patch: { name?: string; targetUrl?: string; workspaceDir?: string; useWorktree?: boolean; archived?: boolean },
  ) =>
    request<{ project: ProjectInfo }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  saveProjectContext: (id: string, text: string) =>
    request<{ text: string }>(`/api/projects/${encodeURIComponent(id)}/context`, {
      method: "PUT",
      body: JSON.stringify({ text }),
    }),
  saveProjectMemory: (id: string, text: string) =>
    request<{ text: string }>(`/api/projects/${encodeURIComponent(id)}/memory`, {
      method: "PUT",
      body: JSON.stringify({ text }),
    }),
  deleteProject: (id: string) =>
    request<{ ok: true }>(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" }),
  projectSessions: (id: string) =>
    request<{ sessions: import("../server/browser/sessions.ts").SessionMeta[] }>(
      `/api/projects/${encodeURIComponent(id)}/sessions`,
    ),
  deleteProjectSession: (id: string, name: string) =>
    request<{ ok: true; name: string }>(
      `/api/projects/${encodeURIComponent(id)}/sessions/${encodeURIComponent(name)}`,
      { method: "DELETE" },
    ),
  startSessionCapture: (id: string, body?: { url?: string; profile?: string }) =>
    request<{ captureId: string; live: LiveState }>(
      `/api/projects/${encodeURIComponent(id)}/sessions/capture/start`,
      { method: "POST", body: JSON.stringify(body ?? {}) },
    ),
  saveSessionCapture: (id: string, captureId: string, body: { name: string; close?: boolean }) =>
    request<{ ok: true; session: import("../server/browser/sessions.ts").SessionMeta }>(
      `/api/projects/${encodeURIComponent(id)}/sessions/capture/${encodeURIComponent(captureId)}/save`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  stopSessionCapture: (id: string, captureId: string) =>
    request<{ ok: true }>(
      `/api/projects/${encodeURIComponent(id)}/sessions/capture/${encodeURIComponent(captureId)}`,
      { method: "DELETE" },
    ),

  // ---------- Database Read-Only MCP ----------
  projectDb: (id: string) =>
    request<{ db: import("../server/db/config.ts").ProjectDbView | null }>(
      `/api/projects/${encodeURIComponent(id)}/db`,
    ),
  saveProjectDb: (
    id: string,
    body: {
      enabled?: boolean;
      engine: import("../server/db/config.ts").DbEngine;
      dsn?: string;
      allowedRoles?: RoleId[];
      maxRows?: number;
      timeoutMs?: number;
    },
  ) =>
    request<{ ok: true; db: import("../server/db/config.ts").ProjectDbView }>(
      `/api/projects/${encodeURIComponent(id)}/db`,
      { method: "PUT", body: JSON.stringify(body) },
    ),
  testProjectDb: (
    id: string,
    body?: { engine?: import("../server/db/config.ts").DbEngine; dsn?: string; maxRows?: number; timeoutMs?: number },
  ) =>
    request<{ ok: true; latencyMs: number; tablesCount: number; maskedDsn: string }>(
      `/api/projects/${encodeURIComponent(id)}/db/test`,
      { method: "POST", body: JSON.stringify(body ?? {}) },
    ),
  deleteProjectDb: (id: string) =>
    request<{ ok: true; deleted: boolean }>(`/api/projects/${encodeURIComponent(id)}/db`, { method: "DELETE" }),

  // ---------- Custom Roles & Prompt Overrides ----------
  customRoles: () =>
    request<{
      roles: import("../server/custom-roles.ts").CustomRole[];
      presets: import("../server/custom-roles.ts").CustomRolePreset[];
    }>("/api/custom-roles"),
  saveCustomRole: (body: {
    id: string;
    title: string;
    shortLabel?: string;
    code?: string;
    blurb?: string;
    capability: import("../server/custom-roles.ts").RoleCapability;
    persona: string;
    tone?: import("../server/custom-roles.ts").RoleTone;
    usesBrowser?: boolean;
    producesReport?: boolean;
    defaultEffort?: Effort;
  }) =>
    request<{ ok: true; role: import("../server/custom-roles.ts").CustomRole }>("/api/custom-roles", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteCustomRole: (id: string) =>
    request<{ ok: true }>(`/api/custom-roles/${encodeURIComponent(id)}`, { method: "DELETE" }),
  globalPromptOverrides: () => request<{ overrides: Record<string, string> }>("/api/prompt-overrides"),
  saveGlobalPromptOverride: (role: RoleId, text: string) =>
    request<{ ok: true; overrides: Record<string, string> }>("/api/prompt-overrides", {
      method: "PUT",
      body: JSON.stringify({ role, text }),
    }),
  projectPromptOverrides: (projectId: string) =>
    request<{ overrides: Record<string, string> }>(`/api/projects/${encodeURIComponent(projectId)}/prompt-overrides`),
  saveProjectPromptOverride: (projectId: string, role: RoleId, text: string) =>
    request<{ ok: true; overrides: Record<string, string> }>(
      `/api/projects/${encodeURIComponent(projectId)}/prompt-overrides`,
      { method: "PUT", body: JSON.stringify({ role, text }) },
    ),

  // ---------- Issue Tracker Sync (GitHub & Promag) ----------
  projectTracker: (projectId: string) =>
    request<{ tracker: import("../server/tracker/config.ts").ProjectTrackerView; detectedRepo: string | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracker`,
    ),
  saveProjectTracker: (projectId: string, body: import("../server/tracker/config.ts").SaveTrackerInput) =>
    request<{ ok: true; tracker: import("../server/tracker/config.ts").ProjectTrackerView }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracker`,
      { method: "PUT", body: JSON.stringify(body) },
    ),
  testProjectTracker: (
    projectId: string,
    body:
      | { provider: "github"; repo?: string; token?: string | null; apiBaseUrl?: string }
      | { provider: "promag"; mcpUrl?: string; apiKey?: string | null },
  ) =>
    request<
      | { ok: true; via: "token" | "gh"; repo: string; fullName: string; private: boolean }
      | { ok: true; user?: string; projects: Array<{ id: string; name: string; key?: string }> }
    >(`/api/projects/${encodeURIComponent(projectId)}/tracker/test`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  exportFinding: (
    projectId: string,
    fid: string,
    body: {
      tracker: "github" | "promag";
      labels?: string[];
      status?: string;
      /** `false` = tanpa cuplikan laporan dan daftar bukti. */
      includeReport?: boolean;
      /** Kirim lagi walau temuan ini sudah pernah dikirim ke tracker yang sama. */
      again?: boolean;
    },
  ) =>
    request<{
      ok: true;
      ref: import("../server/findings.ts").ExternalTrackerRef;
      finding: import("../server/findings.ts").Finding;
    }>(`/api/projects/${encodeURIComponent(projectId)}/findings/${encodeURIComponent(fid)}/export`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  /** Isi yang akan dikirim `exportFinding`, tanpa mengirimnya. */
  previewFindingExport: (projectId: string, fid: string, body: { tracker: "github" | "promag"; includeReport: boolean }) =>
    request<{ ok: true; preview: { title: string; body: string } }>(
      `/api/projects/${encodeURIComponent(projectId)}/findings/${encodeURIComponent(fid)}/export`,
      { method: "POST", body: JSON.stringify({ ...body, preview: true }) },
    ),
  importTracker: (body: { input: string; projectId?: string }) =>
    request<{
      ok: true;
      item: import("../server/tracker/format.ts").ImportedTrackerItem;
      suggestedRole: RoleId;
      suggestedTitle: string;
      prompt: string;
    }>("/api/tracker/import", { method: "POST", body: JSON.stringify(body) }),

  moveTask: (id: string, projectId: string) =>
    request<{ ok: true; task: Task }>(`/api/tasks/${id}/project`, {
      method: "POST",
      body: JSON.stringify({ projectId }),
    }),

  memory: () => request<{ text: string }>("/api/memory"),
  saveMemory: (text: string) =>
    request<{ text: string }>("/api/memory", { method: "PUT", body: JSON.stringify({ text }) }),
  search: (query: string, opts?: { projectId?: string; limit?: number; signal?: AbortSignal }) => {
    const params = new URLSearchParams({ q: query });
    if (opts?.projectId) params.set("project", opts.projectId);
    if (opts?.limit !== undefined) params.set("limit", String(opts.limit));
    return request<{ query: string; hits: import("../server/search.ts").SearchHit[] }>(
      `/api/search?${params.toString()}`,
      { signal: opts?.signal },
    );
  },

  workspaceRefs: (projectId?: string, taskId?: string) => {
    const query = new URLSearchParams();
    if (projectId) query.set("project", projectId);
    if (taskId) query.set("task", taskId);
    const qs = query.toString();
    return request<{
      isRepo: boolean;
      dir: string;
      branch: string;
      branches: Array<{ name: string; kind: "local" | "remote"; hash: string; subject: string }>;
      commits: Array<{ hash: string; subject: string; age: string }>;
    }>(`/api/workspace/refs${qs ? `?${qs}` : ""}`);
  },
  diffSummary: (
    projectId?: string,
    compare?: { base?: string; head?: string; commit?: string },
    taskId?: string,
  ) => {
    const query = new URLSearchParams();
    if (projectId) query.set("project", projectId);
    if (taskId) query.set("task", taskId);
    if (compare?.base) query.set("base", compare.base);
    if (compare?.head) query.set("head", compare.head);
    if (compare?.commit) query.set("commit", compare.commit);
    const qs = query.toString();
    return request<{
      isRepo: boolean;
      dir: string;
      branch: string;
      mode?: "worktree" | "compare" | "commit";
      compareLabel?: string;
      files: import("./lib/splitDiff.ts").DiffFileMeta[];
      truncatedUntracked?: number;
    }>(`/api/workspace/diff/summary${qs ? `?${qs}` : ""}`);
  },
  diffFile: (params: {
    projectId?: string;
    taskId?: string;
    source: import("./lib/splitDiff.ts").DiffSource;
    path: string;
    oldPath?: string;
    base?: string;
    head?: string;
    commit?: string;
  }) => {
    const query = new URLSearchParams({ source: params.source, path: params.path });
    if (params.projectId) query.set("project", params.projectId);
    if (params.taskId) query.set("task", params.taskId);
    if (params.oldPath) query.set("oldPath", params.oldPath);
    if (params.base) query.set("base", params.base);
    if (params.head) query.set("head", params.head);
    if (params.commit) query.set("commit", params.commit);
    return request<{ entry: import("./lib/splitDiff.ts").DiffFileEntry | null }>(`/api/workspace/diff/file?${query.toString()}`);
  },
  diff: (projectId?: string) =>
    request<{
      isRepo: boolean;
      dir: string;
      branch: string;
      status: string;
      /** Gabungan staged + unstaged (kompatibilitas). */
      diff: string;
      staged: string;
      unstaged: string;
      untracked: string;
    }>(
      `/api/workspace/diff${projectId ? `?project=${encodeURIComponent(projectId)}` : ""}`,
    ),
};

export const ROLE_SHORT: Record<RoleId, string> = {
  qa: "QA",
  engineer: "Engineer",
  devops: "DevOps",
  uiux: "UI/UX",
  reviewer: "Reviewer",
};

export const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: "antre",
  running: "dikerjakan",
  waiting: "butuh Anda",
  needs_review: "perlu dibaca",
  done: "selesai",
  failed: "gagal",
  cancelled: "dibatalkan",
};

export const STATUS_STYLE: Record<TaskStatus, string> = {
  queued: "bg-tag-gray text-tag-gray-ink",
  running: "bg-tag-blue text-tag-blue-ink",
  waiting: "bg-tag-yellow text-tag-yellow-ink",
  needs_review: "bg-tag-orange text-tag-orange-ink",
  done: "bg-tag-green text-tag-green-ink",
  failed: "bg-tag-red text-tag-red-ink",
  cancelled: "bg-hover text-muted",
};

export const MODE_LABEL: Record<AutonomyMode, string> = {
  auto: "Auto",
  ask: "Minta approval",
  readonly: "Hanya baca",
};

export const MODE_NOTE: Record<AutonomyMode, string> = {
  auto: "Agen menjalankan perintahnya sendiri; hanya kategori kritis yang masih ditanyakan.",
  ask: "Perilaku seperti sekarang: perintah di luar daftar aman memunculkan kartu persetujuan.",
  readonly: "Agen hanya boleh menyelidiki dan menyusun rencana, tidak mengubah apa pun.",
};
