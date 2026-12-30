/**
 * Penyimpanan konfigurasi koneksi Database Read-Only per project di folder terlindung
 * `data/db-configs/<projectId>.json` (chmod 0600).
 *
 * DSN mentah (yang memuat kata sandi) TIDAK PERNAH dikirim kembali ke UI web maupun ke konteks agen;
 * UI hanya menerima `maskedDsn`, dan agen hanya berinteraksi lewat tool `mcp__db__*`.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CONFIG } from "../config.ts";
import type { RoleId } from "../types.ts";

export type DbEngine = "postgres" | "mysql" | "sqlite";

export type StoredProjectDb = {
  enabled: boolean;
  engine: DbEngine;
  dsn: string;
  allowedRoles: RoleId[];
  maxRows: number;
  timeoutMs: number;
  updatedAt: string;
};

/** Bentuk aman yang dikirim ke frontend (tanpa DSN/password mentah). */
export type ProjectDbView = Omit<StoredProjectDb, "dsn"> & {
  hasDsn: boolean;
  maskedDsn: string;
};

const SAFE_PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const DEFAULT_DB_ROLES: RoleId[] = ["qa", "devops"];
export const DEFAULT_DB_MAX_ROWS = 100;
export const DEFAULT_DB_TIMEOUT_MS = 10_000;

