import { Router } from "express";
import { notifyProject } from "../changes.ts";
import { addFindingExternalRef, getFinding, type Finding } from "../findings.ts";
import { getProject, listProjects, workspaceForProject } from "../projects.ts";
import { listAssets, readReport } from "../tasks.ts";
import {
  createGitHubIssue,
  createPromagTask,
  fetchGitHubItem,
  fetchPromagTask,
  testGitHubConnection,
  testPromagConnection,
} from "../tracker/clients.ts";
import {
  detectGitHubRepo,
  readProjectTracker,
  saveProjectTracker,
  toProjectTrackerView,
  type PromagTrackerStored,
} from "../tracker/config.ts";
import {
  formatFindingForGitHub,
  formatFindingForPromag,
  formatImportedTaskPrompt,
  parseTrackerInput,
} from "../tracker/format.ts";

export const trackerRouter = Router();

/** Ekstrak cuplikan bagian laporan yang menyebut `finding.id` atau `localId` dari kemunculan terbaru. */
function extractReportExcerpt(finding: Finding): { excerpt?: string; evidenceFiles: string[] } {
  const evidence = new Set<string>();
  let excerpt: string | undefined;

  const recent = [...finding.occurrences].reverse();
  for (const occ of recent) {
    for (const file of listAssets(occ.taskId)) evidence.add(`${occ.taskId}/assets/${file}`);
    if (excerpt) continue;
    const report = readReport(occ.taskId);
    if (!report) continue;
    const markers = [occ.localId, finding.id, finding.title.slice(0, 40)].filter((m): m is string => Boolean(m?.trim()));
    for (const marker of markers) {
      const idx = report.toLowerCase().indexOf(marker.toLowerCase());
      if (idx < 0) continue;
      // Ambil dari awal heading/baris terkait hingga ~1800 karakter atau heading level 2/3 berikutnya.
      const lineStart = report.lastIndexOf("\n", idx);
      const start = lineStart >= 0 ? lineStart + 1 : 0;
      const tail = report.slice(start, start + 2_200);
      const nextHeading = tail.slice(80).search(/\n##+\s+/);
      excerpt = (nextHeading > 0 ? tail.slice(0, 80 + nextHeading) : tail).trim();
      break;
    }
  }

  return { excerpt, evidenceFiles: [...evidence].slice(0, 15) };
}

trackerRouter.get("/projects/:id/tracker", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const detectedRepo = await detectGitHubRepo(workspaceForProject(project.id));
  res.json({
    tracker: toProjectTrackerView(readProjectTracker(project.id)),
    detectedRepo: detectedRepo ?? null,
  });
});

