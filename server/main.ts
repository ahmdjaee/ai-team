import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { accountViews, disposeAccounts, initAccounts } from "./accounts/index.ts";
import { askHub } from "./agent/ask.ts";
import { curator } from "./agent/curator.ts";
import { scheduler } from "./agent/scheduler.ts";
import { closeAllSessionCaptures } from "./browser/session-capture.ts";
import { CONFIG, ensureDirs } from "./config.ts";
import { httpGuard } from "./http-guard.ts";
import { mcpRouter } from "./mcp-http.ts";
import { enginesRouter, registerEngines } from "./engines/index.ts";
import { agyHookRouter } from "./engines/antigravity/hooks.ts";
import { attachRealtime } from "./realtime.ts";
import { closeOrphanRequests } from "./recover.ts";
import { accountsRouter } from "./routes/accounts.ts";
import { approvalsRouter } from "./routes/approvals.ts";
import { askRouter } from "./routes/ask.ts";
import { healthRouter } from "./routes/health.ts";
import { maintenanceRouter } from "./routes/maintenance.ts";
import { memoryRouter } from "./routes/memory.ts";
import { playbooksRouter } from "./routes/playbooks.ts";
import { projectsRouter } from "./routes/projects.ts";
import { rolesRouter } from "./routes/roles.ts";
import { analyticsRouter } from "./routes/analytics.ts";
import { searchRouter } from "./routes/search.ts";
import { settingsRouter } from "./routes/settings.ts";
import { tasksRouter } from "./routes/tasks.ts";
import { trackerRouter } from "./routes/tracker.ts";
import { workspaceRouter } from "./routes/workspace.ts";
import { ROLE_IDS } from "./roles.ts";
import { loadTasks } from "./tasks.ts";
import { modelFor } from "./settings.ts";
import { adoptOrphanTasks } from "./context.ts";
import { ensureDefaultProject, listProjects, loadProjects } from "./projects.ts";
import { migrateProjects } from "../scripts/migrate-projects.ts";

ensureDirs();
registerEngines();
// Urutan penting: migrasi membaca tugas lama, lalu project dimuat, lalu tugas yatim diadopsi.
loadTasks();
const migration = migrateProjects();
loadProjects();
loadTasks();
ensureDefaultProject();
const adopted = adoptOrphanTasks();
// Setelah tugas dimuat: salinan transkrip sesi dari ~/.claude membaca penugasan tugas.
initAccounts();
const orphans = closeOrphanRequests();
curator.watch();

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = express();

// Pagar Host/Origin dulu: permintaan dari situs lain tidak boleh sampai membaca body sekalipun.
app.use("/api", httpGuard);
app.use(express.json({ limit: "20mb" }));
app.use("/api", tasksRouter, askRouter, projectsRouter, approvalsRouter, memoryRouter, settingsRouter, workspaceRouter, healthRouter, accountsRouter, maintenanceRouter, searchRouter, playbooksRouter, analyticsRouter, rolesRouter, trackerRouter);
// Jalur internal untuk mesin Antigravity: server MCP lewat HTTP dan hook PreToolUse `agy`.
app.use("/api", enginesRouter, mcpRouter, agyHookRouter);

// Aplikasi demo kecil sebagai target uji QA (sengaja punya cacat untuk ditemukan).
// Berkasnya ada di dalam workspace supaya Engineer bisa memperbaikinya seperti kode proyek biasa.
app.get("/demo", (_req, res) => {
  const inWorkspace = join(CONFIG.workspaceDir, "demo", "index.html");
  res.sendFile(existsSync(inWorkspace) ? inWorkspace : join(root, "web", "public", "demo.html"));
});

const dist = join(root, "dist");
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api")) return next();
    res.sendFile(join(dist, "index.html"));
  });
} else {
  app.get("/", (_req, res) => {
    res
      .status(200)
      .type("html")
      .send("<h1>AI Team API aktif</h1><p>UI dev: jalankan <code>bun run dev</code> lalu buka port Vite.</p>");
  });
}

const server = app.listen(CONFIG.port, CONFIG.host, () => {
  console.log(`AI Team siap di http://${CONFIG.host}:${CONFIG.port}`);
  if (orphans > 0) console.log(`  ${orphans} permintaan persetujuan lama ditutup (sisa restart sebelumnya)`);
  if (migration.length > 0) console.log(`  migrasi project:\n${migration.join("\n")}`);
  if (adopted > 0) console.log(`  ${adopted} tugas tanpa induk diberi project bawaan`);
  console.log(`  project   : ${listProjects().map((project) => project.id).join(", ")}`);
  console.log(`  workspace : ${CONFIG.workspaceDir} (bawaan; project boleh punya sendiri)`);
  console.log(`  data      : ${CONFIG.dataDir}`);
  const models = ROLE_IDS.map((role) => `${role}=${modelFor(role, "claude")}`).join(" ");
  console.log(`  model     : ${models} (Claude, dari Pengaturan atau .env)`);
  console.log(`  akun      : ${accountViews().map((account) => `${account.label} ${account.state}`).join(", ")}`);
  const resumed = scheduler.resumePending();
  if (resumed > 0) console.log(`  ${resumed} tugas yang sempat berjalan dilanjutkan`);
  curator.catchUp();
});
const realtime = attachRealtime(server);

async function shutdown(signal: string): Promise<void> {
  console.log(`\n${signal} — menutup sesi agen…`);
  realtime.close();
  await Promise.all([askHub.closeAll(), curator.closeAll(), scheduler.closeAll(), closeAllSessionCaptures()]);
  await disposeAccounts();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3_000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
