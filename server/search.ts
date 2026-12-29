/**
 * Pencarian full-text lokal lintas isi: register temuan (`F-nnn`), `report.md`, catatan pribadi
 * (`notes.md`), konteks & memori project, serta memori global.
 *
 * Memakai cache memori berbasis `mtimeMs` supaya mengetik di Command Palette tetap responsif (<5 ms).
 * Tidak pernah membaca folder sensitif (`data/accounts/`, `data/browser-sessions/`, `draft.json`).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readRegister, type FindingSeverity, type FindingStatus } from "./findings.ts";
import { readMemory } from "./memory.ts";
import { listProjects, projectDir } from "./projects.ts";
import { listTasks, reportPath, taskDir } from "./tasks.ts";

export type SearchHitKind = "finding" | "report" | "note" | "memory" | "context";

export type SearchHit = {
  id: string;
  kind: SearchHitKind;
  title: string;
  snippet: string;
  url: string;
  projectId?: string;
  projectName?: string;
  taskId?: string;
  severity?: FindingSeverity;
  status?: FindingStatus;
  updatedAt?: string;
  score: number;
};

export type SearchDoc = {
  id: string;
  kind: SearchHitKind;
  matchId?: string;
  title: string;
  body: string;
  url: string;
  projectId?: string;
  projectName?: string;
  taskId?: string;
  severity?: FindingSeverity;
  status?: FindingStatus;
  updatedAt?: string;
};

const MAX_CACHE_ENTRIES = 600;
const MAX_READ_BYTES = 512 * 1024;
const fileCache = new Map<string, { mtimeMs: number; size: number; text: string }>();

function readCachedText(filePath: string): string {
  if (!existsSync(filePath)) return "";
  let st;
  try {
    st = statSync(filePath);
  } catch {
    return "";
  }
  if (!st.isFile() || st.size === 0) return "";
  const hit = fileCache.get(filePath);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.text;
  try {
    const raw = readFileSync(filePath);
    const text = (raw.byteLength > MAX_READ_BYTES ? raw.subarray(0, MAX_READ_BYTES) : raw).toString("utf8");
    fileCache.delete(filePath);
    fileCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, text });
    if (fileCache.size > MAX_CACHE_ENTRIES) {
      const oldest = fileCache.keys().next().value;
      if (oldest !== undefined) fileCache.delete(oldest);
    }
    return text;
  } catch {
    return "";
  }
}

/** Pecah kata kunci menjadi token pencarian unik huruf kecil (maks 8 kata). */
export function tokenizeQuery(raw: string): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of raw.trim().toLowerCase().split(/\s+/)) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    terms.push(part);
    if (terms.length >= 8) break;
  }
  return terms;
}

/** Rapikan sintaks Markdown yang ramai agar cuplikan mudah dibaca dalam satu baris. */
function cleanForSnippet(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?/g, " "))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Ambil potongan teks di sekitar kecocokan pertama (utamakan frasa utuh bila ada). */
export function extractSnippet(text: string, terms: string[], rawQuery = "", maxLen = 140): string {
  const flat = cleanForSnippet(text);
  if (!flat) return "";
  if (flat.length <= maxLen) return flat;

  const lower = flat.toLowerCase();
  const phrase = rawQuery.trim().toLowerCase();
  let pos = phrase.length >= 2 ? lower.indexOf(phrase) : -1;
  if (pos < 0) {
    for (const term of terms) {
      const found = lower.indexOf(term);
      if (found >= 0 && (pos < 0 || found < pos)) pos = found;
    }
  }
  if (pos < 0) return `${flat.slice(0, maxLen - 1).trimEnd()}…`;

  const lead = Math.floor(maxLen * 0.32);
  let start = Math.max(0, pos - lead);
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space > 0 && space < pos) start = space + 1;
  }
  let end = Math.min(flat.length, start + maxLen);
  if (end < flat.length) {
    const space = flat.lastIndexOf(" ", end);
    if (space > start + Math.floor(maxLen * 0.5)) end = space;
  }
  const prefix = start > 0 ? "…" : "";
  const suffix = end < flat.length ? "…" : "";
  return `${prefix}${flat.slice(start, end).trim()}${suffix}`;
}

/** Skor relevansi dokumen: 0 jika ada kata kunci yang tidak ditemukan (logika AND). */
export function scoreDocument(doc: Pick<SearchDoc, "matchId" | "title" | "body" | "kind">, rawQuery: string, terms: string[]): number {
  if (terms.length === 0) return 0;
  const phrase = rawQuery.trim().toLowerCase();
  const idLower = (doc.matchId ?? "").toLowerCase();
  const titleLower = doc.title.toLowerCase();
  const bodyLower = doc.body.toLowerCase();
  const combined = `${idLower}\n${titleLower}\n${bodyLower}`;

  for (const term of terms) {
    if (!combined.includes(term)) return 0;
  }

  let score = 10;
  if (idLower && idLower === phrase) score += 120;
  else if (idLower && terms.some((t) => idLower.includes(t))) score += 45;

  if (phrase.length >= 2 && titleLower.includes(phrase)) score += 60;
  if (phrase.length >= 2 && bodyLower.includes(phrase)) score += 25;

  for (const term of terms) {
    if (titleLower.includes(term)) score += 15;
    if (bodyLower.includes(term)) score += 5;
  }

  // Temuan register & laporan tugas sedikit diprioritaskan dibanding catatan umum pada skor imbang.
  if (doc.kind === "finding") score += 8;
  else if (doc.kind === "report") score += 4;
  return score;
}

