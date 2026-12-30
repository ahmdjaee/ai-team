import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Router, type Response } from "express";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  readContext,
  readProjectMemory,
  updateProject,
  validateWorkspaceDir,
  workspaceForProject,
  writeContext,
  writeProjectMemory,
  type Project,
} from "../projects.ts";
import { deletedRefs, type DeletedRef } from "../deleted-tasks.ts";
import { buildProjectRecap, type ProjectRecap } from "../recap.ts";
import { renderFindingsMarkdown, renderReportMarkdown } from "../report-markdown.ts";
import { htmlToPdf, pdfErrorMessage } from "../pdf.ts";
import { mimeForImage, renderMarkdownDocumentHtml, renderProjectReportHtml } from "../report-html.ts";
import { CURATOR_NEEDS_ACCOUNT, curator, curatorEngine } from "../agent/curator.ts";
import {
  FINDING_STATUSES,
  canRevert,
  counts,
  mergeFinding,
  readCoverage,
  readLog,
  readRegister,
  readState,
  referencedTaskIds,
  revertLog,
  setFindingStatus,
  unlinkedFindings,
  type CoverageCell,
  type FindingStatus,
  type Register,
} from "../findings.ts";
import { assetsDir, isImageName, listAssets, listTasks, tasksInProject } from "../tasks.ts";
import { deleteProjectSession, listProjectSessions, safeSessionName } from "../browser/sessions.ts";
import { saveSessionCapture, startSessionCapture, stopSessionCapture } from "../browser/session-capture.ts";
import { notifyProject } from "../changes.ts";
import {
  DEFAULT_DB_MAX_ROWS,
  DEFAULT_DB_TIMEOUT_MS,
  deleteProjectDb,
  inferDbEngine,
  normalizeDsn,
  readProjectDb,
  saveProjectDb,
  toProjectDbView,
  type DbEngine,
} from "../db/config.ts";
import { testDbConnection } from "../db/mcp.ts";
import { readProjectPromptOverrides, writeProjectPromptOverride } from "../prompt-overrides.ts";
import { isRoleId } from "../roles.ts";

export const projectsRouter = Router();

/** Tugas dihapus yang masih dirujuk report project: register, cakupan, atau baris rekapnya. */
function deletedTasksFor(register: Register, coverage: CoverageCell[], recap: ProjectRecap): Record<string, DeletedRef> {
  return deletedRefs([...referencedTaskIds(register, coverage), ...recap.deleted.map((entry) => entry.taskId)]);
}

/** Cukup angka dari indeks memori — listTasks() ikut membaca folder aset tiap tugas aktif. */
function withStats(project: Project) {
  const tasks = tasksInProject(project.id);
  return {
    ...project,
    workspaceDir: workspaceForProject(project.id),
    /** Kosong = project memakai workspace bawaan aplikasi, bukan folder sendiri. */
    ownWorkspaceDir: project.workspaceDir,
    taskCount: tasks.length,
    waitingCount: tasks.filter((task) => task.status === "waiting").length,
    reviewCount: tasks.filter((task) => task.status === "needs_review").length,
    costUsd: Number(tasks.reduce((total, task) => total + task.costUsd, 0).toFixed(6)),
  };
}

projectsRouter.get("/projects", (_req, res) => {
  res.json({ projects: listProjects().map(withStats) });
});

projectsRouter.post("/projects", (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name) {
    res.status(400).json({ error: "nama project wajib diisi" });
    return;
  }
  const workspace = validateWorkspaceDir(req.body?.workspaceDir);
  if (workspace.error) {
    res.status(400).json({ error: workspace.error });
    return;
  }
  const project = createProject({
    name,
    targetUrl: typeof req.body?.targetUrl === "string" ? req.body.targetUrl : undefined,
    workspaceDir: workspace.dir,
  });
  res.json({ project: withStats(project) });
});

projectsRouter.get("/projects/:id", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  res.json({
    project: withStats(project),
    context: readContext(project.id),
    memory: readProjectMemory(project.id),
    tasks: listTasks({ project: project.id }),
  });
});

