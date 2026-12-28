import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import express, { Router } from "express";
import { curator } from "../agent/curator.ts";
import { resolveEngine, scheduler } from "../agent/scheduler.ts";
import { titler } from "../agent/titler.ts";
import { ENGINE_LABEL, engineUsable } from "../engines/index.ts";
import { BOUNDARY, live } from "../browser/live.ts";
import { saveBrowserSessionFor } from "../browser/mcp.ts";
import { CONFIG } from "../config.ts";
import { deletedRefs, getDeleted } from "../deleted-tasks.ts";
import { evidenceOrigins } from "../evidence.ts";
import { findingPrompt } from "../finding-prompt.ts";
import { readRegister } from "../findings.ts";
import { defaultProjectId, getProject, workspaceForProject } from "../projects.ts";
import { reportRounds, verdictOf } from "../recap.ts";
import { renderTaskFindingsMarkdown } from "../report-markdown.ts";
import { ROLES, ROLE_IDS, isRoleId } from "../roles.ts";
import { threads } from "../store.ts";
import { DeleteTaskError, deleteTask } from "../task-delete.ts";
import { buildTaskFindings } from "../task-report.ts";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_PER_MESSAGE,
  assetTimes,
  assetsDir,
  composeAttachmentMessage,
  createTask,
  deleteAttachment,
  fallbackTitle,
  resolveAttachment,
  saveAttachment,
  getTask,
  hasNotes,
  isImageName,
  readDraft,
  NOTES_MAX,
  readNotes,
  writeDraft,
  writeNotes,
  listAssets,
  listDocs,
  listTasks,
  readReport,
  resolveDoc,
  updateTask,
  type TaskStatus,
} from "../tasks.ts";
import { isEngineId, type AutonomyMode, type EngineId } from "../types.ts";
import { defaultEngineFor, defaultModeFor, effortFor, modelFor, validModelId } from "../settings.ts";

export const tasksRouter = Router();

const STATUSES: TaskStatus[] = ["queued", "running", "waiting", "needs_review", "done", "failed", "cancelled"];

