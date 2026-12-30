import { engineUsable } from "../accounts/index.ts";
import { evaluateCostGuardrail } from "../analytics.ts";
import { control } from "../browser/control.ts";
import { closeBrowserFor } from "../browser/mcp.ts";
import { CONFIG } from "../config.ts";
import { composeHandoffMessage, composeOpeningMessage, composeReviewMessage } from "../messages.ts";
import { isWriteWorkspaceRole, roleOrFallback } from "../roles.ts";
import { defaultEngineFor, defaultModeFor, guardrailsSettings, modelSetting } from "../settings.ts";
import {
  ACTIVE_STATUSES,
  activeTasks,
  addAssignment,
  composeAttachmentMessage,
  currentAssignment,
  engineOf,
  extractHandoffSummary,
  getTask,
  hasHandoffSummary,
  patchAssignment,
  recordCheckpoint,
  recordSessionCost,
  updateTask,
  type Task,
} from "../tasks.ts";
import type { AutonomyMode, ContextUsage, EngineId, RoleId, WorkerStatus } from "../types.ts";
import { captureCheckpoint } from "../worktree.ts";
import { bus } from "./bus.ts";
import type { AgentRunner, RunnerFactory } from "./runner-api.ts";
import { TaskRunner, type RunnerHooks, type TurnOutcome } from "./runner.ts";
import { Semaphore } from "./semaphore.ts";

type WorkspaceLock = { busy: boolean; waiters: Array<() => void> };

const ENGINE_LABEL: Record<EngineId, string> = { claude: "Claude", antigravity: "Gemini", opencode: "OpenCode" };

/**
 * Mesin & model untuk penugasan baru: pilihan eksplisit, atau bawaan bot di Pengaturan. Model
 * dicatat di penugasan supaya mengganti Pengaturan tidak mengubah tugas yang sudah jalan; kosong =
 * `.env` (Claude) atau bawaan akun agy (Gemini) saat runner dimulai.
 */
export function resolveEngine(role: RoleId, engine?: EngineId, model?: string): { engine: EngineId; model?: string } {
  const chosen = engine ?? defaultEngineFor(role);
  return { engine: chosen, model: model || modelSetting(role, chosen) };
}

class Scheduler {
  private readonly runners = new Map<string, AgentRunner>();
  /** Mesin selain Claude didaftarkan modulnya sendiri, supaya scheduler tidak mengimpor kodenya. */
  private readonly factories: Partial<Record<EngineId, RunnerFactory>> = {
    claude: ({ taskId, role, hooks, sessionId, mode, model }) => new TaskRunner(taskId, role, hooks, sessionId, mode, model),
  };
  private readonly slots = new Semaphore(CONFIG.maxConcurrentAgents);
  /** Satu kunci per folder workspace: dua project dengan folder berbeda boleh menulis bersamaan. */
  private readonly workspaceLocks = new Map<string, WorkspaceLock>();

  // ---------- kunci & slot ----------

  private lockFor(dir: string): WorkspaceLock {
    let lock = this.workspaceLocks.get(dir);
    if (!lock) {
      lock = { busy: false, waiters: [] };
      this.workspaceLocks.set(dir, lock);
    }
    return lock;
  }

  private async acquireWorkspace(dir: string): Promise<void> {
    const lock = this.lockFor(dir);
    if (!lock.busy) {
      lock.busy = true;
      return;
    }
    await new Promise<void>((resolve) => lock.waiters.push(resolve));
  }

  private releaseWorkspace(dir: string): void {
    const lock = this.lockFor(dir);
    const next = lock.waiters.shift();
    if (next) next();
    else lock.busy = false;
  }

