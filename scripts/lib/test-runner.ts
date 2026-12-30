/**
 * Inti murni (dapat diuji deterministik) untuk runner test gabungan `scripts/check-all.ts`:
 * katalog suite deterministik non-LLM, parser argumen CLI, seleksi suite + deteksi Chromium,
 * worker pool paralel berbatas konkurensi + fail-fast, dan pemformatan ringkasan.
 */

export type TestCategory = "unit" | "browser";

export type TestSuite = {
  name: string;
  script: string;
  category: TestCategory;
  /** Membutuhkan `dist/` terbaru (`vite build`) sebelum dijalankan. */
  needsBuild?: boolean;
  /** Timeout per suite dalam ms (bawaan 60 detik untuk unit, 120 detik untuk browser). */
  timeoutMs?: number;
};

/**
 * Seluruh suite deterministik non-LLM yang berjalan mandiri (sandbox terisolasi / pure unit).
 * Catatan pengecualian:
 * - `check:auth`, `check:mcp` → memanggil API Claude sungguhan (LLM).
 * - `gate:suggest`, `gate:recap`, `gate:register`, `gate:task-report` → butuh server hidup & ID tugas nyata.
 * - `check:refactor` → meta-wrapper lama yang kini tercakup utuh oleh `check:all`.
 */
export const ALL_SUITES: readonly TestSuite[] = [
  // ---------- Unit & HTTP sandboxed (tanpa Chromium, tanpa LLM) ----------
  { name: "policy", script: "scripts/check-policy.ts", category: "unit" },
  { name: "roles", script: "scripts/check-roles.ts", category: "unit" },
  { name: "approvals", script: "scripts/check-approvals.ts", category: "unit" },
  { name: "activity", script: "scripts/check-activity.ts", category: "unit" },
  { name: "thread-items", script: "scripts/check-thread-items.ts", category: "unit" },
  { name: "thread-scroll", script: "scripts/check-thread-scroll.ts", category: "unit" },
  { name: "text-quote", script: "scripts/check-text-quote.ts", category: "unit" },
  { name: "escape-stop", script: "scripts/check-escape-stop.ts", category: "unit" },
  { name: "sidebar", script: "scripts/check-sidebar.ts", category: "unit" },
  { name: "tokens", script: "scripts/check-tokens.ts", category: "unit" },
  { name: "tabs", script: "scripts/check-tabs.ts", category: "unit" },
  { name: "tooltip", script: "scripts/check-tooltip.ts", category: "unit" },
  { name: "inbox", script: "scripts/check-inbox.tsx", category: "unit" },
  { name: "active", script: "scripts/check-active.tsx", category: "unit" },
  { name: "analytics", script: "scripts/check-analytics.ts", category: "unit" },
  { name: "task-header", script: "scripts/check-task-header.ts", category: "unit" },
  { name: "task-chat", script: "scripts/check-task-chat.tsx", category: "unit" },
  { name: "task-tabs", script: "scripts/check-task-tabs.ts", category: "unit" },
  { name: "palette", script: "scripts/check-palette.ts", category: "unit" },
  { name: "project-page", script: "scripts/check-project-page.ts", category: "unit" },
  { name: "settings-tabs", script: "scripts/check-settings-tabs.ts", category: "unit" },
  { name: "markdown-editor", script: "scripts/check-markdown-editor.ts", category: "unit" },
  { name: "type-scale", script: "scripts/check-type-scale.ts", category: "unit" },
  { name: "page-header", script: "scripts/check-page-header.tsx", category: "unit" },
  { name: "button", script: "scripts/check-button.ts", category: "unit" },
  { name: "clipboard", script: "scripts/check-clipboard.ts", category: "unit" },
  { name: "notifications", script: "scripts/check-notifications.ts", category: "unit" },
  { name: "finding-board", script: "scripts/check-finding-board.ts", category: "unit" },
  { name: "findings", script: "scripts/check-findings-flow.ts", category: "unit" },
  { name: "curator", script: "scripts/check-curator-manual.ts", category: "unit" },
  { name: "evidence", script: "scripts/check-evidence.ts", category: "unit" },
  { name: "runner", script: "scripts/check-runner.ts", category: "unit" },
  { name: "realtime", script: "scripts/check-realtime.ts", category: "unit" },
  { name: "diff", script: "scripts/check-diff.ts", category: "unit" },
  { name: "delete", script: "scripts/check-delete.ts", category: "unit" },
  { name: "chat-tasks", script: "scripts/check-chat-tasks.ts", category: "unit" },
  { name: "acp", script: "scripts/check-acp.ts", category: "unit", timeoutMs: 90_000 },
  { name: "opencode", script: "scripts/check-opencode.ts", category: "unit", timeoutMs: 90_000 },
  { name: "accounts", script: "scripts/check-accounts.ts", category: "unit" },
  { name: "usage", script: "scripts/check-usage.ts", category: "unit" },
  { name: "mjpeg", script: "scripts/check-mjpeg.ts", category: "unit" },
  { name: "optimizations", script: "scripts/check-optimizations.ts", category: "unit" },
  { name: "quick-wins", script: "scripts/check-quick-wins.ts", category: "unit" },
  { name: "point2", script: "scripts/check-point2.ts", category: "unit" },
  { name: "point3", script: "scripts/check-point3.ts", category: "unit" },
  { name: "point4", script: "scripts/check-point4.ts", category: "unit" },
  { name: "gate:report", script: "scripts/gates/report-sections.ts", category: "unit" },

  // ---------- Browser deterministik (Chromium Playwright, tanpa LLM) ----------
  { name: "browser", script: "scripts/check-browser.ts", category: "browser", timeoutMs: 120_000 },
  { name: "browser-v2", script: "scripts/check-browser-v2.ts", category: "browser", timeoutMs: 120_000 },
  { name: "browser-v3", script: "scripts/check-browser-v3.ts", category: "browser", timeoutMs: 120_000 },
  { name: "pdf", script: "scripts/check-pdf.ts", category: "browser", timeoutMs: 60_000 },
  { name: "live", script: "scripts/check-live.ts", category: "browser", timeoutMs: 120_000 },
  { name: "control", script: "scripts/check-control.ts", category: "browser", timeoutMs: 120_000 },
  { name: "actions", script: "scripts/check-actions.ts", category: "browser", timeoutMs: 120_000 },
  { name: "mcp-http", script: "scripts/check-mcp-http.ts", category: "browser", timeoutMs: 120_000 },
  { name: "refactor-ui", script: "scripts/check-refactor-ui.ts", category: "browser", needsBuild: true, timeoutMs: 120_000 },
  { name: "kanban", script: "scripts/check-kanban.ts", category: "browser", needsBuild: true, timeoutMs: 120_000 },
];

