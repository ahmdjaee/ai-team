/**
 * Pagar keras SQL read-only untuk Database MCP.
 *
 * Menjamin agen hanya dapat menjalankan query baca (SELECT, WITH baca, SHOW, DESCRIBE, EXPLAIN baca,
 * atau PRAGMA baca SQLite) — tidak pernah mutasi data, DDL, multi-statement, atau fungsi file sistem.
 * Seluruh fungsi bersifat murni sehingga dapat diuji deterministik tanpa koneksi DB.
 */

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

/** Fungsi DB berbahaya yang bisa menyentuh file sistem / proses server meskipun dalam SELECT. */
const FORBIDDEN_FUNCTIONS = /\b(pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_write_file|pg_execute_server_program|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|lo_import|lo_export|load_file|dblink|dblink_exec|xp_cmdshell)\s*\(/i;

/** Nama kolom sensitif yang nilainya selalu disamarkan sebelum dikirim ke konteks model. */
const SENSITIVE_COL_RE = /(?:^|_)(?:password|passwd|pwd|secret|api_?key|private_?key|signing_?key|(?:api|access|refresh|remember|auth|session|bearer|reset|verify|verification)_?token|token_?hash|salt|pin_?hash|password_?hash)(?:$|_)/i;

/**
 * Bersihkan komentar (`--`, `/* *\/`, `#`) dan isi literal string (`'...'`, `"..."`, `$$...$$`)
 * menjadi spasi/placeholder agar deteksi keyword dan `;` tidak tertipu teks di dalam string atau komentar.
 */
export function stripSqlLiteralsAndComments(raw: string): string {
  let out = "";
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i]!;
    const next = raw[i + 1] ?? "";

    // Komentar baris: -- ... atau # ...
    if ((ch === "-" && next === "-") || ch === "#") {
      out += " ";
      i += ch === "-" ? 2 : 1;
      while (i < len && raw[i] !== "\n") i += 1;
      continue;
    }

    // Komentar blok: /* ... */ (termasuk MySQL /*! ... */ executable comments — tetap dibuang/ditolak bila berbahaya)
    if (ch === "/" && next === "*") {
      // MySQL conditional comment /*!50000 DROP ... */ bisa dieksekusi oleh MySQL! Tolak dengan menyisipkan token terlarang.
      if (raw[i + 2] === "!") return "EXEC_COMMENT_FORBIDDEN";
      out += " ";
      i += 2;
      while (i < len && !(raw[i] === "*" && raw[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }

    // String tunggal '...' (escape '' atau \')
    if (ch === "'") {
      out += " '' ";
      i += 1;
      while (i < len) {
        if (raw[i] === "\\" && i + 1 < len) {
          i += 2;
          continue;
        }
        if (raw[i] === "'") {
          if (raw[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // Dollar-quoted PostgreSQL $$...$$ atau $tag$...$tag$
    if (ch === "$") {
      const tagMatch = /^\$[A-Za-z0-9_]*\$/.exec(raw.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const end = raw.indexOf(tag, i + tag.length);
        out += " '' ";
        i = end >= 0 ? end + tag.length : len;
        continue;
      }
    }

    out += ch;
    i += 1;
  }
  return out;
}

export type SqlCheckResult =
  | { ok: true; sql: string; firstKeyword: string }
  | { ok: false; reason: string };

/** Validasi ketat bahwa query adalah SATU pernyataan read-only yang aman. */
export function validateReadOnlySql(raw: string): SqlCheckResult {
  if (typeof raw !== "string") return { ok: false, reason: "query SQL harus berupa teks" };
  if (raw.includes("\0")) return { ok: false, reason: "query SQL mengandung karakter null" };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "query SQL kosong" };
  if (trimmed.length > MAX_SQL_LENGTH) {
    return { ok: false, reason: `query SQL terlalu panjang (maks ${MAX_SQL_LENGTH} karakter)` };
  }

  const cleaned = stripSqlLiteralsAndComments(trimmed);
  if (cleaned === "EXEC_COMMENT_FORBIDDEN") {
    return { ok: false, reason: "komentar eksekusi MySQL (`/*! … */`) dilarang" };
  }

  // Izinkan satu titik koma di akhir, tolak multi-statement (mis. `SELECT 1; DROP TABLE x`).
  const withoutTrailingSemi = cleaned.trim().replace(/;+\s*$/, "");
  if (withoutTrailingSemi.includes(";")) {
    return { ok: false, reason: "hanya satu pernyataan SQL per panggilan yang diizinkan (tanpa multi-statement `;`)" };
  }

  const tokens = withoutTrailingSemi.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const first = tokens[0]?.toUpperCase();
  if (!first || !ALLOWED_START.has(first)) {
    return {
      ok: false,
      reason: `pernyataan harus diawali SELECT, WITH, SHOW, DESCRIBE, EXPLAIN, atau PRAGMA baca (bukan ${first ?? "kosong"})`,
    };
  }

  // PRAGMA hanya boleh baca (tanpa `=` yang mengubah pengaturan SQLite).
  if (first === "PRAGMA" && withoutTrailingSemi.includes("=")) {
    return { ok: false, reason: "PRAGMA hanya diizinkan untuk membaca metadata (tanpa tanda `=`)" };
  }

  // Tolak `SELECT ... INTO ...` (membuat tabel atau menulis file di PG/MySQL).
  if (/\bINTO\b/i.test(withoutTrailingSemi)) {
    return { ok: false, reason: "klausa `INTO` dilarang pada mode read-only" };
  }

  // Tolak `FOR UPDATE` / `FOR SHARE` / `LOCK IN SHARE MODE` agar tidak mengunci baris di staging.
  if (/\bFOR\s+(?:UPDATE|NO\s+KEY\s+UPDATE|SHARE|KEY\s+SHARE)\b/i.test(withoutTrailingSemi) || /\bLOCK\s+IN\s+SHARE\s+MODE\b/i.test(withoutTrailingSemi)) {
    return { ok: false, reason: "klausa pengunci baris (`FOR UPDATE` / `FOR SHARE`) dilarang agar tidak mengganggu staging" };
  }

  if (FORBIDDEN_FUNCTIONS.test(withoutTrailingSemi)) {
    return { ok: false, reason: "fungsi sistem/file database dilarang pada mode read-only" };
  }

  for (const token of tokens) {
    const upper = token.toUpperCase();
    if (FORBIDDEN_KEYWORDS.has(upper)) {
      return { ok: false, reason: `kata kunci \`${upper}\` dilarang pada koneksi database read-only` };
    }
  }

  // Kembalikan query asli tanpa titik koma berlebih di belakang.
  const finalSql = trimmed.replace(/;+\s*$/, "");
  return { ok: true, sql: finalSql, firstKeyword: first };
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
