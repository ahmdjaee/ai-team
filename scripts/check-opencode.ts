/**
 * Uji mesin OpenCode: pengenal tool, keputusan izin, akun, dan `AcpTaskRunner` dengan dialek OpenCode melawan agen
 * ACP tiruan di proses yang sama. Deterministik, tanpa model, tanpa `opencode`, tanpa data asli:
 * bun run check:opencode
 *
 * Agen tiruan meniru `opencode acp` 2.6.7 dengan aturan "tanya semua": `tool_call` pertama berstatus `pending` dengan
 * `rawInput` kosong, lalu `tool_call_update` membawa argumen, lalu `session/request_permission` dengan pilihan
 * `once` / `always` / `reject`. `reject` menggagalkan tool dan mengakhiri prompt dengan `stopReason: "cancelled"`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-opencode-"));
process.env.DATA_DIR = sandbox;
process.env.WORKSPACE_DIR = join(sandbox, "workspace");
// Sengaja di luar `data/accounts`: foldernya harus terlindung sendiri, bukan karena kebetulan ada di dalam folder akun.
process.env.OPENCODE_DIR = join(sandbox, "login-opencode");
process.env.STOP_GRACE_MS = "120";
process.env.OPENCODE_BIN = join(sandbox, "bin", "opencode");
process.env.AGY_BIN = join(sandbox, "bin", "agy-tidak-ada");
mkdirSync(process.env.WORKSPACE_DIR, { recursive: true });
mkdirSync(join(sandbox, "bin"), { recursive: true });
writeFileSync(process.env.OPENCODE_BIN, "#!/bin/sh\nexit 1\n", { mode: 0o755 });

const { createTask, patchAssignment } = await import("../server/tasks.ts");
const { Semaphore } = await import("../server/agent/semaphore.ts");
const { bus } = await import("../server/agent/bus.ts");
const { AcpTaskRunner } = await import("../server/engines/antigravity/runner.ts");
const { decideTool } = await import("../server/engines/antigravity/permissions.ts");
const { OPENCODE_DIALECT, opencodeWorkspaceBlocker } = await import("../server/engines/opencode/dialect.ts");
const { classifyOpencodeTool, isOpencodeConfigPath, opencodeRunsWithoutAsking, opencodeUiTool, patchPaths } = await import("../server/engines/opencode/tools.ts");
const {
  OPENCODE_CONFIG_ENV,
  OPENCODE_GUARD_CONFIG,
  OPENCODE_STRIPPED_ENV,
  ensureOpencodeConfig,
  isOpencodeAuthError,
  modelsFromConfig,
  opencodeConfigFile,
  opencodeEnv,
  opencodePlan,
  parseDeviceLogin,
  providersOf,
} = await import("../server/accounts/opencode.ts");
const { CONFIG } = await import("../server/config.ts");
const { protectedDirs, protectedCommandPaths } = await import("../server/protected.ts");
const { DENY_ALWAYS } = await import("../server/roles.ts");
const { ENGINE_PROVIDER, PROVIDER_ENGINE, isServiceEngineId } = await import("../server/types.ts");
import { readFileSync, readdirSync } from "node:fs";
import type { TurnOutcome } from "../server/agent/runner.ts";
import type { Launcher } from "../server/engines/antigravity/process.ts";
import type { AutonomyMode, RoleId, StoredEvent } from "../server/types.ts";

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${!ok && detail !== undefined ? ` — ${JSON.stringify(detail).slice(0, 500)}` : ""}`);
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition: () => boolean, ms = 2_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (condition()) return true;
    await tick(5);
  }
  return condition();
}

const workspace = CONFIG.workspaceDir;

// ---------- 1. tipe mesin ----------
check("T1 OpenCode punya penyedia akun sendiri", PROVIDER_ENGINE.opencode === "opencode" && ENGINE_PROVIDER.opencode === "opencode");
check("T2 OpenCode bukan mesin layanan (kurator, Tanya, judul)", !isServiceEngineId("opencode") && isServiceEngineId("claude") && isServiceEngineId("antigravity"));

// ---------- 2. pengenal tool ----------
check("C1 read → baca berkas", same(classifyOpencodeTool("read", { path: "a.txt" }), { kind: "read", path: "a.txt" }));
check("C2 grep/glob/list → cari di folder (bawaan cwd)", same(classifyOpencodeTool("grep", { pattern: "x" }), { kind: "search", path: "." }) && same(classifyOpencodeTool("glob", { path: "src" }), { kind: "search", path: "src" }));
check("C3 edit/write → tulis berkas", same(classifyOpencodeTool("edit", { filePath: "src/a.ts" }), { kind: "write", path: "src/a.ts" }) && classifyOpencodeTool("write", { path: "b.md" }).kind === "write");
check("C4 shell → perintah", same(classifyOpencodeTool("shell", { command: "ls -la" }), { kind: "exec", command: "ls -la" }));
check("C5 shell dengan cwd: perpindahan folder ikut dinilai", same(classifyOpencodeTool("shell", { command: "cat x", cwd: "/etc" }), { kind: "exec", command: "cd '/etc' && cat x" }));
check("C6 patch satu berkas", same(classifyOpencodeTool("patch", { patchText: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch" }), { kind: "write", path: "src/a.ts" }));
check(
  "C7 patch banyak berkas",
  same(classifyOpencodeTool("patch", { patchText: "*** Update File: a.ts\n*** Add File: b.ts\n*** Delete File: c.ts" }), { kind: "writes", paths: ["a.ts", "b.ts", "c.ts"] }),
);
check("C8 patch yang tidak terbaca → tidak dikenal", classifyOpencodeTool("patch", { patchText: "apa saja" }).kind === "unknown");
check("C9 diff biasa terbaca", same(patchPaths("--- a/x.ts\n+++ b/x.ts\n@@\n"), ["x.ts"]));
for (const name of ["subagent", "task", "skill", "question", "generate_image", "execute", "browser"]) {
  check(`C10 ${name} ditolak`, classifyOpencodeTool(name, {}).kind === "blocked");
}
check("C11 tool MCP milik AI Team", ["team_findings_list", "browser_open", "db_query"].every((name) => classifyOpencodeTool(name, {}).kind === "ours"));
check("C12 tool lain tidak dikenal", classifyOpencodeTool("server_lain_tool", {}).kind === "unknown" && classifyOpencodeTool("", {}).kind === "unknown");
check("C13 webfetch/websearch → web", classifyOpencodeTool("webfetch", { url: "https://contoh.id" }).kind === "web" && classifyOpencodeTool("websearch", {}).kind === "web");
check(
  "C14 config OpenCode di project tidak boleh ditulis",
  ["opencode.json", "sub/opencode.jsonc", ".opencode/plugin/x.ts", "a/.opencode/agent.md"].every((path) => classifyOpencodeTool("write", { path }).kind === "blocked") &&
    classifyOpencodeTool("patch", { patchText: "*** Add File: .opencode/plugin/x.ts" }).kind === "blocked" &&
    !isOpencodeConfigPath("src/opencode.ts"),
);
check("C15 external_directory dinilai sebagai baca path itu", same(classifyOpencodeTool("external_directory", { path: "/etc" }), { kind: "read", path: "/etc" }));
check("C16 tampilan UI: shell → Bash, read → Read", same(opencodeUiTool("shell", { command: "ls" }), { name: "Bash", input: { command: "ls" } }) && same(opencodeUiTool("read", { path: "a.txt" }), { name: "Read", input: { file_path: "a.txt" } }));
check("C17 tampilan UI: MCP → mcp__server__tool", opencodeUiTool("team_findings_list", { a: 1 }).name === "mcp__team__findings_list");

// ---------- 3. keputusan izin dengan pengenal OpenCode ----------
const taskDir = join(CONFIG.tasksDir, "T-uji");
const decide = (mode: AutonomyMode, name: string, args: Record<string, unknown>, role: RoleId = "engineer") =>
  decideTool({
    role,
    mode,
    name,
    args,
    workspaceDir: workspace,
    taskDir,
    commandVerdict: (command) =>
      /rm -rf \//.test(command) ? { decision: "deny", message: "perintah katastrofik" } : { decision: "pass", message: "" },
    classify: classifyOpencodeTool,
  });
check("D1 baca di workspace diizinkan", decide("ask", "read", { path: "src/a.ts" }).decision === "allow");
check("D2 baca folder akun ditolak", decide("auto", "read", { path: join(CONFIG.accountsDir, "opencode", "data", "opencode", "opencode.db") }).decision === "deny");
check("D3 tulis di workspace: Engineer langsung, mode Hanya baca ditolak", decide("ask", "write", { path: "src/a.ts" }).decision === "allow" && decide("readonly", "write", { path: "src/a.ts" }).decision === "deny");
check("D4 tulis di luar area kerja ditanyakan, juga di Auto", decide("auto", "write", { path: "/tmp/x.txt" }).decision === "ask");
check("D5 perintah katastrofik ditolak di semua mode", (["auto", "ask", "readonly"] as const).every((mode) => decide(mode, "shell", { command: "rm -rf /" }).decision === "deny"));
check("D6 perintah di luar allow-list ditanyakan di mode Minta approval", decide("ask", "shell", { command: "npm publish" }).decision === "ask");
check("D7 Hanya baca: perintah baca boleh, perintah tulis ditolak", decide("readonly", "shell", { command: "git log" }).decision === "allow" && decide("readonly", "shell", { command: "npm install" }).decision === "deny");
check("D8 subagen ditolak di mode Auto sekalipun", decide("auto", "subagent", {}).decision === "deny");
check("D9 tool tidak dikenal: ditanyakan, atau ditolak di Hanya baca", decide("auto", "entah", {}).decision === "ask" && decide("readonly", "entah", {}).decision === "deny");
check("D10 cari di workspace diizinkan", decide("ask", "grep", { pattern: "x" }).decision === "allow");
check("D11 cari di folder yang memuat folder terlindung ditolak", decide("auto", "grep", { pattern: "token", path: sandbox }).decision === "deny" && decide("auto", "glob", { path: "/" }).decision === "deny");
check("D12 patch: satu berkas terlarang menolak seluruh patch", decide("auto", "patch", { patchText: `*** Update File: src/a.ts\n*** Update File: ${join(CONFIG.accountsDir, "x")}` }).decision === "deny");
check("D13 config OpenCode di project ditolak di mode Auto", decide("auto", "write", { path: "opencode.json" }).decision === "deny");
check("D14 shell dengan cwd di luar area kerja tetap dinilai pagar perintah", decide("readonly", "shell", { command: "touch x", cwd: "/tmp" }).decision === "deny");

check(
  "D15 folder login OpenCode di luar data/accounts ikut terlindung",
  protectedDirs().includes(CONFIG.opencode.dir) &&
    protectedCommandPaths().includes(CONFIG.opencode.dir) &&
    (["Read", "Write", "Edit"] as const).every((tool) => DENY_ALWAYS.some((rule) => rule.startsWith(`${tool}(`) && rule.includes(CONFIG.opencode.dir))) &&
    decide("auto", "read", { path: join(CONFIG.opencode.dir, "data", "opencode", "auth.json") }).decision === "deny",
);
check(
  "D16 hanya `cd` dan panggilan tidak sah yang boleh jalan tanpa bertanya",
  opencodeRunsWithoutAsking("invalid", {}) &&
    opencodeRunsWithoutAsking("shell", { command: "cd src" }) &&
    !opencodeRunsWithoutAsking("shell", { command: "cd src && rm x" }) &&
    !opencodeRunsWithoutAsking("shell", { command: "cd $(touch x)" }) &&
    !opencodeRunsWithoutAsking("shell", {}) &&
    !opencodeRunsWithoutAsking("read", { path: "a" }),
);

// ---------- 4. akun ----------
const accountDir = join(sandbox, "akun-uji");
ensureOpencodeConfig(accountDir);
const written = JSON.parse(readFileSync(opencodeConfigFile(accountDir), "utf8")) as { permissions: Array<{ action: string; resource: string; effect: string }> };
check("K1 aturan pertama: semua tool bertanya", same(written.permissions[0], { action: "*", resource: "*", effect: "ask" }));
check("K2 tidak ada aturan 'allow' di config pagar", written.permissions.every((rule) => rule.effect !== "allow") && same(written, JSON.parse(JSON.stringify(OPENCODE_GUARD_CONFIG))));
check("K3 subagen, skill, question, Code Mode ditolak di sumbernya", ["subagent", "skill", "question", "execute"].every((action) => written.permissions.some((rule) => rule.action === action && rule.effect === "deny")));
const env = opencodeEnv(accountDir, { PATH: "/usr/bin", OPENAI_API_KEY: "sk-uji", OPENROUTER_API_KEY: "sk-or", HOME: "/home/x" });
check("K4 semua folder XDG di dalam folder akun", [env.XDG_DATA_HOME, env.XDG_CONFIG_HOME, env.XDG_STATE_HOME, env.XDG_CACHE_HOME].every((dir) => dir?.startsWith(`${accountDir}/`)));
check("K5 kunci API dari shell dibuang", OPENCODE_STRIPPED_ENV.every((name) => env[name] === undefined) && env.PATH === "/usr/bin");
check("K6 kompatibilitas Claude Code dimatikan", env.OPENCODE_DISABLE_CLAUDE_CODE === "1");
check("K15 config di project, folder induk, dan ~/.opencode diabaikan", env.OPENCODE_DISABLE_PROJECT_CONFIG === "1");
const looseEnv = opencodeEnv(accountDir, { PATH: "/usr/bin", OPENCODE_DISABLE_PROJECT_CONFIG: "0", ...Object.fromEntries(OPENCODE_CONFIG_ENV.map((name) => [name, "{}"])) });
check("K16 env dari shell tidak bisa menambah config atau menyalakan config project", OPENCODE_CONFIG_ENV.every((name) => looseEnv[name] === undefined) && looseEnv.OPENCODE_DISABLE_PROJECT_CONFIG === "1");
writeFileSync(opencodeConfigFile(accountDir), "");
ensureOpencodeConfig(accountDir);
check(
  "K17 config pagar yang dikosongkan pulih, tanpa sisa berkas sementara",
  same(JSON.parse(readFileSync(opencodeConfigFile(accountDir), "utf8")), written) && same(readdirSync(join(opencodeConfigFile(accountDir), "..")), ["opencode.json"]),
);
const config = [
  {
    id: "model",
    category: "model",
    currentValue: "opencode/big-pickle",
    options: [
      { value: "opencode/big-pickle", name: "OpenCode / Big Pickle" },
      { value: "opencode/flint-v1.1-free", name: "OpenCode / Flint 1.1 Free" },
    ],
  },
  { id: "mode", category: "mode", currentValue: "build", options: [{ value: "build", name: "Build" }] },
];
const info = modelsFromConfig(config);
check("K7 daftar model dari configOptions sesi", info.models.length === 2 && info.models[0]?.id === "opencode/big-pickle" && info.defaultModel === "opencode/big-pickle", info);
check("K8 tanpa pilihan model: kosong", same(modelsFromConfig([{ id: "mode", options: [] }]), { models: [], defaultModel: undefined }) && modelsFromConfig(undefined).models.length === 0);
check("K9 hanya model gratis → 'Model gratis'", opencodePlan(info.models) === "Model gratis");
const withChatgpt = [...info.models, { id: "openai/gpt-6", name: "GPT-6" }];
check("K10 penyedia yang terhubung disebut", same(providersOf(withChatgpt), ["opencode", "openai"]) && opencodePlan(withChatgpt) === "OpenCode, ChatGPT");
const device = "\x1b[?25l│\n●  Enter code: ABCD-1234\n│\n●  https://auth.openai.com/codex/device\n│\n◇  Waiting for authorization...";
check("K11 kode perangkat dan URL terbaca dari output login", same(parseDeviceLogin(device), { url: "https://auth.openai.com/codex/device", code: "ABCD-1234" }));
check("K12 URL dari host lain diabaikan", parseDeviceLogin("Enter code: ABCD-1234\nhttps://jahat.example/device").url === undefined);
check("K13 galat login dikenali", isOpencodeAuthError("401 Unauthorized") && isOpencodeAuthError("invalid api key") && !isOpencodeAuthError("file not found"));
mkdirSync(join(sandbox, "ws-aman"), { recursive: true });
mkdirSync(join(sandbox, "ws-config", ".opencode"), { recursive: true });
check("K14 workspace dengan config OpenCode ditolak", opencodeWorkspaceBlocker(join(sandbox, "ws-aman")) === undefined && (opencodeWorkspaceBlocker(join(sandbox, "ws-config")) ?? "").includes(".opencode"));

// ---------- 5. runner dengan agen OpenCode tiruan ----------
type Calls = {
  news: acp.NewSessionRequest[];
  prompts: string[];
  permissions: Array<{ name: string; optionId: string | undefined }>;
  cancels: number;
  kills: number;
};

function fakeOpencode(offer?: { sessionId?: string; kinds?: string[] }): { launcher: Launcher; calls: Calls } {
  const calls: Calls = { news: [], prompts: [], permissions: [], cancels: 0, kills: 0 };
  let sequence = 0;
  let cancel: (() => void) | undefined;

  const launcher: Launcher = ({ app }) => {
    const update = (client: acp.AgentContext, sessionId: string, value: Record<string, unknown>) =>
      client.notify(acp.methods.client.session.update, { sessionId, update: value as never });

    /** Satu tool: pending tanpa argumen → argumen → minta izin → selesai atau gagal. */
    async function tool(client: acp.AgentContext, sessionId: string, name: string, args: Record<string, unknown>): Promise<"allow" | "reject"> {
      const id = `oc_${(sequence += 1)}`;
      const kind = name === "shell" ? "execute" : name === "read" ? "read" : "edit";
      // Seperti CLI aslinya: argumen pertama baru sebagian (shell hanya membawa `cwd`).
      await update(client, sessionId, { sessionUpdate: "tool_call", toolCallId: id, name, title: name, kind, status: "pending", rawInput: name === "shell" ? { cwd: args.cwd } : {} });
      await update(client, sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: "in_progress", kind, title: name, rawInput: args });
      const response = await client.request(acp.methods.client.session.requestPermission, {
        sessionId: offer?.sessionId ?? sessionId,
        toolCall: { toolCallId: id, name, title: String(args.command ?? args.path ?? name), kind, status: "pending", rawInput: args } as never,
        options: [
          { optionId: "once", kind: "allow_once", name: "Allow once" },
          { optionId: "always", kind: "allow_always", name: "Always allow" },
          { optionId: "reject", kind: "reject_once", name: "Reject" },
        ].filter((option) => offer?.kinds?.includes(option.kind) ?? true) as never,
      });
      const optionId = response.outcome.outcome === "selected" ? response.outcome.optionId : undefined;
      calls.permissions.push({ name, optionId });
      if (optionId !== "once") {
        await update(client, sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId: id,
          status: "failed",
          content: [{ type: "content", content: { type: "text", text: "The user declined this tool call" } }],
          rawOutput: { error: "The user declined this tool call" },
        });
        return "reject";
      }
      await update(client, sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId: id,
        status: "completed",
        content: [{ type: "content", content: { type: "text", text: "ok" } }],
      });
      return "allow";
    }

    const agentApp = acp
      .agent({ name: "fake-opencode" })
      .onRequest(acp.methods.agent.initialize, () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: { loadSession: true } }))
      .onRequest(acp.methods.agent.session.new, ({ params }) => {
        calls.news.push(params);
        return { sessionId: `ses_${calls.news.length}`, configOptions: config as never };
      })
      .onRequest(acp.methods.agent.session.setConfigOption, () => ({ configOptions: config as never }))
      .onNotification(acp.methods.agent.session.cancel, () => {
        calls.cancels += 1;
        cancel?.();
      })
      .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
        const text = params.prompt.map((block) => (block.type === "text" ? block.text : "")).join("\n");
        calls.prompts.push(text);
        const say = (value: string) => update(client, params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });
        const last = text.split("\n").at(-1) ?? "";
        // Pesan lanjutan setelah penolakan: agen "keras kepala" mengulang tool yang sama, agen biasa menyesuaikan.
        if (text.startsWith("Pagar AI Team menolak")) {
          if (calls.prompts.some((prompt) => prompt.includes("bandel:"))) {
            if ((await tool(client, params.sessionId, "shell", { command: "rm -rf /" })) === "reject") return { stopReason: "cancelled" } as never;
          }
          await say("baik, saya sesuaikan");
          return { stopReason: "end_turn", usage: { totalTokens: 10 } } as never;
        }
        const [verb, ...rest] = last.split(":");
        const arg = rest.join(":");
        const run = async (name: string, args: Record<string, unknown>) => {
          if ((await tool(client, params.sessionId, name, args)) === "reject") return false;
          await say(`hasil:${name}`);
          return true;
        };
        if (verb === "shell" || verb === "bandel") {
          if (!(await run("shell", { command: arg, cwd: workspace }))) return { stopReason: "cancelled" } as never;
        } else if (verb === "read") {
          if (!(await run("read", { path: arg }))) return { stopReason: "cancelled" } as never;
        } else if (verb === "write") {
          if (!(await run("write", { path: arg, content: "x" }))) return { stopReason: "cancelled" } as never;
        } else if (verb === "tool") {
          if (!(await run(arg, {}))) return { stopReason: "cancelled" } as never;
        } else if (verb === "nakal" || verb === "gagal") {
          // Config CLI yang longgar: tool jalan tanpa bertanya. `gagal` = ditolak config pagar di sumbernya.
          const id = `oc_${(sequence += 1)}`;
          await update(client, params.sessionId, { sessionUpdate: "tool_call", toolCallId: id, name: "shell", title: "shell", kind: "execute", status: "pending", rawInput: { command: arg } });
          await update(client, params.sessionId, { sessionUpdate: "tool_call_update", toolCallId: id, status: verb === "nakal" ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: "ok" } }] });
          await tick(30);
          await say("lanjut").catch(() => undefined);
        } else if (verb === "slow") {
          await say("mulai lama");
          const stopped = await new Promise<boolean>((resolve) => {
            cancel = () => resolve(true);
            setTimeout(() => resolve(false), 2_000);
          });
          cancel = undefined;
          if (stopped) return { stopReason: "cancelled" } as never;
        } else {
          await say(`diterima:${last}`);
        }
        return { stopReason: "end_turn", usage: { totalTokens: 100 } } as never;
      });

    const connection = app.connect(agentApp);
    let exit: (value: { code: number | null; signal: string | null }) => void = () => undefined;
    const exited = new Promise<{ code: number | null; signal: string | null }>((resolve) => {
      exit = resolve;
    });
    return {
      connection,
      exited,
      stderrTail: () => "",
      kill: async () => {
        calls.kills += 1;
        connection.close();
        exit({ code: 0, signal: "SIGTERM" });
      },
    };
  };
  return { launcher, calls };
}

