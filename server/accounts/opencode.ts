import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import { findLoginUrl, findOnPath, noBrowserEnv, safeMessage, type ProviderDefinition, type ProviderRuntime } from "ai-agent-auth";
import { connectAcpProcess } from "ai-agent-auth/gemini";
import type { AccountRecord, Env, ModelOption } from "ai-agent-auth/types";

/**
 * Akun OpenCode milik app (OpenCode CLI 2.x). Semua data CLI (login, sesi, config) ada di folder akun lewat `XDG_*`,
 * terpisah dari `opencode` di terminal pemilik dan dari layanan latarnya.
 *
 * Yang diperiksa di CLI 2.6.7 (30 Des 2026):
 * - `opencode acp` memulai server pribadi; perintah lain (`auth …`) butuh `--standalone` supaya tidak menyentuh
 *   layanan latar terminal.
 * - Tanpa login pun ada model gratis. Login penyedia lain lewat kode perangkat: CLI mencetak `Enter code: XXXX-XXXX`
 *   dan sebuah URL, lalu menunggu.
 * - Kunci API hanya bisa diisi di terminal interaktif, jadi belum didukung di sini.
 */

/** Kredensial penyedia model yang tidak boleh ikut dari shell: OpenCode hanya memakai login yang dibuat di app. */
export const OPENCODE_STRIPPED_ENV = [
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENCODE_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "DEEPSEEK_API_KEY",
  "XAI_API_KEY",
  "TOGETHER_API_KEY",
  "FIREWORKS_API_KEY",
  "CEREBRAS_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "AZURE_API_KEY",
  "AZURE_RESOURCE_NAME",
  "AWS_BEARER_TOKEN_BEDROCK",
  "LITELLM_API_KEY",
  "PORTKEY_API_KEY",
  "KONG_API_KEY",
  "BIFROST_API_KEY",
] as const;

/** Sumber config lain yang dimuat sesudah config pagar, jadi satu variabel env bisa membalik seluruh pagar. */
export const OPENCODE_CONFIG_ENV = ["OPENCODE_CONFIG", "OPENCODE_CONFIG_CONTENT", "OPENCODE_CONFIG_DIR"] as const;

export type OpencodeDirs = { data: string; config: string; state: string; cache: string; probe: string };

export function opencodeDirs(dir: string): OpencodeDirs {
  return {
    data: join(dir, "data"),
    config: join(dir, "config"),
    state: join(dir, "state"),
    cache: join(dir, "cache"),
    probe: join(dir, "probe"),
  };
}

/** Berkas config global OpenCode milik app. */
export function opencodeConfigFile(dir: string): string {
  return join(opencodeDirs(dir).config, "opencode", "opencode.json");
}

/**
 * Pagar di sisi OpenCode. Aturan terakhir yang cocok menang, jadi urutannya penting:
 * 1. semua tool bertanya ke klien ACP, yaitu AI Team, yang menilainya dengan `decideTool`;
 * 2. tool yang tidak pernah dipakai di AI Team ditolak di sumbernya.
 */
export const OPENCODE_GUARD_CONFIG = {
  $schema: "https://opencode.ai/config.json",
  permissions: [
    { action: "*", resource: "*", effect: "ask" },
    { action: "subagent", resource: "*", effect: "deny" },
    { action: "skill", resource: "*", effect: "deny" },
    { action: "question", resource: "*", effect: "deny" },
    { action: "generate_image", resource: "*", effect: "deny" },
    { action: "execute", resource: "*", effect: "deny" },
  ],
} as const;

/**
 * Tulis ulang config pagar setiap kali OpenCode dijalankan, supaya isinya pulih kalau pernah diubah. Ditulis ke berkas
 * sementara lalu dipindah: OpenCode menganggap config kosong sebagai "semua boleh", jadi proses lain yang sedang mulai
 * tidak boleh sempat melihat berkas setengah jadi.
 */
export function ensureOpencodeConfig(dir: string): void {
  const dirs = opencodeDirs(dir);
  for (const path of Object.values(dirs)) mkdirSync(path, { recursive: true, mode: 0o700 });
  const file = opencodeConfigFile(dir);
  mkdirSync(join(dirs.config, "opencode"), { recursive: true, mode: 0o700 });
  const draft = `${file}.${randomUUID()}.tmp`;
  writeFileSync(draft, `${JSON.stringify(OPENCODE_GUARD_CONFIG, null, 2)}\n`, { mode: 0o600 });
  renameSync(draft, file);
}

