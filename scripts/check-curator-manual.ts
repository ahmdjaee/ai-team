/**
 * Uji kurator manual (`CURATOR=0`): report project hanya dikurasi saat tombol Sync ditekan.
 * Tugas selesai, gagal, di-approve, atau server start tidak boleh memicu kurator; Sync tetap jalan.
 * Deterministik, tanpa model (`curator.run` diganti spy) dan tanpa menyentuh data asli: bun run check:curator
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-curator-"));
process.env.DATA_DIR = sandbox;
process.env.WORKSPACE_DIR = join(sandbox, "workspace");
process.env.CURATOR = "0";
// Jeda pendek: kalau pagar CURATOR=0 bocor, timer otomatis langsung memanggil spy di bawah.
process.env.CURATOR_DEBOUNCE_MS = "30";

const { CONFIG, ensureDirs } = await import("../server/config.ts");
if (CONFIG.dataDir !== sandbox) throw new Error(`DATA_DIR tidak terpakai: ${CONFIG.dataDir}`);
ensureDirs();

const express = (await import("express")).default;
const { createProject } = await import("../server/projects.ts");
const { createTask, reportPath, taskDir, updateTask } = await import("../server/tasks.ts");
const { bus } = await import("../server/agent/bus.ts");
const { CURATOR_NEEDS_ACCOUNT, curator } = await import("../server/agent/curator.ts");
const { readCuration, writeCuration } = await import("../server/findings.ts");
const { auth } = await import("../server/accounts/index.ts");
const { tasksRouter } = await import("../server/routes/tasks.ts");
const { projectsRouter } = await import("../server/routes/projects.ts");
const { settingsRouter } = await import("../server/routes/settings.ts");

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok   " : "GAGAL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Kurator sungguhan tidak pernah jalan di uji ini: setiap pemicu hanya dicatat.
const runs: Array<{ projectId: string; force: boolean }> = [];
curator.run = async (projectId: string, force = false) => {
  runs.push({ projectId, force });
};

const app = express();
app.use(express.json());
app.use("/api", tasksRouter, projectsRouter, settingsRouter);
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", () => resolve()));
const port = (server.address() as AddressInfo).port;

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  try {
    return { status: response.status, json: JSON.parse(text) };
  } catch {
    return { status: response.status, json: text };
  }
}

const REPORT = `# Laporan QA — Login

- **Hasil:** LULUS DENGAN CATATAN

## Temuan
### T-1 · Tombol masuk mati di Safari · major

## Ringkasan
- **Hasil:** satu temuan major.
`;

try {
  const P = createProject({ name: "Proyek kurator manual" }).id;
  const task = createTask({ title: "Uji login", description: "uji", role: "qa", projectId: P });
  mkdirSync(taskDir(task.id), { recursive: true });
  writeFileSync(reportPath(task.id), REPORT);
  updateTask(task.id, { status: "needs_review" });

  check("M1 CURATOR=0 mematikan kurasi otomatis", CONFIG.curatorAuto === false, CONFIG.curatorAuto);

  // ---------- tugas selesai / gagal ----------
  curator.watch();
  for (const kind of ["needs_review", "failed"] as const) {
    bus.publishAttention({ kind, taskId: task.id, role: "qa", title: task.title, at: new Date().toISOString() });
  }
  await wait(150);
  check("M2a tugas selesai/gagal tidak memicu kurator", runs.length === 0, runs);
  check("M2b tidak ada kurasi terjadwal", curator.status(P).scheduledAt === undefined, curator.status(P));

  // ---------- approve ----------
  const approved = await call("POST", `/api/tasks/${task.id}/review`, { status: "approved" });
  check("M3a approve berhasil", approved.status === 200 && approved.json?.task?.status === "done", approved);
  const afterApprove = await call("GET", `/api/projects/${P}/report`);
  check("M3b approve tidak menjadwalkan kurasi", afterApprove.json?.curator?.scheduledAt === undefined, afterApprove.json?.curator);
  await wait(150);
  check("M3c approve tidak memicu kurator", runs.length === 0, runs);

  // ---------- server start ----------
  // Project yang sudah pernah dikurasi dan punya laporan baru: dulu dikurasi susulan saat start.
  writeCuration(P, { ...readCuration(P), runs: 1 });
  curator.catchUp();
  await wait(150);
  check("M4a server start tidak memicu kurator", runs.length === 0, runs);
  const pending = await call("GET", `/api/projects/${P}/report`);
  check(
    "M4b laporan baru tetap menunggu Sync",
    pending.json?.curator?.pending === 1 && pending.json?.curator?.running === false && pending.json?.curator?.scheduledAt === undefined,
    pending.json?.curator,
  );

  // ---------- tombol Sync ----------
  const noAccount = await call("POST", `/api/projects/${P}/curate`);
  check("M5a Sync tanpa akun AI ditolak 409", noAccount.status === 409 && noAccount.json?.error === CURATOR_NEEDS_ACCOUNT, noAccount);
  check("M5b Sync yang ditolak tidak memicu kurator", runs.length === 0, runs);

  auth.store.save("claude", { addedAt: new Date().toISOString(), status: "ok" });
  const synced = await call("POST", `/api/projects/${P}/curate`);
  check("M5c Sync dengan akun AI diterima", synced.status === 200 && synced.json?.curator?.running === true, synced);
  check(
    "M5d Sync menjalankan kurator tepat sekali, dipaksa",
    runs.length === 1 && runs[0]?.projectId === P && runs[0]?.force === true,
    runs,
  );

  // ---------- ubah mode kurator lewat Pengaturan (tanpa restart) ----------
  const initialSettings = await call("GET", "/api/settings");
  check("M6a Pengaturan awal mewarisi CURATOR=0 (curatorAuto=false)", initialSettings.json?.curatorAuto === false, initialSettings.json);

  const enabled = await call("PUT", "/api/settings", { curatorAuto: true });
  check("M6b PUT /api/settings curatorAuto=true tersimpan", enabled.status === 200 && enabled.json?.curatorAuto === true, enabled);

  bus.publishAttention({ kind: "needs_review", taskId: task.id, role: "qa", title: task.title, at: new Date().toISOString() });
  await wait(120);
  check("M6c setelah curatorAuto=true, tugas selesai otomatis memicu kurator", runs.length === 2 && runs[1]?.force === false, runs);

  // Jadwalkan dengan debounce panjang lalu matikan lagi ke manual — jadwal wajib langsung dibatalkan.
  curator.schedule(P, 5_000);
  check("M6d jadwal sementara tercatat sebelum dimatikan", curator.status(P).scheduledAt !== undefined, curator.status(P));
  const disabled = await call("PUT", "/api/settings", { curatorAuto: false });
  check(
    "M6e PUT /api/settings curatorAuto=false membatalkan jadwal pending",
    disabled.status === 200 && disabled.json?.curatorAuto === false && curator.status(P).scheduledAt === undefined,
    { disabled, status: curator.status(P) },
  );
} finally {
  server.close();
  rmSync(sandbox, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} GAGAL` : "\nsemua lolos");
process.exit(failed ? 1 : 0);