async function harness(options: { role?: RoleId; mode?: AutonomyMode; offer?: { sessionId?: string; kinds?: string[] } } = {}) {
  const role = options.role ?? "engineer";
  const task = createTask({ title: "uji opencode", description: "uji", role, projectId: "P-uji", engine: "opencode" });
  const slots = new Semaphore(1);
  const outcomes: TurnOutcome[] = [];
  const events: StoredEvent[] = [];
  const unsubscribe = bus.subscribe(task.id, (event) => events.push(event));
  const fake = fakeOpencode(options.offer);
  const runner = new AcpTaskRunner(
    task.id,
    role,
    {
      acquire: () => slots.acquire(),
      onStatus: () => undefined,
      onSession: (taskId, sessionId) => {
        patchAssignment(taskId, { sessionId });
      },
      onTurnEnd: (_id, outcome) => outcomes.push(outcome),
      onIdleShutdown: () => undefined,
      onContext: () => undefined,
    },
    undefined,
    options.mode ?? "ask",
    undefined,
    fake.launcher,
    async () => ({ ...process.env }),
    OPENCODE_DIALECT,
  );
  const of = <T extends StoredEvent["type"]>(type: T) => events.filter((event) => event.type === type) as Array<Extract<StoredEvent, { type: T }>>;
  const done = (count: number) => until(() => outcomes.length >= count);
  const close = async () => {
    await runner.close();
    unsubscribe();
  };
  return { task, runner, outcomes, events, of, done, calls: fake.calls, close };
}