/**
 * Rekap project: laporan tiap tugas dipanen ulang dari disk setiap kali dipanggil.
 * Sengaja tanpa cache — tombol Sync di UI memang berarti "baca ulang berkasnya".
 */
projectsRouter.get("/projects/:id/recap", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  res.json(buildProjectRecap(project.id, { fresh: true }));
});

/**
 * Report utama project: kesimpulan, register temuan, cakupan, status kurator, dan
 * log kurasi. Rekap per tugas ikut sebagai lampiran.
 */
projectsRouter.get("/projects/:id/report", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const register = readRegister(project.id);
    const recap = buildProjectRecap(project.id);
    const coverage = readCoverage(project.id);
    res.json({
      projectId: project.id,
      generatedAt: new Date().toISOString(),
      state: readState(project.id),
      findings: register.findings,
      unlinked: unlinkedFindings(project.id, register, recap.entries),
      counts: counts(project.id, register),
      coverage,
      deletedTasks: deletedTasksFor(register, coverage, recap),
      curator: curator.status(project.id),
      log: readLog(project.id, 40).map((entry) => ({
        at: entry.at,
        by: entry.by,
        action: entry.action,
        target: entry.target,
        detail: entry.detail,
        revertible: canRevert(entry),
      })),
      recap,
    });
  } catch (error) {
    // Register rusak tidak boleh diam-diam ditimpa; tampilkan sebabnya ke pemilik produk.
    res.status(500).json({ error: (error as Error).message });
  }
});

/** Nama berkas unduhan: `<awalan>-<project>-<tanggal>.<ext>`. sv-SE memberi YYYY-MM-DD menurut zona waktu server. */
function exportName(project: Project, prefix: string, ext: string): string {
  const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const safeId = project.id.replace(/[^A-Za-z0-9_-]+/g, "-");
  return `${prefix}-${slug || safeId}-${new Date().toLocaleDateString("sv-SE")}.${ext}`;
}

/** Unduhan satu project: `send` mengisi respons, dan kegagalannya jadi pesan yang bisa dibaca. */
function projectDownload(path: string, send: (project: Project, res: Response) => void | Promise<void>, describe = (error: unknown) => (error as Error).message): void {
  projectsRouter.get(path, async (req, res) => {
    const project = getProject(req.params.id as string);
    if (!project) {
      res.status(404).json({ error: "project tidak ditemukan" });
      return;
    }
    try {
      await send(project, res);
    } catch (error) {
      res.status(500).json({ error: describe(error) });
    }
  });
}

/** Report lengkap: sama dengan isi tab Report, tanpa log kurasi. */
projectDownload("/projects/:id/report.md", (project, res) => {
  const register = readRegister(project.id);
  const coverage = readCoverage(project.id);
  const recap = buildProjectRecap(project.id);
  const markdown = renderReportMarkdown({
    project,
    generatedAt: new Date().toISOString(),
    state: readState(project.id),
    findings: register.findings,
    counts: counts(project.id, register),
    coverage,
    recap,
    deleted: deletedTasksFor(register, coverage, recap),
  });
  res.attachment(exportName(project, "report", "md"));
  res.type("text/markdown").send(markdown);
});

/** Temuan saja: Ringkasan dan register, tanpa kesimpulan, cakupan, lampiran, dan daftar pelapor. */
function projectFindingsMarkdown(project: Project): string {
  const register = readRegister(project.id);
  return renderFindingsMarkdown({
    project,
    generatedAt: new Date().toISOString(),
    findings: register.findings,
    counts: counts(project.id, register),
  });
}

projectDownload("/projects/:id/findings.md", (project, res) => {
  const markdown = projectFindingsMarkdown(project);
  res.attachment(exportName(project, "temuan", "md"));
  res.type("text/markdown").send(markdown);
});

