import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrowserContext } from "playwright";
import { CONFIG } from "../config.ts";

/**
 * Penyimpanan profil sesi login browser (Playwright `storageState`: cookies + localStorage).
 *
 * Dua cakupan:
 * - `memory`: hidup di memori sesi browser satu tugas saja (instan untuk ganti peran Admin/User/Approver);
 * - `project`: tersimpan di `data/browser-sessions/<projectId>/<nama>.json` (chmod 0600) agar sesi SSO/2FA
 *   atau login multi-peran bisa dipakai ulang lintas tugas di project yang sama.
 *
 * Keamanan: `CONFIG.browserSessionsDir` masuk `protectedDirs()` dan `DENY_ALWAYS`, jadi agen tidak pernah
 * bisa membaca isi cookie/token mentah lewat `Read`/`Bash` — hanya lewat tool `session` yang tidak pernah
 * mencetak nilai cookie/token.
 */

export type BrowserStorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

export type SessionScope = "memory" | "project";

export type SessionMeta = {
  name: string;
  scope: SessionScope;
  savedAt: string;
  url?: string;
  cookies: number;
  origins: number;
  domains: string[];
  /** Jumlah cookie persisten yang sudah melewati waktu `expires` saat diperiksa. */
  expiredCookies?: number;
  /** Waktu kedaluwarsa terdekat (ISO) dari cookie persisten yang masih aktif, bila ada. */
  earliestExpiry?: string;
};

export type StoredSession = {
  name: string;
  savedAt: string;
  url?: string;
  state: BrowserStorageState;
};

const MAX_PROFILES_PER_PROJECT = 20;
const MAX_PROFILE_BYTES = 2 * 1024 * 1024;
const SAFE_PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function safeSessionName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 40);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("nama profil sesi tidak valid — pakai huruf, angka, tanda hubung, atau garis bawah");
  }
  return cleaned;
}

export function summarizeSession(
  name: string,
  scope: SessionScope,
  state: BrowserStorageState,
  url?: string,
  savedAt = new Date().toISOString(),
  nowMs = Date.now(),
): SessionMeta {
  const domains = new Set<string>();
  const nowSec = nowMs / 1_000;
  let expiredCookies = 0;
  let earliestSec: number | undefined;
  for (const cookie of state.cookies) {
    if (cookie.domain) domains.add(cookie.domain.replace(/^\./, ""));
    if (typeof cookie.expires === "number" && cookie.expires > 0) {
      if (cookie.expires <= nowSec) expiredCookies += 1;
      else if (earliestSec === undefined || cookie.expires < earliestSec) earliestSec = cookie.expires;
    }
  }
  for (const origin of state.origins) {
    try {
      domains.add(new URL(origin.origin).host);
    } catch {
      // origin tidak standar
    }
  }
  return {
    name,
    scope,
    savedAt,
    url,
    cookies: state.cookies.length,
    origins: state.origins.length,
    domains: [...domains].slice(0, 8),
    ...(expiredCookies > 0 ? { expiredCookies } : {}),
    ...(earliestSec !== undefined ? { earliestExpiry: new Date(earliestSec * 1_000).toISOString() } : {}),
  };
}

function projectDir(projectId: string): string {
  if (!SAFE_PROJECT_ID.test(projectId)) throw new Error("ID project tidak valid");
  const root = resolve(CONFIG.browserSessionsDir);
  const dir = resolve(root, projectId);
  if (!dir.startsWith(`${root}/`)) throw new Error("path sesi di luar folder yang diizinkan");
  return dir;
}

function profilePath(projectId: string, name: string): string {
  const safe = safeSessionName(name);
  const dir = projectDir(projectId);
  const file = resolve(dir, `${safe}.json`);
  if (!file.startsWith(`${dir}/`)) throw new Error("path profil di luar folder project");
  return file;
}

export function saveProjectSession(
  projectId: string,
  rawName: string,
  state: BrowserStorageState,
  url?: string,
): SessionMeta {
  const name = safeSessionName(rawName);
  const dir = projectDir(projectId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const file = profilePath(projectId, name);
  const existingFiles = readdirSync(dir).filter((entry) => entry.endsWith(".json"));
  if (!existsSync(file) && existingFiles.length >= MAX_PROFILES_PER_PROJECT) {
    throw new Error(`maksimal ${MAX_PROFILES_PER_PROJECT} profil sesi per project — hapus profil lama dulu`);
  }

  const savedAt = new Date().toISOString();
  const payload: StoredSession = { name, savedAt, url, state };
  const json = JSON.stringify(payload);
  if (Buffer.byteLength(json, "utf8") > MAX_PROFILE_BYTES) {
    throw new Error("ukuran sesi terlalu besar (> 2 MB) untuk disimpan");
  }

  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, json, { mode: 0o600 });
  renameSync(tmp, file);
  return summarizeSession(name, "project", state, url, savedAt);
}

export function loadProjectSession(projectId: string, rawName: string): StoredSession | undefined {
  const file = profilePath(projectId, rawName);
  if (!existsSync(file)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredSession;
    if (!parsed?.state || !Array.isArray(parsed.state.cookies) || !Array.isArray(parsed.state.origins)) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

export function listProjectSessions(projectId: string): SessionMeta[] {
  const dir = projectDir(projectId);
  if (!existsSync(dir)) return [];
  const items: SessionMeta[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    const name = entry.slice(0, -5);
    const loaded = loadProjectSession(projectId, name);
    if (!loaded) continue;
    items.push(summarizeSession(loaded.name || name, "project", loaded.state, loaded.url, loaded.savedAt));
  }
  return items.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function deleteProjectSession(projectId: string, rawName: string): boolean {
  const file = profilePath(projectId, rawName);
  if (!existsSync(file)) return false;
  unlinkSync(file);
  return true;
}

export function formatSessionMeta(meta: SessionMeta): string {
  const scopeLabel = meta.scope === "project" ? "project (persisten)" : "memori (tugas ini)";
  const domains = meta.domains.length > 0 ? ` · domain: ${meta.domains.join(", ")}` : "";
  return `“${meta.name}” [${scopeLabel}] — ${meta.cookies} cookie, ${meta.origins} origin${domains}`;
}