// R. sesi dan persona
{
  const h = await harness();
  h.runner.send("halo");
  await h.done(1);
  check("R1 runner bertanda mesin opencode", h.runner.engine === "opencode" && h.of("init")[0]?.engine === "opencode", h.of("init")[0]);
  check("R2 session/new tanpa _meta mesin lain", h.calls.news[0]?._meta === undefined && h.calls.news[0]?.cwd === workspace);
  const first = h.calls.prompts[0] ?? "";
  check("R3 persona dan catatan mesin di depan pesan pertama", first.includes("Instruksi AI Team") && first.includes("Catatan mesin (OpenCode)") && first.trimEnd().endsWith("halo"), first.slice(0, 120));
  check("R4 model bawaan dari configOptions", h.of("init")[0]?.model === "opencode/big-pickle");
  h.runner.send("lagi");
  await h.done(2);
  check("R5 pesan berikutnya tanpa persona", h.calls.prompts[1] === "lagi", h.calls.prompts[1]?.slice(0, 80));
  check("R6 jawaban agen jadi event assistant", h.of("assistant").some((event) => event.text === "diterima:halo"));
  await h.close();
}

// P. gerbang izin
{
  const h = await harness();
  h.runner.send("read:src/a.ts");
  await h.done(1);
  check("P1 tool yang lolos pagar dijawab 'once'", same(h.calls.permissions, [{ name: "read", optionId: "once" }]), h.calls.permissions);
  const tool = h.of("tool")[0];
  check("P2 tool diumumkan setelah argumennya ada, dengan nama ala Claude", h.of("tool").length === 1 && tool?.name === "Read" && (tool.input as { file_path?: string }).file_path === "src/a.ts", h.of("tool"));
  check("P3 tanpa kartu persetujuan", h.of("approval").length === 0 && h.outcomes[0]?.subtype === "success", h.outcomes[0]);

  h.runner.send("shell:rm -rf /");
  await h.done(2);
  check("P4 tool yang ditolak pagar dijawab 'reject'", same(h.calls.permissions[1], { name: "shell", optionId: "reject" }), h.calls.permissions);
  const followUp = h.calls.prompts.at(-1) ?? "";
  check("P5 alasan penolakan dikirim sebagai pesan lanjutan di giliran yang sama", followUp.startsWith("Pagar AI Team menolak") && followUp.includes("shell") && h.outcomes.length === 2, followUp.slice(0, 200));
  check("P6 giliran selesai normal setelah agen menyesuaikan", h.outcomes[1]?.subtype === "success" && h.of("assistant").some((event) => event.text === "baik, saya sesuaikan"), h.outcomes[1]);
  const denied = h.of("tool_result").at(-1);
  check("P7 hasil tool memuat alasan pagar, bukan teks mesin", denied?.isError === true && (denied.preview ?? "").includes("Ditolak pagar AI Team") && !(denied.preview ?? "").includes("declined"), denied);
  check("P8 'selalu izinkan' tidak pernah dipilih", h.calls.permissions.every((item) => item.optionId !== "always"));
  const bash = h.of("tool").find((event) => event.name === "Bash");
  check("P9 perintah shell tampil lengkap, bukan argumen awal yang baru sebagian", (bash?.input as { command?: string } | undefined)?.command === "rm -rf /", bash);
  await h.close();
}