export const EXCLUDED_SUITES: ReadonlyArray<{ name: string; reason: string }> = [
  { name: "check:auth", reason: "memanggil API Claude sungguhan (LLM)" },
  { name: "check:mcp", reason: "memanggil API Claude sungguhan (LLM)" },
  { name: "gate:suggest", reason: "butuh server hidup & data tugas nyata" },
  { name: "gate:recap", reason: "butuh server hidup & data project nyata" },
  { name: "gate:register", reason: "butuh server hidup & data register nyata" },
  { name: "gate:task-report", reason: "butuh server hidup & data tugas nyata" },
  { name: "check:refactor", reason: "meta-wrapper lama; semua isinya sudah masuk check:all" },
];

export type RunnerMode = "auto" | "unit" | "browser";

export type RunnerOptions = {
  mode: RunnerMode;
  filters: string[];
  concurrency: number;
  failFast: boolean;
  strictBrowser: boolean;
  typecheck: boolean;
  build: boolean;
  list: boolean;
  verbose: boolean;
  help: boolean;
};

export function clampConcurrency(value: number): number {
  if (!Number.isFinite(value)) return 4;
  return Math.max(1, Math.min(16, Math.round(value)));
}

export function parseRunnerArgs(argv: string[], defaultConcurrency = 4): RunnerOptions {
  const opts: RunnerOptions = {
    mode: "auto",
    filters: [],
    concurrency: clampConcurrency(defaultConcurrency),
    failFast: false,
    strictBrowser: false,
    typecheck: true,
    build: true,
    list: false,
    verbose: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--unit" || arg === "--only=unit") {
      opts.mode = "unit";
    } else if (arg === "--browser" || arg === "--only=browser") {
      opts.mode = "browser";
    } else if (arg === "--all" || arg === "--include-browser" || arg === "--only=all") {
      opts.mode = "auto";
    } else if (arg === "--strict-browser") {
      opts.strictBrowser = true;
    } else if (arg === "--fail-fast" || arg === "--bail") {
      opts.failFast = true;
    } else if (arg === "--no-typecheck") {
      opts.typecheck = false;
    } else if (arg === "--no-build") {
      opts.build = false;
    } else if (arg === "--list" || arg === "-l") {
      opts.list = true;
    } else if (arg === "--verbose" || arg === "-v") {
      opts.verbose = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg.startsWith("--filter=")) {
      opts.filters.push(...arg.slice("--filter=".length).split(",").map((s) => s.trim()).filter(Boolean));
    } else if ((arg === "--filter" || arg === "-f") && argv[i + 1]) {
      i += 1;
      opts.filters.push(...argv[i]!.split(",").map((s) => s.trim()).filter(Boolean));
    } else if (arg.startsWith("--concurrency=")) {
      opts.concurrency = clampConcurrency(Number(arg.slice("--concurrency=".length)));
    } else if ((arg === "--concurrency" || arg === "-j") && argv[i + 1]) {
      i += 1;
      opts.concurrency = clampConcurrency(Number(argv[i]!));
    } else if (arg.startsWith("-j") && /^\d+$/.test(arg.slice(2))) {
      opts.concurrency = clampConcurrency(Number(arg.slice(2)));
    } else if (!arg.startsWith("-")) {
      opts.filters.push(arg.trim());
    }
  }
  return opts;
}

