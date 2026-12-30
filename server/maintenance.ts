import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "./config.ts";
import { ACTIVE_STATUSES, engineOf, listTasks, taskDir, type Task } from "./tasks.ts";

/**
 * Inspeksi & pembersihan aman ruang disk AI Team (`data/`).
 *
 * Hanya menyentuh berkas yang pasti bisa dibuat ulang atau sudah yatim:
 * - `dummyUploads`: berkas uji dummy (`make_file`) di `data/tasks/<id>/uploads/` pada tugas
 *   yang sudah `done`/`cancelled` (atau tidak aktif > 7 hari). Bukti (`assets/`), unduhan
 *   (`downloads/`), lampiran chat (`attachments/`), `report.md`, dan `thread.jsonl` TIDAK disentuh.
 * - `cliCache`: transkrip/brain sesi CLI Claude & Gemini yang yatim (bukan milik tugas mana pun,
 *   mis. bekas kurator, Tanya, atau tugas yang sudah dihapus) atau milik tugas `done`/`cancelled`
 *   lama (> 14 hari), plus log CLI > 7 hari. Kredensial, keyring, hooks, dan sesi aktif/baru (< 1 jam)
 *   tidak pernah disentuh.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

export const CLEAN_GRACE_MS = HOUR_MS;
export const UPLOAD_IDLE_DAYS = 7;
export const CLOSED_SESSION_DAYS = 14;
export const LOG_RETAIN_DAYS = 7;

export type CleanupTarget = "dummyUploads" | "cliCache" | "all";

export type StorageSummary = {
  totalBytes: number;
  tasksAssetsBytes: number;
  tasksThreadsBytes: number;
  tasksDownloadsBytes: number;
  tasksUploadsBytes: number;
  claudeCliBytes: number;
  geminiCliBytes: number;
  reclaimable: {
    dummyUploadsBytes: number;
    dummyUploadsFiles: number;
    cliCacheBytes: number;
    cliCacheItems: number;
    totalBytes: number;
  };
};

export type CleanupResult = {
  freedBytes: number;
  removedItems: number;
  dummyUploadsBytes: number;
  cliCacheBytes: number;
  storage: StorageSummary;
};

type CleanupCandidate = { path: string; bytes: number; count: number };

function pathSize(path: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const walk = (current: string) => {
    let st;
    try {
      st = statSync(current);
    } catch {
      return;
    }
    if (st.isFile()) {
      bytes += st.size;
      files += 1;
      return;
    }
    if (!st.isDirectory()) return;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) walk(join(current, entry.name));
  };
  walk(path);
  return { bytes, files };
}

function mtimeMsOf(path: string): number {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return Date.now();
  }
}

/** Peta sessionId → status tugas yang masih merujuknya. */
function sessionReferences(): {
  activeOrOpen: Set<string>;
  closedAt: Map<string, number>;
} {
  const activeOrOpen = new Set<string>();
  const closedAt = new Map<string, number>();
  for (const task of listTasks()) {
    const isClosed = task.status === "done" || task.status === "cancelled";
    const stamp = Date.parse(task.finishedAt ?? task.updatedAt) || 0;
    for (const assignment of task.assignments) {
      if (!assignment.sessionId) continue;
      if (!isClosed) {
        activeOrOpen.add(assignment.sessionId);
        closedAt.delete(assignment.sessionId);
      } else if (!activeOrOpen.has(assignment.sessionId)) {
        const prev = closedAt.get(assignment.sessionId) ?? 0;
        if (stamp > prev) closedAt.set(assignment.sessionId, stamp);
      }
    }
  }
  return { activeOrOpen, closedAt };
}

function isReclaimableSession(
  id: string,
  path: string,
  refs: ReturnType<typeof sessionReferences>,
  now: number,
  graceMs: number,
  closedRetainMs: number,
): boolean {
  if (!UUID_RE.test(id)) return false;
  if (refs.activeOrOpen.has(id)) return false;
  const mtime = mtimeMsOf(path);
  // Jangan pernah menyentuh sesi yang baru aktif dalam masa tenggang (kurator/Tanya yang sedang berjalan).
  if (now - mtime < graceMs) return false;
  const closedStamp = refs.closedAt.get(id);
  if (closedStamp === undefined) return true; // sesi yatim (tugas dihapus / kurator / Tanya lama)
  return now - Math.max(closedStamp, mtime) >= closedRetainMs;
}

