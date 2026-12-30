import type { StoredEvent, TaskStatus, WorkerStatus } from "./api.ts";

export function commandOf(input: unknown): string {
  const record = input as Record<string, unknown> | null;
  if (record && typeof record.command === "string") return record.command;
  if (record && typeof record.file_path === "string") return String(record.file_path);
  return JSON.stringify(input, null, 2);
}

/** Baris pertama perintah, cukup untuk satu baris UI. */
export function toolSummary(input: unknown): string {
  return commandOf(input).split("\n")[0]?.slice(0, 110) ?? "";
}

/** mcp__browser__screenshot → browser.screenshot */
export function toolLabel(name: string): string {
  return name.replace(/^mcp__([^_]+(?:_[^_]+)*)__/, (_match, server: string) => `${server}.`);
}

/** Apa yang dikerjakan sebuah tool, dalam bahasa pemilik: kata kerja + sasaran singkat (berkas, perintah, pola). */
export type ToolTitle = { verb: string; target?: string };

const TARGET_MAX = 80;

function clip(value: string): string {
  const line = value.split("\n")[0]?.trim() ?? "";
  return line.length > TARGET_MAX ? `${line.slice(0, TARGET_MAX - 1)}…` : line;
}

/** Path panjang workspace dipendekkan ke dua segmen terakhir: `/srv/app/web/activity.ts` → `web/activity.ts`. */
export function shortPath(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length <= 2 ? path : parts.slice(-2).join("/");
}

function str(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

const CORE_TOOLS: Record<string, (input: Record<string, unknown>) => ToolTitle> = {
  Read: (input) => ({ verb: "Membaca", target: pathOf(input) }),
  Write: (input) => ({ verb: "Menulis", target: pathOf(input) }),
  Edit: (input) => ({ verb: "Mengubah", target: pathOf(input) }),
  MultiEdit: (input) => ({ verb: "Mengubah", target: pathOf(input) }),
  NotebookEdit: (input) => ({ verb: "Mengubah", target: pathOf(input) }),
  Bash: (input) => ({ verb: "Menjalankan", target: textOf(input, "command") }),
  BashOutput: () => ({ verb: "Membaca output perintah" }),
  KillShell: () => ({ verb: "Menghentikan perintah" }),
  KillBash: () => ({ verb: "Menghentikan perintah" }),
  Grep: (input) => ({ verb: "Mencari", target: textOf(input, "pattern") }),
  Glob: (input) => ({ verb: "Mencari berkas", target: textOf(input, "pattern") }),
  WebFetch: (input) => ({ verb: "Membuka", target: textOf(input, "url") }),
  WebSearch: (input) => ({ verb: "Mencari di web", target: textOf(input, "query") }),
  TodoWrite: () => ({ verb: "Memperbarui daftar kerja" }),
  Task: (input) => ({ verb: "Menjalankan subagen", target: textOf(input, "description") }),
  Agent: (input) => ({ verb: "Menjalankan subagen", target: textOf(input, "description") }),
  AskUserQuestion: () => ({ verb: "Bertanya ke Anda" }),
  ExitPlanMode: () => ({ verb: "Menyerahkan rencana" }),
  Skill: (input) => ({ verb: "Memakai skill", target: textOf(input, "skill") }),
};

const BROWSER_VERBS: Record<string, string> = {
  open: "Membuka halaman",
  view: "Melihat halaman",
  snapshot: "Membaca halaman",
  batch: "Menjalankan rangkaian aksi",
  text: "Membaca teks halaman",
  screenshot: "Mengambil screenshot",
  discard_screenshot: "Membuang screenshot",
  click: "Mengklik",
  click_at: "Mengklik",
  hover: "Menyorot",
  move: "Menggerakkan kursor",
  drag: "Menyeret",
  fill: "Mengisi",
  type_text: "Mengetik",
  press: "Menekan tombol",
  select_option: "Memilih opsi",
  make_file: "Membuat berkas uji",
  upload: "Mengunggah berkas",
  scroll: "Menggulir",
  scroll_at: "Menggulir",
  wait: "Menunggu",
  network: "Memeriksa jaringan",
  console: "Membaca console",
  dialog: "Menjawab dialog",
  inspect: "Memeriksa elemen",
  tabs: "Mengelola tab browser",
  session: "Mengelola sesi login",
  close: "Menutup browser",
};

const TEAM_VERBS: Record<string, string> = {
  findings_list: "Membaca daftar temuan",
  finding_detail: "Membaca temuan",
  finding_report_fixed: "Melaporkan perbaikan temuan",
  finding_retest: "Menguji ulang temuan",
  remember: "Mencatat ke memori",
  make_file: "Membuat berkas",
  project_task: "Membaca tugas project",
  project_tasks: "Membaca daftar tugas project",
  suggest_handoff: "Mengusulkan oper",
};

/** Isian browser yang paling menjelaskan sasarannya, berurutan dari yang paling berguna. */
const BROWSER_TARGET_KEYS = ["url", "selector", "text", "key", "value", "ref", "path"];

function pathOf(input: Record<string, unknown>): string | undefined {
  const path = str(input, "file_path") ?? str(input, "notebook_path") ?? str(input, "path");
  return path ? shortPath(path) : undefined;
}

function textOf(input: Record<string, unknown>, key: string): string | undefined {
  const value = str(input, key);
  return value ? clip(value) : undefined;
}

export function toolTitle(name: string, input: unknown): ToolTitle {
  const record = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const core = CORE_TOOLS[name];
  if (core) return core(record);
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) {
    const [, server, tool] = mcp as unknown as [string, string, string];
    if (server === "browser") {
      if (tool === "batch" && Array.isArray(record.steps)) {
        return { verb: BROWSER_VERBS.batch!, target: `${record.steps.length} langkah` };
      }
      if (tool === "tabs" || tool === "session") {
        const action = str(record, "action");
        const name = str(record, "name") ?? str(record, "url");
        const detail = [action, name].filter(Boolean).join(" ");
        return { verb: BROWSER_VERBS[tool]!, target: detail ? clip(detail) : undefined };
      }
      const key = BROWSER_TARGET_KEYS.find((item) => str(record, item));
      return { verb: BROWSER_VERBS[tool] ?? `Browser · ${tool}`, target: key ? textOf(record, key) : undefined };
    }
    if (server === "team") return { verb: TEAM_VERBS[tool] ?? `Tim · ${tool}` };
    return { verb: `${server} · ${tool}` };
  }
  const fallback = str(record, "command") ?? str(record, "file_path");
  return { verb: toolLabel(name), target: fallback ? clip(fallback) : undefined };
}