  /**
   * Kunci workspace terpisah dari slot. Runner mengambil kunci dulu, baru slot — tugas kode yang
   * menunggu gilirannya tidak menahan slot yang bisa dipakai tugas QA. Kunci dipegang sepanjang
   * turn, termasuk saat menunggu keputusan owner (slotnya dilepas).
   *
   * Bebas deadlock: tidak ada jalur yang meminta kunci sambil memegang slot.
   */
  private lockWorkspace = async (role: RoleId, dir: string): Promise<(() => void) | undefined> => {
    if (!isWriteWorkspaceRole(role)) return undefined;
    // Folder dari runner (cwd sesi yang hidup) dan ditangkap di sini: tugas yang dipindah project di
    // tengah turn tetap mengunci dan melepas folder yang benar-benar ditulis CLI.
    await this.acquireWorkspace(dir);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseWorkspace(dir);
    };
  };

  /** Slot agen untuk pekerjaan di luar tugas (kurator), supaya ikut batas MAX_CONCURRENT_AGENTS. */
  acquireSlot(): Promise<() => void> {
    return this.slots.acquire();
  }

  // ---------- runner ----------

  registerEngine(engine: EngineId, factory: RunnerFactory): void {
    this.factories[engine] = factory;
  }

  private runnerFor(task: Task): AgentRunner {
    const assignment = currentAssignment(task);
    const engine = engineOf(assignment);
    const existing = this.runners.get(task.id);
    if (existing && existing.role === task.role && existing.engine === engine) return existing;
    if (existing) void existing.close();

    const factory = this.factories[engine];
    if (!factory) throw new Error(`mesin ${engine} belum tersedia di server ini`);
    const hooks = {
      acquire: () => this.slots.acquire(),
      lockWorkspace: (role, dir) => this.lockWorkspace(role, dir),
      onBeforeTurn: async (taskId, role, dir, mode) => {
        if (!isWriteWorkspaceRole(role) || mode === "readonly") return;
        const current = getTask(taskId);
        const turnNo = (current?.checkpoints?.length ?? 0) + 1;
        const label = `Sebelum giliran #${turnNo} (${roleOrFallback(role).title})`;
        const cp = await captureCheckpoint(dir, { role, label }).catch(() => undefined);
        if (cp) recordCheckpoint(taskId, cp);
      },
      onSession: (taskId, sessionId) => {
        patchAssignment(taskId, { sessionId });
      },
      onCost: (taskId, sessionId, totalUsd, options) => {
        const delta = recordSessionCost(taskId, sessionId, totalUsd, options);
        this.checkCostGuardrail(taskId);
        return delta;
      },
      onStatus: (taskId, status) => this.onStatus(taskId, status),
      onTurnEnd: (taskId, outcome) => this.onTurnEnd(taskId, outcome),
      onIdleShutdown: (taskId) => this.onIdleShutdown(taskId),
      onContext: (taskId: string, usage: ContextUsage) => {
        patchAssignment(taskId, { context: { ...usage, at: new Date().toISOString() } });
      },
    } satisfies RunnerHooks;
    const runner = factory({
      taskId: task.id,
      role: task.role,
      hooks,
      sessionId: assignment.sessionId,
      mode: task.mode ?? defaultModeFor(task.role),
      model: assignment.model,
    });

    this.runners.set(task.id, runner);
    return runner;
  }

  getRunner(taskId: string): AgentRunner | undefined {
    return this.runners.get(taskId);
  }

  findRunnerWithRequest(requestId: string): AgentRunner | undefined {
    return [...this.runners.values()].find((runner) => runner.hasRequest(requestId));
  }

  // ---------- transisi status tugas ----------

  private onStatus(taskId: string, status: WorkerStatus): void {
    const task = getTask(taskId);
    if (!task || task.status === "cancelled" || task.status === "done") return;
    if (status === "working" || status === "starting") {
      updateTask(taskId, { status: "running", startedAt: task.startedAt ?? new Date().toISOString() });
    } else if (status === "waiting") {
      updateTask(taskId, { status: "waiting" });
    } else if (status === "idle" && task.status === "waiting") {
      // Permintaan persetujuannya hilang (sesi ditutup / idle shutdown) — jangan
      // tinggalkan tugas menggantung di "butuh Anda" selamanya.
      updateTask(taskId, { status: "needs_review" });
    }
  }

  /** Sesi idle sudah ditutup; tugas yang tidak aktif lagi tidak perlu menahan runner (dan browsernya). */
  private onIdleShutdown(taskId: string): void {
    const runner = this.runners.get(taskId);
    const task = getTask(taskId);
    if (!runner || !task || ACTIVE_STATUSES.includes(task.status)) return;
    this.runners.delete(taskId);
    void runner.close();
  }

  /**
   * Periksa batas biaya tugas: jika melampaui guardrail, jeda tugas & minta konfirmasi owner. Selama masih dijeda, biaya
   * yang tetap naik berarti pesan antrean sudah jalan lagi: dihentikan lagi, tanpa mengulang catatannya.
   */
  private checkCostGuardrail(taskId: string): void {
    const task = getTask(taskId);
    if (!task) return;
    const paused = task.guardrailPause?.kind === "cost" ? task.guardrailPause : undefined;
    const verdict = evaluateCostGuardrail(task, guardrailsSettings());
    if (!verdict.triggered || (paused && verdict.actual <= paused.actual)) return;
    const at = new Date().toISOString();
    updateTask(taskId, {
      guardrailPause: { kind: "cost", limit: verdict.limit, actual: verdict.actual, at },
    });
    if (!paused) bus.emit(taskId, task.role, {
      type: "notice",
      text: `Guardrail biaya tercapai ($${verdict.actual.toFixed(2)} / batas $${verdict.limit.toFixed(2)}) — giliran dijeda agar biaya tetap terkendali. Klik “Lanjutkan” jika ingin menambah batas biaya.`,
    });
    const runner = this.runners.get(taskId);
    if (runner && (runner.status === "working" || runner.status === "starting")) {
      void runner.interrupt();
    }
  }

  /** Biaya sudah dicatat runner lewat `onCost` (selisih total sesi), bukan di sini. */
  private onTurnEnd(taskId: string, outcome: TurnOutcome): void {
    const task = getTask(taskId);
    if (!task) return;
    // Turn yang dimulai CLI sendiri (mis. job Bash background selesai) tidak membuka lagi tugas yang
    // sudah Anda setujui atau batalkan.
    if (outcome.background && (task.status === "done" || task.status === "cancelled")) return;
    const maxTurnsLimit = guardrailsSettings().maxTurnsPerRun;
    const hitMaxTurns = outcome.subtype === "error_max_turns" && maxTurnsLimit > 0;
    // Stop dari owner atau jeda guardrail berakhir dengan result error — bukan kegagalan sistem.
    const failed = outcome.isError && !outcome.interrupted && !hitMaxTurns && !task.guardrailPause;
    if (task.status !== "cancelled") {
      const title = roleOrFallback(task.role).title;
      bus.publishAttention({
        kind: failed ? "failed" : "needs_review",
        taskId,
        role: task.role,
        title: failed
          ? `${title} gagal menyelesaikan ${taskId}`
          : hitMaxTurns
            ? `${title} dijeda (batas ${maxTurnsLimit} turn) — ${taskId}`
            : outcome.interrupted
              ? `${title} dihentikan — ${taskId}`
              : `${title} selesai — ${taskId} perlu dibaca`,
        detail: task.title,
        at: new Date().toISOString(),
        // Stop dari Anda sendiri, atau pesan berikutnya langsung jalan: tidak perlu notifikasi.
        ...(outcome.interrupted || outcome.followUp ? { silent: true } : {}),
      });
    }

    // Ringkasan dan status ditulis sekali; turn yang terpotong bukan ringkasan serah terima. Turn yang
    // dimulai CLI ("Build selesai.") baru menggantikannya kalau ia menulis bagian serah terima sendiri.
    const patch: Partial<Task> = {};
    // Pesan berikutnya sudah antre: tugas tidak dijeda, jadi tidak ada yang perlu dilanjutkan.
    if (hitMaxTurns && !outcome.followUp) {
      patch.guardrailPause = {
        kind: "turns",
        limit: maxTurnsLimit,
        actual: maxTurnsLimit,
        at: new Date().toISOString(),
      };
      bus.emit(taskId, task.role, {
        type: "notice",
        text: `Guardrail batas langkah tercapai (${maxTurnsLimit} turn per giliran) — tugas dijeda untuk peninjauan. Klik “Lanjutkan” bila pekerjaan masih perlu diteruskan.`,
      });
    }
    if (!outcome.interrupted && outcome.lastText.trim() && (!outcome.background || hasHandoffSummary(outcome.lastText))) {
      const assignments = [...task.assignments];
      const last = assignments[assignments.length - 1];
      if (last) {
        assignments[assignments.length - 1] = { ...last, summary: extractHandoffSummary(outcome.lastText) };
        patch.assignments = assignments;
      }
    }
    if (task.status !== "cancelled" && !outcome.followUp) {
      patch.status = failed ? "failed" : "needs_review";
      patch.finishedAt = new Date().toISOString();
    }
    if (Object.keys(patch).length > 0) updateTask(taskId, patch);
  }

  // ---------- perintah ----------

  /**
   * Alasan tugas ini tidak bisa dijalankan sekarang: akun penyedia mesinnya belum ada di app atau
   * perlu login ulang. Route menolak permintaan dengan alasan ini (409) sebelum memanggil perintah.
   */
  blockedReason(task: Task): string | undefined {
    const usable = engineUsable(engineOf(currentAssignment(task)));
    return usable.ok ? undefined : usable.reason;
  }

  /**
   * Tugas baru: kirim pesan pembuka dan biarkan antrean yang mengatur gilirannya. Lampiran pesan
   * pertama dari chat utama ikut ditulis di pesan pembuka.
   */
  start(task: Task, attachments: string[] = []): void {
    const current = task.pendingStart ? (updateTask(task.id, { pendingStart: undefined }) ?? task) : task;
    this.runnerFor(current).send(composeAttachmentMessage(current.id, composeOpeningMessage(current), attachments), {
      display: current.description || current.title,
      from: "owner",
      attachments,
    });
  }

  send(taskId: string, text: string, options?: { display?: string; from?: "owner" | "system"; attachments?: string[] }): boolean {
    const task = getTask(taskId);
    if (!task) return false;
    // Tugas yang sedang jalan atau menunggu keputusan tetap di statusnya; pesannya masuk antrean runner.
    // Pesan baru mengakhiri jeda guardrail. Batas biayanya tidak ikut naik: begitu biaya dilaporkan dan masih di atas batas,
    // tugas dijeda lagi. Tanpa ini jeda lama menutupi pemeriksaan berikutnya dan kegagalan sesudahnya.
    const patch: Partial<Task> = {
      ...(task.guardrailPause ? { guardrailPause: undefined } : {}),
      ...(ACTIVE_STATUSES.includes(task.status) ? {} : { status: "queued" as const, finishedAt: undefined }),
    };
    if (Object.keys(patch).length > 0) updateTask(taskId, patch);
    this.runnerFor(task).send(text, options);
    return true;
  }

  /** Ganti mode otonomi satu tugas; berlaku seketika kalau agennya sedang hidup. */
  async setMode(taskId: string, mode: AutonomyMode): Promise<Task | undefined> {
    const task = updateTask(taskId, { mode });
    await this.runners.get(taskId)?.setMode(mode);
    return task;
  }

  async interrupt(taskId: string): Promise<void> {
    const runner = this.runners.get(taskId);
    await runner?.interrupt();
    // Pesan yang dikirim tepat setelah Stop mungkin sudah jalan lagi — statusnya jangan ditimpa.
    if (runner && runner.status !== "idle") return;
    const task = getTask(taskId);
    if (task && (task.status === "running" || task.status === "waiting" || task.status === "queued")) {
      updateTask(taskId, { status: "needs_review" });
    }
  }

  async cancel(taskId: string): Promise<void> {
    const runner = this.runners.get(taskId);
    if (runner) {
      await runner.interrupt();
      await runner.close();
      this.runners.delete(taskId);
    }
    updateTask(taskId, { status: "cancelled", finishedAt: new Date().toISOString() });
  }

  /**
   * Lepas semua yang masih hidup untuk tugas ini — agen, browser QA, kendali owner — tanpa
   * mengubah statusnya. Dipakai sebelum tugas dihapus.
   */
  async dispose(taskId: string): Promise<void> {
    const runner = this.runners.get(taskId);
    if (runner) {
      await runner.interrupt();
      await runner.close();
      this.runners.delete(taskId);
    }
    // Runner sudah menutup browsernya; ini untuk sesi yang hidup tanpa runner (mis. setelah oper).
    await closeBrowserFor(taskId);
    control.release(taskId, undefined, "Tugas dihapus.");
  }

  /** Oper tugas ke bot lain: runner lama ditutup, bot baru dapat konteks lengkap. */
  async handoff(
    taskId: string,
    role: RoleId,
    note?: string,
    choice: { engine?: EngineId; model?: string } = {},
    attachments: string[] = [],
  ): Promise<Task | undefined> {
    const before = getTask(taskId);
    if (!before) return undefined;
    const previous = currentAssignment(before);
    const next = resolveEngine(role, choice.engine, choice.model);

    const runner = this.runners.get(taskId);
    if (runner) {
      await runner.interrupt();
      await runner.close();
      this.runners.delete(taskId);
    }

    bus.emit(taskId, before.role, {
      type: "handoff",
      from: before.role,
      to: role,
      note,
      fromEngine: engineOf(previous),
      toEngine: next.engine,
    });
    const task = addAssignment(taskId, role, note, next.engine, next.model);
    if (!task) return undefined;

    // Jika tugas punya pipeline dan operan sesuai dengan tahap berikutnya, majukan indeks tahap otomatis.
    if (task.pipeline && task.pipeline.steps[task.pipeline.current + 1]?.role === role) {
      updateTask(taskId, {
        pipeline: { ...task.pipeline, current: task.pipeline.current + 1 },
        guardrailPause: undefined,
      });
    } else if (task.guardrailPause) {
      updateTask(taskId, { guardrailPause: undefined });
    }

    // Label mesin hanya kalau berbeda dari Claude atau berganti: operan biasa tetap seperti dulu.
    const showEngine = next.engine !== "claude" || engineOf(previous) !== next.engine;
    const target = `${roleOrFallback(role).title}${showEngine ? ` (${ENGINE_LABEL[next.engine]})` : ""}`;
    this.runnerFor(task).send(composeAttachmentMessage(task.id, composeHandoffMessage(task, previous, note), attachments), {
      display: `Dioper ke ${target}${note ? ` — ${note}` : ""}`,
      from: "system",
      attachments,
    });
    return task;
  }

  /** Review "perlu perbaikan" dikirim sebagai pesan lanjutan ke bot yang memegang. */
  sendReview(taskId: string, comment: string): boolean {
    const task = getTask(taskId);
    if (!task) return false;
    return this.send(taskId, composeReviewMessage(task, comment), {
      display: `Review: perlu perbaikan — ${comment}`,
      from: "owner",
    });
  }

  /** Lanjutkan tugas setelah dijeda guardrail biaya/turn dengan kelonggaran batas biaya baru. */
  continueAfterGuardrail(
    taskId: string,
    options: { extraCostUsd?: number; message?: string } = {},
  ): Task | undefined {
    const task = getTask(taskId);
    if (!task) return undefined;
    const guardrails = guardrailsSettings();
    const patch: Partial<Task> = { guardrailPause: undefined };
    if (task.guardrailPause?.kind === "cost" || (options.extraCostUsd && options.extraCostUsd > 0)) {
      const increment = options.extraCostUsd && options.extraCostUsd > 0 ? options.extraCostUsd : guardrails.maxTaskCostUsd || 2;
      const base = Math.max(task.costUsd, task.costCapOverrideUsd ?? guardrails.maxTaskCostUsd ?? 0);
      patch.costCapOverrideUsd = Number((base + increment).toFixed(2));
    }
    const updated = updateTask(taskId, patch);
    if (!updated) return undefined;
    const prompt = options.message?.trim() || "Owner mengizinkan melanjutkan pekerjaan dari titik terakhir. Lanjutkan hingga tuntas.";
    this.send(taskId, prompt, {
      display: patch.costCapOverrideUsd
        ? `Dilanjutkan oleh owner (batas biaya baru: $${patch.costCapOverrideUsd.toFixed(2)})`
        : "Dilanjutkan oleh owner setelah jeda batas langkah",
      from: "owner",
    });
    return getTask(taskId);
  }

  /**
   * Setelah server dimulai ulang: lanjutkan tugas yang sempat berjalan. Tugas yang akun mesinnya
   * belum siap tidak dijalankan: statusnya jadi "perlu review" dengan catatan, dan pemilik cukup
   * mengirim pesan setelah akunnya ditambahkan untuk melanjutkan.
   */
  resumePending(): number {
    let resumed = 0;
    for (const task of activeTasks()) {
      const assignment = currentAssignment(task);
      const blocked = this.blockedReason(task);
      if (blocked) {
        updateTask(task.id, { status: "needs_review" });
        bus.emit(task.id, task.role, {
          type: "notice",
          text: `Tugas tidak dilanjutkan setelah server dimulai ulang: ${blocked}. Kirim pesan untuk melanjutkan setelah akunnya siap.`,
        });
        continue;
      }
      updateTask(task.id, { status: "queued" });
      const fresh = getTask(task.id);
      if (!fresh) continue;
      if (assignment.sessionId) {
        this.runnerFor(fresh).send(
          "Server sempat berhenti di tengah pekerjaan. Lanjutkan tugas ini dari titik terakhir; kalau sudah selesai, cukup tutup dengan ringkasan serah terima.",
          { display: "Melanjutkan setelah server dimulai ulang", from: "system" },
        );
      } else {
        this.start(fresh);
      }
      resumed += 1;
    }
    return resumed;
  }

  stats(): { inUse: number; max: number; runners: number; workspaceBusy: boolean } {
    return {
      inUse: this.slots.inUse,
      max: CONFIG.maxConcurrentAgents,
      runners: this.runners.size,
      workspaceBusy: [...this.workspaceLocks.values()].some((lock) => lock.busy),
    };
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.runners.values()].map((runner) => runner.close()));
    this.runners.clear();
  }
}

export const scheduler = new Scheduler();