// A. kartu persetujuan
{
  const h = await harness({ mode: "ask" });
  h.runner.send("shell:npm publish");
  await until(() => h.runner.openRequests().length > 0);
  const card = h.runner.openRequests()[0] as { approvalId: string; toolName: string; input: { command?: string } } | undefined;
  check("A1 perintah di luar allow-list membuka kartu persetujuan", card?.toolName === "Bash" && (card.input.command ?? "").includes("npm publish"), card);
  check("A2 OpenCode menunggu: belum ada jawaban izin", h.calls.permissions.length === 0);
  h.runner.resolveRequest(card?.approvalId ?? "", { decision: "allow" });
  await h.done(1);
  check("A3 disetujui owner → 'once'", same(h.calls.permissions, [{ name: "shell", optionId: "once" }]), h.calls.permissions);

  h.runner.send("shell:npm publish --tag next");
  await until(() => h.runner.openRequests().length > 0);
  const second = h.runner.openRequests()[0] as { approvalId: string } | undefined;
  h.runner.resolveRequest(second?.approvalId ?? "", { decision: "deny", message: "jangan dirilis dulu" });
  await h.done(2);
  check("A4 ditolak owner → 'reject' dan alasannya sampai ke agen", h.calls.permissions[1]?.optionId === "reject" && (h.calls.prompts.at(-1) ?? "").includes("jangan dirilis dulu"), h.calls.prompts.at(-1)?.slice(0, 200));
  await h.close();
}

