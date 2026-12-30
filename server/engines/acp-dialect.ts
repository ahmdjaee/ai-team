import type { EngineId, ProviderId } from "../types.ts";
import type { Launcher } from "./antigravity/process.ts";
import type { ToolClass } from "./antigravity/tools.ts";

/**
 * Hal yang berbeda antar-mesin ACP di `AcpTaskRunner`. Runner, slot, kunci workspace, kartu persetujuan, dan
 * keputusan izin (`decideTool`) sama untuk semua mesin; yang berbeda hanya yang ada di sini.
 */
export type AcpDialect = {
  engine: EngineId;
  provider: ProviderId;
  /** Nama mesin di pesan untuk pemilik, mis. "Antigravity". */
  name: string;
  /** Sumber akun di kartu awal sesi. */
  accountLabel: string;
  /** Teks model kalau tidak ada model yang dipilih. */
  defaultModelLabel: string;
  /** Catatan untuk persona: padanan nama tool dan aturan AI Team di mesin ini. */
  notes: string;
  launch: Launcher;
  accountEnv: () => Promise<Record<string, string | undefined>>;
  isAuthError: (text: string) => boolean;
  classify: (name: string, args: Record<string, unknown>) => ToolClass;
  uiTool: (name: string, args: Record<string, unknown>) => { name: string; input: Record<string, unknown> };
  /**
   * Di mana tool dinilai sebelum berjalan:
   * - `hook`: hook PreToolUse milik CLI memanggil AI Team (agy). `session/request_permission` hanya menjawab dari
   *   keputusan hook itu.
   * - `permission`: CLI menanyakan setiap tool lewat `session/request_permission` (OpenCode dengan aturan "tanya
   *   semua"), dan di situlah AI Team menilainya.
   */
  gate: "hook" | "permission";
  /**
   * Khusus gerbang `permission`: panggilan yang memang selesai tanpa ditanyakan CLI dan tidak menyentuh apa pun. Tool
   * lain yang selesai tanpa bertanya dianggap melewati pagar, dan gilirannya dihentikan.
   */
  runsWithoutAsking?: (name: string, args: Record<string, unknown>) => boolean;
  /**
   * `meta`: persona dikirim sebagai system prompt sesi lewat `_meta`. `preamble`: mesin tidak punya tempat itu, jadi
   * persona dikirim sebagai pembuka pesan pertama setiap kali prosesnya mulai.
   */
  systemPrompt: "meta" | "preamble";
  sessionMeta?: (systemPrompt: string) => Record<string, unknown>;
  /** Alasan sesi tidak boleh dimulai di folder ini; undefined = boleh. */
  workspaceBlocker?: (cwd: string) => string | undefined;
  /**
   * `true`: tool diumumkan ke UI baru setelah argumennya lengkap. OpenCode mengirim `tool_call` pertama berstatus
   * `pending` dengan `rawInput` kosong atau baru sebagian (mis. hanya `cwd`).
   */
  deferEmptyToolCalls?: boolean;
};