function collectDummyUploadCandidates(now: number, idleMs: number): CleanupCandidate[] {
  const candidates: CleanupCandidate[] = [];
  for (const task of listTasks()) {
    if (ACTIVE_STATUSES.includes(task.status)) continue;
    const isClosed = task.status === "done" || task.status === "cancelled";
    const lastTouched = Date.parse(task.finishedAt ?? task.updatedAt) || 0;
    if (!isClosed && now - lastTouched < idleMs) continue;
    const dir = join(taskDir(task.id), "uploads");
    if (!existsSync(dir)) continue;
    const { bytes, files } = pathSize(dir);
    if (files > 0) candidates.push({ path: dir, bytes, count: files });
  }
  return candidates;
}

function collectCliCacheCandidates(now: number, graceMs: number, closedRetainMs: number, logRetainMs: number): CleanupCandidate[] {
  const refs = sessionReferences();
  const candidates: CleanupCandidate[] = [];

  // 1. Claude CLI: data/accounts/claude/projects/<slug>/<uuid>[.jsonl]
  const claudeProjects = join(CONFIG.claudeDir, "projects");
  if (existsSync(claudeProjects)) {
    for (const slug of readdirSync(claudeProjects)) {
      const slugDir = join(claudeProjects, slug);
      let entries;
      try {
        entries = readdirSync(slugDir);
      } catch {
        continue;
      }
      for (const entry of entries) {
        const id = entry.endsWith(".jsonl") ? entry.slice(0, -".jsonl".length) : entry;
        const full = join(slugDir, entry);
        if (!isReclaimableSession(id, full, refs, now, graceMs, closedRetainMs)) continue;
        const { bytes } = pathSize(full);
        candidates.push({ path: full, bytes, count: 1 });
      }
    }
  }

  // 2. Gemini CLI: data/accounts/gemini/antigravity-cli/{conversations,brain,log}
  const agyCli = join(CONFIG.antigravity.dir, "antigravity-cli");
  const convDir = join(agyCli, "conversations");
  if (existsSync(convDir)) {
    for (const entry of readdirSync(convDir)) {
      const match = /^([0-9a-f-]{36})\.db(?:-wal|-shm)?$/i.exec(entry);
      if (!match) continue;
      const full = join(convDir, entry);
      if (!isReclaimableSession(match[1]!, full, refs, now, graceMs, closedRetainMs)) continue;
      const { bytes } = pathSize(full);
      candidates.push({ path: full, bytes, count: 1 });
    }
  }
  const brainDir = join(agyCli, "brain");
  if (existsSync(brainDir)) {
    for (const entry of readdirSync(brainDir)) {
      const full = join(brainDir, entry);
      if (!isReclaimableSession(entry, full, refs, now, graceMs, closedRetainMs)) continue;
      const { bytes } = pathSize(full);
      candidates.push({ path: full, bytes, count: 1 });
    }
  }
  const logDir = join(agyCli, "log");
  if (existsSync(logDir)) {
    for (const entry of readdirSync(logDir)) {
      const full = join(logDir, entry);
      if (now - mtimeMsOf(full) < logRetainMs) continue;
      const { bytes } = pathSize(full);
      candidates.push({ path: full, bytes, count: 1 });
    }
  }

  return candidates;
}

export type MaintenanceOptions = {
  now?: number;
  graceMs?: number;
  uploadIdleMs?: number;
  closedSessionMs?: number;
  logRetainMs?: number;
};

