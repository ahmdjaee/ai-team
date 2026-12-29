/** Aturan murni tab halaman Pengaturan (`web/components/Settings.tsx`), supaya bisa diuji tanpa DOM. */
import { keepFilters } from "./paths.ts";
import type { TabItem } from "./tabs.ts";

export type SettingsTab = "accounts" | "bots" | "roles" | "guardrails" | "playbooks" | "notifications" | "storage";

export const SETTINGS_TABS: readonly TabItem<SettingsTab>[] = [
  { id: "accounts", label: "Akun AI" },
  { id: "bots", label: "Bot" },
  { id: "roles", label: "Peran dan prompt" },
  { id: "guardrails", label: "Guardrail" },
  { id: "playbooks", label: "Playbook" },
  { id: "notifications", label: "Notifikasi" },
  { id: "storage", label: "Penyimpanan" },
];

export const DEFAULT_SETTINGS_TAB: SettingsTab = "accounts";

/** Tab dari nilai `?tab=`. Kosong atau tidak dikenal jatuh ke Akun AI. */
export function settingsTabOf(value: string | null | undefined): SettingsTab {
  return SETTINGS_TABS.find((tab) => tab.id === value)?.id ?? DEFAULT_SETTINGS_TAB;
}

/** Query halaman Pengaturan setelah pindah tab; parameter lain (mis. saringan project) tetap. */
export function withSettingsTab(search: URLSearchParams | string, tab: SettingsTab): URLSearchParams {
  const next = new URLSearchParams(search);
  next.set("tab", tab);
  return next;
}

/** Tautan ke satu tab Pengaturan dari halaman lain, dengan saringan sidebar yang sedang aktif. */
export function settingsPath(tab: SettingsTab, search: URLSearchParams | string = ""): string {
  return `/settings?${withSettingsTab(keepFilters(search), tab)}`;
}

/**
 * Keterangan di kanan judul. "Tersimpan otomatis" hanya untuk tab yang memang begitu; tab dengan tombol
 * Simpan (peran, guardrail, playbook) tidak menampilkannya.
 */
export function settingsTabNote(tab: SettingsTab): string | undefined {
  if (tab === "accounts") return "Hanya untuk dipakai sendiri di mesin ini";
  if (tab === "bots" || tab === "notifications") return "Perubahan tersimpan otomatis";
  return undefined;
}