function stamp(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

tasksRouter.get("/roles", (_req, res) => {
  res.json({
    workspaceDir: CONFIG.workspaceDir,
    targetUrl: CONFIG.targetUrl,
    slots: scheduler.stats(),
    roles: ROLE_IDS.map((id) => ({
      id,
      title: ROLES[id].title,
      blurb: ROLES[id].blurb,
      model: modelFor(id, "claude"),
      effort: effortFor(id),
      engine: defaultEngineFor(id),
      producesReport: ROLES[id].producesReport,
      usesBrowser: ROLES[id].usesBrowser,
    })),
  });
});

tasksRouter.get("/tasks", (req, res) => {
  const role = typeof req.query.role === "string" && isRoleId(req.query.role) ? req.query.role : undefined;
  const status =
    typeof req.query.status === "string" && STATUSES.includes(req.query.status as TaskStatus)
      ? (req.query.status as TaskStatus)
      : undefined;
  const project = typeof req.query.project === "string" && getProject(req.query.project) ? req.query.project : undefined;
  const tasks = listTasks({ role, status, project }).map((task) => ({ ...task, live: live.state(task.id).active }));
  res.json({ tasks, slots: scheduler.stats() });
});

/** `engine`/`model` opsional dari body; `error` kalau nilainya ada tapi tidak dikenal. */
function engineChoice(body: unknown): { engine?: EngineId; model?: string; error?: string } {
  const raw = (body ?? {}) as { engine?: unknown; model?: unknown };
  if (raw.engine !== undefined && raw.engine !== null && raw.engine !== "" && !isEngineId(raw.engine)) {
    return { error: "mesin tidak dikenal" };
  }
  const model = typeof raw.model === "string" && validModelId(raw.model.trim()) ? raw.model.trim() : undefined;
  return { engine: isEngineId(raw.engine) ? raw.engine : undefined, model };
}

/**
 * Lampiran yang dikirim bersama pesan (`/message`, `/start`, `/handoff`): semuanya harus sudah
 * diunggah ke tugas ini. `error` berisi alasan penolakan.
 */
function attachmentsOf(taskId: string, body: unknown): { attachments: string[]; error?: string } {
  const raw: unknown[] = Array.isArray((body as { attachments?: unknown })?.attachments)
    ? (body as { attachments: unknown[] }).attachments
    : [];
  if (raw.length > ATTACHMENTS_PER_MESSAGE) return { attachments: [], error: `maksimal ${ATTACHMENTS_PER_MESSAGE} lampiran per pesan` };
  const attachments = raw.filter((file): file is string => typeof file === "string");
  if (attachments.length !== raw.length || attachments.some((file) => !resolveAttachment(taskId, file))) {
    return { attachments: [], error: "lampiran tidak ditemukan — unggah ulang" };
  }
  return { attachments };
}

/**
 * Tugas baru dari chat utama: pesan pertama jadi instruksinya. Tanpa `title`, judul sementara diambil
 * dari pesan itu dan judul otomatis menyusul. `hold: true` menahan pesan pembuka sampai lampiran
 * pesan pertama terunggah dan `POST /tasks/:id/start` dipanggil.
 */
tasksRouter.post("/tasks", (req, res) => {
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const given = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const role = typeof req.body?.role === "string" ? req.body.role : "";
  if (!isRoleId(role)) {
    res.status(400).json({ error: "bot wajib dipilih" });
    return;
  }
  if (!description && !given) {
    res.status(400).json({ error: "tulis dulu apa yang harus dikerjakan" });
    return;
  }
  const title = given || fallbackTitle(description);
  const hold = req.body?.hold === true;
  const requested = typeof req.body?.projectId === "string" ? req.body.projectId : "";
  const project = getProject(requested) ?? getProject(defaultProjectId());
  if (!project) {
    res.status(400).json({ error: "belum ada project — buat project dulu" });
    return;
  }
  const targetUrl =
    typeof req.body?.targetUrl === "string" && req.body.targetUrl.trim()
      ? req.body.targetUrl.trim()
      : ROLES[role].usesBrowser
        ? project.targetUrl || CONFIG.targetUrl || undefined
        : undefined;

  const choice = engineChoice(req.body);
  if (choice.error) {
    res.status(400).json({ error: choice.error });
    return;
  }
  const { engine, model } = resolveEngine(role, choice.engine, choice.model);
  const usable = engineUsable(engine);
  if (!usable.ok) {
    res.status(409).json({ error: `${ENGINE_LABEL[engine]} belum bisa dipakai: ${usable.reason}` });
    return;
  }

  const task = createTask({
    title,
    description: description || title,
    role,
    projectId: project.id,
    targetUrl,
    engine,
    model,
    pendingStart: hold,
  });
  if (!hold) scheduler.start(task);
  if (!given) void titler.suggest(task.id, title);
  res.json({ task });
});

/** Jalankan tugas yang dibuat dengan `hold`, dengan lampiran pesan pertamanya. Panggilan kedua tidak berbuat apa-apa. */
tasksRouter.post("/tasks/:id/start", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  if (!task.pendingStart) {
    res.json({ ok: true, task });
    return;
  }
  const { attachments, error } = attachmentsOf(task.id, req.body);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  scheduler.start(task, attachments);
  res.json({ ok: true, task: getTask(task.id) });
});

const EVENTS_MAX = 2000;

function positiveInt(raw: unknown): number | undefined {
  const value = typeof raw === "string" ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Detail tugas. `?events=N` membatasi jumlah event (0 = hanya metadata, untuk refresh header
 * tanpa menarik transcript), `?before=seq` mengambil jendela yang lebih lama.
 */
tasksRouter.get("/tasks/:id", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    const deleted = getDeleted(req.params.id);
    // 410: alamat lama (bookmark, tautan di report project) memberi tahu kenapa tugasnya tidak ada.
    if (deleted) res.status(410).json({ error: `tugas sudah dihapus ${stamp(deleted.deletedAt)}` });
    else res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  const limit = Math.min(positiveInt(req.query.events) ?? EVENTS_MAX, EVENTS_MAX);
  const before = positiveInt(req.query.before);
  const window = threads.window(task.id, { limit, before: before && before > 0 ? before : undefined });
  const runner = scheduler.getRunner(task.id);
  const project = getProject(task.projectId);
  res.json({
    task,
    project: project
      ? { id: project.id, name: project.name, workspaceDir: workspaceForProject(project.id) }
      : undefined,
    events: window.events,
    eventsHasMore: window.hasMore,
    openRequests: runner?.openRequests() ?? [],
    runnerStatus: runner?.status ?? "idle",
    assets: listAssets(task.id),
    docs: listDocs(task.id),
    report: readReport(task.id) ?? null,
    hasNotes: hasNotes(task.id),
    live: live.view(task.id),
    mode: task.mode ?? defaultModeFor(task.role),
  });
});

