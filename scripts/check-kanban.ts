/** Uji UI terisolasi setelah bun run build, tanpa menjalankan model. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import express from "express";
import { chromium } from "playwright";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-board-"));
Object.assign(process.env, { DATA_DIR: sandbox, WORKSPACE_DIR: join(sandbox, "workspace"), CURATOR: "0", TITLES: "0" });
const app = express();
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((done) => server.once("listening", done));
process.env.PORT = String((server.address() as AddressInfo).port);
const { CONFIG, ensureDirs } = await import("../server/config.ts");
assert.equal(CONFIG.dataDir, sandbox);
ensureDirs();
const { createProject } = await import("../server/projects.ts");
const { createTask, updateTask, writeDraft, readDraft, taskDir } = await import("../server/tasks.ts");
const { upsertFinding, setFindingStatus, readRegister } = await import("../server/findings.ts");
const { tasksRouter } = await import("../server/routes/tasks.ts");
const { projectsRouter } = await import("../server/routes/projects.ts");
const { settingsRouter } = await import("../server/routes/settings.ts");

const { attachRealtime } = await import("../server/realtime.ts");
const { id: projectId } = createProject({ name: "EWS Staging", targetUrl: "https://ews.test" });
const { id } = createTask({ title: "Perbaikan sebelum rilis", description: "Cek", projectId, role: "engineer" });
updateTask(id, { status: "done" });
writeDraft(id, { text: "Draf awal" });
writeFileSync(
  join(taskDir(id), "report.md"),
  [
    "# Uji ekspor",
    "",
    "## Temuan",
    "",
    "### T-1 · Ekspor CSV gagal · blocker · ref F-001",
    "",
    "Langkah reproduksi: klik tombol Ekspor untuk 12.000 baris.",
    "",
    "### T-9 · Peringatan konsol saat buka filter · minor",
    "",
    "Muncul warning di console browser.",
  ].join("\n"),
);
for (const [index, title] of [
  "Ekspor CSV gagal untuk lebih dari 10.000 baris",
  "Sesi berakhir saat menyimpan draf",
  "Filter kategori",
  "Tabel terpotong",
  "Laporan lama",
  "Menu staf",
].entries()) {
  const item = upsertFinding(
    projectId,
    {
      title,
      area: index ? "Daftar" : "Ekspor",
      severity: index === 0 ? "blocker" : index < 3 ? "major" : "minor",
      occurrence: { taskId: id },
    },
    "owner",
  );
  const status = ([null, null, "needs_retest", "fixed", "wontfix", "invalid"] as const)[index];
  if (status) setFindingStatus(projectId, item.id, status, { by: "owner", note: "Sudah dicek" }, "owner");
}

app.use(express.json());
// Server aplikasi asli dengan akun dan runner lokal tanpa panggilan model.
const { auth } = await import("../server/accounts/index.ts");
const { accountsRouter } = await import("../server/routes/accounts.ts");
const { scheduler } = await import("../server/agent/scheduler.ts");
auth.store.save("claude", { addedAt: new Date().toISOString(), status: "ok" });
const sent: string[] = [];
scheduler.registerEngine("claude", ({ taskId, role, mode }) => ({
  taskId,
  role,
  engine: "claude",
  status: "idle",
  autonomyMode: mode,
  setMode: async () => undefined,
  send: (text) => {
    sent.push(text);
  },
  interrupt: async () => undefined,
  close: async () => undefined,
  openRequests: () => [],
  resolveRequest: () => false,
  hasRequest: () => false,
}));
app.use("/api", tasksRouter, projectsRouter, settingsRouter, accountsRouter);
app.use(express.static(resolve("dist")));
app.use((req, res) => (req.path.startsWith("/api/") ? res.sendStatus(404) : res.sendFile(resolve("dist/index.html"))));

const realtime = attachRealtime(server);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 950 },
    permissions: ["clipboard-read", "clipboard-write"],
    colorScheme: "dark",
  });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  await page.goto(base + "/projects/" + projectId + "?tab=recap");
  await page.locator("[data-report-summary]").waitFor();
  const card = page.locator('[data-finding-card="F-001"]');
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  assert.equal(await page.locator("[data-finding-card]").count(), 6);
  if (process.env.BOARD_SCREEN) await page.screenshot({ path: process.env.BOARD_SCREEN });
  await button("Daftar").click();
  await button("semua").click();
  assert.equal(await page.locator("[data-finding-row]").count(), 6);
  await button("Papan").click();
  await page.getByPlaceholder("Cari judul atau ID temuan").fill("f-001");
  assert.equal(await page.locator("[data-finding-card]").count(), 1);
  await page.getByPlaceholder("Cari judul atau ID temuan").fill("");
  await card.getByRole("button", { name: "Salin ID F-001" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "F-001");
  await card.getByRole("combobox").click();
  await page.getByRole("option", { name: /Salin perintah/ }).click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Fix temuan F-001/i);
  await page.getByLabel("Pilih semua Terbuka").check();
  await button("Perbaiki semua").click();
  const instruction = page.getByLabel("Instruksi");
  assert.match(await instruction.inputValue(), /F-001, F-002/);

  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === "POST" && r.url() === base + "/api/tasks"),
    button("Buat tugas Engineer").click(),
  ]);
  assert.equal(response.status(), 200);
  const payload = (await response.json()).task;
  assert.equal(payload.role, "engineer");
  assert.equal(payload.projectId, projectId);
  assert.match(payload.description, /F-001, F-002/);
  await page.waitForURL("**/tasks/" + payload.id + "/work*");
  assert.match(sent[0] ?? "", /F-001, F-002/);
  await page.goBack();
  await button("Uji ulang").click();
  assert.match(await instruction.inputValue(), /Uji ulang.*F-003/i);
  assert.equal(await page.getByLabel("URL yang diuji").inputValue(), "https://ews.test");
  await button("Batal").click();
  await card.dragTo(page.locator('[data-lane="fixed"]'));
  assert.equal(await button("Simpan").isDisabled(), true);
  await page.getByPlaceholder("bukti / alasan", { exact: false }).fill("Lolos pengujian lokal");
  await button("Simpan").click();
  await page.locator('[data-lane="fixed"] [data-finding-card="F-001"]').waitFor();
  await button("Urungkan").click();
  await page.locator('[data-lane="open"] [data-finding-card="F-001"]').waitFor();
  assert.equal(readRegister(projectId).findings[0]?.status, "open");
  await card.dragTo(page.locator('[data-lane="needs_retest"]'));
  assert.equal(readRegister(projectId).findings[0]?.status, "open");
  await button("Simpan").click();
  await page.locator('[data-lane="needs_retest"] [data-finding-card="F-001"]').waitFor();
  assert.equal(readRegister(projectId).findings[0]?.status, "needs_retest");
  await card.getByRole("combobox").click();
  await page.getByRole("option", { name: /Pilih tugas tujuan/ }).click();
  await page.getByLabel("Tugas tujuan").click();
  await page.getByRole("option", { name: /Perbaikan sebelum rilis/ }).click();
  await button("Buka draf").click();
  await page.waitForURL("**/tasks/" + id + "/work*");
  await page.getByLabel("Rujukan temuan").waitFor();
  assert.equal(await page.getByLabel("Arahan untuk agen").inputValue(), readDraft(id).text);
  assert.match(readDraft(id).text, /^Draf awal\n\nUji ulang.*F-001/i);
  await page.getByLabel("Rujukan temuan").getByRole("link").click();
  await page.getByRole("dialog", { name: "Detail temuan" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByPlaceholder("Cari judul atau ID temuan").fill("");
  await page.setViewportSize({ width: 980, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
  await card.getByRole("button", { name: "Uji ulang" }).click();
  assert.equal(await page.getByRole("dialog").isVisible(), true);
  await button("Batal").click();
  await card.getByText("Kirim ke Kerja").click();
  await page.waitForURL("**/tasks/" + id + "/work*");
  assert.equal(sent.length, 1);

  // ---------- Kanban temuan per tugas (/tasks/:id/report) ----------
  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto(base + "/tasks/" + id + "/report");
  await page.locator("[data-report-now]").waitFor();
  const reportTabs = await page.locator("[data-report-section]").allInnerTexts();
  assert.deepEqual(reportTabs, ["Report utama", "Temuan (7)"]);
  await page.locator('[data-report-section="findings"]').click();
  await page.locator('[data-finding-card="F-001"]').waitFor();
  assert.equal(await page.locator("[data-finding-card]").count(), 6);
  assert.equal(await page.locator("[data-task-unlinked]").count(), 1);
  if (process.env.TASK_BOARD_SCREEN) await page.screenshot({ path: process.env.TASK_BOARD_SCREEN });

  // Klik kartu membuka drawer dengan cuplikan "Dari laporan" dari report.md tugas ini.
  const taskCard = page.locator('[data-finding-card="F-001"]');
  await taskCard.getByText("Ekspor CSV gagal untuk lebih dari 10.000 baris").click();
  const detailDialog = page.getByRole("dialog", { name: "Detail temuan" });
  await detailDialog.waitFor();
  assert.match(await detailDialog.innerText(), /Dari laporan: T-1/);
  assert.match(await detailDialog.innerText(), /12\.000 baris/);
  await page.keyboard.press("Escape");

  // Seret kartu di papan tugas -> butuh bukti -> simpan -> Urungkan.
  const openCard = page.locator('[data-finding-card="F-002"]');
  await openCard.dragTo(page.locator('[data-lane="fixed"]'));
  assert.equal(await button("Simpan").isDisabled(), true);
  await page.getByPlaceholder("bukti / alasan", { exact: false }).fill("Terverifikasi di tugas");
  await button("Simpan").click();
  await page.locator('[data-lane="fixed"] [data-finding-card="F-002"]').waitFor();
  await button("Urungkan").click();
  await page.locator('[data-lane="open"] [data-finding-card="F-002"]').waitFor();
  assert.equal(readRegister(projectId).findings[1]?.status, "open");

  // Pindah ke tampilan Daftar dan kembali ke Papan.
  await button("Daftar").click();
  assert.equal(await page.locator("[data-task-finding]").count(), 1);
  assert.equal(await page.locator("[data-task-unlinked]").count(), 1);
  await page.getByRole("button", { name: "selesai (5)", exact: true }).click();
  assert.equal(await page.locator("[data-finding-badge]").count(), 5);
  await button("Papan").click();
  await page.locator('[data-finding-card="F-002"]').waitFor();

  // Kirim ke Kerja dari papan tugas langsung masuk ke tab Kerja tugas ini.
  await openCard.getByText("Kirim ke Kerja").click();
  await page.waitForURL("**/tasks/" + id + "/work*");
  assert.match(readDraft(id).text, /Perbaiki temuan F-002/i);
  assert.equal(sent.length, 1);

  // Kompatibilitas tautan lama ?section=resolved.
  await page.goto(base + "/tasks/" + id + "/report?section=resolved");
  await page.locator("[data-finding-badge]").first().waitFor();
  assert.equal(await page.locator("[data-finding-badge]").count(), 5);

  assert.deepEqual(errors, []);
  console.log("OK Kanban project & per-tugas, daftar, filter, salin, pilihan massal, QA, pindah status dan draf Kerja");
} finally {
  await browser.close();
  realtime.close();
  server.close();
  await scheduler.closeAll();
  rmSync(sandbox, { recursive: true, force: true });
}
