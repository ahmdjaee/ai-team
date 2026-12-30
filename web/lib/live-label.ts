import type { LiveState } from "../api.ts";

/** Keterangan browser di baris alat tab Live: "Chromium · 1440 × 900". */
export function liveBrowserLabel(live: Pick<LiveState, "active" | "viewport">): string {
  if (!live.active) return "Browser tidak aktif";
  return live.viewport ? `Chromium · ${live.viewport.width} × ${live.viewport.height}` : "Chromium";
}

/** Alamat halaman bot, dipisah supaya nama situsnya bisa ditonjolkan. Protokol dibuang; alamat utuhnya ada di `title`. */
export function liveAddress(url: string): { host: string; path: string } {
  const match = /^https?:\/\/([^/?#]+)(.*)$/i.exec(url);
  if (!match) return { host: url, path: "" };
  return { host: match[1]!, path: match[2] === "/" ? "" : match[2]! };
}

/** Posisi tab browser bot ("Tab 2/3"); hanya ada kalau tab yang terbuka lebih dari satu. */
export function liveTabLabel(live: Pick<LiveState, "tabCount" | "tabIndex">): string | undefined {
  return live.tabCount && live.tabCount > 1 ? `Tab ${live.tabIndex ?? 1}/${live.tabCount}` : undefined;
}

export function liveStatusText(lastAction: string | undefined): string {
  return lastAction ? `Aksi terakhir: ${lastAction}` : "Belum ada aksi browser";
}
