import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CONFIG } from "./config.ts";
import { isDeleted } from "./deleted-tasks.ts";
import { trimMemory } from "./memory.ts";
import { isRoleId } from "./roles.ts";
import type { AutonomyMode, ContextUsage, EngineId, RoleId } from "./types.ts";

export type TaskStatus = "queued" | "running" | "waiting" | "needs_review" | "done" | "failed" | "cancelled";

/** Status yang berarti tugas masih butuh agen. */
export const ACTIVE_STATUSES: TaskStatus[] = ["queued", "running", "waiting"];

export type Assignment = {
  role: RoleId;
  /** Mesin yang menjalankan penugasan ini; kosong (data lama) = Claude. `sessionId` milik mesin ini. */
  engine?: EngineId;
  /**
   * Model yang dipilih saat penugasan dibuat. Kosong = Pengaturan → Bot saat runner dimulai, lalu
   * `.env` (Claude) atau model bawaan akun agy (Gemini).
   */
  model?: string;
  sessionId?: string;
  startedAt: string;
  endedAt?: string;
  handoffNote?: string;
  summary?: string;
  costUsd: number;
  /**
   * Total berjalan terakhir yang sudah dihitung untuk sesi ini. SDK melaporkan biaya sebagai total
   * kumulatif per sesi (resume melanjutkan totalnya), jadi yang ditambahkan hanya selisihnya.
   */
  costMark?: { sessionId: string; totalUsd: number };
  /** Pemakaian konteks terakhir yang diketahui, supaya indikatornya tetap ada setelah sesi ditutup. */
  context?: ContextUsage & { at: string };
};

export type Review = {
  status: "approved" | "changes_requested";
  comment: string;
  reviewedAt: string;
};

/** Git worktree terisolasi milik satu tugas (branch `ai-team/<id>`). */
export type TaskWorktree = {
  path: string;
  branch: string;
  baseBranch: string;
  baseSha: string;
  repoDir: string;
  createdAt: string;
  mergedAt?: string;
  removedAt?: string;
};

/** Snapshot ringan (`git write-tree`) sebelum turn Engineer/DevOps untuk rollback cepat. */
export type TaskCheckpoint = {
  id: string;
  tree: string;
  headSha: string;
  dir: string;
  role: RoleId;
  label: string;
  createdAt: string;
};

export type PipelineStep = {
  role: RoleId;
  note?: string;
};

/** Rantai tahapan handoff semi-otomatis (human-in-the-loop per gerbang). */
export type TaskPipeline = {
  name?: string;
  steps: PipelineStep[];
  /** Indeks tahap aktif (0-based). */
  current: number;
};

/** Jeda otomatis saat guardrail biaya/turn tercapai; owner bisa melanjutkan dengan kelonggaran baru. */
export type GuardrailPause = {
  kind: "cost" | "turns";
  limit: number;
  actual: number;
  at: string;
};

export type Task = {
  id: string;
  title: string;
  description: string;
  role: RoleId;
  /** Induk tugas: project yang memegang konteks, memori, target, dan workspace-nya. */
  projectId: string;
  status: TaskStatus;
  /** Mode otonomi khusus tugas ini; kosong = ikut bawaan bot di Pengaturan. */
  mode?: AutonomyMode;
  targetUrl?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  costUsd: number;
  /** Biaya panel Tanya (incognito), dipisah dari biaya bot yang mengerjakan tugas. */
  askCostUsd?: number;
  assignments: Assignment[];
  review?: Review;
  suggestedNext?: { role: RoleId; note: string; at: string };
  /** Worktree git terisolasi untuk tugas ini (opsional). */
  worktree?: TaskWorktree;
  /** Daftar checkpoint snapshot sebelum turn kode (maks 15 terakhir). */
  checkpoints?: TaskCheckpoint[];
  /** Pipeline tahapan handoff semi-otomatis (opsional). */
  pipeline?: TaskPipeline;
  /** Tugas dijeda karena mencapai batas biaya atau batas turn guardrail. */
  guardrailPause?: GuardrailPause;
  /** Ambang biaya efektif khusus tugas ini setelah owner mengizinkan lanjut. */
  costCapOverrideUsd?: number;
  /**
   * Dibuat dari chat utama dengan lampiran: menunggu lampiran pesan pertama diunggah sebelum
   * pesan pembuka dikirim (`POST /tasks/:id/start`). Setelah restart, `resumePending` menjalankannya.
   */
  pendingStart?: boolean;
};

