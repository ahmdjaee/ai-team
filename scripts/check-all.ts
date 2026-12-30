/**
 * Runner test gabungan paralel untuk seluruh pengujian deterministik non-LLM AI Team.
 *
 * Pemakaian:
 *   bun run check:all                       # typecheck + semua suite unit + browser (bila Chromium tersedia)
 *   bun run check:unit                      # typecheck + semua suite unit/HTTP tanpa Chromium
 *   bun run check:all --browser             # hanya suite browser Playwright
 *   bun run check:all --filter=point3,diff  # jalankan suite tertentu saja
 *   bun run check:all --fail-fast -j 6      # hentikan antrean pada kegagalan pertama
 *   bun run check:all --list                # tampilkan katalog seluruh suite
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import {
  ALL_SUITES,
  EXCLUDED_SUITES,
  formatDuration,
  formatSummary,
  parseRunnerArgs,
  runPool,
  selectSuites,
  type SuiteRunResult,
  type TestSuite,
} from "./lib/test-runner.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const defaultConcurrency = Math.min(6, Math.max(2, cpus().length));
const opts = parseRunnerArgs(process.argv.slice(2), defaultConcurrency);

if (opts.help) {
  console.log(`Runner test gabungan paralel AI Team (non-LLM)

Pemakaian:
  bun run check:all [opsi] [filter...]

Opsi:
  --unit                 Jalankan hanya suite unit & HTTP sandboxed (tanpa Chromium)
  --browser              Jalankan hanya suite Playwright/Chromium
  --strict-browser       Gagal bila suite browser tidak bisa jalan karena Chromium belum terpasang
  --filter=<a,b> / -f    Saring suite berdasarkan nama atau path (pisahkan koma)
  --concurrency=<N> / -j Jumlah worker paralel untuk suite unit (bawaan ${defaultConcurrency}, maks 16)
  --fail-fast / --bail   Hentikan penjadwalan suite baru saat ada yang gagal
  --no-typecheck         Lewati tahap \`tsc --noEmit\`
  --no-build             Lewati tahap \`vite build\` sebelum suite UI
  --list / -l            Tampilkan daftar seluruh suite yang terdaftar
  --verbose / -v         Tampilkan output lengkap juga untuk suite yang lulus`);
  process.exit(0);
}

async function detectChromium(): Promise<boolean> {
  try {
    const { chromium } = await import("playwright");
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
}

function runCommand(
  args: string[],
  timeoutMs: number,
): Promise<{ ok: boolean; exitCode: number | null; stdout: string; stderr: string; durationMs: number; timedOut: boolean }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let timedOut = false;

    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 3_000).unref();
    }, timeoutMs);
    timer.unref();

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        ok: !timedOut && code === 0,
        exitCode: code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        durationMs: Date.now() - started,
        timedOut,
      });
    });

    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: 1,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: `${Buffer.concat(err).toString("utf8")}\n${error.message}`.trim(),
        durationMs: Date.now() - started,
        timedOut: false,
      });
    });
  });
}

async function runSuite(suite: TestSuite): Promise<SuiteRunResult> {
  const timeoutMs = suite.timeoutMs ?? (suite.category === "browser" ? 120_000 : 60_000);
  const res = await runCommand([suite.script], timeoutMs);
  return {
    suite,
    ok: res.ok,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    stdout: res.stdout,
    stderr: res.stderr,
    timedOut: res.timedOut,
  };
}

const chromiumAvailable = await detectChromium();

if (opts.list) {
  const unitSuites = ALL_SUITES.filter((s) => s.category === "unit");
  const browserSuites = ALL_SUITES.filter((s) => s.category === "browser");
  console.log(`Suite unit & HTTP sandboxed (${unitSuites.length}):`);
  for (const s of unitSuites) console.log(`  - ${s.name.padEnd(18)} ${s.script}`);
  console.log(`\nSuite browser Playwright (${browserSuites.length}, Chromium ${chromiumAvailable ? "siap" : "belum terpasang"}):`);
  for (const s of browserSuites) {
    console.log(`  - ${s.name.padEnd(18)} ${s.script}${s.needsBuild ? " [butuh dist/]" : ""}`);
  }
  console.log(`\nDikecualikan dari check:all (${EXCLUDED_SUITES.length}):`);
  for (const ex of EXCLUDED_SUITES) console.log(`  - ${ex.name.padEnd(18)} ${ex.reason}`);
  process.exit(0);
}

const wallStart = Date.now();
const { toRun, skipped } = selectSuites(ALL_SUITES, {
  mode: opts.mode,
  filters: opts.filters,
  chromiumAvailable,
});

if (toRun.length === 0 && skipped.length === 0) {
  console.error(`Tidak ada suite yang cocok dengan filter: ${opts.filters.join(", ") || "(kosong)"}`);
  process.exit(1);
}

if (opts.strictBrowser && skipped.some((item) => item.suite.category === "browser")) {
  console.error("GAGAL: --strict-browser aktif tetapi Chromium Playwright belum terpasang (jalankan `bunx playwright install chromium`).");
  process.exit(1);
}

const allResults: SuiteRunResult[] = [];

// 1. Typecheck awal (1× untuk seluruh repo)
if (opts.typecheck) {
  const tcSuite: TestSuite = { name: "typecheck", script: "tsc --noEmit", category: "unit" };
  const tc = await runCommand(["--bun", "tsc", "--noEmit"], 60_000);
  const tcRes: SuiteRunResult = { suite: tcSuite, ...tc };
  allResults.push(tcRes);
  console.log(`${tc.ok ? "LULUS" : "GAGAL"} ${"typecheck".padEnd(18)} ${formatDuration(tc.durationMs)}`);
  if (!tc.ok) {
    if (tc.stdout.trim()) console.error(tc.stdout.trim());
    if (tc.stderr.trim()) console.error(tc.stderr.trim());
    if (opts.failFast) {
      console.log(`\n${formatSummary(allResults, Date.now() - wallStart)}`);
      process.exit(1);
    }
  }
}

// 2. Build frontend sekali bila ada suite browser yang membutuhkan `dist/`
const needsBuild = opts.build && toRun.some((s) => s.needsBuild);
if (needsBuild) {
  const buildSuite: TestSuite = { name: "build", script: "vite build", category: "unit" };
  const built = await runCommand(["--bun", "vite", "build"], 60_000);
  const buildRes: SuiteRunResult = { suite: buildSuite, ...built };
  allResults.push(buildRes);
  console.log(`${built.ok ? "LULUS" : "GAGAL"} ${"build".padEnd(18)} ${formatDuration(built.durationMs)}`);
  if (!built.ok) {
    if (built.stdout.trim()) console.error(built.stdout.trim());
    if (built.stderr.trim()) console.error(built.stderr.trim());
    console.log(`\n${formatSummary(allResults, Date.now() - wallStart)}`);
    process.exit(1);
  }
}

const unitToRun = toRun.filter((s) => s.category === "unit");
const browserToRun = toRun.filter((s) => s.category === "browser");

const logResult = (res: SuiteRunResult): void => {
  const tag = res.ok ? "LULUS" : res.timedOut ? "TMOUT" : "GAGAL";
  console.log(`${tag} ${res.suite.name.padEnd(18)} ${formatDuration(res.durationMs)}`);
  if (!res.ok || opts.verbose) {
    const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n");
    if (combined) {
      const lines = combined.split("\n");
      const shown = !res.ok && lines.length > 40 ? ["… (dipotong, menampilkan 40 baris terakhir)", ...lines.slice(-40)] : lines;
      console.error(shown.map((line) => `    ${line}`).join("\n"));
    }
  }
};

// 3. Jalankan seluruh suite unit secara paralel
if (unitToRun.length > 0) {
  const unitResults = await runPool(
    unitToRun,
    opts.concurrency,
    async (suite) => {
      const res = await runSuite(suite);
      logResult(res);
      return res;
    },
    { failFast: opts.failFast, isFailure: (r) => !r.ok },
  );
  allResults.push(...unitResults);
}

const hadFailure = allResults.some((r) => !r.ok);

// 4. Jalankan suite browser Playwright (dibatasi maks 2 Chromium paralel agar RAM tetap aman)
if (browserToRun.length > 0 && !(opts.failFast && hadFailure)) {
  const browserConcurrency = Math.min(2, opts.concurrency);
  const browserResults = await runPool(
    browserToRun,
    browserConcurrency,
    async (suite) => {
      const res = await runSuite(suite);
      logResult(res);
      return res;
    },
    { failFast: opts.failFast, isFailure: (r) => !r.ok },
  );
  allResults.push(...browserResults);
}

// 5. Laporkan suite browser yang dilewati bila Chromium belum terpasang
if (skipped.length > 0) {
  for (const item of skipped) {
    allResults.push({
      suite: item.suite,
      ok: true,
      skipped: true,
      skipReason: item.reason,
      exitCode: null,
      durationMs: 0,
      stdout: "",
      stderr: "",
    });
  }
  console.log(
    `SKIP  ${skipped.length} suite browser (${skipped.map((s) => s.suite.name).join(", ")}) — ${skipped[0]!.reason}`,
  );
}

const wallMs = Date.now() - wallStart;
console.log(`\n${formatSummary(allResults, wallMs)}`);

const failedResults = allResults.filter((r) => !r.skipped && !r.ok);
if (failedResults.length > 0) {
  console.error(`Suite gagal: ${failedResults.map((r) => r.suite.name).join(", ")}`);
  process.exit(1);
}
