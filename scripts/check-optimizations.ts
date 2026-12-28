/**
 * Uji optimasi di luar live browser (Paket 1, 2, 3):
 * - Paket 1: pengurangan friction approval (`stripHarmlessCd` jalur Claude, `timeout ssh` read-only,
 *   allow-list test PHP/Bun Engineer, sinyal eksplisit mode Hanya baca di Claude & Antigravity).
 * Deterministik, tanpa model dan tanpa menyentuh data asli: bun run check:optimizations
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-opt-"));
process.env.DATA_DIR = sandbox;
process.env.WORKSPACE_DIR = join(sandbox, "workspace");
mkdirSync(process.env.WORKSPACE_DIR, { recursive: true });

const { CONFIG, ensureDirs } = await import("../server/config.ts");
ensureDirs();
const { createProject, writeProjectMemory } = await import("../server/projects.ts");
const { createTask, reportPath, taskDir, updateTask } = await import("../server/tasks.ts");
const { permissionsFor } = await import("../server/roles.ts");
const { isReadOnlySshAllowed } = await import("../server/ssh-readonly.ts");
const { shouldAutoAllowClaudeBash } = await import("../server/agent/runner.ts");
const { READONLY_MODE_NOTE, stripHarmlessCd } = await import("../server/engines/antigravity/permissions.ts");
const { matchBashRules } = await import("../server/engines/antigravity/rules.ts");
const { appendInbox, registerDigest, setCoverage, setFindingStatus, upsertFinding } = await import("../server/findings.ts");
const { askContext, contextBlock } = await import("../server/context.ts");
const { composeHandoffMessage } = await import("../server/messages.ts");
const { workMessage } = await import("../server/agent/curator.ts");
const { cleanStorage, inspectStorage, purgeTaskCliSessions } = await import("../server/maintenance.ts");
const { buildProjectRecap, reportCacheStats } = await import("../server/recap.ts");

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}

const project = createProject({ name: "Uji Optimasi", workspaceDir: process.env.WORKSPACE_DIR });
const taskEng = createTask({ title: "eng", description: "uji", role: "engineer", projectId: project.id });
const taskDevops = createTask({ title: "ops", description: "uji", role: "devops", projectId: project.id });
const ws = process.env.WORKSPACE_DIR!;

// ---------- Paket 1: Pengurangan friction approval & sinyal mode Hanya baca ----------
{
  check(
    "O1.1 READONLY_MODE_NOTE memuat instruksi tegas tidak mengubah berkas",
    READONLY_MODE_NOTE.includes("Hanya baca") && READONLY_MODE_NOTE.includes("TIDAK boleh"),
  );

  check(
    "O1.2 stripHarmlessCd membuang cd ke dalam workspace tetapi mempertahankan cd ke luar workspace",
    stripHarmlessCd(ws, `cd ${ws} && git status`) === "git status" &&
      stripHarmlessCd(ws, "cd /etc && cat passwd") === "cd /etc && cat passwd",
  );

  check(
    "O1.3 jalur Claude auto-allow `cd <workspace> && <cmd allow-list>` untuk Engineer",
    shouldAutoAllowClaudeBash({
      taskId: taskEng.id,
      role: "engineer",
      mode: "ask",
      workspaceDir: ws,
      command: `cd ${ws} && ./vendor/bin/phpunit tests/Unit/SampleTest.php`,
    }) === true &&
      shouldAutoAllowClaudeBash({
        taskId: taskEng.id,
        role: "engineer",
        mode: "ask",
        workspaceDir: ws,
        command: `cd ${ws} && bun run typecheck && bun test`,
      }) === true,
  );

  check(
    "O1.4 jalur Claude TETAP menolak/minta approval untuk cd ke luar workspace, redirect, rg --pre, atau perintah berbahaya",
    shouldAutoAllowClaudeBash({
      taskId: taskEng.id,
      role: "engineer",
      mode: "ask",
      workspaceDir: ws,
      command: "cd /etc && cat hosts",
    }) === false &&
      shouldAutoAllowClaudeBash({
        taskId: taskEng.id,
        role: "engineer",
        mode: "ask",
        workspaceDir: ws,
        command: `cd ${ws} && git status > /tmp/out`,
      }) === false &&
      shouldAutoAllowClaudeBash({
        taskId: taskEng.id,
        role: "engineer",
        mode: "ask",
        workspaceDir: ws,
        command: `cd ${ws} && rg --pre sh foo .`,
      }) === false &&
      shouldAutoAllowClaudeBash({
        taskId: taskEng.id,
        role: "engineer",
        mode: "ask",
        workspaceDir: ws,
        command: `cd ${ws} && git push origin main`,
      }) === false &&
      shouldAutoAllowClaudeBash({
        taskId: taskEng.id,
        role: "engineer",
        mode: "readonly",
        workspaceDir: ws,
        command: `cd ${ws} && git status`,
      }) === false,
  );

  const engPerms = permissionsFor("engineer", ws);
  check(
    "O1.5 allow-list Engineer mendukung runner test PHP/Laravel, Bun, pytest, serta grep/rg",
    [
      "./vendor/bin/phpunit tests/Feature/LoginTest.php",
      "vendor/bin/phpunit --filter=Invoice",
      "php artisan test --testsuite=Unit",
      "composer test",
      "bun test",
      "bun run typecheck",
      "bun run build",
      "bun run lint",
      "pytest tests/",
      "rg -n foo server/",
    ].every((cmd) => matchBashRules(engPerms.allow, cmd, "every")),
  );

  const devopsPerms = permissionsFor("devops", ws);
  check(
    "O1.6 DevOps `timeout <N> ssh` read-only lolos otomatis (termasuk opsi aman & pipeline lokal)",
    [
      "timeout 60 ssh -i ~/.ssh/relay_staging deploy@10.0.0.5 'docker ps && docker logs --tail 50 api'",
      "timeout 120s ssh -p 3333 prod 'systemctl status nginx' | grep active",
      "timeout -k 5s --foreground 30 ssh prod 'journalctl -u api -n 50 --no-pager 2>&1' | tail -20",
    ].every((cmd) => isReadOnlySshAllowed(cmd, devopsPerms)) &&
      shouldAutoAllowClaudeBash({
        taskId: taskDevops.id,
        role: "devops",
        mode: "ask",
        workspaceDir: ws,
        command: `cd ${ws} && timeout 60 ssh prod 'docker ps'`,
      }) === true,
  );

  check(
    "O1.7 DevOps `timeout` untuk non-ssh atau ssh non-readonly TETAP ditolak dari auto-allow",
    [
      "timeout 60 rm -rf /tmp/x",
      "timeout 60 ssh prod 'systemctl restart nginx'",
      "timeout 60 ssh prod 'rm -rf /tmp/x'",
      "timeout --badflag 60 ssh prod 'ls'",
      "timeout abc ssh prod 'ls'",
      "timeout 60 ssh prod",
    ].every((cmd) => !isReadOnlySshAllowed(cmd, devopsPerms)),
  );
}

// ---------- Paket 2: Hemat token konteks, kurator, handoff & panel Tanya ----------
{
  const bigProj = createProject({ name: "Proyek Besar", workspaceDir: ws });
  const qaTask = createTask({ title: "Uji besar", description: "uji", role: "qa", projectId: bigProj.id });
  const engTask = createTask({ title: "Fix kecil", description: "fix", role: "engineer", projectId: bigProj.id });

  const blocker = upsertFinding(bigProj.id, {
    title: "Checkout crash 500",
    severity: "blocker",
    occurrence: { taskId: qaTask.id, localId: "T-1" },
  }, "uji");
  const major = upsertFinding(bigProj.id, {
    title: "Validasi kupon gagal",
    severity: "major",
    occurrence: { taskId: qaTask.id, localId: "T-2" },
  }, "uji");
  for (let i = 1; i <= 35; i += 1) {
    upsertFinding(bigProj.id, {
      title: `Temuan minor ke-${i}`,
      severity: "minor",
      occurrence: { taskId: qaTask.id, localId: `T-${i + 2}` },
    }, "uji");
  }
  for (let i = 1; i <= 20; i += 1) {
    const f = upsertFinding(bigProj.id, {
      title: `Sudah selesai ${i}`,
      severity: "minor",
      occurrence: { taskId: qaTask.id },
    }, "uji");
    setFindingStatus(bigProj.id, f.id, "fixed", { by: "T-001", note: "terverifikasi lulus" }, "uji", { verified: true });
  }
  for (let i = 1; i <= 15; i += 1) {
    setCoverage(bigProj.id, { area: `Modul-${i}`, subject: "admin", state: "tested" }, "uji");
  }
  writeProjectMemory(bigProj.id, `# Memori\n\n## Catatan tim\n${"- fakta operasional penting\n".repeat(160)}`);

  const fullDigest = registerDigest(bigProj.id);
  const compactDigest = registerDigest(bigProj.id, { compact: true });
  check(
    "O2.1 registerDigest selalu mempertahankan blocker & major, membatasi minor & baru ditutup dengan catatan ringkasan",
    fullDigest.includes(blocker.id) &&
      fullDigest.includes(major.id) &&
      fullDigest.includes("15 temuan minor terbuka lain") &&
      fullDigest.includes("5 temuan baru ditutup lain"),
    { len: fullDigest.length },
  );
  check(
    "O2.2 registerDigest compact untuk panel Tanya jauh lebih hemat daripada full digest",
    compactDigest.includes(blocker.id) &&
      compactDigest.includes(major.id) &&
      compactDigest.length < fullDigest.length * 0.5,
    { compact: compactDigest.length, full: fullDigest.length },
  );

  const fullCtx = contextBlock(qaTask.id);
  const askCtx = askContext(qaTask.id);
  check(
    "O2.3 askContext memakai contextBlock compact (memori & register diringkas)",
    askCtx.includes("diringkas — buka memory.md") && askCtx.length < fullCtx.length + 1_500,
    { askLen: askCtx.length, fullCtxLen: fullCtx.length },
  );

  const handoffMsg = composeHandoffMessage(qaTask, qaTask.assignments[0]!, "tolong perbaiki");
  check(
    "O2.4 composeHandoffMessage otomatis menyertakan F-nnn terbuka terkait tugas",
    handoffMsg.includes("## Temuan register terkait tugas ini") &&
      handoffMsg.includes(blocker.id) &&
      handoffMsg.includes(major.id),
  );

  const engSource = [{ taskId: engTask.id, title: engTask.title, role: "engineer" as const, source: "summary" as const, changedAt: new Date().toISOString(), fingerprint: "fp1" }];
  const qaSource = [{ taskId: qaTask.id, title: qaTask.title, role: "qa" as const, source: "summary" as const, changedAt: new Date().toISOString(), fingerprint: "fp2" }];
  const curEngMsg = workMessage(bigProj.id, engSource, 1);
  const curQaMsg = workMessage(bigProj.id, qaSource, 1);
  check(
    "O2.5 workMessage kurator untuk sumber non-QA tanpa inbox melewati dump memori 4KB & 15 sel cakupan",
    curEngMsg.includes("lewati langkah memory_write_notes") &&
      curEngMsg.includes("tidak ada sumber QA baru di putaran ini") &&
      !curEngMsg.includes("- Modul-1 × admin") &&
      curQaMsg.includes("- Modul-1 × admin"),
    { engLen: curEngMsg.length, qaLen: curQaMsg.length },
  );

  appendInbox(bigProj.id, qaTask.id, "fakta baru untuk dirapikan");
  const curWithInbox = workMessage(bigProj.id, engSource, 1);
  check(
    "O2.6 saat ada catatan inbox remember, workMessage menyertakan isi memori project utuh agar bisa dirapikan",
    curWithInbox.includes("fakta baru untuk dirapikan") && curWithInbox.includes("fakta operasional penting"),
  );
}

// ---------- Paket 3: Pemeliharaan disk, auto-purge sesi CLI, dan cache report.md ----------
{
  const mProj = createProject({ name: "Proyek Storage", workspaceDir: ws });
  const doneTask = createTask({ title: "Done", description: "uji", role: "qa", projectId: mProj.id });
  const activeTask = createTask({ title: "Running", description: "uji", role: "qa", projectId: mProj.id });
  const freshReview = createTask({ title: "Review baru", description: "uji", role: "qa", projectId: mProj.id });

  const ACTIVE_UUID = "11111111-1111-4111-8111-111111111111";
  const ORPHAN_OLD_UUID = "22222222-2222-4222-8222-222222222222";
  const ORPHAN_FRESH_UUID = "33333333-3333-4333-8333-333333333333";
  const DELETED_GEMINI_UUID = "44444444-4444-4444-8444-444444444444";

  updateTask(doneTask.id, { status: "done", finishedAt: new Date(Date.now() - 20 * 86_400_000).toISOString() });
  updateTask(activeTask.id, {
    status: "running",
    assignments: [{ role: "qa", engine: "claude", sessionId: ACTIVE_UUID, startedAt: new Date().toISOString(), costUsd: 0 }],
  });
  updateTask(freshReview.id, { status: "needs_review" });

  // Siapkan dummy uploads + bukti assets
  for (const id of [doneTask.id, activeTask.id, freshReview.id]) {
    mkdirSync(join(taskDir(id), "uploads"), { recursive: true });
    mkdirSync(join(taskDir(id), "assets"), { recursive: true });
    writeFileSync(join(taskDir(id), "uploads", "dummy.pdf"), Buffer.alloc(10_000, 0x20));
    writeFileSync(join(taskDir(id), "assets", "bukti.png"), Buffer.alloc(2_000, 0x01));
  }

  // Siapkan file sesi CLI Claude & Gemini + kredensial yang tidak boleh tersentuh
  const claudeSlug = join(CONFIG.claudeDir, "projects", "-ws");
  mkdirSync(claudeSlug, { recursive: true });
  const activeFile = join(claudeSlug, `${ACTIVE_UUID}.jsonl`);
  const orphanOldFile = join(claudeSlug, `${ORPHAN_OLD_UUID}.jsonl`);
  const orphanFreshFile = join(claudeSlug, `${ORPHAN_FRESH_UUID}.jsonl`);
  const credFile = join(CONFIG.claudeDir, ".credentials.json");
  writeFileSync(activeFile, "active\n".repeat(100));
  writeFileSync(orphanOldFile, "old\n".repeat(200));
  writeFileSync(orphanFreshFile, "fresh\n".repeat(200));
  writeFileSync(credFile, '{"secret":true}');

  const agyConv = join(CONFIG.antigravity.dir, "antigravity-cli", "conversations");
  const agyBrain = join(CONFIG.antigravity.dir, "antigravity-cli", "brain", ORPHAN_OLD_UUID);
  const agyLog = join(CONFIG.antigravity.dir, "antigravity-cli", "log");
  mkdirSync(agyConv, { recursive: true });
  mkdirSync(agyBrain, { recursive: true });
  mkdirSync(agyLog, { recursive: true });
  const orphanDb = join(agyConv, `${ORPHAN_OLD_UUID}.db`);
  const oldLog = join(agyLog, "old.log");
  writeFileSync(orphanDb, Buffer.alloc(8_000, 0x41));
  writeFileSync(join(agyBrain, "step.txt"), Buffer.alloc(4_000, 0x42));
  writeFileSync(oldLog, "old log");

  // Buat orphan lama & log lama berumur 10 hari; activeFile juga 10 hari (tapi masih dipakai tugas aktif!).
  const oldTime = new Date(Date.now() - 10 * 86_400_000);
  for (const p of [activeFile, orphanOldFile, orphanDb, agyBrain, oldLog]) utimesSync(p, oldTime, oldTime);

  const beforeStorage = inspectStorage();
  check(
    "O3.1 inspectStorage menghitung ruang aman dibersihkan (dummy uploads tugas done + cache CLI yatim lama)",
    beforeStorage.reclaimable.dummyUploadsBytes === 10_000 &&
      beforeStorage.reclaimable.cliCacheBytes > 12_000 &&
      beforeStorage.tasksAssetsBytes === 6_000,
    beforeStorage,
  );

  const cleaned = cleanStorage("all");
  check(
    "O3.2 cleanStorage menghapus dummy uploads done & sesi CLI yatim lama, tetapi menjaga tugas aktif, review baru, bukti assets, sesi baru < 1 jam, dan kredensial",
    cleaned.freedBytes > 22_000 &&
      !existsSync(join(taskDir(doneTask.id), "uploads")) &&
      existsSync(join(taskDir(doneTask.id), "assets", "bukti.png")) &&
      existsSync(join(taskDir(activeTask.id), "uploads", "dummy.pdf")) &&
      existsSync(join(taskDir(freshReview.id), "uploads", "dummy.pdf")) &&
      !existsSync(orphanOldFile) &&
      !existsSync(orphanDb) &&
      !existsSync(agyBrain) &&
      !existsSync(oldLog) &&
      existsSync(activeFile) &&
      existsSync(orphanFreshFile) &&
      existsSync(credFile),
    cleaned,
  );

  // O3.3 purgeTaskCliSessions menghapus file sesi Gemini milik tugas yang dihapus
  const gemDb = join(agyConv, `${DELETED_GEMINI_UUID}.db`);
  const gemBrain = join(CONFIG.antigravity.dir, "antigravity-cli", "brain", DELETED_GEMINI_UUID);
  mkdirSync(gemBrain, { recursive: true });
  writeFileSync(gemDb, "db");
  writeFileSync(join(gemBrain, "a.txt"), "brain");
  const purged = purgeTaskCliSessions({
    ...doneTask,
    id: "T-DEL-999",
    assignments: [{ role: "qa", engine: "antigravity", sessionId: DELETED_GEMINI_UUID, startedAt: new Date().toISOString(), costUsd: 0 }],
  });
  check("O3.3 purgeTaskCliSessions membersihkan conversations/*.db dan brain/<id> saat tugas dihapus", purged === 2 && !existsSync(gemDb) && !existsSync(gemBrain), purged);

  // O3.4 Cache report.md berbasis (mtimeMs, size) pada buildProjectRecap
  writeFileSync(reportPath(doneTask.id), "# Laporan QA — Cache\n\n- **Hasil:** LULUS\n\n## Ringkasan\nSemua baik.\n");
  const s0 = reportCacheStats();
  const r1 = buildProjectRecap(mProj.id, { fresh: true });
  const s1 = reportCacheStats();
  const r2 = buildProjectRecap(mProj.id, { fresh: true });
  const s2 = reportCacheStats();
  writeFileSync(reportPath(doneTask.id), "# Laporan QA — Cache\n\n- **Hasil:** GAGAL\n\n## Ringkasan\nAda regresi baru.\n");
  const future = new Date(Date.now() + 2_000);
  utimesSync(reportPath(doneTask.id), future, future);
  const r3 = buildProjectRecap(mProj.id, { fresh: true });
  const s3 = reportCacheStats();
  check(
    "O3.4 buildProjectRecap memakai cache (mtimeMs, size) saat report.md tak berubah dan langsung re-parse saat berubah",
    r1.entries[0]?.verdict?.text === "LULUS" &&
      s1.misses === s0.misses + 1 &&
      s2.hits === s1.hits + 1 &&
      s2.misses === s1.misses &&
      r2.entries[0]?.verdict?.text === "LULUS" &&
      r3.entries[0]?.verdict?.text === "GAGAL" &&
      s3.misses === s2.misses + 1,
    { s0, s1, s2, s3, v1: r1.entries[0]?.verdict?.text, v3: r3.entries[0]?.verdict?.text },
  );
}

rmSync(sandbox, { recursive: true, force: true });
if (failed > 0) {
  console.error(`${failed} pengujian gagal`);
  process.exit(1);
}
console.log("Semua pengujian optimasi lulus.");
process.exit(0);
