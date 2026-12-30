/**
 * Pagar keras SQL read-only untuk Database MCP.
 *
 * Menjamin agen hanya dapat menjalankan query baca (SELECT, WITH baca, SHOW, DESCRIBE, EXPLAIN baca,
 * atau PRAGMA baca SQLite) — tidak pernah mutasi data, DDL, multi-statement, atau fungsi file sistem.
 * Seluruh fungsi bersifat murni sehingga dapat diuji deterministik tanpa koneksi DB.
 *
 * Yang menentukan keamanan diperiksa dari teks MENTAH, tanpa menebak mana string dan mana komentar: titik koma, komentar
 * eksekusi MySQL, serta fungsi berkas/server. Pembaca literal di bawah pasti ada beda-bacanya dengan database (mode SQL,
 * versi), dan beda-baca itulah yang dulu menyembunyikan `; COMMIT; DELETE …`. Tanpa titik koma hanya satu pernyataan yang
 * bisa jalan, dan pernyataan itu berada di transaksi READ ONLY (`mcp.ts`). Daftar kata kunci hanya lapis tambahan yang
 * memberi pesan jelas.
 */
import type { DbEngine } from "./config.ts";

const MAX_SQL_LENGTH = 8_000;

/** Kata kunci yang diizinkan mengawali pernyataan tunggal read-only. */
const ALLOWED_START = new Set(["SELECT", "WITH", "SHOW", "DESCRIBE", "DESC", "EXPLAIN", "PRAGMA"]);

/**
 * Kata kunci berbahaya / mutasi yang ditolak di mana pun di luar literal string & komentar.
 * Mencakup DML, DDL, DCL, kontrol transaksi, prosedur, dan fungsi baca/tulis file DB.
 */
const FORBIDDEN_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "CREATE",
  "TRUNCATE",
  "REPLACE",
  "MERGE",
  "UPSERT",
  "GRANT",
  "REVOKE",
  "EXEC",
  "EXECUTE",
  "CALL",
  "COPY",
  "LOAD",
  "OUTFILE",
  "DUMPFILE",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "LOCK",
  "UNLOCK",
  "SET",
  "DO",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "SAVEPOINT",
  "RELEASE",
  "PREPARE",
  "DEALLOCATE",
  "ANALYZE",
  "CLUSTER",
  "REFRESH",
  "REASSIGN",
  "DISCARD",
  "LISTEN",
  "NOTIFY",
  "IMPORT",
  "RENAME",
  "HANDLER",
  "RESET",
  "FLUSH",
  "KILL",
  "PURGE",
  "SHUTDOWN",
]);

/** Kata kunci di atas yang juga nama fungsi baca bila langsung diikuti `(`, mis. `replace(name, 'a', 'b')`. */
const FUNCTION_NAMES = new Set(["REPLACE", "INSERT", "TRUNCATE"]);

/**
 * Fungsi dan klausa yang menyentuh berkas, proses server, atau koneksi lain walau di dalam SELECT dan transaksi READ ONLY.
 * Dicari di teks mentah: menyebutnya di string atau komentar pun ditolak, supaya tidak bisa disembunyikan.
 */
const FORBIDDEN_RAW =
  /\b(pg_read_\w+|pg_ls_\w+|pg_stat_file|pg_write_\w+|pg_file_\w+|pg_execute_server_program|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_promote|pg_switch_wal|set_config|lo_import|lo_export|lo_from_bytea|lo_put|load_file|dblink\w*|xp_cmdshell|sys_exec|sys_eval|outfile|dumpfile)\b/i;

/** Nama kolom sensitif yang nilainya selalu disamarkan sebelum dikirim ke konteks model. */
const SENSITIVE_COL_RE = /(?:^|_)(?:password|passwd|pwd|secret|api_?key|private_?key|signing_?key|(?:api|access|refresh|remember|auth|session|bearer|reset|verify|verification)_?token|token_?hash|salt|pin_?hash|password_?hash)(?:$|_)/i;

/** Lewati literal berkutip mulai dari kutip pembuka di `start`; hasilnya posisi setelah kutip penutup. */
function skipQuoted(raw: string, start: number, quote: string, backslash: boolean): number {
  let i = start + 1;
  while (i < raw.length) {
    if (backslash && raw[i] === "\\") i += 2;
    else if (raw[i] !== quote) i += 1;
    else if (raw[i + 1] === quote) i += 2;
    else return i + 1;
  }
  return raw.length;
}