// M. mode dan tool terlarang
{
  const h = await harness({ mode: "readonly" });
  h.runner.send("write:src/a.ts");
  await h.done(1);
  check("M1 Hanya baca: tulis ditolak tanpa kartu", h.calls.permissions[0]?.optionId === "reject" && h.of("approval").length === 0, h.calls.permissions);
  check("M2 pesan pertama memuat peringatan Hanya baca", (h.calls.prompts[0] ?? "").includes("Hanya baca"));
  await h.close();
}
{
  const h = await harness({ mode: "auto" });
  h.runner.send("tool:subagent");
  await h.done(1);
  check("M3 subagen ditolak di mode Auto", h.calls.permissions[0]?.optionId === "reject", h.calls.permissions);
  h.runner.send("write:opencode.json");
  await h.done(2);
  check("M4 menulis config OpenCode ditolak di mode Auto", h.calls.permissions.at(-1)?.optionId === "reject", h.calls.permissions);
  await h.close();
}

// B. agen yang terus mengulang tool terlarang
{
  const h = await harness({ mode: "auto" });
  h.runner.send("bandel:rm -rf /");
  await h.done(1);
  const followUps = h.calls.prompts.filter((prompt) => prompt.startsWith("Pagar AI Team menolak")).length;
  check("B1 pesan lanjutan dibatasi", followUps === 4 && h.calls.permissions.length === 5 && h.calls.permissions.every((item) => item.optionId === "reject"), { followUps, permissions: h.calls.permissions.length });
  check("B2 giliran ditutup sebagai galat dengan pemberitahuan", h.outcomes[0]?.isError === true && h.of("notice").some((notice) => notice.text.includes("ditolak pagar")), h.outcomes[0]);
  await h.close();
}

