import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { connectAcpProcess } from "ai-agent-auth/gemini";
import { auth } from "../../accounts/auth.ts";
import { isOpencodeAuthError, launchOpencodeProcess } from "../../accounts/opencode.ts";
import { CONFIG } from "../../config.ts";
import type { AcpDialect } from "../acp-dialect.ts";
import type { Launcher } from "../antigravity/process.ts";
import { classifyOpencodeTool, opencodeRunsWithoutAsking, opencodeUiTool } from "./tools.ts";

/**
 * Catatan untuk persona yang ditulis dengan nama tool Claude Code. Persona tidak disalin per mesin: cukup padanan
 * nama di sini.
 */
const OPENCODE_NOTES = `

# Catatan mesin (OpenCode)
Anda berjalan di OpenCode CLI, bukan Claude Code. Padanan nama tool yang disebut di atas:
- Bash → \`shell\`; Read/Edit/Write → \`read\`/\`edit\`/\`write\`; Grep/Glob → \`grep\`/\`glob\`.
- \`mcp__team__<tool>\` → \`team_<tool>\`, \`mcp__browser__<tool>\` → \`browser_<tool>\`, \`mcp__db__<tool>\` → \`db_<tool>\`.
- AskUserQuestion → tidak ada tool-nya di sini. Tulis pertanyaan untuk owner sebagai teks biasa, lalu akhiri giliran; jawabannya datang di pesan berikutnya.
- \`AGENTS.md\` dan \`CLAUDE.md\` project tidak dimuat otomatis di mesin ini. Kalau ada di folder kerja, baca dulu sebelum mulai.
Aturan AI Team untuk mesin ini:
- Jangan memakai subagen, skill, Code Mode, pembuatan gambar, atau browser bawaan OpenCode — semuanya ditolak. Kerjakan langsung di sesi ini.
- Setiap tool dinilai pagar AI Team sebelum berjalan. Kalau sebuah tool ditolak, giliran berhenti dan alasannya dikirim di pesan berikutnya: baca alasannya dan sesuaikan rencana; jangan mencari jalan memutar.
- Jangan membuat atau mengubah \`opencode.json\`, \`opencode.jsonc\`, atau folder \`.opencode/\`.
`;

/** Berkas di folder project yang dibaca OpenCode sebagai config dan bisa melonggarkan izin atau memuat plugin. */
const PROJECT_CONFIG = ["opencode.json", "opencode.jsonc", ".opencode"];

/** Alasan OpenCode tidak boleh dijalankan di folder ini, atau undefined kalau aman. */
export function opencodeWorkspaceBlocker(cwd: string): string | undefined {
  const found = PROJECT_CONFIG.find((name) => existsSync(join(cwd, name)));
  return found
    ? `Workspace ini punya \`${found}\`. Config OpenCode di dalam project lebih kuat daripada pagar AI Team dan bisa mengizinkan tool tanpa ditanya, jadi mesin OpenCode tidak dijalankan di sini. Pindahkan berkas itu, atau pakai mesin lain untuk tugas ini.`
    : undefined;
}

export const spawnOpencode: Launcher = ({ cwd, env, app }) => {
  const child = launchOpencodeProcess({ bin: CONFIG.opencode.bin, dir: CONFIG.opencode.dir, cwd, env });
  // OPENCODE_TRACE=<berkas>: catat JSON-RPC mentah untuk diagnosis (berisi isi percakapan — jangan dinyalakan permanen).
  const trace = process.env.OPENCODE_TRACE;
  return connectAcpProcess(child, app, {
    trace: trace
      ? (direction, chunk) =>
          appendFileSync(trace, `${JSON.stringify({ ts: new Date().toISOString(), pid: child.pid, direction, line: Buffer.from(chunk).toString("utf8") })}\n`)
      : undefined,
  });
};

export const OPENCODE_DIALECT: AcpDialect = {
  engine: "opencode",
  provider: "opencode",
  name: "OpenCode",
  accountLabel: "Akun OpenCode app",
  defaultModelLabel: "bawaan OpenCode",
  notes: OPENCODE_NOTES,
  launch: spawnOpencode,
  accountEnv: () => auth.env("opencode"),
  isAuthError: isOpencodeAuthError,
  classify: classifyOpencodeTool,
  uiTool: opencodeUiTool,
  gate: "permission",
  runsWithoutAsking: opencodeRunsWithoutAsking,
  systemPrompt: "preamble",
  workspaceBlocker: opencodeWorkspaceBlocker,
  deferEmptyToolCalls: true,
};
