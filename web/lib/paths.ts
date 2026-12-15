import { ROLE_SHORT, STATUS_LABEL, type RoleId, type TaskStatus } from "../api.ts";

export const TABS = ["work", "live", "report", "docs", "notes", "diff", "settings"] as const;
export type Tab = (typeof TABS)[number];

export function isTab(value: string | undefined): value is Tab {
  return TABS.includes(value as Tab);
}

export const ROLE_IDS = Object.keys(ROLE_SHORT) as RoleId[];
export const STATUSES = Object.keys(STATUS_LABEL) as TaskStatus[];

/**
 * Hanya filter daftar yang ikut berpindah halaman. `doc` sengaja ditinggal:
 * berkas lampiran milik satu tugas, tidak ada artinya di tugas lain.
 */
export function keepFilters(search: URLSearchParams | string): string {
  const source = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of ["project", "role", "status"]) {
    const value = source.get(key);
    if (value) kept.set(key, value);
  }
  const text = kept.toString();
  return text ? `?${text}` : "";
}

export function projectPath(id: string, search?: URLSearchParams | string): string {
  return `/projects/${encodeURIComponent(id)}${search === undefined ? "" : keepFilters(search)}`;
}

export function taskPath(id: string, tab?: Tab, search?: URLSearchParams | string): string {
  return `/tasks/${encodeURIComponent(id)}${tab ? `/${tab}` : ""}${search === undefined ? "" : keepFilters(search)}`;
}

/** Chat tugas baru (`/tasks/new`), dengan filter yang sedang aktif. */
export function newTaskPath(search?: URLSearchParams | string): string {
  return `/tasks/new${search === undefined ? "" : keepFilters(search)}`;
}