projectDownload(
  "/projects/:id/findings.pdf",
  async (project, res) => {
    const label = `Temuan ${project.name}`;
    const pdf = await htmlToPdf(renderMarkdownDocumentHtml(label, projectFindingsMarkdown(project), "Diekspor dari AI Team"), label);
    res.attachment(exportName(project, "temuan", "pdf"));
    res.type("application/pdf").send(pdf);
  },
  pdfErrorMessage,
);

/** Report lengkap sebagai satu berkas HTML dengan screenshot tertanam; juga bahan PDF-nya. */
function projectReportHtml(project: Project): string {
  const register = readRegister(project.id);
  const coverage = readCoverage(project.id);
  const recap = buildProjectRecap(project.id);
  const taskAssets: Record<string, string[]> = {};
  for (const entry of recap.entries) {
    const files = listAssets(entry.taskId);
    if (files.length > 0) taskAssets[entry.taskId] = files;
  }
  return renderProjectReportHtml({
    project,
    generatedAt: new Date().toISOString(),
    state: readState(project.id),
    findings: register.findings,
    counts: counts(project.id, register),
    coverage,
    recap,
    deleted: deletedTasksFor(register, coverage, recap),
    taskAssets,
    readAsset: (taskId, fileName) => {
      const clean = basename(fileName);
      if (!isImageName(clean)) return undefined;
      const full = join(assetsDir(taskId), clean);
      if (!existsSync(full)) return undefined;
      try {
        return { mime: mimeForImage(clean), buffer: readFileSync(full) };
      } catch {
        return undefined;
      }
    },
  });
}

projectDownload("/projects/:id/report.html", (project, res) => {
  const html = projectReportHtml(project);
  res.attachment(exportName(project, "report", "html"));
  res.type("text/html; charset=utf-8").send(html);
});

projectDownload(
  "/projects/:id/report.pdf",
  async (project, res) => {
    const pdf = await htmlToPdf(projectReportHtml(project), `Report ${project.name}`);
    res.attachment(exportName(project, "report", "pdf"));
    res.type("application/pdf").send(pdf);
  },
  pdfErrorMessage,
);

/** Sync = jalankan kurator sekarang (tanpa jeda), walaupun tidak ada sumber baru. */
projectsRouter.post("/projects/:id/curate", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  if (!curatorEngine()) {
    res.status(409).json({ error: CURATOR_NEEDS_ACCOUNT });
    return;
  }
  void curator.run(project.id, true);
  res.json({ ok: true, curator: { ...curator.status(project.id), running: true } });
});

