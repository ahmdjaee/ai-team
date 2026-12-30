import { basename } from "node:path";
import { OUR_MCP_SERVERS, type ToolClass } from "../antigravity/tools.ts";

/**
 * Tool OpenCode 2.6 seperti yang muncul di `session/request_permission` (nama dan argumen dicatat dari CLI 2.6.7,
 * 30 Des 2026): `toolCall.name` adalah nama tool, `rawInput` argumennya. Tool yang tidak ada di sini dianggap tidak
 * dikenal: kartu persetujuan, atau ditolak di mode Hanya baca.
 */

const BLOCKED: Record<string, string> = {
  subagent: "subagen tidak didukung di AI Team — kerjakan langsung di sesi ini",
  task: "subagen tidak didukung di AI Team — kerjakan langsung di sesi ini",
  skill: "skill OpenCode tidak dipakai di AI Team — ikuti instruksi peran di pesan pembuka",
  question: "tool question tidak dipakai — tulis pertanyaan untuk owner sebagai teks biasa lalu akhiri giliran",
  generate_image: "pembuatan gambar tidak didukung di AI Team",
  execute: "Code Mode OpenCode tidak didukung di AI Team — panggil tool satu per satu",
  browser: "browser bawaan OpenCode tidak dipakai — gunakan tool browser_* milik AI Team",
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Path berkas dari argumen tool; nama argumennya berbeda antar-versi OpenCode. */
function pathOf(args: Record<string, unknown>): string {
  return str(args.path) || str(args.filePath) || str(args.file_path) || str(args.file);
}

/** Berkas config OpenCode di dalam project: isinya bisa melonggarkan izin atau memuat plugin. */
export function isOpencodeConfigPath(path: string): boolean {
  if (!path) return false;
  const name = basename(path);
  return name === "opencode.json" || name === "opencode.jsonc" || /(^|\/)\.opencode(\/|$)/.test(path);
}

/**
 * Panggilan yang diselesaikan OpenCode tanpa bertanya walau config pagarnya berlaku: `invalid` (argumen salah, isinya hanya
 * pesan galat) dan perintah yang cuma `cd <folder>`. Selain itu harus selalu ada permintaan izin.
 */
export function opencodeRunsWithoutAsking(name: string, args: Record<string, unknown>): boolean {
  if (name === "invalid") return true;
  return name === "shell" && /^\s*cd(\s+[\w./~@+-]+)?\s*$/.test(str(args.command));
}

/** Path yang disentuh sebuah patch (`*** Update File: x`, `*** Add File: x`, `+++ b/x`). */
export function patchPaths(patch: string): string[] {
  const paths = new Set<string>();
  for (const match of patch.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) paths.add((match[1] ?? "").trim());
  for (const match of patch.matchAll(/^\*\*\* Move to: (.+)$/gm)) paths.add((match[1] ?? "").trim());
  for (const match of patch.matchAll(/^(?:\+\+\+|---) (?:[ab]\/)?(.+)$/gm)) {
    const path = (match[1] ?? "").trim();
    if (path && path !== "/dev/null") paths.add(path);
  }
  return [...paths].filter(Boolean);
}

/** `team_findings_list` → { server: "team", tool: "findings_list" } untuk server MCP milik AI Team. */
export function splitOpencodeMcp(name: string): { server: string; tool: string } | undefined {
  for (const server of OUR_MCP_SERVERS) {
    if (name.startsWith(`${server}_`)) return { server, tool: name.slice(server.length + 1) };
  }
  return undefined;
}

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function classifyOpencodeTool(name: string, args: Record<string, unknown>): ToolClass {
  switch (name) {
    case "read":
      return { kind: "read", path: pathOf(args) };
    case "glob":
    case "grep":
    case "list":
      // Mencari di seluruh isi sebuah folder (bawaannya cwd sesi), jadi turunannya ikut dinilai.
      return { kind: "search", path: pathOf(args) || "." };
    case "external_directory": {
      // Izin tambahan saat tool menyentuh path di luar project; tool-nya sendiri tetap dinilai terpisah.
      const path = pathOf(args) || str(args.directory);
      return path ? { kind: "read", path } : { kind: "unknown" };
    }
    case "edit":
    case "write": {
      const path = pathOf(args);
      if (isOpencodeConfigPath(path)) return { kind: "blocked", reason: "config OpenCode di dalam project tidak boleh diubah agen" };
      return { kind: "write", path };
    }
    case "patch":
    case "apply_patch": {
      const single = pathOf(args);
      const paths = single ? [single] : patchPaths(str(args.patchText) || str(args.patch) || str(args.input));
      if (paths.length === 0) return { kind: "unknown" };
      if (paths.some(isOpencodeConfigPath)) return { kind: "blocked", reason: "config OpenCode di dalam project tidak boleh diubah agen" };
      return paths.length === 1 ? { kind: "write", path: paths[0] as string } : { kind: "writes", paths };
    }
    case "shell":
    case "bash": {
      const command = str(args.command);
      const cwd = str(args.cwd) || str(args.workdir);
      // Perintah dijalankan di `cwd`: pagar harus melihat perpindahan folder itu.
      return { kind: "exec", command: cwd && command ? `cd ${quote(cwd)} && ${command}` : command };
    }
    case "webfetch":
    case "websearch":
      return { kind: "web" };
    case "todowrite":
    case "todoread":
    case "todo":
      return { kind: "progress" };
    case "opencode_list_mcp_resources":
    case "opencode_read_mcp_resource":
      return { kind: "ours" };
  }
  const blocked = BLOCKED[name];
  if (blocked) return { kind: "blocked", reason: blocked };
  if (splitOpencodeMcp(name)) return { kind: "ours" };
  if (/browser/i.test(name)) return { kind: "blocked", reason: BLOCKED.browser as string };
  return { kind: "unknown" };
}

/**
 * Nama dan input tool versi UI, setara Claude Code (Bash/Read/Write/Edit, `mcp__server__tool`), supaya timeline,
 * kartu persetujuan, dan tab Live tidak perlu tahu mesin mana yang menjalankan tugas.
 */
export function opencodeUiTool(name: string, args: Record<string, unknown>): { name: string; input: Record<string, unknown> } {
  switch (name) {
    case "shell":
    case "bash":
      return { name: "Bash", input: { command: str(args.command), ...(str(args.description) ? { description: str(args.description) } : {}) } };
    case "read":
      return {
        name: "Read",
        input: {
          file_path: pathOf(args),
          ...(typeof args.offset === "number" ? { offset: args.offset } : {}),
          ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
        },
      };
    case "write":
      return { name: "Write", input: { file_path: pathOf(args), content: str(args.content) } };
    case "edit":
      return {
        name: "Edit",
        input: {
          file_path: pathOf(args),
          old_string: str(args.oldString) || str(args.old_string),
          new_string: str(args.newString) || str(args.new_string),
        },
      };
    case "glob":
      return { name: "Glob", input: { pattern: str(args.pattern), ...(pathOf(args) ? { path: pathOf(args) } : {}) } };
    case "grep":
      return { name: "Grep", input: { pattern: str(args.pattern), ...(pathOf(args) ? { path: pathOf(args) } : {}) } };
    case "webfetch":
      return { name: "WebFetch", input: { url: str(args.url) } };
    case "websearch":
      return { name: "WebSearch", input: { query: str(args.query) } };
    case "todowrite":
      return { name: "TodoWrite", input: { todos: Array.isArray(args.todos) ? args.todos : [] } };
  }
  const mcp = splitOpencodeMcp(name);
  if (mcp) return { name: `mcp__${mcp.server}__${mcp.tool}`, input: args };
  return { name, input: args };
}