/** Env proses OpenCode milik app. */
export function opencodeEnv(dir: string, base: Env): Env {
  const dirs = opencodeDirs(dir);
  const env: Env = {
    ...base,
    XDG_DATA_HOME: dirs.data,
    XDG_CONFIG_HOME: dirs.config,
    XDG_STATE_HOME: dirs.state,
    XDG_CACHE_HOME: dirs.cache,
    // Tanpa ini OpenCode ikut membaca skill, perintah, dan prompt Claude Code milik pemilik.
    OPENCODE_DISABLE_CLAUDE_CODE: "1",
    // Config di workspace, semua folder induknya, dan `~/.opencode` dimuat sesudah config pagar dan bisa mengizinkan
    // tool tanpa ditanya. Dengan ini hanya config pagar yang dibaca (diperiksa lewat `opencode debug config`).
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
  };
  for (const name of [...OPENCODE_STRIPPED_ENV, ...OPENCODE_CONFIG_ENV]) env[name] = undefined;
  return env;
}

/** Proses `opencode acp` milik app; config pagar ditulis ulang dulu. Process group sendiri supaya bisa dihentikan utuh. */
export function launchOpencodeProcess(options: { bin: string; dir: string; cwd: string; env: Env }): ChildProcess {
  ensureOpencodeConfig(options.dir);
  return spawn(options.bin, ["acp"], {
    cwd: options.cwd,
    env: options.env as NodeJS.ProcessEnv,
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

type ConfigSelect = { id?: unknown; category?: unknown; currentValue?: unknown; options?: unknown };

/** Daftar model dari `configOptions` sesi ACP OpenCode. */
export function modelsFromConfig(raw: unknown): { models: ModelOption[]; defaultModel?: string } {
  const option = (Array.isArray(raw) ? (raw as ConfigSelect[]) : []).find((item) => item?.id === "model" || item?.category === "model");
  const models: ModelOption[] = [];
  for (const item of Array.isArray(option?.options) ? option.options : []) {
    const record = item as { value?: unknown; name?: unknown; description?: unknown };
    if (typeof record.value !== "string" || !record.value) continue;
    models.push({
      id: record.value,
      name: typeof record.name === "string" && record.name ? record.name : record.value,
      ...(typeof record.description === "string" && record.description ? { description: record.description } : {}),
    });
  }
  const current = typeof option?.currentValue === "string" ? option.currentValue : undefined;
  return { models, defaultModel: current && models.some((model) => model.id === current) ? current : models[0]?.id };
}

const PROVIDER_NAME: Record<string, string> = { opencode: "OpenCode", openai: "ChatGPT", openrouter: "OpenRouter", anthropic: "Anthropic" };

/** Penyedia yang modelnya tersedia, dari awalan id model (`penyedia/model`). */
export function providersOf(models: readonly ModelOption[]): string[] {
  const seen = new Set<string>();
  for (const model of models) {
    const index = model.id.indexOf("/");
    if (index > 0) seen.add(model.id.slice(0, index));
  }
  return [...seen];
}

/** Ringkasan akun untuk kartu: penyedia yang terhubung, atau "Model gratis" kalau hanya model gratis OpenCode. */
export function opencodePlan(models: readonly ModelOption[]): string {
  const providers = providersOf(models);
  const paid = models.some((model) => !/-free$|\/big-pickle$/.test(model.id));
  if (providers.length <= 1 && !paid) return "Model gratis";
  return providers.map((id) => PROVIDER_NAME[id] ?? id).join(", ");
}

/** Login yang bisa dimulai dari app: semuanya alur kode perangkat, tanpa terminal interaktif. */
export const OPENCODE_LOGINS = {
  opencode: { label: "Akun OpenCode (Go / Zen)", method: "device" },
  openai: { label: "ChatGPT (OpenAI)", method: "chatgpt-headless" },
} as const;

export type OpencodeIntegration = keyof typeof OPENCODE_LOGINS;

export function isOpencodeIntegration(value: unknown): value is OpencodeIntegration {
  return typeof value === "string" && Object.hasOwn(OPENCODE_LOGINS, value);
}

/** Host yang boleh muncul sebagai URL login dari `opencode auth login`. */
export const OPENCODE_LOGIN_HOSTS = ["opencode.ai", "auth.openai.com"];

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** URL dan kode perangkat dari output `opencode auth login` (`Enter code: XXXX-XXXX`, lalu URL-nya). */
export function parseDeviceLogin(output: string, hosts: string[] = OPENCODE_LOGIN_HOSTS): { url?: string; code?: string } {
  const text = output.replace(ANSI, "");
  const code = /Enter code:\s*([A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8})+)/i.exec(text)?.[1];
  return { url: findLoginUrl(text, hosts), ...(code ? { code } : {}) };
}

export function isOpencodeAuthError(text: string): boolean {
  return /unauthori[sz]ed|\b401\b|invalid[_\s-]?(?:api[_\s-]?key|token|grant)|token (?:has )?expired|not authenticated|login required/i.test(text);
}

export type OpencodeInfo = { models: ModelOption[]; defaultModel?: string };

export type OpencodeProbe = (options: { bin: string; dir: string; env: Env; timeoutMs: number }) => Promise<OpencodeInfo>;

/** Buka sesi ACP kosong di folder `probe` milik akun dan baca daftar modelnya. Tidak ada prompt yang dikirim. */
export const probeOpencode: OpencodeProbe = async ({ bin, dir, env, timeoutMs }) => {
  const cwd = opencodeDirs(dir).probe;
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const child = launchOpencodeProcess({ bin, dir, cwd, env });
  const app = acp
    .client({ name: "ai-team-probe" })
    .onRequest(acp.methods.client.session.requestPermission, () => ({ outcome: { outcome: "cancelled" as const } }))
    .onNotification(acp.methods.client.session.update, () => undefined);
  const proc = connectAcpProcess(child, app);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = (async () => {
      await proc.connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "ai-team", version: "0.1.0" },
      });
      const session = await proc.connection.agent.request(acp.methods.agent.session.new, { cwd, mcpServers: [] });
      return modelsFromConfig((session as { configOptions?: unknown }).configOptions);
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`OpenCode tidak menjawab dalam ${Math.round(timeoutMs / 1000)} detik`)), timeoutMs);
    });
    const exited = proc.exited.then(() => {
      throw new Error(`OpenCode berhenti sebelum menjawab${proc.stderrTail() ? `: ${safeMessage(proc.stderrTail()) ?? ""}` : ""}`);
    });
    return await Promise.race([work, timeout, exited]);
  } finally {
    clearTimeout(timer);
    await proc.kill();
  }
};

