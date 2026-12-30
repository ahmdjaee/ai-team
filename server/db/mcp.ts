/**
 * Server MCP Database Read-Only (`db`) in-process di atas `Bun.SQL` (PostgreSQL, MySQL/MariaDB, SQLite).
 *
 * Setiap query melewati dua lapis perlindungan:
 * 1. Pagar statis `validateReadOnlySql()` (single statement, allowlist SELECT/WITH/SHOW/DESCRIBE/EXPLAIN/PRAGMA baca,
 *    denylist mutasi/DDL/file-system);
 * 2. Perlindungan tingkat sesi/engine (SQLite `readonly: true`, PG/MySQL read-only transaction + batas waktu + batas baris
 *    + penyamaran kolom sensitif). Batas waktu dan baris berlaku di sisi database, karena MCP ini jalan di proses server:
 *    memotong hasil setelah semuanya dimuat bisa menghabiskan memori AI Team.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { maskDsn, readProjectDb, type DbEngine, type StoredProjectDb } from "./config.ts";
import { formatRowsMarkdown, isSafeIdentifier, redactSensitiveRows, validateReadOnlySql } from "./sql-guard.ts";

function sqliteFilePath(dsn: string): string {
  if (dsn === "sqlite://:memory:" || dsn === ":memory:") return ":memory:";
  return dsn.replace(/^sqlite:\/\//, "").replace(/^file:/, "");
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} melewati batas waktu (${ms} ms)`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function quoteIdent(engine: DbEngine, ident: string): string {
  const parts = ident.split(".");
  if (engine === "mysql") return parts.map((p) => `\`${p.replace(/`/g, "``")}\``).join(".");
  return parts.map((p) => `"${p.replace(/"/g, '""')}"`).join(".");
}

export type QueryExecResult = {
  rows: Array<Record<string, unknown>>;
  /** Masih ada baris lain di luar `rows`. Jumlahnya sengaja tidak dihitung. */
  truncated: boolean;
  durationMs: number;
};

type Row = Record<string, unknown>;
type Tx = { unsafe(sql: string): PromiseLike<unknown> };

const asRows = (result: unknown): Row[] => (Array.isArray(result) ? (result as Row[]) : []);

/** SELECT/WITH bisa dibatasi di database; SHOW, DESCRIBE, dan EXPLAIN hasilnya sudah kecil. */
const isSelect = (keyword: string): boolean => keyword === "SELECT" || keyword === "WITH";

type CheckedSql = { sql: string; firstKeyword: string; hasLimit: boolean };

/** Kursor membaca `limit` baris saja tanpa mengubah query (nama kolom ganda dan ORDER BY tetap apa adanya). */
export async function queryPostgres(tx: Tx, checked: CheckedSql, limit: number, timeoutMs: number): Promise<Row[]> {
  await tx.unsafe(`SET LOCAL statement_timeout = ${Math.round(timeoutMs)}`);
  if (!isSelect(checked.firstKeyword)) return asRows(await tx.unsafe(checked.sql));
  await tx.unsafe(`DECLARE ai_team_rows NO SCROLL CURSOR FOR ${checked.sql}`);
  return asRows(await tx.unsafe(`FETCH ${limit} FROM ai_team_rows`));
}

/** MySQL dan MariaDB menamai batas waktunya berbeda; yang tidak dikenal dilewati. */
async function limitMysqlTime(tx: Tx, timeoutMs: number): Promise<void> {
  try {
    await tx.unsafe(`SET SESSION max_execution_time = ${Math.round(timeoutMs)}`);
  } catch {
    await tx.unsafe(`SET SESSION max_statement_time = ${timeoutMs / 1_000}`);
  }
}