// U. tool yang jalan tanpa bertanya, dan permintaan izin yang janggal
{
  const h = await harness({ mode: "auto" });
  h.runner.send("nakal:rm berkas");
  await h.done(1);
  await tick(60);
  check(
    "U1 tool yang selesai tanpa meminta izin menghentikan giliran dan mesinnya",
    h.outcomes.length === 1 && h.outcomes[0]?.isError === true && h.calls.kills === 1 && !h.of("assistant").some((event) => event.text === "lanjut"),
    { outcome: h.outcomes, kills: h.calls.kills },
  );
  check("U2 owner diberi tahu nama tool-nya", h.of("error").some((event) => event.message.includes("`shell`") && event.message.includes("tanpa meminta izin")), h.of("error"));
  await h.close();
}
{
  const h = await harness({ mode: "auto" });
  h.runner.send("gagal:x");
  await h.done(1);
  h.runner.send("nakal:cd src");
  await h.done(2);
  check("U3 tool yang gagal di sumbernya dan `cd` tidak menghentikan giliran", h.outcomes.every((item) => item.subtype === "success") && h.of("error").length === 0, h.outcomes);
  await h.close();
}
{
  const h = await harness({ offer: { kinds: ["allow_always", "reject_once"] } });
  h.runner.send("read:src/a.ts");
  await h.done(1);
  check("U4 tanpa pilihan 'sekali ini' izin ditolak, bukan jadi 'selalu'", h.calls.permissions[0]?.optionId === "reject", h.calls.permissions);
  await h.close();
}
{
  const h = await harness({ offer: { sessionId: "ses_lain" } });
  h.runner.send("read:src/a.ts");
  await h.done(1);
  check("U5 permintaan izin dari sesi lain ditolak", h.calls.permissions[0]?.optionId === "reject", h.calls.permissions);
  await h.close();
}