/** Hitung rincian pemakaian disk dan berapa yang aman dibersihkan sekarang. */
export function inspectStorage(options: MaintenanceOptions = {}): StorageSummary {
  const now = options.now ?? Date.now();
  const graceMs = options.graceMs ?? CLEAN_GRACE_MS;
  const uploadIdleMs = options.uploadIdleMs ?? UPLOAD_IDLE_DAYS * DAY_MS;
  const closedSessionMs = options.closedSessionMs ?? CLOSED_SESSION_DAYS * DAY_MS;
  const logRetainMs = options.logRetainMs ?? LOG_RETAIN_DAYS * DAY_MS;

  let tasksAssetsBytes = 0;
  let tasksThreadsBytes = 0;
  let tasksDownloadsBytes = 0;
  let tasksUploadsBytes = 0;

  if (existsSync(CONFIG.tasksDir)) {
    for (const entry of readdirSync(CONFIG.tasksDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = join(CONFIG.tasksDir, entry.name);
      tasksAssetsBytes += pathSize(join(dir, "assets")).bytes;
      tasksThreadsBytes += pathSize(join(dir, "thread.jsonl")).bytes;
      tasksDownloadsBytes += pathSize(join(dir, "downloads")).bytes;
      tasksUploadsBytes += pathSize(join(dir, "uploads")).bytes;
    }
  }

  const claudeCliBytes = pathSize(join(CONFIG.claudeDir, "projects")).bytes;
  const geminiCliBytes = pathSize(join(CONFIG.antigravity.dir, "antigravity-cli")).bytes;

  const dummy = collectDummyUploadCandidates(now, uploadIdleMs);
  const cli = collectCliCacheCandidates(now, graceMs, closedSessionMs, logRetainMs);

  const dummyUploadsBytes = dummy.reduce((sum, item) => sum + item.bytes, 0);
  const dummyUploadsFiles = dummy.reduce((sum, item) => sum + item.count, 0);
  const cliCacheBytes = cli.reduce((sum, item) => sum + item.bytes, 0);
  const cliCacheItems = cli.reduce((sum, item) => sum + item.count, 0);

  return {
    totalBytes:
      tasksAssetsBytes +
      tasksThreadsBytes +
      tasksDownloadsBytes +
      tasksUploadsBytes +
      claudeCliBytes +
      geminiCliBytes,
    tasksAssetsBytes,
    tasksThreadsBytes,
    tasksDownloadsBytes,
    tasksUploadsBytes,
    claudeCliBytes,
    geminiCliBytes,
    reclaimable: {
      dummyUploadsBytes,
      dummyUploadsFiles,
      cliCacheBytes,
      cliCacheItems,
      totalBytes: dummyUploadsBytes + cliCacheBytes,
    },
  };
}

/** Bersihkan kategori aman (`dummyUploads`, `cliCache`, atau `all`). */
export function cleanStorage(target: CleanupTarget = "all", options: MaintenanceOptions = {}): CleanupResult {
  const now = options.now ?? Date.now();
  const graceMs = options.graceMs ?? CLEAN_GRACE_MS;
  const uploadIdleMs = options.uploadIdleMs ?? UPLOAD_IDLE_DAYS * DAY_MS;
  const closedSessionMs = options.closedSessionMs ?? CLOSED_SESSION_DAYS * DAY_MS;
  const logRetainMs = options.logRetainMs ?? LOG_RETAIN_DAYS * DAY_MS;

  let dummyUploadsBytes = 0;
  let cliCacheBytes = 0;
  let removedItems = 0;

  if (target === "dummyUploads" || target === "all") {
    for (const item of collectDummyUploadCandidates(now, uploadIdleMs)) {
      try {
        rmSync(item.path, { recursive: true, force: true });
        dummyUploadsBytes += item.bytes;
        removedItems += item.count;
      } catch {
        // lewati berkas yang sedang dipakai
      }
    }
  }

  if (target === "cliCache" || target === "all") {
    for (const item of collectCliCacheCandidates(now, graceMs, closedSessionMs, logRetainMs)) {
      try {
        rmSync(item.path, { recursive: true, force: true });
        cliCacheBytes += item.bytes;
        removedItems += item.count;
      } catch {
        // lewati berkas yang sedang dipakai
      }
    }
  }

  return {
    freedBytes: dummyUploadsBytes + cliCacheBytes,
    removedItems,
    dummyUploadsBytes,
    cliCacheBytes,
    storage: inspectStorage(options),
  };
}

/**
 * Bersihkan file sesi CLI milik satu tugas yang baru dihapus, selama tidak ada tugas lain yang
 * masih merujuk `sessionId` tersebut. Mencegah transkrip yatim menumpuk di `data/accounts/`.
 */
export function purgeTaskCliSessions(removed: Task): number {
  const stillUsed = new Set<string>();
  for (const task of listTasks()) {
    if (task.id === removed.id) continue;
    for (const assignment of task.assignments) {
      if (assignment.sessionId) stillUsed.add(assignment.sessionId);
    }
  }

  let removedCount = 0;
  for (const assignment of removed.assignments) {
    const id = assignment.sessionId;
    if (!id || !UUID_RE.test(id) || stillUsed.has(id)) continue;
    const engine = engineOf(assignment);
    if (engine === "claude") {
      const claudeProjects = join(CONFIG.claudeDir, "projects");
      if (!existsSync(claudeProjects)) continue;
      for (const slug of readdirSync(claudeProjects)) {
        for (const suffix of [".jsonl", ""]) {
          const target = join(claudeProjects, slug, `${id}${suffix}`);
          if (!existsSync(target)) continue;
          try {
            rmSync(target, { recursive: true, force: true });
            removedCount += 1;
          } catch {
            // abaikan
          }
        }
      }
    } else if (engine === "antigravity") {
      const agyCli = join(CONFIG.antigravity.dir, "antigravity-cli");
      for (const target of [
        join(agyCli, "conversations", `${id}.db`),
        join(agyCli, "conversations", `${id}.db-wal`),
        join(agyCli, "conversations", `${id}.db-shm`),
        join(agyCli, "brain", id),
      ]) {
        if (!existsSync(target)) continue;
        try {
          rmSync(target, { recursive: true, force: true });
          removedCount += 1;
        } catch {
          // abaikan
        }
      }
    }
  }
  return removedCount;
}