export type TaskSummary = Omit<Task, "description"> & { assetCount: number; hasReport: boolean };

export function taskDir(id: string): string {
  return join(CONFIG.tasksDir, id);
}

export function assetsDir(id: string): string {
  return join(taskDir(id), "assets");
}

export function reportPath(id: string): string {
  return join(taskDir(id), "report.md");
}

/** Catatan pribadi pemilik produk untuk satu tugas. Tidak pernah dibaca bot. */
export function notesPath(id: string): string {
  return join(taskDir(id), "notes.md");
}

export const NOTES_MAX = 64 * 1024;

export function readNotes(id: string): string {
  const path = notesPath(id);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function writeNotes(id: string, text: string): string {
  const trimmed = trimMemory(text, NOTES_MAX);
  mkdirSync(taskDir(id), { recursive: true });
  const tmp = `${notesPath(id)}.tmp`;
  writeFileSync(tmp, trimmed);
  renameSync(tmp, notesPath(id));
  return trimmed;
}

/** Draf pesan chat tugas yang belum dikirim — ikut pindah tab maupun browser. Tidak pernah dibaca bot. */
export function draftPath(id: string): string {
  return join(taskDir(id), "draft.json");
}

export type Draft = { text: string; attachments: string[] };

/** Lampiran draf yang berkasnya sudah tidak ada dibuang diam-diam. */
export function readDraft(id: string): Draft {
  try {
    const raw = JSON.parse(readFileSync(draftPath(id), "utf8")) as Partial<Draft>;
    const text = typeof raw.text === "string" ? raw.text : "";
    const attachments = Array.isArray(raw.attachments)
      ? raw.attachments.filter((file): file is string => typeof file === "string" && Boolean(resolveAttachment(id, file)))
      : [];
    return { text, attachments };
  } catch {
    return { text: "", attachments: [] };
  }
}

/** Draf kosong = filenya dihapus, supaya folder tugas tidak berisi file sisa. */
export function writeDraft(id: string, draft: Partial<Draft>): Draft {
  const text = trimMemory(typeof draft.text === "string" ? draft.text : "", NOTES_MAX);
  const attachments = (Array.isArray(draft.attachments) ? draft.attachments : [])
    .filter((file): file is string => typeof file === "string" && Boolean(resolveAttachment(id, file)))
    .slice(0, ATTACHMENTS_PER_MESSAGE);
  if (!text.trim() && attachments.length === 0) {
    rmSync(draftPath(id), { force: true });
    return { text: "", attachments: [] };
  }
  mkdirSync(taskDir(id), { recursive: true });
  const tmp = `${draftPath(id)}.tmp`;
  writeFileSync(tmp, JSON.stringify({ text, attachments }));
  renameSync(tmp, draftPath(id));
  return { text, attachments };
}

/** Berkas yang Anda lampirkan di chat tugas. Bot membukanya lewat path absolut di pesan. */
export function attachmentsDir(id: string): string {
  return join(taskDir(id), "attachments");
}

export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 10;

/** Nama aman + cap waktu: dua screenshot bernama `image.png` dari clipboard tidak saling menimpa. */
export function saveAttachment(id: string, originalName: string, data: Buffer): string {
  const dot = basename(originalName).lastIndexOf(".");
  const base = basename(originalName);
  const stem = (dot > 0 ? base.slice(0, dot) : base).replace(/[^\w.-]+/g, "-").replace(/^[-.]+|-+$/g, "").slice(0, 60) || "lampiran";
  const ext = dot > 0 ? base.slice(dot).replace(/[^\w.]+/g, "").slice(0, 12).toLowerCase() : "";
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const dir = attachmentsDir(id);
  mkdirSync(dir, { recursive: true });
  let file = `${stamp}-${stem}${ext}`;
  for (let n = 2; existsSync(join(dir, file)); n += 1) file = `${stamp}-${stem}-${n}${ext}`;
  writeFileSync(join(dir, file), data);
  return file;
}

/** Path absolut lampiran, hanya untuk nama polos yang memang ada — penutup path traversal. */
export function resolveAttachment(id: string, file: string): string | undefined {
  if (!file || file !== basename(file) || file.startsWith(".")) return undefined;
  const path = join(attachmentsDir(id), file);
  try {
    return statSync(path).isFile() ? path : undefined;
  } catch {
    return undefined;
  }
}

export function deleteAttachment(id: string, file: string): boolean {
  const path = resolveAttachment(id, file);
  if (!path) return false;
  rmSync(path, { force: true });
  return true;
}

/** Pesan untuk bot: teks owner + path absolut lampiran. Thread tetap menampilkan teks aslinya. */
export function composeAttachmentMessage(id: string, text: string, files: string[]): string {
  if (files.length === 0) return text;
  const list = files.map((file) => `- ${resolveAttachment(id, file) ?? join(attachmentsDir(id), file)}`).join("\n");
  const head = text ? `${text}\n\n` : "";
  return `${head}Lampiran dari pemilik produk (buka dengan tool baca berkas):\n${list}`;
}

export function hasNotes(id: string): boolean {
  try {
    return statSync(notesPath(id)).size > 0;
  } catch {
    return false;
  }
}

// ---------- indeks dalam memori ----------

const index = new Map<string, Task>();

/** assetCount/hasReport untuk daftar — tugas yang sudah berhenti tidak berubah lagi, jadi cukup dihitung sekali. */
const summaryCache = new Map<string, { assetCount: number; hasReport: boolean }>();

const tasksListeners = new Set<(task: Task) => void>();

/** Dipanggil setiap task.json ditulis — dipakai WebSocket untuk menyuruh klien memuat ulang daftar/detail. */
export function onTasksChanged(listener: (task: Task) => void): () => void {
  tasksListeners.add(listener);
  return () => tasksListeners.delete(listener);
}

const removedListeners = new Set<(task: Task) => void>();

/** Dipanggil setelah tugas dihapus — klien membuang tugas itu dari daftar dan menutup detailnya. */
export function onTaskRemoved(listener: (task: Task) => void): () => void {
  removedListeners.add(listener);
  return () => removedListeners.delete(listener);
}

function metaPath(id: string): string {
  return join(taskDir(id), "task.json");
}

/** Folder tugas yang sedang dihapus; tidak pernah dimuat sebagai tugas. */
const TRASH_PREFIX = ".deleted-";

function purge(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch (error) {
    console.error(`gagal membersihkan ${path}: ${(error as Error).message}`);
  }
}

function persist(task: Task): void {
  // Penulisan yang datang terlambat tidak boleh menghidupkan lagi folder tugas yang sudah dihapus.
  if (isDeleted(task.id)) return;
  mkdirSync(taskDir(task.id), { recursive: true });
  const tmp = `${metaPath(task.id)}.tmp`;
  writeFileSync(tmp, JSON.stringify(task, null, 2));
  renameSync(tmp, metaPath(task.id));
  index.set(task.id, task);
  summaryCache.delete(task.id);
  for (const listener of tasksListeners) {
    try {
      listener(task);
    } catch {
      // satu penyimak yang error tidak boleh menggagalkan penyimpanan
    }
  }
}

export function loadTasks(): void {
  index.clear();
  if (!existsSync(CONFIG.tasksDir)) return;
  for (const entry of readdirSync(CONFIG.tasksDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    // Sisa penghapusan yang terputus (server mati di tengah rmSync): tuntaskan sekarang.
    if (entry.name.startsWith(TRASH_PREFIX) || isDeleted(entry.name)) {
      purge(join(CONFIG.tasksDir, entry.name));
      continue;
    }
    if (entry.name.startsWith(".")) continue;
    const path = join(CONFIG.tasksDir, entry.name, "task.json");
    if (!existsSync(path)) continue;
    try {
      const task = JSON.parse(readFileSync(path, "utf8")) as Task;
      index.set(task.id, task);
    } catch {
      // tugas rusak dilewati
    }
  }
}

function nextId(): string {
  let next = 1;
  if (existsSync(CONFIG.counterPath)) {
    try {
      next = (JSON.parse(readFileSync(CONFIG.counterPath, "utf8")) as { next: number }).next;
    } catch {
      next = index.size + 1;
    }
  }
  const idOf = (n: number): string => `T-${String(n).padStart(3, "0")}`;
  // ID tugas yang sudah dihapus tetap terpakai: rujukannya di report project masih ada.
  while (index.has(idOf(next)) || isDeleted(idOf(next))) next += 1;
  writeFileSync(CONFIG.counterPath, JSON.stringify({ next: next + 1 }));
  return idOf(next);
}

// ---------- operasi ----------

/** Panjang judul sementara dari pesan pertama, sebelum judul otomatis datang. */
const FALLBACK_TITLE_MAX = 60;
const MENTION_TOKEN = /(^|\s)@([a-z0-9][a-z0-9-]{1,23})\b/gi;

/**
 * Judul sementara tugas yang dibuat dari chat utama: baris pertama pesan yang berisi teks, tanpa
 * sebutan `@role`, dipotong di batas kata.
 */
export function fallbackTitle(message: string): string {
  const line =
    message
      .split("\n")
      .map((part) =>
        part
          .replace(MENTION_TOKEN, (full, lead: string, slug: string) => (isRoleId(slug.toLowerCase()) ? lead : full))
          .replace(/\s+/g, " ")
          .trim(),
      )
      .find((part) => part.length > 0) ?? "";
  if (!line) return "Tugas baru";
  if (line.length <= FALLBACK_TITLE_MAX) return line;
  const cut = line.slice(0, FALLBACK_TITLE_MAX);
  const space = cut.lastIndexOf(" ");
  return `${(space > FALLBACK_TITLE_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

export function createTask(input: {
  title: string;
  description: string;
  role: RoleId;
  projectId: string;
  targetUrl?: string;
  engine?: EngineId;
  model?: string;
  pipeline?: TaskPipeline;
  pendingStart?: boolean;
}): Task {
  const now = new Date().toISOString();
  const task: Task = {
    id: nextId(),
    title: input.title.trim().slice(0, 140),
    description: input.description.trim(),
    role: input.role,
    projectId: input.projectId,
    status: "queued",
    targetUrl: input.targetUrl?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
    costUsd: 0,
    assignments: [{ role: input.role, startedAt: now, costUsd: 0, ...engineFields(input.engine, input.model) }],
    ...(input.pipeline && input.pipeline.steps.length > 0 ? { pipeline: input.pipeline } : {}),
    ...(input.pendingStart ? { pendingStart: true } : {}),
  };
  mkdirSync(assetsDir(task.id), { recursive: true });
  persist(task);
  return task;
}

export function getTask(id: string): Task | undefined {
  return index.get(id);
}

/**
 * Hapus tugas dari indeks dan disk. Foldernya dipindah dulu ke `.deleted-<id>-<ts>` (atomik),
 * lalu `record` dipanggil — di situlah tombstone ditulis. Kalau `record` gagal, folder
 * dikembalikan dan tidak ada yang berubah. Baru setelah itu isinya dihapus; kalau rmSync gagal,
 * sisanya dibersihkan `loadTasks` saat server start berikutnya.
 *
 * Pemanggil wajib sudah menutup runner, browser, dan sesi Tanya tugas ini.
 */
export function removeTask(id: string, record: (task: Task) => void): Task | undefined {
  const task = index.get(id);
  if (!task) return undefined;
  const dir = taskDir(id);
  const trash = join(CONFIG.tasksDir, `${TRASH_PREFIX}${id}-${Date.now()}`);
  const moved = existsSync(dir);
  if (moved) renameSync(dir, trash);
  try {
    record(task);
  } catch (error) {
    if (moved) renameSync(trash, dir);
    throw error;
  }
  index.delete(id);
  summaryCache.delete(id);
  for (const listener of removedListeners) {
    try {
      listener(task);
    } catch {
      // satu penyimak yang error tidak boleh menggagalkan penghapusan
    }
  }
  if (moved) purge(trash);
  return task;
}

export function updateTask(id: string, patch: Partial<Task>): Task | undefined {
  const task = index.get(id);
  if (!task) return undefined;
  const next: Task = { ...task, ...patch, updatedAt: new Date().toISOString() };
  persist(next);
  return next;
}

/** Catat checkpoint baru pada tugas; duplikat berurutan dengan tree & HEAD identik dilewati (maks 15). */
export function recordCheckpoint(id: string, checkpoint: TaskCheckpoint, maxItems = 15): Task | undefined {
  const task = index.get(id);
  if (!task) return undefined;
  const existing = task.checkpoints ?? [];
  const last = existing.at(-1);
  if (last && last.tree === checkpoint.tree && last.headSha === checkpoint.headSha && last.dir === checkpoint.dir) {
    return task;
  }
  const nextList = [...existing, checkpoint].slice(-maxItems);
  return updateTask(id, { checkpoints: nextList });
}

/**
 * Field mesin penugasan. Mesin Claude tidak ditulis supaya task.json lama dan baru berbentuk sama;
 * modelnya tetap dicatat kalau dipilih (form tugas, oper, atau Pengaturan → Bot).
 */
function engineFields(engine?: EngineId, model?: string): Pick<Assignment, "engine" | "model"> {
  return { ...(engine && engine !== "claude" ? { engine } : {}), ...(model ? { model } : {}) };
}

/** Mesin penugasan yang sedang berjalan. */
export function engineOf(assignment: Assignment): EngineId {
  return assignment.engine ?? "claude";
}

/** Penugasan yang sedang berjalan (selalu elemen terakhir). */
export function currentAssignment(task: Task): Assignment {
  const last = task.assignments[task.assignments.length - 1];
  if (last) return last;
  const fresh: Assignment = { role: task.role, startedAt: new Date().toISOString(), costUsd: 0 };
  task.assignments.push(fresh);
  return fresh;
}

export function patchAssignment(id: string, patch: Partial<Assignment>): Task | undefined {
  const task = index.get(id);
  if (!task) return undefined;
  const assignments = [...task.assignments];
  const last = assignments[assignments.length - 1];
  if (!last) return task;
  assignments[assignments.length - 1] = { ...last, ...patch };
  return updateTask(id, { assignments });
}

/** Tutup penugasan sekarang dan buka penugasan baru untuk role lain. */
export function addAssignment(
  id: string,
  role: RoleId,
  handoffNote?: string,
  engine?: EngineId,
  model?: string,
): Task | undefined {
  const task = index.get(id);
  if (!task) return undefined;
  const now = new Date().toISOString();
  const assignments = [...task.assignments];
  const last = assignments[assignments.length - 1];
  if (last && !last.endedAt) assignments[assignments.length - 1] = { ...last, endedAt: now };
  assignments.push({ role, startedAt: now, handoffNote, costUsd: 0, ...engineFields(engine, model) });
  return updateTask(id, { assignments, role, status: "queued", suggestedNext: undefined });
}

/**
 * Catat biaya dari `total_cost_usd` sebuah result. Nilainya total berjalan sesi, bukan biaya turn:
 * yang ditambahkan ke tugas hanya selisih terhadap total terakhir sesi itu (`costMark`).
 *
 * - Biaya masuk ke penugasan pemilik sesi, bukan sekadar penugasan terakhir (result telat setelah oper).
 * - Total 0 (result crash) dilewati tanpa menurunkan tanda; total yang turun berarti sesi di-reset (/clear).
 * - `monotonicOnly`: dari Query yang sudah ditutup — hanya kenaikan pada sesi yang dikenal yang dicatat.
 *
 * Mengembalikan biaya turn ini (0 kalau tidak ada yang baru), atau undefined kalau tidak bisa dicatat.
 */
export function recordSessionCost(
  id: string,
  sessionId: string,
  totalUsd: number,
  options?: { monotonicOnly?: boolean },
): number | undefined {
  const task = index.get(id);
  if (!task || !sessionId || !Number.isFinite(totalUsd)) return undefined;
  if (totalUsd <= 0) return 0;
  const assignments = [...task.assignments];
  let at = assignments.findLastIndex((assignment) => assignment.sessionId === sessionId);
  if (at < 0) {
    if (options?.monotonicOnly) return undefined;
    at = assignments.length - 1;
  }
  const target = assignments[at];
  if (!target) return undefined;

  const mark = target.costMark?.sessionId === sessionId ? target.costMark.totalUsd : undefined;
  let delta: number;
  if (mark === undefined) {
    // Penugasan dari sebelum perbaikan ini sudah memuat biaya sesi ini (dijumlah cara lama):
    // cukup pasang tandanya supaya tidak dihitung dua kali.
    delta = !target.costMark && target.costUsd > 0 && target.sessionId === sessionId ? 0 : totalUsd;
  } else if (totalUsd >= mark) {
    delta = totalUsd - mark;
  } else if (options?.monotonicOnly) {
    return 0;
  } else {
    delta = totalUsd;
  }
  delta = Number(delta.toFixed(6));
  if (delta === 0 && mark === totalUsd) return 0;

  assignments[at] = {
    ...target,
    costUsd: Number((target.costUsd + delta).toFixed(6)),
    costMark: { sessionId, totalUsd },
  };
  updateTask(id, { assignments, costUsd: Number((task.costUsd + delta).toFixed(6)) });
  return delta;
}

/** Biaya panel Tanya tidak ikut menambah biaya tugas — angka di daftar tetap berarti "biaya bot". */
export function addAskCost(id: string, costUsd: number): void {
  const task = index.get(id);
  if (!task || !costUsd) return;
  updateTask(id, { askCostUsd: Number(((task.askCostUsd ?? 0) + costUsd).toFixed(6)) });
}

const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;

export function isImageName(name: string): boolean {
  return IMAGE_RE.test(name);
}

export function listAssets(id: string): string[] {
  const dir = assetsDir(id);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => IMAGE_RE.test(name))
    .sort();
}

/** Gambar bukti beserta waktu berkasnya, untuk menebak run bot yang mengambilnya. */
export function assetTimes(id: string): Array<{ name: string; takenAt?: string }> {
  const dir = assetsDir(id);
  return listAssets(id).map((name) => {
    try {
      return { name, takenAt: statSync(join(dir, name)).mtime.toISOString() };
    } catch {
      // Berkas terhapus di antara readdir dan stat.
      return { name };
    }
  });
}

export function readReport(id: string): string | undefined {
  const path = reportPath(id);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

export type DocInfo = { path: string; size: number; mtime: string };

/** Sudah punya tempat sendiri di UI: tab Laporan, dan mesin aplikasi. */
// notes.md milik Anda sendiri dan sudah punya tabnya; draft.json isi kotak ketik chat;
// task.json/thread.jsonl mesin aplikasi.
const DOC_SKIP_NAMES = new Set(["report.md", "notes.md", "draft.json", "task.json", "thread.jsonl"]);
const DOC_MAX = 200;
const DOC_MAX_DEPTH = 3;

/**
 * Lampiran: berkas teks lain di folder tugas — laporan tambahan, bukti data, artefak kerja.
 * `report.md` dan gambar di `assets/` tidak ikut karena sudah tampil di tab Laporan.
 */
export function listDocs(id: string): DocInfo[] {
  const root = taskDir(id);
  if (!existsSync(root)) return [];
  const docs: DocInfo[] = [];

  const walk = (dir: string, prefix: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (docs.length >= DOC_MAX) return;
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        if (!prefix && entry.name === "assets") continue;
        if (depth + 1 >= DOC_MAX_DEPTH) continue;
        walk(join(dir, entry.name), `${prefix}${entry.name}/`, depth + 1);
        continue;
      }
      // isFile() memakai lstat, jadi symlink tersaring di sini.
      if (!entry.isFile()) continue;
      if (!prefix && DOC_SKIP_NAMES.has(entry.name)) continue;
      // Gambar bukti sudah tampil di galeri Laporan. Gambar di downloads/ lain soal: itu hasil ekspor
      // aplikasi yang diuji (QR, grafik PNG), dan satu-satunya tempat owner bisa melihatnya di sini.
      if (entry.name.endsWith(".tmp") || (IMAGE_RE.test(entry.name) && prefix !== "downloads/")) continue;
      try {
        const stat = statSync(join(dir, entry.name));
        docs.push({ path: `${prefix}${entry.name}`, size: stat.size, mtime: stat.mtime.toISOString() });
      } catch {
        // berkas hilang di tengah jalan
      }
    }
  };
  walk(root, "", 0);

  const depthOf = (path: string): number => path.split("/").length;
  return docs.sort((a, b) => depthOf(a.path) - depthOf(b.path) || b.mtime.localeCompare(a.mtime));
}

/** Path absolut lampiran, hanya kalau ia memang ada di daftar — sekaligus penutup path traversal. */
export function resolveDoc(id: string, relPath: string): string | undefined {
  if (!listDocs(id).some((doc) => doc.path === relPath)) return undefined;
  return join(taskDir(id), relPath);
}

/** Urutan tampil: yang menunggu Anda lebih dulu, lalu yang sedang jalan, lalu terbaru. */
const RANK: Record<TaskStatus, number> = {
  waiting: 0,
  needs_review: 1,
  running: 2,
  queued: 3,
  failed: 4,
  done: 5,
  cancelled: 6,
};

/** Agen masih menulis ke folder tugas aktif di luar persist(), jadi hanya tugas berhenti yang di-cache. */
function summaryExtras(task: Task): { assetCount: number; hasReport: boolean } {
  const active = ACTIVE_STATUSES.includes(task.status);
  if (!active) {
    const cached = summaryCache.get(task.id);
    if (cached) return cached;
  }
  const extras = { assetCount: listAssets(task.id).length, hasReport: existsSync(reportPath(task.id)) };
  if (!active) summaryCache.set(task.id, extras);
  return extras;
}

export function listTasks(filter?: { role?: RoleId; status?: TaskStatus; project?: string }): TaskSummary[] {
  return [...index.values()]
    .filter(
      (task) =>
        (!filter?.role || task.role === filter.role) &&
        (!filter?.status || task.status === filter.status) &&
        (!filter?.project || task.projectId === filter.project),
    )
    .map((task) => {
      const { description: _description, ...rest } = task;
      return { ...rest, ...summaryExtras(task) };
    })
    .sort((a, b) => RANK[a.status] - RANK[b.status] || b.updatedAt.localeCompare(a.updatedAt));
}

/** Semua tugas satu project, terbaru dulu — dipakai konteks bersama dan halaman Project. */
export function tasksInProject(projectId: string): Task[] {
  return [...index.values()]
    .filter((task) => task.projectId === projectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Tugas yang belum punya induk (data dari versi sebelum fitur project). */
export function orphanTasks(): Task[] {
  return [...index.values()].filter((task) => !task.projectId);
}

export function activeTasks(): Task[] {
  return [...index.values()].filter((task) => ACTIVE_STATUSES.includes(task.status));
}

/**
 * Ambil bagian "Ringkasan serah terima" dari teks penutup agen.
 * Kalau tidak ada, pakai beberapa baris terakhir sebagai gantinya.
 */
const HANDOFF_SUMMARY = /##+\s*Ringkasan serah terima\s*\n([\s\S]*)$/i;

/** Teks ini memuat bagian "## Ringkasan serah terima"? */
export function hasHandoffSummary(text: string): boolean {
  return HANDOFF_SUMMARY.test(text);
}

export function extractHandoffSummary(text: string): string {
  const match = text.match(HANDOFF_SUMMARY);
  const body = (match?.[1] ?? text).trim();
  return body.length > 4000 ? `${body.slice(0, 4000)}…` : body;
}