export async function queryMysql(tx: Tx, checked: CheckedSql, limit: number, timeoutMs: number): Promise<Row[]> {
  await limitMysqlTime(tx, timeoutMs);
  if (!isSelect(checked.firstKeyword)) return asRows(await tx.unsafe(checked.sql));
  // `sql_select_limit` tidak berlaku kalau query punya LIMIT sendiri, jadi yang itu dibungkus.
  if (checked.hasLimit) return asRows(await tx.unsafe(`SELECT * FROM (${checked.sql}\n) AS ai_team_rows LIMIT ${limit}`));
  await tx.unsafe(`SET SESSION sql_select_limit = ${limit}`);
  return asRows(await tx.unsafe(checked.sql));
}

/** Jalankan satu query SQL read-only terhadap konfigurasi DB secara aman dan tutup koneksi sesudahnya. */
export async function executeReadOnlyQuery(
  config: Pick<StoredProjectDb, "engine" | "dsn" | "maxRows" | "timeoutMs">,
  rawSql: string,
  limitOverride?: number,
): Promise<QueryExecResult> {
  const checked = validateReadOnlySql(rawSql, config.engine);
  if (!checked.ok) throw new Error(`Ditolak pagar SQL read-only: ${checked.reason}`);

  const maxRows = Math.max(1, Math.min(config.maxRows, limitOverride ?? config.maxRows));
  const started = Date.now();
  // Satu baris lebih, untuk tahu apakah masih ada sisanya.
  const finish = (rows: Row[]): QueryExecResult => ({
    rows: redactSensitiveRows(rows.slice(0, maxRows)),
    truncated: rows.length > maxRows,
    durationMs: Date.now() - started,
  });

  if (config.engine === "sqlite") {
    const { Database } = await import("bun:sqlite");
    const file = sqliteFilePath(config.dsn);
    const db = file === ":memory:" ? new Database(":memory:") : new Database(file, { readonly: true });
    try {
      const rows: Row[] = [];
      for (const row of db.query(checked.sql).iterate()) {
        rows.push(row as Row);
        if (rows.length > maxRows) break;
      }
      return finish(rows);
    } finally {
      db.close();
    }
  }

  // PostgreSQL atau MySQL melalui Bun.SQL bawaan (dengan transaksi READ ONLY)
  const sql = new Bun.SQL({
    url: config.dsn,
    max: 1,
    connectionTimeout: Math.min(10, Math.ceil(config.timeoutMs / 1_000)),
    idleTimeout: 5,
  });
  const run = config.engine === "postgres" ? queryPostgres : queryMysql;
  const work = Promise.resolve(sql.begin("READ ONLY", (tx) => run(tx as unknown as Tx, checked, maxRows + 1, config.timeoutMs)));
  // Setelah batas waktu lewat tidak ada lagi yang menunggu hasil ini; galat susulannya tidak boleh menjatuhkan server.
  work.catch(() => undefined);
  try {
    return finish(await withTimeout(work, config.timeoutMs + 1_000, "Query database"));
  } finally {
    // Ditutup paksa tanpa ditunggu: menunggu berarti menunggu query yang justru macet.
    void Promise.resolve(sql.close({ timeout: 0 })).catch(() => undefined);
  }
}

export async function listDbTables(
  config: Pick<StoredProjectDb, "engine" | "dsn" | "maxRows" | "timeoutMs">,
  search?: string,
): Promise<Array<{ schema?: string; name: string; type: string }>> {
  let querySql: string;
  if (config.engine === "sqlite") {
    querySql = "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name";
  } else if (config.engine === "postgres") {
    querySql =
      "SELECT table_schema AS schema_name, table_name AS name, table_type AS type " +
      "FROM information_schema.tables " +
      "WHERE table_schema NOT IN ('pg_catalog', 'information_schema') " +
      "ORDER BY table_schema, table_name";
  } else {
    querySql =
      "SELECT TABLE_SCHEMA AS schema_name, TABLE_NAME AS name, TABLE_TYPE AS type " +
      "FROM information_schema.tables " +
      "WHERE TABLE_SCHEMA = DATABASE() " +
      "ORDER BY TABLE_NAME";
  }
  const { rows } = await executeReadOnlyQuery({ ...config, maxRows: 500 }, querySql, 500);
  const needle = search?.trim().toLowerCase() ?? "";
  return rows
    .map((r) => ({
      schema: typeof r.schema_name === "string" ? r.schema_name : undefined,
      name: String(r.name ?? ""),
      type: String(r.type ?? "table"),
    }))
    .filter((item) => item.name && (!needle || item.name.toLowerCase().includes(needle) || (item.schema?.toLowerCase().includes(needle) ?? false)));
}