/** Koreksi pemilik produk atas register: ubah status (wajib alasan untuk penutupan) atau gabungkan duplikat. */
projectsRouter.patch("/projects/:id/findings/:fid", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    if (typeof req.body?.mergeInto === "string" && req.body.mergeInto.trim()) {
      const target = mergeFinding(project.id, req.params.fid, req.body.mergeInto, "owner");
      res.json({ ok: true, finding: target });
      return;
    }
    const status = req.body?.status as FindingStatus;
    if (!FINDING_STATUSES.includes(status)) {
      res.status(400).json({ error: "status tidak dikenal" });
      return;
    }
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    const finding = setFindingStatus(project.id, req.params.fid, status, note ? { by: "owner", note } : undefined, "owner", {
      verified: req.body?.verified === true,
    });
    const entry = readLog(project.id, 5).find((e) => e.target === finding.id && e.action === "status" && e.by === "owner" && canRevert(e));
    res.json({ ok: true, finding, logAt: entry?.at });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

projectsRouter.post("/projects/:id/curation-log/revert", (req, res) => {
  const project = getProject(req.params.id);
  if (!project || typeof req.body?.at !== "string") {
    res.status(project ? 400 : 404).json({ error: project ? "at wajib diisi" : "project tidak ditemukan" });
    return;
  }
  try {
    if (typeof req.body.updatedAt === "string") {
      const current = readRegister(project.id).findings.find(f => f.id === req.body.target);
      if (current?.updatedAt !== req.body.updatedAt) {
        res.status(409).json({ error: "Temuan sudah berubah lagi. Pembatalan tidak diterapkan." });
        return;
      }
    }
    const detail = revertLog(
      project.id,
      req.body.at,
      "owner",
      (text) => writeProjectMemory(project.id, text),
      () => readProjectMemory(project.id),
      {
        action: typeof req.body.action === "string" ? req.body.action : undefined,
        target: typeof req.body.target === "string" ? req.body.target : undefined,
      },
    );
    res.json({ ok: true, detail });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

projectsRouter.patch("/projects/:id", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const patch: Partial<Project> = {};
  if (typeof req.body?.name === "string" && req.body.name.trim()) patch.name = req.body.name.trim().slice(0, 80);
  if (typeof req.body?.targetUrl === "string") patch.targetUrl = req.body.targetUrl.trim() || undefined;
  if (typeof req.body?.archived === "boolean") patch.archived = req.body.archived || undefined;
  if (typeof req.body?.useWorktree === "boolean") patch.useWorktree = req.body.useWorktree || undefined;
  if (req.body?.workspaceDir !== undefined) {
    const workspace = validateWorkspaceDir(req.body.workspaceDir);
    if (workspace.error) {
      res.status(400).json({ error: workspace.error });
      return;
    }
    patch.workspaceDir = workspace.dir;
  }
  const next = updateProject(project.id, patch);
  res.json({ project: next ? withStats(next) : undefined });
});

projectsRouter.put("/projects/:id/context", (req, res) => {
  const project = getProject(req.params.id);
  if (!project || typeof req.body?.text !== "string") {
    res.status(project ? 400 : 404).json({ error: project ? "text wajib diisi" : "project tidak ditemukan" });
    return;
  }
  res.json({ text: writeContext(project.id, req.body.text) });
});

projectsRouter.put("/projects/:id/memory", (req, res) => {
  const project = getProject(req.params.id);
  if (!project || typeof req.body?.text !== "string") {
    res.status(project ? 400 : 404).json({ error: project ? "text wajib diisi" : "project tidak ditemukan" });
    return;
  }
  res.json({ text: writeProjectMemory(project.id, req.body.text) });
});

/** Hanya project kosong yang boleh dihapus — tugas tidak boleh jadi yatim. */
projectsRouter.delete("/projects/:id", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const tasks = listTasks({ project: project.id });
  if (tasks.length > 0) {
    res.status(400).json({ error: `project masih punya ${tasks.length} tugas — pindahkan atau arsipkan dulu` });
    return;
  }
  if (listProjects().length <= 1) {
    res.status(400).json({ error: "harus ada minimal satu project" });
    return;
  }
  deleteProject(project.id);
  res.json({ ok: true });
});

// ---------- profil sesi browser project ----------

projectsRouter.get("/projects/:id/sessions", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  res.json({ sessions: listProjectSessions(project.id) });
});

projectsRouter.delete("/projects/:id/sessions/:name", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const safe = safeSessionName(req.params.name);
    const removed = deleteProjectSession(project.id, safe);
    if (!removed) {
      res.status(404).json({ error: "profil sesi tidak ditemukan" });
      return;
    }
    notifyProject(project.id);
    res.json({ ok: true, name: safe });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

projectsRouter.post("/projects/:id/sessions/capture/start", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const url = typeof req.body?.url === "string" ? req.body.url : undefined;
    const profile = typeof req.body?.profile === "string" ? req.body.profile : undefined;
    const started = await startSessionCapture(project.id, { url, profile });
    res.json(started);
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

projectsRouter.post("/projects/:id/sessions/capture/:captureId/save", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name) {
    res.status(400).json({ error: "nama profil sesi wajib diisi" });
    return;
  }
  const closeAfter = req.body?.close !== false;
  try {
    const session = await saveSessionCapture(project.id, req.params.captureId, name, closeAfter);
    res.json({ ok: true, session });
  } catch (error) {
    const message = (error as Error).message;
    res.status(/berakhir/i.test(message) ? 409 : 400).json({ error: message });
  }
});

projectsRouter.delete("/projects/:id/sessions/capture/:captureId", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  await stopSessionCapture(project.id, req.params.captureId);
  res.json({ ok: true });
});