const HIDDEN = "••••";
/** Parameter DSN yang bisa memuat rahasia, mis. `?password=` atau `&sslpassword=`. */
const SECRET_PARAM = /([?&][^=&#]*(?:pass|pwd|secret|token|key)[^=&#]*=)[^&#]*/gi;

/**
 * Samarkan kata sandi pada connection string (`postgres://user:pass@host/db` → `postgres://user:••••@host/db`), termasuk
 * yang ditulis sebagai parameter. Lewat teks, bukan `URL`: `URL` menulis `••••` sebagai `%E2%80%A2…` dan menolak DSN yang
 * kata sandinya tidak di-encode.
 */
export function maskDsn(dsn: string): string {
  const trimmed = dsn.trim();
  const start = trimmed.indexOf("://");
  if (start < 0 || trimmed.startsWith("sqlite:")) return trimmed.replace(SECRET_PARAM, `$1${HIDDEN}`);
  const scheme = trimmed.slice(0, start + 3);
  let rest = trimmed.slice(start + 3);
  // `@` terakhir: kata sandi yang tidak di-encode boleh memuat `@` atau `/`. Lebih baik tersamar berlebihan.
  const at = rest.lastIndexOf("@");
  const colon = rest.indexOf(":");
  if (at >= 0 && colon >= 0 && colon < at) rest = `${rest.slice(0, colon)}:${HIDDEN}${rest.slice(at)}`;
  return `${scheme}${rest.replace(SECRET_PARAM, `$1${HIDDEN}`)}`;
}

export function inferDbEngine(dsn: string): DbEngine | undefined {
  const lower = dsn.trim().toLowerCase();
  if (lower.startsWith("postgres://") || lower.startsWith("postgresql://")) return "postgres";
  if (lower.startsWith("mysql://") || lower.startsWith("mariadb://")) return "mysql";
  if (lower.startsWith("sqlite:") || lower.endsWith(".db") || lower.endsWith(".sqlite") || lower.endsWith(".sqlite3")) {
    return "sqlite";
  }
  return undefined;
}

/** Normalisasi DSN SQLite supaya selalu memakai awalan `sqlite://` untuk `Bun.SQL`. */
export function normalizeDsn(engine: DbEngine, rawDsn: string): string {
  const trimmed = rawDsn.trim();
  if (!trimmed) throw new Error("connection string (DSN) wajib diisi");
  if (engine === "sqlite") {
    if (trimmed === ":memory:" || trimmed === "sqlite://:memory:") return "sqlite://:memory:";
    if (trimmed.startsWith("sqlite://") || trimmed.startsWith("file:")) return trimmed;
    return `sqlite://${resolve(trimmed)}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("format connection string tidak valid (contoh: postgres://user:pass@host:5432/dbname)");
  }
  if (engine === "postgres" && parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DSN PostgreSQL harus diawali postgres:// atau postgresql://");
  }
  if (engine === "mysql" && parsed.protocol !== "mysql:" && parsed.protocol !== "mariadb:") {
    throw new Error("DSN MySQL harus diawali mysql:// atau mariadb://");
  }
  return trimmed;
}

function configPath(projectId: string): string {
  if (!SAFE_PROJECT_ID.test(projectId)) throw new Error("ID project tidak valid");
  const root = resolve(CONFIG.dbConfigsDir);
  const file = resolve(root, `${projectId}.json`);
  if (!file.startsWith(`${root}/`)) throw new Error("path konfigurasi DB di luar folder yang diizinkan");
  return file;
}

export function readProjectDb(projectId: string | undefined): StoredProjectDb | undefined {
  if (!projectId || !SAFE_PROJECT_ID.test(projectId)) return undefined;
  const file = configPath(projectId);
  if (!existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<StoredProjectDb>;
    if (!parsed.dsn || (parsed.engine !== "postgres" && parsed.engine !== "mysql" && parsed.engine !== "sqlite")) {
      return undefined;
    }
    return {
      enabled: parsed.enabled !== false,
      engine: parsed.engine,
      dsn: parsed.dsn,
      allowedRoles: Array.isArray(parsed.allowedRoles) && parsed.allowedRoles.length > 0 ? parsed.allowedRoles : [...DEFAULT_DB_ROLES],
      maxRows: Math.max(10, Math.min(500, Math.round(parsed.maxRows ?? DEFAULT_DB_MAX_ROWS))),
      timeoutMs: Math.max(1_000, Math.min(30_000, Math.round(parsed.timeoutMs ?? DEFAULT_DB_TIMEOUT_MS))),
      updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    };
  } catch {
    return undefined;
  }
}

export function toProjectDbView(stored: StoredProjectDb | undefined): ProjectDbView | null {
  if (!stored) return null;
  return {
    enabled: stored.enabled,
    engine: stored.engine,
    hasDsn: Boolean(stored.dsn),
    maskedDsn: maskDsn(stored.dsn),
    allowedRoles: stored.allowedRoles,
    maxRows: stored.maxRows,
    timeoutMs: stored.timeoutMs,
    updatedAt: stored.updatedAt,
  };
}

export function saveProjectDb(
  projectId: string,
  input: {
    enabled?: boolean;
    engine: DbEngine;
    dsn?: string;
    allowedRoles?: RoleId[];
    maxRows?: number;
    timeoutMs?: number;
  },
): ProjectDbView {
  if (input.engine !== "postgres" && input.engine !== "mysql" && input.engine !== "sqlite") {
    throw new Error("jenis database harus postgres, mysql, atau sqlite");
  }
  const existing = readProjectDb(projectId);
  const rawDsn = input.dsn?.trim() || existing?.dsn || "";
  const dsn = normalizeDsn(input.engine, rawDsn);
  const allowedRoles = Array.isArray(input.allowedRoles)
    ? [...new Set(input.allowedRoles.map((r) => String(r).trim()).filter(Boolean))]
    : (existing?.allowedRoles ?? [...DEFAULT_DB_ROLES]);
  if (allowedRoles.length === 0) throw new Error("pilih minimal satu bot yang diizinkan mengakses DB");

  const stored: StoredProjectDb = {
    enabled: input.enabled ?? existing?.enabled ?? true,
    engine: input.engine,
    dsn,
    allowedRoles,
    maxRows: Math.max(10, Math.min(500, Math.round(input.maxRows ?? existing?.maxRows ?? DEFAULT_DB_MAX_ROWS))),
    timeoutMs: Math.max(1_000, Math.min(30_000, Math.round(input.timeoutMs ?? existing?.timeoutMs ?? DEFAULT_DB_TIMEOUT_MS))),
    updatedAt: new Date().toISOString(),
  };

  mkdirSync(CONFIG.dbConfigsDir, { recursive: true, mode: 0o700 });
  const file = configPath(projectId);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
  return toProjectDbView(stored)!;
}

export function deleteProjectDb(projectId: string): boolean {
  const file = configPath(projectId);
  if (!existsSync(file)) return false;
  unlinkSync(file);
  return true;
}

/** Apakah bot dengan role ini diizinkan menerima server MCP `db` pada project tersebut? */
export function projectDbEnabledFor(projectId: string | undefined, role: RoleId): boolean {
  const cfg = readProjectDb(projectId);
  return Boolean(cfg && cfg.enabled && cfg.allowedRoles.includes(role));
}