export async function describeDbTable(
  config: Pick<StoredProjectDb, "engine" | "dsn" | "maxRows" | "timeoutMs">,
  table: string,
): Promise<Array<Record<string, unknown>>> {
  const clean = table.trim();
  if (!isSafeIdentifier(clean)) throw new Error(`nama tabel tidak valid: ${clean}`);
  const parts = clean.split(".");
  const tableName = parts.at(-1)!;
  const schemaName = parts.length === 2 ? parts[0]! : undefined;

  let querySql: string;
  if (config.engine === "sqlite") {
    querySql = `PRAGMA table_info(${quoteIdent("sqlite", tableName)})`;
  } else if (config.engine === "postgres") {
    const schemaFilter = schemaName ? `table_schema = '${schemaName}'` : "table_schema = current_schema()";
    querySql =
      `SELECT column_name, data_type, is_nullable, column_default ` +
      `FROM information_schema.columns ` +
      `WHERE ${schemaFilter} AND table_name = '${tableName}' ` +
      `ORDER BY ordinal_position`;
  } else {
    querySql =
      `SELECT COLUMN_NAME AS column_name, COLUMN_TYPE AS data_type, IS_NULLABLE AS is_nullable, COLUMN_KEY AS key_kind, COLUMN_DEFAULT AS column_default ` +
      `FROM information_schema.columns ` +
      `WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${tableName}' ` +
      `ORDER BY ORDINAL_POSITION`;
  }
  const { rows } = await executeReadOnlyQuery({ ...config, maxRows: 300 }, querySql, 300);
  return rows;
}

/** Uji konektivitas & hitung jumlah tabel yang terbaca. */
export async function testDbConnection(
  config: Pick<StoredProjectDb, "engine" | "dsn" | "maxRows" | "timeoutMs">,
): Promise<{ ok: true; latencyMs: number; tablesCount: number; maskedDsn: string }> {
  const started = Date.now();
  await executeReadOnlyQuery(config, "SELECT 1 AS ok", 1);
  const tables = await listDbTables(config);
  return {
    ok: true,
    latencyMs: Date.now() - started,
    tablesCount: tables.length,
    maskedDsn: maskDsn(config.dsn),
  };
}