const MODES: AutonomyMode[] = ["auto", "ask", "readonly"];

tasksRouter.post("/tasks/:id/mode", async (req, res) => {
  const mode = typeof req.body?.mode === "string" ? (req.body.mode as AutonomyMode) : undefined;
  if (!mode || !MODES.includes(mode)) {
    res.status(400).json({ error: "mode tidak dikenal" });
    return;
  }
  const task = await scheduler.setMode(req.params.id, mode);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json({ ok: true, task });
});

/**
 * Catatan pribadi satu tugas. Hanya pemilik produk yang menulis dan membacanya —
 * isinya tidak pernah masuk ke konteks agen (lihat deny rule di roles.ts).
 */
tasksRouter.get("/tasks/:id/notes", (req, res) => {
  if (!getTask(req.params.id)) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json({ text: readNotes(req.params.id) });
});

tasksRouter.put("/tasks/:id/notes", (req, res) => {
  if (!getTask(req.params.id)) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  if (typeof req.body?.text !== "string") {
    res.status(400).json({ error: "text wajib diisi" });
    return;
  }
  res.json({ text: writeNotes(req.params.id, req.body.text) });
});

/** Draf kotak ketik chat tugas — disimpan di server supaya ikut saat pindah halaman atau browser. */
tasksRouter.get("/tasks/:id/draft", (req, res) => {
  if (!getTask(req.params.id)) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json(readDraft(req.params.id));
});

// Baca dan tambahkan dalam satu giliran server agar draf beserta lampiran tetap utuh.
tasksRouter.post("/tasks/:id/draft/findings", (req, res) => {
  const task = getTask(req.params.id);
  const { projectId, ids, status } = req.body ?? {};
  if (!task || task.projectId !== projectId || task.status === "cancelled") {
    res.status(409).json({ error: "Tugas tidak tersedia di project ini." });
    return;
  }
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== "string") ||
      new Set(ids).size !== ids.length || (status !== "open" && status !== "needs_retest")) {
    res.status(400).json({ error: "Pilihan temuan tidak valid." });
    return;
  }
  const active = new Set(readRegister(projectId).findings.filter(f => !f.mergedInto && f.status === status).map(f => f.id));
  if (ids.some(id => !active.has(id))) {
    res.status(409).json({ error: "Temuan sudah berubah. Periksa lagi pilihan Anda." });
    return;
  }
  const draft = readDraft(task.id);
  const prompt = findingPrompt(ids, status === "needs_retest");
  const text = draft.text.endsWith(prompt) ? draft.text : [draft.text, prompt].filter(Boolean).join("\n\n");
  if (text.length > NOTES_MAX) {
    res.status(400).json({ error: "Draf terlalu panjang. Ringkas draf atau pilih lebih sedikit temuan." });
    return;
  }
  res.json(writeDraft(task.id, { ...draft, text }));
});

tasksRouter.put("/tasks/:id/draft", (req, res) => {
  if (!getTask(req.params.id)) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  if (typeof req.body?.text !== "string") {
    res.status(400).json({ error: "text wajib diisi" });
    return;
  }
  res.json(writeDraft(req.params.id, { text: req.body.text, attachments: req.body.attachments }));
});

/** Ganti nama tugas. Judul hanya metadata, jadi boleh diubah walau tugasnya sedang dikerjakan. */
tasksRouter.post("/tasks/:id/title", (req, res) => {
  const title = typeof req.body?.title === "string" ? req.body.title.trim().slice(0, 140) : "";
  if (!title) {
    res.status(400).json({ error: "nama tugas tidak boleh kosong" });
    return;
  }
  const task = updateTask(req.params.id, { title });
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json({ ok: true, task });
});

/** Pindahkan tugas ke project lain; konteks yang dibaca bot ikut berganti di turn berikutnya. */
tasksRouter.post("/tasks/:id/project", (req, res) => {
  const project = getProject(typeof req.body?.projectId === "string" ? req.body.projectId : "");
  if (!project) {
    res.status(400).json({ error: "project tujuan tidak dikenal" });
    return;
  }
  const task = updateTask(req.params.id, { projectId: project.id });
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json({ ok: true, task });
});