/** "Membaca web/activity.ts" — satu kalimat untuk label aktivitas. */
export function toolPhrase(name: string, input: unknown): string {
  const { verb, target } = toolTitle(name, input);
  return target ? `${verb} ${target}` : verb;
}

export type Activity = {
  label: string;
  /** "waiting" = bola di tangan pemilik; yang lain agen sedang jalan. */
  tone: "active" | "waiting";
  /**
   * Awal hitungan timer, dari transcript supaya tetap benar setelah refresh. Saat agen bekerja: awal giliran
   * (bukan event terakhir), jadi timernya tidak kembali ke nol tiap tool selesai.
   */
  since?: string;
};

/** Event yang menandai turn baru: tool sebelum titik ini tidak mungkin masih berjalan. */
const TURN_BOUNDARY = new Set(["result", "handoff", "init"]);

function runningTools(events: StoredEvent[]): Array<Extract<StoredEvent, { type: "tool" }>> {
  const running: Array<Extract<StoredEvent, { type: "tool" }>> = [];
  const finished = new Set<string>();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]!;
    if (TURN_BOUNDARY.has(event.type)) break;
    if (event.type === "tool_result") finished.add(event.toolUseId);
    else if (event.type === "tool" && !finished.has(event.toolUseId)) running.push(event);
  }
  return running; // terbaru lebih dulu
}

function lastEventTime(events: StoredEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]!;
    if (event.seq > 0 && event.ts) return event.ts;
  }
  return undefined;
}

/**
 * Awal giliran yang sedang berjalan: pesan (pemilik atau sistem) atau operan terakhir. Giliran yang dimulai agen
 * sendiri (tanpa pesan) dihitung dari event pertama setelah `result` sebelumnya.
 */
export function turnStartedAt(events: StoredEvent[]): string | undefined {
  let earliest: string | undefined;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]!;
    if (event.seq <= 0 || !event.ts) continue;
    if (event.type === "user" || event.type === "handoff") return event.ts;
    if (event.type === "result") return earliest;
    earliest = event.ts;
  }
  return earliest;
}

/**
 * Apa yang sedang dilakukan agen, diturunkan dari keadaan yang sudah ada. "Berpikir" sengaja bukan
 * dari thinking_delta: model bisa saja tidak mengirim isi pikirannya, dan justru jeda itu yang
 * terlihat seperti macet.
 */
export function deriveActivity(input: {
  status: WorkerStatus;
  taskStatus?: TaskStatus;
  streaming: boolean;
  events: StoredEvent[];
}): Activity | undefined {
  const { status, taskStatus, streaming, events } = input;
  const last = lastEventTime(events);

  if (status === "waiting") return { label: "Menunggu keputusan Anda", tone: "waiting", since: last };
  if (status === "starting") return { label: "Menyiapkan agen…", tone: "active", since: turnStartedAt(events) ?? last };
  if (status === "idle" && taskStatus === "queued") return { label: "Mengantre giliran…", tone: "active", since: last };
  if (status !== "working") return undefined;

  const since = turnStartedAt(events) ?? last;
  const tools = runningTools(events);
  const newest = tools[0];
  if (newest) {
    // Perintahnya sudah terlihat di kartu tool di thread; di sini cukup kalimat singkatnya.
    const others = tools.length - 1;
    return {
      label: `${toolPhrase(newest.name, newest.input)}${others > 0 ? ` +${others} lainnya` : ""}…`,
      tone: "active",
      since,
    };
  }
  if (streaming) return { label: "Menulis jawaban…", tone: "active", since };
  return { label: "Berpikir…", tone: "active", since };
}

/**
 * Penanda aktivitas di ekor thread: tampil selama bot bekerja tapi belum mengeluarkan teks/pikiran (ekor live kosong),
 * supaya thread tidak kosong menunggu balasan pertama. "Menunggu keputusan" sudah punya kartunya sendiri di thread.
 */
export function showThreadActivity(activity: Activity | undefined, hasLiveTail: boolean, disconnected: boolean): boolean {
  return activity?.tone === "active" && !hasLiveTail && !disconnected;
}

/** 42 dtk · 1 mnt 48 dtk · 12 mnt · 1 jam 5 mnt. Detik hanya ditampilkan selama masih bermakna (< 10 menit). */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} dtk`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 10) return seconds % 60 === 0 ? `${minutes} mnt` : `${minutes} mnt ${seconds % 60} dtk`;
  if (minutes < 60) return `${minutes} mnt`;
  return `${Math.floor(minutes / 60)} jam ${minutes % 60} mnt`;
}

/** Jumlah token ringkas: 950, 12k, 620k, 1M, 1.5M. */
export function formatTokens(tokens: number): string {
  if (tokens < 1_000) return String(tokens);
  if (tokens < 999_500) return `${Math.round(tokens / 1_000)}k`;
  return `${Number((tokens / 1_000_000).toFixed(1))}M`;
}