export type SuiteSelection = {
  toRun: TestSuite[];
  skipped: Array<{ suite: TestSuite; reason: string }>;
};

export function selectSuites(
  suites: readonly TestSuite[],
  input: { mode: RunnerMode; filters: string[]; chromiumAvailable: boolean },
): SuiteSelection {
  const needles = input.filters.map((f) => f.toLowerCase()).filter(Boolean);
  const matchesFilter = (suite: TestSuite): boolean =>
    needles.length === 0 ||
    needles.some((needle) => suite.name.toLowerCase().includes(needle) || suite.script.toLowerCase().includes(needle));

  const toRun: TestSuite[] = [];
  const skipped: Array<{ suite: TestSuite; reason: string }> = [];

  for (const suite of suites) {
    if (!matchesFilter(suite)) continue;
    if (input.mode === "unit" && suite.category !== "unit") continue;
    if (input.mode === "browser" && suite.category !== "browser") continue;

    if (suite.category === "browser" && !input.chromiumAvailable) {
      skipped.push({
        suite,
        reason: "Chromium Playwright belum terpasang (jalankan `bunx playwright install chromium`)",
      });
      continue;
    }
    toRun.push(suite);
  }

  return { toRun, skipped };
}

/**
 * Jalankan daftar tugas secara paralel dengan batas konkurensi maksimum `concurrency`.
 * Menjaga urutan hasil mengikuti urutan masukan; dengan `failFast: true` menghentikan
 * penjadwalan item baru begitu ada item gagal.
 */
export async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  options: { failFast?: boolean; isFailure?: (result: R) => boolean } = {},
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(clampConcurrency(concurrency), items.length));
  const results: Array<R | undefined> = new Array(items.length);
  let cursor = 0;
  let aborted = false;

  const runWorker = async (): Promise<void> => {
    while (true) {
      if (aborted) return;
      const idx = cursor;
      if (idx >= items.length) return;
      cursor += 1;
      const result = await worker(items[idx]!, idx);
      results[idx] = result;
      if (options.failFast && options.isFailure?.(result)) {
        aborted = true;
        return;
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results.filter((item): item is R => item !== undefined);
}

export type SuiteRunResult = {
  suite: TestSuite;
  ok: boolean;
  skipped?: boolean;
  skipReason?: string;
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
};

export function formatDuration(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  return `${(ms / 1_000).toFixed(2)}s`;
}

export function formatSummary(results: readonly SuiteRunResult[], wallMs: number): string {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let cumulativeMs = 0;
  for (const r of results) {
    if (r.skipped) {
      skipped += 1;
    } else {
      cumulativeMs += r.durationMs;
      if (r.ok) passed += 1;
      else failed += 1;
    }
  }
  const speedup = wallMs > 0 && cumulativeMs > wallMs ? ` (${(cumulativeMs / wallMs).toFixed(1)}× paralel)` : "";
  const parts = [`${passed} lulus`, `${failed} gagal`];
  if (skipped > 0) parts.push(`${skipped} dilewati`);
  return `Ringkasan check:all — ${parts.join(", ")} · waktu ${formatDuration(wallMs)}${speedup}`;
}