/** Lewati komentar blok. Postgres mengizinkan komentar bersarang, MySQL dan SQLite tidak. */
function skipBlockComment(raw: string, start: number, nested: boolean): number {
  let depth = 1;
  let i = start + 2;
  while (i < raw.length && depth > 0) {
    if (raw.startsWith("*/", i)) {
      depth -= 1;
      i += 2;
    } else if (nested && raw.startsWith("/*", i)) {
      depth += 1;
      i += 2;
    } else i += 1;
  }
  return i;
}

/**
 * Ganti komentar, isi string, dan nama berkutip dengan spasi/placeholder menurut aturan `engine`, supaya pemeriksaan kata
 * kunci tidak tertipu teks di dalamnya (`'DELETE'`, kolom `"set"`). Bukan batas keamanan; lihat catatan di atas berkas.
 */
export function stripSqlLiteralsAndComments(raw: string, engine: DbEngine = "postgres"): string {
  const mysql = engine === "mysql";
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    // MySQL: `--` baru komentar kalau diikuti spasi atau akhir teks (`1--1` adalah 1 - (-1)).
    if (raw.startsWith("--", i) && (!mysql || /^(\s|$)/.test(raw.slice(i + 2, i + 3)))) {
      while (i < raw.length && raw[i] !== "\n") i += 1;
      out += " ";
    } else if (mysql && ch === "#") {
      while (i < raw.length && raw[i] !== "\n") i += 1;
      out += " ";
    } else if (raw.startsWith("/*", i)) {
      i = skipBlockComment(raw, i, engine === "postgres");
      out += " ";
    } else if (ch === "'") {
      // Postgres hanya mengenal escape garis miring di E'…'.
      const escaped = mysql || (engine === "postgres" && /(^|[^A-Za-z0-9_$])[Ee]$/.test(raw.slice(Math.max(0, i - 2), i)));
      i = skipQuoted(raw, i, "'", escaped);
      out += " '' ";
    } else if (ch === '"') {
      i = skipQuoted(raw, i, '"', mysql);
      out += ' "" ';
    } else if (ch === "`" && engine !== "postgres") {
      i = skipQuoted(raw, i, "`", false);
      out += ' "" ';
    } else {
      // $$…$$ atau $tag$…$tag$, tetapi bukan di tengah nama (`a$b$`).
      const tag = engine === "postgres" && ch === "$" && !/[A-Za-z0-9_$\u0080-\uffff]/.test(raw[i - 1] ?? "") ? /^\$([A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(raw.slice(i))?.[0] : undefined;
      if (tag) {
        const end = raw.indexOf(tag, i + tag.length);
        i = end >= 0 ? end + tag.length : raw.length;
        out += " '' ";
      } else {
        out += ch;
        i += 1;
      }
    }
  }
  return out;
}

export type SqlCheckResult =
  | { ok: true; sql: string; firstKeyword: string; hasLimit: boolean }
  | { ok: false; reason: string };

/** Validasi ketat bahwa query adalah SATU pernyataan read-only yang aman menurut aturan `engine`. */
export function validateReadOnlySql(raw: string, engine: DbEngine = "postgres"): SqlCheckResult {
  if (typeof raw !== "string") return { ok: false, reason: "query SQL harus berupa teks" };
  if (raw.includes("\0")) return { ok: false, reason: "query SQL mengandung karakter null" };
  if (!raw.trim()) return { ok: false, reason: "query SQL kosong" };
  const sql = raw.trim().replace(/[;\s]+$/, "");
  if (!sql) return { ok: false, reason: "query SQL kosong" };
  if (sql.length > MAX_SQL_LENGTH) {
    return { ok: false, reason: `query SQL terlalu panjang (maks ${MAX_SQL_LENGTH} karakter)` };
  }

  // Tiga pemeriksaan teks mentah. Lihat catatan di atas berkas: jangan dipindah ke setelah pembersihan literal.
  if (sql.includes(";")) {
    return {
      ok: false,
      reason: "hanya satu pernyataan SQL per panggilan. Titik koma ditolak di mana pun, termasuk di dalam string; pakai CHR(59) atau CHAR(59) kalau perlu mencarinya",
    };
  }
  if (/\/\*\s*(!|M!)/i.test(sql)) return { ok: false, reason: "komentar eksekusi MySQL (`/*! … */`) dilarang" };
  if (/\bU&\s*["']/i.test(sql)) return { ok: false, reason: "nama atau string Unicode-escape (`U&`) dilarang" };
  const system = FORBIDDEN_RAW.exec(sql)?.[1];
  if (system) return { ok: false, reason: `\`${system}\` menyentuh berkas atau server database, jadi dilarang pada mode read-only` };

  const cleaned = stripSqlLiteralsAndComments(sql, engine);
  const words = [...cleaned.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)];
  const first = words[0]?.[0].toUpperCase();
  if (!first || !ALLOWED_START.has(first)) {
    return {
      ok: false,
      reason: `pernyataan harus diawali SELECT, WITH, SHOW, DESCRIBE, EXPLAIN, atau PRAGMA baca (bukan ${first ?? "kosong"})`,
    };
  }

  // PRAGMA hanya boleh baca (tanpa `=` yang mengubah pengaturan SQLite).
  if (first === "PRAGMA" && cleaned.includes("=")) {
    return { ok: false, reason: "PRAGMA hanya diizinkan untuk membaca metadata (tanpa tanda `=`)" };
  }

  // Tolak `SELECT ... INTO ...` (membuat tabel atau menulis file di PG/MySQL).
  if (/\bINTO\b/i.test(cleaned)) {
    return { ok: false, reason: "klausa `INTO` dilarang pada mode read-only" };
  }

  // Tolak `FOR UPDATE` / `FOR SHARE` / `LOCK IN SHARE MODE` agar tidak mengunci baris di staging.
  if (/\bFOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b/i.test(cleaned) || /\bLOCK\s+IN\s+SHARE\s+MODE\b/i.test(cleaned)) {
    return { ok: false, reason: "klausa pengunci baris (`FOR UPDATE` / `FOR SHARE`) dilarang agar tidak mengganggu staging" };
  }

  for (const [index, match] of words.entries()) {
    const upper = match[0].toUpperCase();
    if (!FORBIDDEN_KEYWORDS.has(upper)) continue;
    if (FUNCTION_NAMES.has(upper) && /^\s*\(/.test(cleaned.slice(match.index + upper.length))) continue;
    if (upper === "CREATE" && first === "SHOW" && index === 1) continue; // SHOW CREATE TABLE x
    if (cleaned[match.index - 1] === ".") continue; // kolom `t.set`
    return { ok: false, reason: `kata kunci \`${upper}\` dilarang pada koneksi database read-only` };
  }

  return { ok: true, sql, firstKeyword: first, hasLimit: /\bLIMIT\b/i.test(cleaned) };
}

/** Validasi nama tabel/skema aman (mis. `users` atau `public.orders`) untuk tool `describe_table` / `sample_rows`. */
export function isSafeIdentifier(raw: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63})?$/.test(raw.trim());
}

/** Samarkan kolom yang namanya mengindikasikan kredensial/token agar tidak bocor ke transcript model. */
export function redactSensitiveRows(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const copy: Record<string, unknown> = {};
    for (const [col, val] of Object.entries(row)) {
      if (SENSITIVE_COL_RE.test(col) && val !== null && val !== undefined && typeof val !== "boolean") {
        copy[col] = "[disamarkan]";
      } else {
        copy[col] = val;
      }
    }
    return copy;
  });
}

/** Format array baris query menjadi tabel Markdown ringkas yang mudah dibaca agen. */
export function formatRowsMarkdown(
  rows: Array<Record<string, unknown>>,
  options: { maxCellChars?: number } = {},
): string {
  if (rows.length === 0) return "(0 baris)";
  const maxCell = options.maxCellChars ?? 160;
  const cols = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cellText = (value: unknown): string => {
    if (value === null || value === undefined) return "NULL";
    let str = typeof value === "object" ? JSON.stringify(value) : String(value);
    str = str.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
    return str.length > maxCell ? `${str.slice(0, maxCell - 1)}…` : str;
  };
  const header = `| ${cols.join(" | ")} |`;
  const sep = `| ${cols.map(() => "---").join(" | ")} |`;
  const body = rows.map((row) => `| ${cols.map((col) => cellText(row[col])).join(" | ")} |`);
  return [header, sep, ...body].join("\n");
}