trackerRouter.put("/projects/:id/tracker", (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const tracker = saveProjectTracker(project.id, req.body ?? {});
    notifyProject(project.id);
    res.json({ ok: true, tracker });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

trackerRouter.post("/projects/:id/tracker/test", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const provider = req.body?.provider;
  const stored = readProjectTracker(project.id);

  try {
    if (provider === "github") {
      const repo =
        (typeof req.body?.repo === "string" && req.body.repo.trim()) ||
        stored?.github?.repo ||
        (await detectGitHubRepo(workspaceForProject(project.id))) ||
        "";
      const token =
        req.body?.token === null
          ? undefined
          : typeof req.body?.token === "string" && req.body.token.trim()
            ? req.body.token.trim()
            : stored?.github?.token;
      const apiBaseUrl =
        (typeof req.body?.apiBaseUrl === "string" && req.body.apiBaseUrl.trim()) || stored?.github?.apiBaseUrl;
      const result = await testGitHubConnection({ repo, token, apiBaseUrl });
      res.json(result);
      return;
    }

    if (provider === "promag") {
      const mcpUrl = (typeof req.body?.mcpUrl === "string" && req.body.mcpUrl.trim()) || stored?.promag?.mcpUrl || "";
      const apiKey =
        req.body?.apiKey === null
          ? undefined
          : typeof req.body?.apiKey === "string" && req.body.apiKey.trim()
            ? req.body.apiKey.trim()
            : stored?.promag?.apiKey;
      const result = await testPromagConnection({ mcpUrl, apiKey });
      res.json(result);
      return;
    }

    res.status(400).json({ error: "provider harus `github` atau `promag`" });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

/** Ekspor yang sedang dikirim, supaya klik ganda tidak membuat dua issue. */
const exporting = new Set<string>();

/**
 * Kirim temuan ke tracker. `preview: true` hanya mengembalikan isi yang akan dikirim. Temuan yang sudah pernah dikirim ke
 * tracker yang sama ditolak (409) kecuali `again: true`. `includeReport: false` = tanpa cuplikan laporan dan daftar bukti.
 */
trackerRouter.post("/projects/:id/findings/:fid/export", async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const finding = getFinding(project.id, req.params.fid);
  if (!finding) {
    res.status(404).json({ error: `temuan ${req.params.fid} tidak ditemukan` });
    return;
  }
  const tracker = req.body?.tracker;
  if (tracker !== "github" && tracker !== "promag") {
    res.status(400).json({ error: "tracker tujuan harus `github` atau `promag`" });
    return;
  }
  const stored = readProjectTracker(project.id);
  const preview = req.body?.preview === true;
  const { excerpt, evidenceFiles } =
    req.body?.includeReport === false ? { excerpt: undefined, evidenceFiles: [] } : extractReportExcerpt(finding);

  const lock = `${project.id}/${finding.id}/${tracker}`;
  if (!preview) {
    if (exporting.has(lock)) {
      res.status(409).json({ error: `${finding.id} sedang dikirim` });
      return;
    }
    const sent = finding.externalRefs?.filter((ref) => ref.tracker === tracker).at(-1);
    if (sent && req.body?.again !== true) {
      res.status(409).json({ error: `${finding.id} sudah pernah dikirim (${sent.id})` });
      return;
    }
    exporting.add(lock);
  }

  try {
    if (tracker === "github") {
      const gh = stored?.github;
      if (!gh || !gh.enabled || !gh.repo) {
        res.status(400).json({ error: "integrasi GitHub Issues belum diaktifkan di Setelan project ini" });
        return;
      }
      const extraLabels = Array.isArray(req.body?.labels)
        ? req.body.labels.map((l: unknown) => String(l).trim()).filter(Boolean)
        : gh.defaultLabels;
      const payload = formatFindingForGitHub(finding, {
        projectName: project.name,
        reportExcerpt: excerpt,
        evidenceFiles,
        extraLabels,
      });
      if (preview) {
        res.json({ ok: true, preview: { title: payload.title, body: payload.body } });
        return;
      }
      const created = await createGitHubIssue(gh, payload);
      const updated = addFindingExternalRef(project.id, finding.id, {
        tracker: "github",
        id: created.id,
        url: created.url,
        title: created.title,
      });
      res.json({ ok: true, ref: updated.externalRefs?.at(-1), finding: updated });
      return;
    }

    const pm = stored?.promag;
    if (!pm || !pm.enabled || !pm.mcpUrl || !pm.projectId) {
      res.status(400).json({ error: "integrasi Promag belum diaktifkan di Setelan project ini" });
      return;
    }
    const payload = formatFindingForPromag(finding, {
      projectName: project.name,
      reportExcerpt: excerpt,
      evidenceFiles,
    });
    if (preview) {
      res.json({ ok: true, preview: { title: payload.title, body: payload.description } });
      return;
    }
    const status = typeof req.body?.status === "string" ? req.body.status : pm.defaultStatus;
    const created = await createPromagTask(pm, { ...payload, status });
    const updated = addFindingExternalRef(project.id, finding.id, {
      tracker: "promag",
      id: created.id,
      url: created.url,
      title: created.title,
    });
    res.json({ ok: true, ref: updated.externalRefs?.at(-1), finding: updated });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  } finally {
    if (!preview) exporting.delete(lock);
  }
});

/** Cari konfigurasi Promag untuk project yang dipilih, atau fallback ke project lain yang sudah mengaktifkan Promag. */
function findPromagConfig(projectId?: string): PromagTrackerStored | undefined {
  if (projectId) {
    const direct = readProjectTracker(projectId)?.promag;
    if (direct?.mcpUrl) return direct;
  }
  for (const project of listProjects()) {
    const cfg = readProjectTracker(project.id)?.promag;
    if (cfg?.enabled && cfg.mcpUrl) return cfg;
  }
  return undefined;
}

trackerRouter.post("/tracker/import", async (req, res) => {
  const input = typeof req.body?.input === "string" ? req.body.input.trim() : "";
  if (!input) {
    res.status(400).json({ error: "masukkan URL GitHub PR/Issue atau key tugas Promag (mis. WEB-103)" });
    return;
  }
  const parsed = parseTrackerInput(input);
  if (!parsed) {
    res.status(400).json({
      error: "format tidak dikenali — gunakan tautan GitHub PR/Issue (https://github.com/org/repo/pull/12) atau key Promag (mis. WEB-103)",
    });
    return;
  }
  const projectId = typeof req.body?.projectId === "string" ? req.body.projectId : undefined;
  const stored = projectId ? readProjectTracker(projectId) : undefined;

  try {
    if (parsed.tracker === "github") {
      const item = await fetchGitHubItem(parsed, stored?.github);
      const formatted = formatImportedTaskPrompt(item);
      res.json({ ok: true, item, ...formatted });
      return;
    }

    const pmCfg = findPromagConfig(projectId);
    if (!pmCfg) {
      res.status(400).json({
        error: "konfigurasi Promag belum diatur di project ini — aktifkan dulu di Project → Setelan → Issue Tracker",
      });
      return;
    }
    const item = await fetchPromagTask(parsed.taskRef, pmCfg);
    const formatted = formatImportedTaskPrompt(item);
    res.json({ ok: true, item, ...formatted });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});