/** Aliran MJPEG: bisa langsung dipasang di <img src>, tanpa dekoder di sisi klien. */
tasksRouter.get("/tasks/:id/live", (req, res) => {
  const task = getTask(req.params.id);
  if (!task || (!live.state(task.id).active && !live.lastFrame(task.id))) {
    res.status(404).end();
    return;
  }

  // `?raw=1`: isi yang sama persis, tetapi tanpa tipe multipart. Dipakai aplikasi desktop, yang
  // membaca aliran ini lewat fetch (web/lib/mjpeg.ts): WebKit memutus fetch ke respons multipart.
  const type = req.query.raw === "1" ? "application/octet-stream" : "multipart/x-mixed-replace";
  res.writeHead(200, {
    "Content-Type": `${type}; boundary=${BOUNDARY}`,
    "Cache-Control": "no-store, no-transform",
    Pragma: "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  // `subscribe` menulis header bagian pembuka dan frame terakhir yang masih terkini; selama ada
  // penonton screencast menyala sendiri.
  const unsubscribe = live.subscribe(task.id, res);
  // Kirim ulang frame terakhir secara berkala supaya koneksi tidak dianggap mati
  // saat halaman yang diuji sedang diam (screencast hanya mengirim saat repaint).
  const heartbeat = setInterval(() => live.sendLastFrame(task.id, res), 10_000);

  req.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

/** Simpan profil sesi login browser aktif ke project (dipakai tombol "Simpan sesi" di toolbar takeover Live). */
tasksRouter.post("/tasks/:id/live/session", async (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name) {
    res.status(400).json({ error: "nama profil sesi wajib diisi" });
    return;
  }
  try {
    const meta = await saveBrowserSessionFor(task.id, name);
    res.json({ ok: true, name: meta.name, cookies: meta.cookies, origins: meta.origins, savedAt: meta.savedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /tidak berjalan|belum ada halaman/i.test(message) ? 409 : 400;
    res.status(status).json({ error: message });
  }
});

/**
 * Lampiran chat: body mentah satu berkas, nama aslinya di `?name=`. Disimpan di folder tugas, jadi
 * bot Claude maupun Gemini bisa membukanya lewat path yang ditulis di pesan.
 */
tasksRouter.post(
  "/tasks/:id/attachments",
  express.raw({ type: () => true, limit: ATTACHMENT_MAX_BYTES }),
  (req, res) => {
    if (!getTask(req.params.id)) {
      res.status(404).json({ error: "tugas tidak ditemukan" });
      return;
    }
    const name = typeof req.query.name === "string" ? req.query.name : "";
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: "berkas kosong" });
      return;
    }
    const file = saveAttachment(req.params.id, name || "lampiran", req.body);
    res.json({ file, size: req.body.length, image: isImageName(file) });
  },
);

tasksRouter.get("/tasks/:id/attachments/:file", (req, res) => {
  const path = getTask(req.params.id) ? resolveAttachment(req.params.id, req.params.file) : undefined;
  if (!path) {
    res.status(404).end();
    return;
  }
  // Berkas kiriman Anda sendiri, tapi tetap jangan biarkan HTML/SVG dijalankan di origin aplikasi.
  if (!isImageName(path)) res.setHeader("Content-Disposition", `inline; filename="${basename(path)}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox");
  res.sendFile(path);
});

tasksRouter.delete("/tasks/:id/attachments/:file", (req, res) => {
  if (!getTask(req.params.id) || !deleteAttachment(req.params.id, req.params.file)) {
    res.status(404).json({ error: "lampiran tidak ditemukan" });
    return;
  }
  res.json({ ok: true });
});

tasksRouter.post("/tasks/:id/message", (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const { attachments, error } = attachmentsOf(req.params.id, req.body);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  const hasUrl = typeof req.body?.targetUrl === "string" && req.body.targetUrl.trim() !== "";
  if (!text && attachments.length === 0 && !hasUrl) {
    res.status(400).json({ error: "text wajib diisi" });
    return;
  }
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  const blocked = scheduler.blockedReason(task);
  if (blocked) {
    // Draf tetap disimpan: pesannya bisa dikirim ulang setelah akunnya siap.
    res.status(409).json({ error: `Pesan belum bisa dikirim: ${blocked}` });
    return;
  }
  // URL uji diganti dari kotak chat: disimpan di tugas dan disebut di pesan untuk bot.
  const targetUrl = typeof req.body?.targetUrl === "string" ? req.body.targetUrl.trim() : "";
  const urlChanged = Boolean(targetUrl) && targetUrl !== task.targetUrl && ROLES[task.role].usesBrowser;
  if (urlChanged) updateTask(task.id, { targetUrl });
  const body = urlChanged ? `URL yang diuji sekarang: ${targetUrl}${text ? `\n\n${text}` : ""}` : text;
  scheduler.send(task.id, composeAttachmentMessage(task.id, body, attachments), { display: body, attachments });
  // Sudah terkirim: draf dibersihkan di sini, jadi simpan-otomatis yang telat tidak menghidupkannya lagi di browser lain.
  writeDraft(task.id, {});
  res.json({ ok: true });
});

tasksRouter.post("/tasks/:id/interrupt", async (req, res) => {
  await scheduler.interrupt(req.params.id);
  res.json({ ok: true, task: getTask(req.params.id) });
});

tasksRouter.post("/tasks/:id/cancel", async (req, res) => {
  await scheduler.cancel(req.params.id);
  res.json({ ok: true, task: getTask(req.params.id) });
});

/**
 * Hapus tugas beserta seluruh isi foldernya. Body `{ confirm }` harus sama persis dengan ID
 * tugas — pagar kedua di belakang dialog "ketik ID untuk mengonfirmasi" di tab Setelan.
 */
tasksRouter.delete("/tasks/:id", async (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  const confirm = typeof req.body?.confirm === "string" ? req.body.confirm.trim() : "";
  if (confirm !== task.id) {
    res.status(400).json({ error: `konfirmasi tidak cocok — ketik ${task.id}` });
    return;
  }
  try {
    res.json({ ok: true, ...(await deleteTask(task.id)) });
  } catch (error) {
    if (error instanceof DeleteTaskError) res.status(error.status).json({ error: error.message });
    else res.status(500).json({ error: (error as Error).message });
  }
});

tasksRouter.post("/tasks/:id/handoff", async (req, res) => {
  const role = typeof req.body?.role === "string" ? req.body.role : "";
  if (!isRoleId(role)) {
    res.status(400).json({ error: "bot tujuan tidak dikenal" });
    return;
  }
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : undefined;
  const choice = engineChoice(req.body);
  if (choice.error) {
    res.status(400).json({ error: choice.error });
    return;
  }
  const resolved = resolveEngine(role, choice.engine, choice.model);
  const usable = engineUsable(resolved.engine);
  if (!usable.ok) {
    res.status(409).json({ error: `${ENGINE_LABEL[resolved.engine]} belum bisa dipakai: ${usable.reason}` });
    return;
  }
  const { attachments, error } = attachmentsOf(req.params.id, req.body);
  if (error) {
    res.status(400).json({ error });
    return;
  }
  // Oper dari chat utama ke bot yang memakai browser membawa URL yang diuji dari kotak chat.
  const targetUrl = typeof req.body?.targetUrl === "string" ? req.body.targetUrl.trim() : "";
  if (targetUrl && getTask(req.params.id)) updateTask(req.params.id, { targetUrl });
  const task = await scheduler.handoff(req.params.id, role, note || undefined, resolved, attachments);
  // Draf kotak chat sudah terkirim sebagai catatan operan.
  if (task) writeDraft(task.id, {});
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json({ ok: true, task });
});

tasksRouter.post("/tasks/:id/review", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  const status = req.body?.status === "approved" ? "approved" : "changes_requested";
  const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
  const sendBack = req.body?.sendBackToAgent !== false;

  if (status === "changes_requested" && !comment) {
    res.status(400).json({ error: "komentar wajib diisi kalau meminta perbaikan" });
    return;
  }
  const blocked = status === "changes_requested" && sendBack ? scheduler.blockedReason(task) : undefined;
  if (blocked) {
    res.status(409).json({ error: `Review belum bisa dikirim ke bot: ${blocked}` });
    return;
  }

  const review = { status, comment, reviewedAt: new Date().toISOString() } as const;
  updateTask(task.id, {
    review,
    status: status === "approved" ? "done" : task.status,
    finishedAt: status === "approved" ? new Date().toISOString() : task.finishedAt,
  });

  if (status === "changes_requested" && sendBack) scheduler.sendReview(task.id, comment);
  // Tugas yang di-approve masuk report project; kurator menautkannya ke register.
  if (status === "approved") curator.schedule(task.projectId);
  res.json({ ok: true, task: getTask(task.id) });
});

/** Hanya teks report.md — dipakai baris rekap project yang dibentang, tanpa ikut menarik transcript. */
tasksRouter.get("/tasks/:id/report", (req, res) => {
  if (!getTask(req.params.id)) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  res.json({ text: readReport(req.params.id) ?? null });
});

/** Laporan tugas: putaran kerja dari report.md dan status temuan dari register. Dipoll selama tab Laporan terbuka. */
tasksRouter.get("/tasks/:id/report-view", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  try {
    const report = readReport(task.id) ?? "";
    const rounds = reportRounds(report);
    const findings = buildTaskFindings(task.id, report, readRegister(task.projectId));
    const taskIds = [...findings.opened, ...findings.resolved].flatMap(({ finding }) =>
      finding.occurrences.map((item) => item.taskId),
    );
    res.json({
      hasReport: report.trim().length > 0,
      verdict: verdictOf(report) ?? null,
      rounds,
      evidence: evidenceOrigins({ rounds, assets: assetTimes(task.id), assignments: task.assignments }),
      deletedTasks: deletedRefs(taskIds),
      ...findings,
    });
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

/** Unduhan temuan satu tugas; isinya mengikuti tab Temuan dan Resolved. */
tasksRouter.get("/tasks/:id/findings.md", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) {
    res.status(404).json({ error: "tugas tidak ditemukan" });
    return;
  }
  try {
    const markdown = renderTaskFindingsMarkdown({
      task,
      project: { name: getProject(task.projectId)?.name ?? task.projectId },
      generatedAt: new Date().toISOString(),
      ...buildTaskFindings(task.id, readReport(task.id) ?? "", readRegister(task.projectId)),
    });
    res.attachment(`temuan-${task.id}-${new Date().toLocaleDateString("sv-SE")}.md`);
    res.type("text/markdown").send(markdown);
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

/** Teks lampiran dipotong di sini supaya tab tetap enteng kalau agen menulis log besar. */
const DOC_TEXT_LIMIT = 512 * 1024;

/** Lampiran hanya dilayani kalau namanya memang ada di daftar listDocs() tugas itu. */
function docFor(id: string, raw: unknown): { path: string; abs: string } | undefined {
  if (!getTask(id) || typeof raw !== "string" || !raw) return undefined;
  const abs = resolveDoc(id, raw);
  return abs ? { path: raw, abs } : undefined;
}

tasksRouter.get("/tasks/:id/doc", (req, res) => {
  const found = docFor(req.params.id, req.query.path);
  if (!found) {
    res.status(404).json({ error: "lampiran tidak ditemukan" });
    return;
  }
  const stat = statSync(found.abs);
  const buffer = readFileSync(found.abs);
  const meta = { path: found.path, size: stat.size, mtime: stat.mtime.toISOString() };
  if (buffer.subarray(0, 8192).includes(0)) {
    res.json({ ...meta, binary: true });
    return;
  }
  res.json({
    ...meta,
    text: buffer.subarray(0, DOC_TEXT_LIMIT).toString("utf8"),
    truncated: buffer.byteLength > DOC_TEXT_LIMIT,
  });
});

tasksRouter.get("/tasks/:id/doc/raw", (req, res) => {
  const found = docFor(req.params.id, req.query.path);
  if (!found) {
    res.status(404).end();
    return;
  }
  res.download(found.abs, basename(found.path));
});

tasksRouter.get("/tasks/:id/assets/:file", (req, res) => {
  const task = getTask(req.params.id);
  // basename() mencegah path traversal lewat nama file; hanya gambar yang dilayani (sama seperti listAssets).
  const file = basename(req.params.file);
  if (!task || !isImageName(file)) {
    res.status(404).end();
    return;
  }
  const path = join(assetsDir(task.id), file);
  if (!existsSync(path)) {
    res.status(404).end();
    return;
  }
  res.sendFile(path);
});
