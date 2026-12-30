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
process.env.CURATOR = "0";
process.env.TITLES = "0";

const { ensureDirs } = await import("../server/config.ts");
ensureDirs();

const { createProject } = await import("../server/projects.ts");
const { createTask, getTask, listTasks, loadTasks, patchAssignment, recordCheckpoint, updateTask } = await import("../server/tasks.ts");
const { workspaceForTask } = await import("../server/context.ts");
const {
  captureCheckpoint,
  createTaskWorktree,
  inspectWorktree,
  mergeTaskWorktree,
  removeTaskWorktree,
  restoreCheckpoint,
  unsavedWork,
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
  addCuratorCost,
  buildUsageAnalytics,
  computeQuotaAlerts,
  curatorCostWithin,
  effectiveCostCap,
  evaluateCostGuardrail,
} = await import("../server/analytics.ts");
const { auth } = await import("../server/accounts/index.ts");
const { scheduler } = await import("../server/agent/scheduler.ts");
const { writeCuration } = await import("../server/findings.ts");
type AgentRunner = import("../server/agent/runner-api.ts").AgentRunner;
type RunnerHooks = import("../server/agent/runner.ts").RunnerHooks;
type TurnOutcome = import("../server/agent/runner.ts").TurnOutcome;
type WorkerStatus = import("../server/types.ts").WorkerStatus;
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

    // Checkpoint worktree tidak boleh ditulis ke repo utama setelah worktree-nya dihapus
    const wtTask = createTask({ title: "Checkpoint worktree", description: "uji", role: "engineer", projectId: proj.id, pendingStart: true });
    const wtCp = await createTaskWorktree(wtTask.id, repo);
    writeFileSync(join(wtCp.path, "src/index.ts"), "export const version = 'isi worktree';\n");
    const cpInWorktree = (await captureCheckpoint(wtCp.path, { role: "engineer", label: "Di worktree" }))!;
    recordCheckpoint(wtTask.id, cpInWorktree);
    updateTask(wtTask.id, { worktree: wtCp, status: "needs_review" });
    const restore = (taskId: string, cpId: string) => fetch(`${baseUrl}/api/tasks/${taskId}/checkpoints/${cpId}/restore`, { method: "POST" });
    writeFileSync(join(wtCp.path, "src/index.ts"), "export const version = 'rusak';\n");
    const inPlace = await restore(wtTask.id, cpInWorktree.id);
    check(
      "checkpoint worktree dikembalikan ke worktree-nya",
      inPlace.status === 200 && readFileSync(join(wtCp.path, "src/index.ts"), "utf8").includes("isi worktree") && !readFileSync(join(repo, "src/index.ts"), "utf8").includes("isi worktree"),
    );
    await removeTaskWorktree(wtCp, { deleteBranch: true, force: true });
    updateTask(wtTask.id, { worktree: { ...wtCp, removedAt: new Date().toISOString() } });
    writeFileSync(join(repo, "owner-notes.md"), "catatan owner\n");
    const afterRemoval = await restore(wtTask.id, cpInWorktree.id);
    check(
      "sesudah worktree dihapus checkpoint-nya ditolak dan berkas owner di repo utama utuh",
      afterRemoval.status === 409 && existsSync(join(repo, "owner-notes.md")) && !readFileSync(join(repo, "src/index.ts"), "utf8").includes("isi worktree"),
      await afterRemoval.text(),
    );
    rmSync(join(repo, "owner-notes.md"));

    // Hapus tugas yang worktree-nya masih memuat pekerjaan
    const delTask = createTask({ title: "Hapus", description: "uji", role: "engineer", projectId: proj.id, pendingStart: true });
    const wtDel = await createTaskWorktree(delTask.id, repo);
    updateTask(delTask.id, { worktree: wtDel, status: "needs_review" });
    check("worktree baru tidak memuat pekerjaan yang bisa hilang", JSON.stringify(await unsavedWork(wtDel)) === '{"files":0,"commits":0}');
    writeFileSync(join(wtDel.path, "baru.ts"), "1\n");
    gitExec(wtDel.path, ["add", "."]);
    gitExec(wtDel.path, ["commit", "-m", "belum di-merge"]);
    writeFileSync(join(wtDel.path, "draf.ts"), "2\n");
    const del = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/tasks/${delTask.id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: delTask.id, ...body }) });
    const refusedDelete = await del({});
    const refusedText = await refusedDelete.text();
    const info = (await (await fetch(`${baseUrl}/api/tasks/${delTask.id}/worktree`)).json()) as { unsaved: { files: number; commits: number } };
    check(
      "hapus tugas ditolak selama worktree memuat commit dan berkas yang belum di-merge",
      refusedDelete.status === 409 && refusedText.includes("1 commit") && refusedText.includes("1 berkas") && existsSync(wtDel.path) && Boolean(getTask(delTask.id)) && info.unsaved.commits === 1 && info.unsaved.files === 1,
      refusedText,
    );
    gitExec(repo, ["branch", "simpanan", wtDel.branch]);
    check("commit yang juga ada di branch lain tidak dihitung hilang", (await unsavedWork(wtDel)).commits === 0);
    const discarded = await del({ discardWork: true });
    check("dengan persetujuan eksplisit tugas dan worktree-nya terhapus", discarded.status === 200 && !existsSync(wtDel.path) && !getTask(delTask.id), String(discarded.status));

    // Worktree yang diminta eksplisit tetapi gagal dibuat tidak boleh meninggalkan tugas antre
    const plain = join(sandbox, "bukan-repo");
    mkdirSync(plain, { recursive: true });
    const plainProject = createProject({ name: "Tanpa Git", workspaceDir: plain });
    auth.store.save("claude", { addedAt: new Date().toISOString(), status: "ok" });
    const runs: string[] = [];
    const interrupts: string[] = [];
    let hooks: RunnerHooks | undefined;
    const fake: { status: WorkerStatus } = { status: "idle" };
    scheduler.registerEngine("claude", (input): AgentRunner => {
      hooks = input.hooks;
      return {
        taskId: input.taskId,
        role: input.role,
        engine: "claude",
        get status() {
          return fake.status;
        },
        autonomyMode: input.mode,
        setMode: async () => undefined,
        send: (text) => void runs.push(text),
        interrupt: async () => void interrupts.push(input.taskId),
        close: async () => undefined,
        openRequests: () => [],
        resolveRequest: () => false,
        hasRequest: () => false,
      };
    });
    const post = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role: "engineer", projectId: plainProject.id, title: "Isolasi", description: "uji", ...body }) });
    const before = listTasks().length;
    const failedTree = await post({ useWorktree: true });
    loadTasks();
    check("useWorktree yang gagal: ditolak tanpa meninggalkan tugas, juga setelah dimuat ulang", failedTree.status === 400 && listTasks().length === before && runs.length === 0, `${failedTree.status} ${listTasks().length - before}`);
    const worked = await post({ projectId: proj.id, useWorktree: true });
    const workedTask = ((await worked.json()) as { task: { id: string; worktree?: { path: string } } }).task;
    check("useWorktree yang berhasil: tugas jalan di worktree-nya", worked.status === 200 && runs.length === 1 && existsSync(workedTask.worktree?.path ?? ""));

    // Guardrail biaya dan langkah di scheduler
    updateSettings({ guardrails: { maxTaskCostUsd: 1, maxTurnsPerRun: 5 } });
    const id = workedTask.id;
    const turnEnd = (outcome: Partial<TurnOutcome>) => hooks!.onTurnEnd(id, { subtype: "success", isError: false, lastText: "", ...outcome });
    const cost = (total: number) => hooks!.onCost!(id, "sesi-1", total);
    const pause = () => getTask(id)?.guardrailPause;
    patchAssignment(id, { sessionId: "sesi-1" });
    fake.status = "working";
    cost(1.5);
    check("biaya di atas batas menjeda tugas dan menghentikan giliran", pause()?.kind === "cost" && interrupts.length === 1);
    cost(1.5);
    check("laporan biaya yang sama tidak menghentikan dua kali", interrupts.length === 1);
    cost(1.8);
    check("biaya yang tetap naik selama dijeda dihentikan lagi", interrupts.length === 2 && pause()?.actual === 1.8, JSON.stringify(pause()));
    turnEnd({ subtype: "error_during_execution", isError: true, interrupted: true });
    check("giliran yang dijeda berakhir perlu review, bukan gagal", getTask(id)?.status === "needs_review");
    scheduler.send(id, "lanjut dulu");
    check("pesan biasa mengakhiri jeda lama", pause() === undefined && getTask(id)?.status === "queued");
    cost(2.4);
    check("batasnya tetap berlaku sesudah pesan biasa", pause()?.kind === "cost" && interrupts.length === 3);
    scheduler.send(id, "sekali lagi");
    turnEnd({ subtype: "error_during_execution", isError: true });
    check("kegagalan sungguhan sesudah jeda tetap tercatat gagal", getTask(id)?.status === "failed", getTask(id)?.status);
    scheduler.continueAfterGuardrail(id, { extraCostUsd: 2 });
    check("tambah batas: jeda hilang dan batas baru dihitung dari biaya sekarang", pause() === undefined && getTask(id)?.costCapOverrideUsd === 4.4, String(getTask(id)?.costCapOverrideUsd));
    cost(4);
    check("di bawah batas baru tidak dijeda", pause() === undefined && interrupts.length === 3);
    turnEnd({ subtype: "error_max_turns", isError: true });
    check("batas langkah menjeda tugas sebagai perlu review", pause()?.kind === "turns" && getTask(id)?.status === "needs_review");
    scheduler.continueAfterGuardrail(id);
    check("lanjut setelah batas langkah tidak menaikkan batas biaya", pause() === undefined && getTask(id)?.costCapOverrideUsd === 4.4);
    turnEnd({ subtype: "error_max_turns", isError: true, followUp: true });
    check("batas langkah dengan pesan yang sudah antre tidak menjeda", pause() === undefined);
    updateTask(id, { status: "needs_review" });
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

    const opencode = buildUsageAnalytics({
      now: nowMs,
      projects: [proj],
      curatorCosts: {},
      tasks: [{ id: "T-103", title: "x", projectId: proj.id, role: "qa", status: "done", createdAt: "2026-12-28T08:00:00Z", updatedAt: "2026-12-28T09:00:00Z", costUsd: 0, assignments: [{ role: "qa", engine: "opencode", startedAt: "2026-12-28T08:00:00Z", costUsd: 0 }] }],
    });
    check("penugasan OpenCode ikut terhitung per mesin", opencode.byEngine.find((row) => row.engine === "opencode")?.assignments === 1);

    const byDay = addCuratorCost(addCuratorCost({ "2025-01-01": 9, "2026-12-01": 2 }, 0.5, nowMs), 0.25, nowMs);
    const curation = { costUsd: 50, costByDay: byDay };
    check("biaya kurator dicatat per hari dan yang lebih tua dari setahun dibuang", JSON.stringify(byDay) === '{"2026-12-01":2,"2026-12-28":0.75}', JSON.stringify(byDay));
    check(
      "biaya kurator dihitung per periode, dan seluruhnya hanya di seluruh riwayat",
      curatorCostWithin(curation, 7, nowMs) === 0.75 && curatorCostWithin(curation, 30, nowMs) === 2.75 && curatorCostWithin(curation, 0, nowMs) === 50 && curatorCostWithin({ costUsd: 50 }, 7, nowMs) === 0,
    );
    writeCuration(proj.id, { curatedAt: {}, costUsd: 50, runs: 3 });
    const curatorCostOf = async (days: number) => ((await (await fetch(`${baseUrl}/api/analytics/usage?days=${days}`)).json()) as { analytics: { totals: { curatorCostUsd: number } } }).analytics.totals.curatorCostUsd;
    check("GET /api/analytics/usage tidak menambahkan biaya kurator lama ke 7 hari", (await curatorCostOf(7)) === 0 && (await curatorCostOf(0)) === 50);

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
