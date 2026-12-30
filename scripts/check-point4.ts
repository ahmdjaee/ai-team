/**
 * Uji deterministik (tanpa Chromium & tanpa LLM) untuk fitur Point 4 (Pemeliharaan Internal):
 * 1. Modularisasi `server/browser/mcp.ts` (re-export kompatibel, 28 tool utuh lintas 5 kelompok,
 *    helper murni di `shared.ts`, ukuran fasade `mcp.ts` ramping).
 * 2. Runner test gabungan paralel `check:all` (`scripts/lib/test-runner.ts` & `scripts/check-all.ts`):
 *    kelengkapan katalog vs package.json, parser CLI, seleksi suite + deteksi Chromium, worker pool
 *    berbatas konkurensi + fail-fast, pemformatan ringkasan, dan eksekusi CLI nyata.
 *
 * Jalankan: bun run check:point4
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SuiteRunResult } from "./lib/test-runner.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

const browserMcp = await import("../server/browser/mcp.ts");
const { clickNote, fail, fillNote, ok, sameDocument, viewScale } = await import("../server/browser/shared.ts");
const { navigationTools } = await import("../server/browser/tools/navigation.ts");
const { interactionTools } = await import("../server/browser/tools/interaction.ts");
const { visionTools } = await import("../server/browser/tools/vision.ts");
const { tabsTools } = await import("../server/browser/tools/tabs.ts");
const { sessionTools } = await import("../server/browser/tools/session.ts");
const {
  ALL_SUITES,
  EXCLUDED_SUITES,
  clampConcurrency,
  formatDuration,
  formatSummary,
  parseRunnerArgs,
  runPool,
  selectSuites,
} = await import("./lib/test-runner.ts");

let failed = 0;
function check(name: string, passed: boolean, detail?: string): void {
  if (!passed) failed += 1;
  console.log(`${passed ? "ok  " : "GAGAL"} ${name}${passed || !detail ? "" : ` — ${detail}`}`);
}

// ============================================================
// 1. Modularisasi server/browser/mcp.ts
// ============================================================
{
  // 1a. Seluruh file modul ada & fasade mcp.ts ramping (< 400 baris, turun dari ~2.850 baris)
  const expectedFiles = [
    "server/browser/mcp.ts",
    "server/browser/session.ts",
    "server/browser/shared.ts",
    "server/browser/tools/navigation.ts",
    "server/browser/tools/interaction.ts",
    "server/browser/tools/vision.ts",
    "server/browser/tools/tabs.ts",
    "server/browser/tools/session.ts",
  ];
  check(
    "seluruh file hasil modularisasi browser ada di disk",
    expectedFiles.every((rel) => existsSync(join(root, rel))),
    expectedFiles.filter((rel) => !existsSync(join(root, rel))).join(", "),
  );

  const mcpLineCount = readFileSync(join(root, "server/browser/mcp.ts"), "utf8").split("\n").length;
  check(
    `fasade server/browser/mcp.ts ramping (${mcpLineCount} baris < 400)`,
    mcpLineCount < 400,
    `sekarang ${mcpLineCount} baris`,
  );

  // 1b. Semua ekspor publik lama dari server/browser/mcp.ts tetap tersedia
  const expectedExports = [
    "BrowserSession",
    "createBrowserServer",
    "browserActiveFor",
    "castProfileFor",
    "saveBrowserSessionFor",
    "ownerInput",
    "closeBrowserFor",
    "viewScale",
  ] as const;
  check(
    "server/browser/mcp.ts mempertahankan seluruh ekspor publik kompatibel",
    expectedExports.every((key) => typeof (browserMcp as Record<string, unknown>)[key] === "function"),
  );

  // 1c. Kelima kelompok tool menghasilkan tepat 28 tool unik yang identik dengan versi monolitik
  const dummyCtx = { session: new browserMcp.BrowserSession(() => undefined), getTaskId: () => undefined } as never;
  const groups = {
    navigation: navigationTools(dummyCtx).map((t) => t.name),
    interaction: interactionTools(dummyCtx).map((t) => t.name),
    vision: visionTools(dummyCtx).map((t) => t.name),
    tabs: tabsTools(dummyCtx).map((t) => t.name),
    session: sessionTools(dummyCtx).map((t) => t.name),
  };
  const allNames = Object.values(groups).flat();
  const uniqueNames = new Set(allNames);
  const expectedToolNames = [
    "open",
    "snapshot",
    "wait",
    "scroll",
    "inspect",
    "text",
    "console",
    "network",
    "close",
    "click",
    "fill",
    "batch",
    "press",
    "hover",
    "select_option",
    "dialog",
    "make_file",
    "upload",
    "screenshot",
    "discard_screenshot",
    "view",
    "click_at",
    "type_text",
    "scroll_at",
    "drag",
    "move",
    "tabs",
    "session",
  ];
  check(
    "5 kelompok tool mendaftarkan tepat 28 tool unik sesuai kontrak browser v3",
    allNames.length === 28 &&
      uniqueNames.size === 28 &&
      expectedToolNames.every((name) => uniqueNames.has(name)),
    `total=${allNames.length}, unik=${uniqueNames.size}`,
  );

  // 1d. Instansiasi createBrowserServer tetap bekerja tanpa Chromium aktif
  const session = new browserMcp.BrowserSession(() => undefined);
  const server = browserMcp.createBrowserServer(session, () => undefined);
  const registeredTools = Object.keys(
    (server.instance as unknown as { _registeredTools?: Record<string, unknown> })._registeredTools ?? {},
  );
  check(
    "createBrowserServer mendaftarkan seluruh 28 tool ke instance MCP",
    server.name === "browser" && registeredTools.length === 28 && expectedToolNames.every((n) => registeredTools.includes(n)),
    `terdaftar=${registeredTools.length}`,
  );

  // 1e. Helper murni di server/browser/shared.ts
  check("viewScale mengecilkan viewport lebar ke <= 1280px", Math.round(1440 * viewScale({ width: 1440, height: 900 })) <= 1280);
  check("viewScale menjaga viewport kecil tetap 1:1", viewScale({ width: 800, height: 600 }) === 1);
  check(
    "sameDocument mengabaikan hash fragment",
    sameDocument("http://a/x#1", "http://a/x#2") && !sameDocument("http://a/x", "http://a/y"),
  );
  const secretMismatch = fillNote("rahasia123", { value: "rahasia", secret: true, rich: false, suggest: false }) ?? "";
  check(
    "fillNote menyembunyikan isi password saat mismatch dan menandai autocomplete",
    secretMismatch.includes("7 karakter") &&
      !secretMismatch.includes("rahasia") &&
      (fillNote("abc", { value: "abc", secret: false, rich: false, suggest: true }) ?? "").includes("autocomplete"),
  );
  check(
    "clickNote memberi panduan untuk <select> native dan input file",
    (clickNote({ kind: "select", options: ["A", "B"] }) ?? "").includes("select_option") &&
      (clickNote({ kind: "file", options: [] }) ?? "").includes("upload"),
  );
  check("ok() dan fail() membentuk payload MCP sesuai spesifikasi", !ok("sip").isError && fail("gagal").isError === true);
}

// ============================================================
// 2. Runner Test Gabungan (check:all & scripts/lib/test-runner.ts)
// ============================================================
{
  // 2a. Katalog suite valid, unik, file ada di disk, bebas test LLM
  const suiteNames = ALL_SUITES.map((s) => s.name);
  const uniqueSuiteNames = new Set(suiteNames);
  const missingScripts = ALL_SUITES.filter((s) => !existsSync(join(root, s.script))).map((s) => s.script);
  check(
    `seluruh ${ALL_SUITES.length} suite di ALL_SUITES unik dan berkasnya ada di disk`,
    uniqueSuiteNames.size === suiteNames.length && missingScripts.length === 0,
    missingScripts.join(", "),
  );
  check(
    "ALL_SUITES tidak memuat test yang memanggil LLM (check-auth / check-mcp)",
    !ALL_SUITES.some((s) => s.script.endsWith("check-auth.ts") || s.script.endsWith("check-mcp.ts")),
  );

  // 2b. Sinkronisasi dengan package.json: semua check:* / gate:* non-excluded tercatat di ALL_SUITES
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const excludedNames = new Set([...EXCLUDED_SUITES.map((e) => e.name), "check:all", "check:unit"]);
  const registeredScripts = new Set(ALL_SUITES.map((s) => s.script));
  const unregistered: string[] = [];
  for (const [scriptName, cmd] of Object.entries(pkg.scripts)) {
    if (!scriptName.startsWith("check:") && !scriptName.startsWith("gate:")) continue;
    if (excludedNames.has(scriptName)) continue;
    const match = /scripts\/[^\s]+/.exec(cmd);
    if (match && !registeredScripts.has(match[0])) {
      unregistered.push(`${scriptName} (${match[0]})`);
    }
  }
  check(
    "seluruh script check:*/gate:* deterministik di package.json terdaftar di ALL_SUITES",
    unregistered.length === 0,
    `belum terdaftar: ${unregistered.join(", ")}`,
  );

  // 2c. Parser argumen CLI
  const parsed = parseRunnerArgs(["--unit", "--filter=point3,diff", "-f", "roles", "-j", "99", "--fail-fast", "--no-typecheck", "--no-build"]);
  check(
    "parseRunnerArgs mengurai mode, multi-filter, clamp concurrency, fail-fast, dan flag skip",
    parsed.mode === "unit" &&
      parsed.filters.join(",") === "point3,diff,roles" &&
      parsed.concurrency === 16 &&
      parsed.failFast &&
      !parsed.typecheck &&
      !parsed.build,
  );
  check("clampConcurrency menjaga rentang 1..16", clampConcurrency(0) === 1 && clampConcurrency(50) === 16 && clampConcurrency(NaN) === 4);

  // 2d. Seleksi suite berdasarkan mode, filter, dan ketersediaan Chromium
  const selNoChrome = selectSuites(ALL_SUITES, { mode: "auto", filters: [], chromiumAvailable: false });
  const selWithChrome = selectSuites(ALL_SUITES, { mode: "auto", filters: [], chromiumAvailable: true });
  const selUnitOnly = selectSuites(ALL_SUITES, { mode: "unit", filters: [], chromiumAvailable: false });
  const selFiltered = selectSuites(ALL_SUITES, { mode: "auto", filters: ["point3", "browser-v3"], chromiumAvailable: false });

  check(
    "selectSuites melewati suite browser secara rapi saat Chromium belum tersedia",
    selNoChrome.toRun.every((s) => s.category === "unit") &&
      selNoChrome.skipped.length > 0 &&
      selNoChrome.skipped.every((item) => item.suite.category === "browser"),
  );
  check(
    "selectSuites menjalankan unit + browser saat Chromium tersedia",
    selWithChrome.toRun.length === ALL_SUITES.length && selWithChrome.skipped.length === 0,
  );
  check(
    "selectSuites --unit hanya memilih unit tanpa daftar skipped",
    selUnitOnly.toRun.every((s) => s.category === "unit") && selUnitOnly.skipped.length === 0,
  );
  check(
    "selectSuites menerapkan filter lintas kategori dengan tepat",
    selFiltered.toRun.map((s) => s.name).join(",") === "point3" &&
      selFiltered.skipped.map((s) => s.suite.name).join(",") === "browser-v3",
  );

  // 2e. Worker pool paralel: konkurensi terjaga, urutan hasil tetap, dan fail-fast bekerja
  let active = 0;
  let peak = 0;
  const delays = [40, 10, 30, 5, 25, 15];
  const poolOut = await runPool(delays, 3, async (ms, idx) => {
    active += 1;
    if (active > peak) peak = active;
    await new Promise((r) => setTimeout(r, ms));
    active -= 1;
    return `${idx}:${ms}`;
  });
  check(
    "runPool menghormati batas konkurensi dan menjaga urutan hasil",
    peak <= 3 && peak >= 2 && poolOut.join(",") === "0:40,1:10,2:30,3:5,4:25,5:15",
    `peak=${peak}, out=${poolOut.join(",")}`,
  );

  const started: number[] = [];
  const ffOut = await runPool(
    [1, 2, 3, 4, 5, 6],
    1,
    async (item) => {
      started.push(item);
      return { item, ok: item !== 2 };
    },
    { failFast: true, isFailure: (r) => !r.ok },
  );
  check(
    "runPool dengan failFast menghentikan penjadwalan item setelah kegagalan pertama",
    started.join(",") === "1,2" && ffOut.length === 2,
    `started=${started.join(",")}`,
  );

  // 2f. Pemformatan durasi & ringkasan
  check("formatDuration memformat ms & detik", formatDuration(450) === "450ms" && formatDuration(2345) === "2.35s");
  const sampleResults: SuiteRunResult[] = [
    { suite: ALL_SUITES[0]!, ok: true, exitCode: 0, durationMs: 2_000, stdout: "", stderr: "" },
    { suite: ALL_SUITES[1]!, ok: true, exitCode: 0, durationMs: 2_000, stdout: "", stderr: "" },
    { suite: ALL_SUITES[ALL_SUITES.length - 1]!, ok: true, skipped: true, skipReason: "skip", exitCode: null, durationMs: 0, stdout: "", stderr: "" },
  ];
  const summary = formatSummary(sampleResults, 2_000);
  check(
    "formatSummary menampilkan jumlah lulus, dilewati, waktu, dan faktor percepatan paralel",
    summary.includes("2 lulus") && summary.includes("0 gagal") && summary.includes("1 dilewati") && summary.includes("2.0× paralel"),
    summary,
  );

  // 2g. Uji CLI end-to-end: --list dan eksekusi 1 suite cepat via check-all.ts
  const listRun = spawnSync(process.execPath, ["scripts/check-all.ts", "--list"], { cwd: root, encoding: "utf8", timeout: 15_000 });
  check(
    "CLI `check-all.ts --list` menampilkan seluruh kategori suite dan keluar 0",
    listRun.status === 0 &&
      listRun.stdout.includes("Suite unit") &&
      listRun.stdout.includes("Suite browser") &&
      listRun.stdout.includes("Dikecualikan"),
  );

  const miniRun = spawnSync(process.execPath, ["scripts/check-all.ts", "--unit", "--no-typecheck", "--filter=button"], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
  });
  check(
    "CLI `check-all.ts --unit --no-typecheck --filter=button` menjalankan suite terpilih dan lulus",
    miniRun.status === 0 && miniRun.stdout.includes("LULUS button") && miniRun.stdout.includes("1 lulus, 0 gagal"),
    miniRun.stderr || miniRun.stdout.slice(0, 200),
  );
}

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan Point 4 lolos.");
