/**
 * Uji deterministik + integrasi HTTP terisolasi (tanpa menyentuh data asli) untuk fitur Point 2:
 * 1. Git Worktree per tugas (isolasi, status, merge, conflict abort, hapus) & Auto-Checkpoint Rollback
 * 2. Playbook (/slash template) & Pipeline tahapan handoff semi-otomatis
 * 3. Guardrail biaya/turn, Analitik pemakaian, & saran fallback kuota langganan
 *
 * Jalankan: bun run check:point2
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-point2-"));
const repo = join(sandbox, "repo");
mkdirSync(repo, { recursive: true });
process.env.DATA_DIR = join(sandbox, "data");
process.env.WORKSPACE_DIR = repo;

const { ensureDirs } = await import("../server/config.ts");
ensureDirs();

const { createProject } = await import("../server/projects.ts");
const { createTask, getTask, recordCheckpoint, updateTask } = await import("../server/tasks.ts");
const { workspaceForTask } = await import("../server/context.ts");
const {
  captureCheckpoint,
  createTaskWorktree,
  inspectWorktree,
  mergeTaskWorktree,
  removeTaskWorktree,
  restoreCheckpoint,
} = await import("../server/worktree.ts");
const {
  BUILTIN_PLAYBOOKS,
  deletePlaybook,
  normalizeSlug,
  resolvePlaybooks,
  sanitizePipelineSteps,
  savePlaybook,
} = await import("../server/playbooks.ts");
const {
  buildUsageAnalytics,
  computeQuotaAlerts,
  effectiveCostCap,
  evaluateCostGuardrail,
} = await import("../server/analytics.ts");
const { getSettings, updateSettings } = await import("../server/settings.ts");
const { projectsRouter } = await import("../server/routes/projects.ts");
const { tasksRouter } = await import("../server/routes/tasks.ts");
const { playbooksRouter } = await import("../server/routes/playbooks.ts");
const { analyticsRouter } = await import("../server/routes/analytics.ts");
const { workspaceRouter } = await import("../server/routes/workspace.ts");
const {
  applySlashPlaybook,
  filterPlaybooks,
  formatPipelineChain,
  slashBefore,
} = await import("../web/lib/playbooks.ts");

let failed = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

const gitExec = (dir: string, args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();

const app = express();
app.use(express.json());
app.use("/api", projectsRouter, tasksRouter, playbooksRouter, analyticsRouter, workspaceRouter);

const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // Siapkan repositori git awal
  gitExec(repo, ["init", "-b", "main"]);
  writeFileSync(join(repo, ".gitignore"), ".env\nnode_modules/\n");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src/index.ts"), "export const version = 1;\n");
  writeFileSync(join(repo, ".env"), "SECRET=keep-me\n");
  gitExec(repo, ["add", ".gitignore", "src/index.ts"]);
  gitExec(repo, ["commit", "-m", "init"]);

  const proj = createProject({ name: "App Inti", workspaceDir: repo, useWorktree: true });

  // ============================================================
  // 1. Git Worktree per Tugas & Auto-Checkpoint Rollback
  // ============================================================
  {
    const taskA = createTask({ title: "Fitur A", description: "Kerjakan A", role: "engineer", projectId: proj.id, pendingStart: true });
    const taskB = createTask({ title: "Fitur B", description: "Kerjakan B", role: "engineer", projectId: proj.id, pendingStart: true });

    const wtA = await createTaskWorktree(taskA.id, repo);
    updateTask(taskA.id, { worktree: wtA, status: "needs_review" });

    check("worktree membuat folder & branch ai-team/<id>", existsSync(wtA.path) && wtA.branch.startsWith("ai-team/"));
    check("workspaceForTask mengisolasi tugas worktree dari tugas biasa", workspaceForTask(taskA.id) === wtA.path && workspaceForTask(taskB.id) === repo);

    // Edit file di worktree A — working tree utama harus tetap bersih!
    writeFileSync(join(wtA.path, "src/feature-a.ts"), "export const a = 42;\n");
    const mainClean = gitExec(repo, ["status", "--porcelain"]);
    const wtInfo = await inspectWorktree(wtA);
    check("perubahan di worktree tidak mengotori repo utama", mainClean === "" && wtInfo.dirty && wtInfo.changedFiles === 1);

    // Endpoint /workspace/diff/summary?task=<id> membaca diff worktree, bukan repo utama!
    const wtDiffRes = await fetch(`${baseUrl}/api/workspace/diff/summary?task=${taskA.id}`);
    const wtDiff = (await wtDiffRes.json()) as { files: Array<{ path: string }>; branch: string };
    check(
      "diff summary ?task= membaca branch & perubahan di worktree tugas",
      wtDiff.branch === wtA.branch && wtDiff.files.some((f) => f.path === "src/feature-a.ts"),
      JSON.stringify(wtDiff),
    );

    // Uji merge ditolak aman bila repo utama kotor
    writeFileSync(join(repo, "src/index.ts"), "export const version = 999;\n");
    let blockedDirty = false;
    try {
      await mergeTaskWorktree(wtA, { commitMessage: "feat: add a" });
    } catch (error) {
      blockedDirty = /belum di-commit/i.test((error as Error).message);
    }
    check("merge worktree menolak dengan aman bila working tree utama kotor", blockedDirty);
    gitExec(repo, ["checkout", "--", "src/index.ts"]);

    // Merge berhasil lewat HTTP endpoint + hapus worktree setelah merge
    const mergeRes = await fetch(`${baseUrl}/api/tasks/${taskA.id}/worktree/merge`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commitMessage: "feat: add feature A", removeAfter: true }),
    });
    const mergeJson = (await mergeRes.json()) as { ok: boolean; result: { targetBranch: string; removed: boolean } };
    check(
      "POST /tasks/:id/worktree/merge menggabungkan ke main & membersihkan worktree",
      mergeRes.status === 200 && mergeJson.ok && mergeJson.result.removed && existsSync(join(repo, "src/feature-a.ts")) && !existsSync(wtA.path),
      JSON.stringify(mergeJson),
    );

    // Uji konflik merge: dibatalkan otomatis (git merge --abort) tanpa meninggalkan konflik menggantung
    const taskC = createTask({ title: "Konflik", description: "Edit baris sama", role: "engineer", projectId: proj.id, pendingStart: true });
    const wtC = await createTaskWorktree(taskC.id, repo);
    updateTask(taskC.id, { worktree: wtC, status: "needs_review" });
    writeFileSync(join(wtC.path, "src/index.ts"), "export const version = 'from-worktree';\n");
    writeFileSync(join(repo, "src/index.ts"), "export const version = 'from-main';\n");
    gitExec(repo, ["add", "src/index.ts"]);
    gitExec(repo, ["commit", "-m", "main edit"]);

    let conflictAborted = false;
    try {
      await mergeTaskWorktree(wtC, { commitMessage: "wt edit" });
    } catch (error) {
      conflictAborted = /konflik/i.test((error as Error).message);
    }
    const postConflictStatus = gitExec(repo, ["status", "--porcelain"]);
    check("konflik merge dibatalkan otomatis sehingga repo utama tetap bersih", conflictAborted && postConflictStatus === "");
    await removeTaskWorktree(wtC, { deleteBranch: true, force: true });

    // Uji Auto-Checkpoint capture & restore
    const cpTask = createTask({ title: "Checkpoint test", description: "Uji rollback", role: "engineer", projectId: proj.id, pendingStart: true });
    updateTask(cpTask.id, { status: "needs_review" });
    const beforeContent = readFileSync(join(repo, "src/index.ts"), "utf8");
    const cp1 = await captureCheckpoint(repo, { role: "engineer", label: "Sebelum giliran #1" });
    check("captureCheckpoint menghasilkan hash tree valid", Boolean(cp1?.tree && cp1.headSha));
    if (cp1) recordCheckpoint(cpTask.id, cp1);

    // Duplikat berurutan dengan tree identik tidak menggandakan daftar checkpoint
    const cpDup = await captureCheckpoint(repo, { role: "engineer", label: "Duplikat" });
    if (cpDup) recordCheckpoint(cpTask.id, cpDup);
    check("recordCheckpoint melewati duplikat tree identik", (getTask(cpTask.id)?.checkpoints?.length ?? 0) === 1);

    // Simulasikan edit agen + file baru untracked
    writeFileSync(join(repo, "src/index.ts"), "export const version = 'BROKEN';\n");
    writeFileSync(join(repo, "src/temp-bot-file.ts"), "export const junk = true;\n");

    const restoreRes = await fetch(`${baseUrl}/api/tasks/${cpTask.id}/checkpoints/${cp1!.id}/restore`, { method: "POST" });
    const restoreJson = (await restoreRes.json()) as { ok: boolean; removedFiles: number; backup?: { id: string } };
    check(
      "restoreCheckpoint mengembalikan file terubah, menghapus file baru, & menjaga .env terabaikan",
      restoreRes.status === 200 &&
        restoreJson.ok &&
        readFileSync(join(repo, "src/index.ts"), "utf8") === beforeContent &&
        !existsSync(join(repo, "src/temp-bot-file.ts")) &&
        readFileSync(join(repo, ".env"), "utf8") === "SECRET=keep-me\n" &&
        Boolean(restoreJson.backup?.id),
      JSON.stringify(restoreJson),
    );
    // Pastikan restoreCheckpoint murni juga bekerja langsung
    const directRestore = await restoreCheckpoint(repo, cp1!);
    check("restoreCheckpoint tidak error pada state bersih", directRestore.removedFiles === 0);
  }

  // ============================================================
  // 2. Playbook / Template Tugas & Rantai Handoff Pipeline
  // ============================================================
  {
    check("normalizeSlug membersihkan slash & karakter liar", normalizeSlug("  /Smoke Test!! ") === "smoke-test");
    check("sanitizePipelineSteps menolak kurang dari 2 tahap", sanitizePipelineSteps([{ role: "qa" }]) === undefined);
    check(
      "sanitizePipelineSteps menyaring & merapikan tahap valid",
      sanitizePipelineSteps([{ role: "engineer", note: " fix " }, { role: "reviewer" }])?.length === 2,
    );

    const defaults = resolvePlaybooks();
    check("playbook bawaan tersedia (smoke, review-sec, bugfix, feature)", defaults.length >= BUILTIN_PLAYBOOKS.length && defaults.some((p) => p.slug === "bugfix" && (p.pipeline?.length ?? 0) === 3));

    const customGlobal = savePlaybook("global", {
      slug: "smoke",
      title: "Smoke custom global",
      role: "qa",
      prompt: "Uji cepat global",
    });
    const customProj = savePlaybook(
      "project",
      {
        slug: "deploy-check",
        title: "Cek deploy staging",
        role: "devops",
        prompt: "Periksa container & nginx",
        pipeline: [{ role: "devops", note: "Cek server" }, { role: "qa", note: "Smoke test" }],
      },
      proj.id,
    );

    const merged = resolvePlaybooks(proj.id);
    check("playbook global menimpa builtin dengan slug sama", merged.find((p) => p.slug === "smoke")?.title === "Smoke custom global");
    check("playbook project ikut tersedia pada resolvePlaybooks(projectId)", merged.some((p) => p.id === customProj.id && p.pipeline?.length === 2));

    // HTTP CRUD playbooks
    const pbListRes = await fetch(`${baseUrl}/api/playbooks?project=${proj.id}`);
    const pbListJson = (await pbListRes.json()) as { playbooks: Array<{ slug: string }> };
    check("GET /api/playbooks mengembalikan daftar efektif", pbListRes.status === 200 && pbListJson.playbooks.some((p) => p.slug === "deploy-check"));

    const pbDelRes = await fetch(`${baseUrl}/api/playbooks/${customProj.id}?scope=project&project=${proj.id}`, { method: "DELETE" });
    check("DELETE /api/playbooks/:id menghapus playbook kustom", pbDelRes.status === 200 && !resolvePlaybooks(proj.id).some((p) => p.slug === "deploy-check"));
    deletePlaybook("global", customGlobal.id);

    // Helper frontend /slash
    const m1 = slashBefore("/bug", 4);
    const m2 = slashBefore("tolong /sm", 10);
    const m3 = slashBefore("http://localhost/foo", 20);
    check("slashBefore mendeteksi /slug di awal atau setelah spasi, mengabaikan URL", m1?.query === "bug" && m2?.query === "sm" && m3 === undefined);
    const filtered = filterPlaybooks(defaults, "bug");
    check("filterPlaybooks menyaring slug/judul", filtered.length === 1 && filtered[0]?.slug === "bugfix");
    const applied = applySlashPlaybook("Halo /smoke sekarang", { start: 5, end: 11, query: "smoke" }, { prompt: "Jalankan smoke test" });
    check("applySlashPlaybook menyisipkan prompt dengan rapi", applied.text === "Halo Jalankan smoke test sekarang");
    check("formatPipelineChain merangkai nama pendek role", formatPipelineChain([{ role: "engineer" }, { role: "reviewer" }, { role: "qa" }]) === "Engineer → Reviewer → QA");

    // Pipeline PUT pada tugas
    const pTask = createTask({ title: "Pipeline task", description: "Kerjakan", role: "engineer", projectId: proj.id, pendingStart: true });
    const putPipeRes = await fetch(`${baseUrl}/api/tasks/${pTask.id}/pipeline`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Bugfix",
        steps: [{ role: "engineer" }, { role: "reviewer", note: "Cek diff" }, { role: "qa" }],
      }),
    });
    const putPipeJson = (await putPipeRes.json()) as { ok: boolean; task: { pipeline?: { current: number; steps: unknown[] } } };
    check("PUT /tasks/:id/pipeline memasang rantai tahapan", putPipeRes.status === 200 && putPipeJson.task.pipeline?.steps.length === 3 && putPipeJson.task.pipeline.current === 0);
  }

  // ============================================================
  // 3. Guardrail Biaya/Turn, Analitik Pemakaian & Saran Fallback Kuota
  // ============================================================
  {
    const saved = updateSettings({ guardrails: { maxTaskCostUsd: 2.5, maxTurnsPerRun: 35, quotaWarnPercent: 85 } });
    check("settings menyimpan & memvalidasi guardrails", saved.guardrails.maxTaskCostUsd === 2.5 && saved.guardrails.maxTurnsPerRun === 35 && saved.guardrails.quotaWarnPercent === 85);
    check("getSettings mengembalikan nilai guardrails terbaru", getSettings().guardrails.maxTaskCostUsd === 2.5);

    check("effectiveCostCap memakai batas global & override per tugas", effectiveCostCap({}, { maxTaskCostUsd: 2.5 }) === 2.5 && effectiveCostCap({ costCapOverrideUsd: 5 }, { maxTaskCostUsd: 2.5 }) === 5);
    check("evaluateCostGuardrail memicu saat biaya >= batas", evaluateCostGuardrail({ costUsd: 2.6 }, { maxTaskCostUsd: 2.5 }).triggered && !evaluateCostGuardrail({ costUsd: 1.2 }, { maxTaskCostUsd: 2.5 }).triggered);
    check("evaluateCostGuardrail nonaktif bila batas = 0", !evaluateCostGuardrail({ costUsd: 99 }, { maxTaskCostUsd: 0 }).triggered);

    const alerts = computeQuotaAlerts(
      [
        {
          provider: "claude",
          source: "Claude Code",
          checkedAt: "2026-12-28T09:00:00Z",
          windows: [
            { id: "five_hour", label: "Sesi 5 jam", usedPercent: 92 },
            { id: "seven_day", label: "Mingguan", usedPercent: 40 },
          ],
        },
        {
          provider: "gemini",
          source: "agy",
          checkedAt: "2026-12-28T09:00:00Z",
          windows: [{ id: "g1", label: "Pro", usedPercent: 30 }],
        },
      ],
      new Set(["claude", "antigravity"]),
      90,
    );
    check(
      "computeQuotaAlerts mendeteksi kuota ≥90% & menyarankan mesin fallback yang siap",
      alerts.length === 1 && alerts[0]?.engine === "claude" && alerts[0].percent === 92 && alerts[0].fallbackEngine === "antigravity",
      JSON.stringify(alerts),
    );

    const noFallback = computeQuotaAlerts(
      [
        {
          provider: "claude",
          source: "Claude Code",
          checkedAt: "2026-12-28T09:00:00Z",
          windows: [{ id: "five_hour", label: "Sesi 5 jam", usedPercent: 95 }],
        },
      ],
      new Set(["claude"]),
      90,
    );
    check("computeQuotaAlerts tidak menyarankan fallback bila mesin lain belum siap", noFallback.length === 1 && noFallback[0]?.fallbackEngine === undefined);

    const nowMs = Date.parse("2026-12-28T10:00:00Z");
    const analytics = buildUsageAnalytics({
      now: nowMs,
      days: 30,
      projects: [proj],
      curatorCosts: { [proj.id]: 0.15 },
      tasks: [
        {
          id: "T-101",
          title: "Fix API",
          projectId: proj.id,
          role: "engineer",
          status: "done",
          createdAt: "2026-12-27T10:00:00Z",
          updatedAt: "2026-12-27T12:00:00Z",
          costUsd: 1.5,
          askCostUsd: 0.1,
          assignments: [{ role: "engineer", startedAt: "2026-12-27T10:00:00Z", costUsd: 1.5 }],
        },
        {
          id: "T-102",
          title: "Uji UI",
          projectId: proj.id,
          role: "qa",
          status: "running",
          createdAt: "2026-12-28T08:00:00Z",
          updatedAt: "2026-12-28T09:00:00Z",
          costUsd: 0.5,
          assignments: [{ role: "qa", engine: "antigravity", startedAt: "2026-12-28T08:00:00Z", costUsd: 0 }, { role: "qa", startedAt: "2026-12-28T08:30:00Z", costUsd: 0.5 }],
        },
      ],
    });
    check("buildUsageAnalytics menjumlahkan bot + Tanya + kurator dengan tepat", analytics.totals.totalCostUsd === 2.25 && analytics.totals.botCostUsd === 2 && analytics.totals.askCostUsd === 0.1 && analytics.totals.curatorCostUsd === 0.15);
    check("buildUsageAnalytics menghitung persentase peran & mesin", analytics.byRole[0]?.role === "engineer" && analytics.byRole[0].sharePercent === 75 && analytics.byEngine.find((e) => e.engine === "antigravity")?.assignments === 1);
    check("buildUsageAnalytics membuat 30 titik tren harian", analytics.daily.length === 30 && analytics.daily.at(-2)?.costUsd === 1.6);

    const aRes = await fetch(`${baseUrl}/api/analytics/usage?days=7`);
    const aJson = (await aRes.json()) as { analytics: { days: number; daily: unknown[] }; quotaAlerts: unknown[] };
    check("GET /api/analytics/usage mengembalikan struktur analitik & alerts", aRes.status === 200 && aJson.analytics.days === 7 && aJson.analytics.daily.length === 7 && Array.isArray(aJson.quotaAlerts));
  }
} finally {
  server.close();
  rmSync(sandbox, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan GAGAL.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan Point 2 lolos.");