// ---------- Database Read-Only MCP per project ----------

projectsRouter.get("/projects/:id/db", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  res.json({ db: toProjectDbView(readProjectDb(project.id)) });
});

projectsRouter.put("/projects/:id/db", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const rawDsn = typeof req.body?.dsn === "string" ? req.body.dsn.trim() : undefined;
    const rawEngine = typeof req.body?.engine === "string" ? req.body.engine.trim() : "";
    const existing = readProjectDb(project.id);
    const engine = (
      rawEngine === "postgres" || rawEngine === "mysql" || rawEngine === "sqlite"
        ? rawEngine
        : (rawDsn ? inferDbEngine(rawDsn) : undefined) ?? existing?.engine
    ) as DbEngine | undefined;
    if (!engine) {
      res.status(400).json({ error: "pilih jenis database (postgres, mysql, atau sqlite)" });
      return;
    }
    const allowedRoles = Array.isArray(req.body?.allowedRoles)
      ? req.body.allowedRoles.filter((r: unknown): r is string => typeof r === "string" && isRoleId(r))
      : undefined;
    const db = saveProjectDb(project.id, {
      enabled: typeof req.body?.enabled === "boolean" ? req.body.enabled : undefined,
      engine,
      dsn: rawDsn || undefined,
      allowedRoles,
      maxRows: typeof req.body?.maxRows === "number" ? req.body.maxRows : undefined,
      timeoutMs: typeof req.body?.timeoutMs === "number" ? req.body.timeoutMs : undefined,
    });
    notifyProject(project.id);
    res.json({ ok: true, db });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

projectsRouter.post("/projects/:id/db/test", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const existing = readProjectDb(project.id);
    const rawDsn = typeof req.body?.dsn === "string" && req.body.dsn.trim() ? req.body.dsn.trim() : existing?.dsn;
    if (!rawDsn) {
      res.status(400).json({ error: "masukkan connection string (DSN) dulu untuk dites" });
      return;
    }
    const rawEngine = typeof req.body?.engine === "string" ? req.body.engine.trim() : "";
    const engine = (
      rawEngine === "postgres" || rawEngine === "mysql" || rawEngine === "sqlite"
        ? rawEngine
        : inferDbEngine(rawDsn) ?? existing?.engine
    ) as DbEngine | undefined;
    if (!engine) {
      res.status(400).json({ error: "tidak bisa mengenali jenis database dari DSN — pilih engine secara eksplisit" });
      return;
    }
    const dsn = normalizeDsn(engine, rawDsn);
    const maxRows =
      typeof req.body?.maxRows === "number" ? Math.max(10, Math.min(500, req.body.maxRows)) : (existing?.maxRows ?? DEFAULT_DB_MAX_ROWS);
    const timeoutMs =
      typeof req.body?.timeoutMs === "number"
        ? Math.max(1_000, Math.min(30_000, req.body.timeoutMs))
        : (existing?.timeoutMs ?? DEFAULT_DB_TIMEOUT_MS);
    const result = await testDbConnection({ engine, dsn, maxRows, timeoutMs });
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

projectsRouter.delete("/projects/:id/db", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const deleted = deleteProjectDb(project.id);
  notifyProject(project.id);
  res.json({ ok: true, deleted });
});

// ---------- Override prompt per bot khusus project ----------

projectsRouter.get("/projects/:id/prompt-overrides", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  res.json({ overrides: readProjectPromptOverrides(project.id) });
});

projectsRouter.put("/projects/:id/prompt-overrides", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const role = typeof req.body?.role === "string" ? req.body.role.trim() : "";
  if (!role || !isRoleId(role)) {
    res.status(400).json({ error: "role bot tidak dikenal" });
    return;
  }
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  const overrides = writeProjectPromptOverride(project.id, role, text);
  notifyProject(project.id);
  res.json({ ok: true, overrides });
});