/** Buat server MCP `db` read-only untuk satu project. */
export function createDbServer(projectId: string) {
  const requireConfig = (): StoredProjectDb => {
    const cfg = readProjectDb(projectId);
    if (!cfg || !cfg.enabled) {
      throw new Error("koneksi database read-only tidak aktif untuk project ini");
    }
    return cfg;
  };

  return createSdkMcpServer({
    name: "db",
    version: "0.1.0",
    instructions:
      "Akses database READ-ONLY milik project ini untuk memverifikasi state data di staging/lokal. " +
      "Hanya query baca (SELECT, WITH baca, SHOW, DESCRIBE, EXPLAIN baca) yang diizinkan; " +
      "mutasi data, DDL, dan multi-statement selalu ditolak. Kolom password/token disamarkan otomatis.",
    tools: [
      tool(
        "list_tables",
        "Daftar tabel dan view yang ada di database project ini. Gunakan sebelum menulis query.",
        {
          search: z.string().optional().describe("saring nama tabel (opsional, case-insensitive)"),
        },
        async (args) => {
          try {
            const cfg = requireConfig();
            const tables = await listDbTables(cfg, args.search);
            if (tables.length === 0) {
              return { content: [{ type: "text", text: args.search ? `Tidak ada tabel yang cocok dengan “${args.search}”.` : "Database tidak memiliki tabel." }] };
            }
            const lines = tables.map((t) => `- ${t.schema ? `${t.schema}.` : ""}${t.name} (${t.type})`);
            return {
              content: [
                {
                  type: "text",
                  text: `Database (${cfg.engine}) — ${tables.length} tabel/view:\n${lines.join("\n")}`,
                },
              ],
            };
          } catch (error) {
            return { content: [{ type: "text", text: `ERROR: ${(error as Error).message}` }], isError: true };
          }
        },
      ),
      tool(
        "describe_table",
        "Lihat daftar kolom, tipe data, nullable, dan kunci dari satu tabel.",
        {
          table: z.string().describe("nama tabel (mis. users atau public.orders)"),
        },
        async (args) => {
          try {
            const cfg = requireConfig();
            const rows = await describeDbTable(cfg, args.table);
            if (rows.length === 0) {
              return { content: [{ type: "text", text: `Tabel “${args.table}” tidak ditemukan atau tidak memiliki kolom.` }], isError: true };
            }
            return {
              content: [{ type: "text", text: `Skema tabel \`${args.table}\`:\n\n${formatRowsMarkdown(rows)}` }],
            };
          } catch (error) {
            return { content: [{ type: "text", text: `ERROR: ${(error as Error).message}` }], isError: true };
          }
        },
      ),
      tool(
        "sample_rows",
        "Ambil cuplikan beberapa baris dari satu tabel tanpa harus menulis SQL manual.",
        {
          table: z.string().describe("nama tabel"),
          limit: z.number().int().min(1).max(50).optional().describe("jumlah baris (bawaan 10, maks 50)"),
          orderBy: z.string().optional().describe("nama kolom untuk urut turun (mis. id atau created_at)"),
        },
        async (args) => {
          try {
            const cfg = requireConfig();
            const table = args.table.trim();
            if (!isSafeIdentifier(table)) throw new Error(`nama tabel tidak valid: ${table}`);
            const limit = Math.min(50, Math.max(1, args.limit ?? 10));
            let orderClause = "";
            if (args.orderBy?.trim()) {
              const col = args.orderBy.trim();
              if (!isSafeIdentifier(col)) throw new Error(`nama kolom orderBy tidak valid: ${col}`);
              orderClause = ` ORDER BY ${quoteIdent(cfg.engine, col)} DESC`;
            }
            const sql = `SELECT * FROM ${quoteIdent(cfg.engine, table)}${orderClause} LIMIT ${limit}`;
            const result = await executeReadOnlyQuery(cfg, sql, limit);
            return {
              content: [
                {
                  type: "text",
                  text: `Cuplikan \`${table}\` (${result.rows.length} baris · ${result.durationMs} ms):\n\n${formatRowsMarkdown(result.rows)}`,
                },
              ],
            };
          } catch (error) {
            return { content: [{ type: "text", text: `ERROR: ${(error as Error).message}` }], isError: true };
          }
        },
      ),
      tool(
        "query",
        "Jalankan satu query SQL READ-ONLY (SELECT / WITH / SHOW / DESCRIBE / EXPLAIN). Mutasi data dan multi-statement selalu ditolak.",
        {
          sql: z.string().describe("satu query SQL read-only"),
          limit: z.number().int().min(1).max(500).optional().describe("batas baris maksimum yang ditampilkan"),
        },
        async (args) => {
          try {
            const cfg = requireConfig();
            const result = await executeReadOnlyQuery(cfg, args.sql, args.limit);
            const note = result.truncated
              ? `\n\n(Hanya ${result.rows.length} baris pertama; masih ada yang lain. Tambahkan WHERE untuk menyaring.)`
              : "";
            return {
              content: [
                {
                  type: "text",
                  text: `${result.rows.length} baris · ${result.durationMs} ms\n\n${formatRowsMarkdown(result.rows)}${note}`,
                },
              ],
            };
          } catch (error) {
            return { content: [{ type: "text", text: `ERROR: ${(error as Error).message}` }], isError: true };
          }
        },
      ),
    ],
  });
}