export type OpencodeLoginView = {
  integration: OpencodeIntegration;
  phase: "starting" | "awaiting" | "verifying" | "done" | "failed" | "cancelled";
  /** Halaman tempat pemilik memasukkan kode. Hanya untuk pemilik; tidak pernah dicatat di log. */
  url?: string;
  code?: string;
  error?: string;
  startedAt: string;
};

export type OpencodeProviderOptions = {
  dir: string;
  /** Program OpenCode CLI. Bawaan `opencode`. */
  bin?: string;
  probe?: OpencodeProbe;
  probeTimeoutMs?: number;
  loginTimeoutMs?: number;
  spawn?: typeof spawn;
};

export type OpencodeRuntime = ProviderRuntime & {
  bin(): string | undefined;
  /** Baca daftar model dengan login yang ada sekarang. */
  info(): Promise<OpencodeInfo>;
  /** Mulai login kode perangkat. `onDone` dipanggil setelah CLI keluar dengan sukses. */
  startLogin(integration: OpencodeIntegration, onDone: () => Promise<void>): void;
  cancelLogin(): void;
  clearLogin(): void;
  loginView(): OpencodeLoginView | undefined;
  onLoginChange(listener: () => void): () => void;
};

const PROBE_TIMEOUT_MS = 60_000;
const LOGIN_TIMEOUT_MS = 10 * 60_000;

let runtime: OpencodeRuntime | undefined;

/** Runtime penyedia OpenCode yang terpasang di `auth` (ada setelah `createAgentAuth`). */
export function opencodeRuntime(): OpencodeRuntime {
  if (!runtime) throw new Error("penyedia OpenCode belum dipasang");
  return runtime;
}