/** Fungsi pencarian murni atas daftar dokumen terindeks (dipakai produksi & unit test). */
export function searchIndexableDocs(docs: SearchDoc[], rawQuery: string, limit = 15): SearchHit[] {
  const terms = tokenizeQuery(rawQuery);
  if (terms.length === 0) return [];

  const hits: SearchHit[] = [];
  for (const doc of docs) {
    const score = scoreDocument(doc, rawQuery, terms);
    if (score <= 0) continue;
    const snippetSource = doc.body.trim() ? doc.body : doc.title;
    hits.push({
      id: doc.id,
      kind: doc.kind,
      title: doc.title,
      snippet: extractSnippet(snippetSource, terms, rawQuery),
      url: doc.url,
      projectId: doc.projectId,
      projectName: doc.projectName,
      taskId: doc.taskId,
      severity: doc.severity,
      status: doc.status,
      updatedAt: doc.updatedAt,
      score,
    });
  }

  hits.sort(
    (a, b) =>
      b.score - a.score ||
      (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") ||
      a.title.localeCompare(b.title),
  );
  return hits.slice(0, Math.max(1, Math.min(limit, 50)));
}

/**
 * Alamat hasil cari untuk satu temuan: tab Report project dengan `?finding=`, supaya papan temuan langsung
 * terbuka di temuan itu (dibaca `web/lib/project-report.ts`).
 */
export function findingSearchUrl(projectId: string, findingId: string): string {
  return `/projects/${encodeURIComponent(projectId)}?tab=recap&finding=${encodeURIComponent(findingId)}`;
}

/** Kumpulkan dan cari konten di seluruh register temuan, laporan tugas, catatan, konteks & memori. */
export function searchWorkspaceContent(
  rawQuery: string,
  options: { projectId?: string; limit?: number } = {},
): SearchHit[] {
  const trimmed = rawQuery.trim();
  if (trimmed.length < 2) return [];

  const allProjects = listProjects();
  const projects = options.projectId
    ? allProjects.filter((project) => project.id === options.projectId)
    : allProjects;
  const projectMap = new Map(allProjects.map((project) => [project.id, project.name]));

  const docs: SearchDoc[] = [];

  // 1. Register temuan, konteks, dan memori per project
  for (const project of projects) {
    const encProject = encodeURIComponent(project.id);
    try {
      const register = readRegister(project.id);
      for (const finding of register.findings) {
        if (finding.mergedInto) continue;
        const bodyParts = [
          finding.area ? `Area: ${finding.area}` : "",
          finding.summary ?? "",
          finding.resolution?.note ?? "",
          finding.fix?.note ?? "",
          finding.retest?.note ?? "",
        ].filter(Boolean);
        docs.push({
          id: `finding:${project.id}:${finding.id}`,
          kind: "finding",
          matchId: finding.id,
          title: `${finding.id} · ${finding.title}`,
          body: bodyParts.join("\n"),
          url: findingSearchUrl(project.id, finding.id),
          projectId: project.id,
          projectName: project.name,
          severity: finding.severity,
          status: finding.status,
          updatedAt: finding.updatedAt,
        });
      }
    } catch {
      // Lewati register rusak agar pencarian tetap jalan
    }

    const dir = projectDir(project.id);
    const contextText = readCachedText(join(dir, "context.md"));
    if (contextText.trim()) {
      docs.push({
        id: `context:${project.id}`,
        kind: "context",
        title: `Konteks · ${project.name}`,
        body: contextText,
        url: `/projects/${encProject}?tab=context`,
        projectId: project.id,
        projectName: project.name,
      });
    }

    const memoryText = readCachedText(join(dir, "memory.md"));
    if (memoryText.trim()) {
      docs.push({
        id: `memory:${project.id}`,
        kind: "memory",
        title: `Memori · ${project.name}`,
        body: memoryText,
        url: `/projects/${encProject}?tab=memory`,
        projectId: project.id,
        projectName: project.name,
      });
    }
  }

  // 2. Memori global (saat tidak disaring ke satu project saja)
  if (!options.projectId) {
    const globalMem = readMemory();
    if (globalMem.trim()) {
      docs.push({
        id: "memory:global",
        kind: "memory",
        title: "Memori global",
        body: globalMem,
        url: "/memory",
      });
    }
  }

  // 3. Laporan (`report.md`) dan catatan pribadi (`notes.md`) tiap tugas
  const tasks = listTasks(options.projectId ? { project: options.projectId } : undefined);
  for (const task of tasks) {
    const encTask = encodeURIComponent(task.id);
    const projectName = projectMap.get(task.projectId);
    if (task.hasReport) {
      const reportText = readCachedText(reportPath(task.id));
      if (reportText.trim()) {
        docs.push({
          id: `report:${task.id}`,
          kind: "report",
          matchId: task.id,
          title: `${task.id} · ${task.title}`,
          body: reportText,
          url: `/tasks/${encTask}/report`,
          projectId: task.projectId,
          projectName,
          taskId: task.id,
          updatedAt: task.updatedAt,
        });
      }
    }

    const notesText = readCachedText(join(taskDir(task.id), "notes.md"));
    if (notesText.trim()) {
      docs.push({
        id: `note:${task.id}`,
        kind: "note",
        matchId: task.id,
        title: `${task.id} · ${task.title}`,
        body: notesText,
        url: `/tasks/${encTask}/notes`,
        projectId: task.projectId,
        projectName,
        taskId: task.id,
        updatedAt: task.updatedAt,
      });
    }
  }

  return searchIndexableDocs(docs, trimmed, options.limit ?? 15);
}