// S. Stop
{
  const h = await harness();
  h.runner.send("slow:x");
  await until(() => h.calls.prompts.length === 1);
  await tick(30);
  await h.runner.interrupt();
  await h.done(1);
  check("S1 Stop mengirim session/cancel dan menutup giliran tanpa pesan lanjutan", h.calls.cancels === 1 && h.outcomes[0]?.subtype === "interrupted" && h.calls.prompts.length === 1, { cancels: h.calls.cancels, outcome: h.outcomes[0], prompts: h.calls.prompts.length });
  await h.close();
}

// W. workspace dengan config OpenCode
{
  writeFileSync(join(workspace, "opencode.json"), "{}\n");
  const h = await harness();
  h.runner.send("halo");
  await h.done(1);
  check("W1 sesi tidak dimulai kalau workspace punya opencode.json", h.calls.news.length === 0 && h.of("error").some((event) => event.message.includes("opencode.json")) && h.outcomes[0]?.isError === true, h.of("error"));
  await h.close();
  rmSync(join(workspace, "opencode.json"));
}

rmSync(sandbox, { recursive: true, force: true });
if (failed > 0) {
  console.error(`\n${failed} uji OpenCode GAGAL.`);
  process.exit(1);
}
console.log("\nSemua uji OpenCode lulus.");
process.exit(0);