export function opencodeProvider(options: OpencodeProviderOptions): ProviderDefinition<"opencode"> {
  return {
    id: "opencode",
    label: "OpenCode",
    dir: options.dir,
    create(context) {
      const dir = context.dir;
      const binName = options.bin ?? "opencode";
      const probe = options.probe ?? probeOpencode;
      const spawnProcess = options.spawn ?? spawn;
      const bin = () => findOnPath(binName);
      const env = (): Env => opencodeEnv(dir, context.baseEnv());
      const listeners = new Set<() => void>();
      const changed = () => {
        for (const listener of listeners) listener();
      };

      let login: (OpencodeLoginView & { child?: ChildProcess; timer?: ReturnType<typeof setTimeout> }) | undefined;

      const stopLogin = () => {
        if (!login) return;
        clearTimeout(login.timer);
        const child = login.child;
        login.child = undefined;
        if (child && child.exitCode === null && child.signalCode === null) {
          try {
            if (child.pid !== undefined) process.kill(-child.pid, "SIGTERM");
            else child.kill("SIGTERM");
          } catch {
            // sudah berhenti
          }
        }
      };

      const info = async (): Promise<OpencodeInfo> => {
        const found = bin();
        if (!found) throw new Error(`program ${binName} belum terpasang`);
        return probe({ bin: found, dir, env: env(), timeoutMs: options.probeTimeoutMs ?? PROBE_TIMEOUT_MS });
      };

      const created: OpencodeRuntime = {
        bin,
        info,
        missing: () => (bin() ? undefined : `program ${binName} belum terpasang di mesin ini (pasang OpenCode CLI dulu)`),
        env: async () => {
          ensureOpencodeConfig(dir);
          return env();
        },
        loginSpec: async () => {
          throw new Error("akun OpenCode ditambahkan lewat dialognya sendiri di Pengaturan → Akun AI");
        },
        verifyLogin: async () => ({ ok: false, error: "akun OpenCode ditambahkan lewat dialognya sendiri" }),
        async refresh(record: AccountRecord): Promise<AccountRecord> {
          const next = await info();
          if (next.models.length === 0) throw new Error("OpenCode tidak mengembalikan satu pun model");
          return {
            ...record,
            status: "ok",
            error: undefined,
            plan: opencodePlan(next.models),
            models: next.models,
            defaultModel: next.defaultModel,
            checkedAt: new Date(context.now()).toISOString(),
          };
        },
        async logout() {
          stopLogin();
          login = undefined;
          // Login tersimpan di basis data OpenCode bersama riwayat sesinya; keduanya dihapus.
          rmSync(dir, { recursive: true, force: true });
        },
        isAuthError: isOpencodeAuthError,

        startLogin(integration, onDone) {
          const found = bin();
          if (!found) throw new Error(`program ${binName} belum terpasang`);
          if (login && (login.phase === "starting" || login.phase === "awaiting" || login.phase === "verifying")) {
            throw new Error("login OpenCode lain masih berjalan");
          }
          ensureOpencodeConfig(dir);
          const { method } = OPENCODE_LOGINS[integration];
          const child = spawnProcess(found, ["auth", "login", integration, "--method", method, "--standalone"], {
            cwd: opencodeDirs(dir).probe,
            env: noBrowserEnv(env()) as NodeJS.ProcessEnv,
            detached: true,
            stdio: ["ignore", "pipe", "pipe"],
          });
          context.track(child);
          const current: NonNullable<typeof login> = { integration, phase: "starting", startedAt: new Date(context.now()).toISOString(), child };
          login = current;
          let output = "";
          const onData = (chunk: Buffer) => {
            output = `${output}${chunk.toString("utf8")}`.slice(-16_000);
            if (login !== current || current.phase !== "starting") return;
            const parsed = parseDeviceLogin(output);
            if (!parsed.url) return;
            current.url = parsed.url;
            current.code = parsed.code;
            current.phase = "awaiting";
            changed();
          };
          child.stdout?.on("data", onData);
          child.stderr?.on("data", onData);
          current.timer = setTimeout(() => {
            if (login !== current || current.phase === "done") return;
            stopLogin();
            current.phase = "failed";
            current.error = "Login tidak selesai dalam 10 menit.";
            changed();
          }, options.loginTimeoutMs ?? LOGIN_TIMEOUT_MS);
          const finish = (code: number | null, failure?: string) => {
            if (login !== current || current.child !== child) return;
            clearTimeout(current.timer);
            current.child = undefined;
            current.url = undefined;
            current.code = undefined;
            if (code !== 0 || failure || /\bFailed\b|\bCancelled\b/.test(output.replace(ANSI, "").split("\n").slice(-3).join("\n"))) {
              current.phase = "failed";
              current.error = failure ?? safeMessage(output.replace(ANSI, "")) ?? "Login OpenCode gagal.";
              changed();
              return;
            }
            current.phase = "verifying";
            changed();
            void onDone().then(
              () => {
                if (login !== current) return;
                current.phase = "done";
                changed();
              },
              (error: Error) => {
                if (login !== current) return;
                current.phase = "failed";
                current.error = error.message.slice(0, 300);
                changed();
              },
            );
          };
          child.once("error", (error) => finish(null, `OpenCode tidak bisa dijalankan: ${error.message}`));
          child.once("exit", (code) => finish(code));
          changed();
        },
        cancelLogin() {
          if (!login || !login.child) return;
          const current = login;
          stopLogin();
          current.phase = "cancelled";
          current.url = undefined;
          current.code = undefined;
          changed();
        },
        clearLogin() {
          stopLogin();
          login = undefined;
          changed();
        },
        loginView() {
          if (!login) return undefined;
          const { child: _child, timer: _timer, ...view } = login;
          return view;
        },
        onLoginChange(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        dispose: async () => {
          stopLogin();
        },
      };
      runtime = created;
      return created;
    },
  };
}
