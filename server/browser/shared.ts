/**
 * Tipe, konstanta, dan helper murni bersama untuk modul browser MCP (`session.ts` dan `tools/*.ts`).
 */
import type { tool } from "@anthropic-ai/claude-agent-sdk";
import type { Locator, Page } from "playwright";
import type { Box, BrowserAction } from "./live.ts";
import { clip, type Snapshot } from "./outcome.ts";
import type { TargetArgs } from "./targets.ts";
import type { BrowserSession } from "./session.ts";

export type CallResult = Awaited<ReturnType<Parameters<typeof tool>[3]>>;

export const ok = (text: string): CallResult => ({ content: [{ type: "text", text }] });
export const fail = (text: string): CallResult => ({ content: [{ type: "text", text: `ERROR: ${text}` }], isError: true });

export function viewportLabel(page: Page): string {
  const size = page.viewportSize();
  return size ? `${size.width}×${size.height}` : "(tidak diketahui)";
}

/** Elemen target sebuah aksi, untuk overlay tab Live. */
export type Target = { box: Box; name: string; secret: boolean };

/** Batas mengukur elemen untuk overlay — jauh di bawah timeout aksi supaya tool tidak terasa melambat. */
export const PROBE_TIMEOUT_MS = 1_000;

/**
 * Gambar `view` untuk agen dibatasi supaya API tidak memperkecilnya lagi — kalau diperkecil,
 * koordinat yang agen baca dari gambar tidak lagi cocok dengan halaman.
 */
export const VIEW_MAX_EDGE = 1280;
export const VIEW_MAX_PIXELS = 1_150_000;

/** Skala viewport → gambar `view`. Ditentukan dari ukuran viewport saja, jadi selalu bisa dihitung ulang. */
export function viewScale(viewport: { width: number; height: number }): number {
  const { width, height } = viewport;
  return Math.min(1, VIEW_MAX_EDGE / Math.max(width, height), Math.sqrt(VIEW_MAX_PIXELS / (width * height)));
}

/** Koordinat gambar `view` → viewport (px CSS). Skalanya dihitung ulang dari viewport sekarang. */
export function fromView(page: Page, x: number, y: number): { x: number; y: number } {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("ukuran viewport tidak diketahui — panggil open() dulu");
  const scale = viewScale(viewport);
  const point = { x: x / scale, y: y / scale };
  if (point.x < 0 || point.y < 0 || point.x > viewport.width || point.y > viewport.height) {
    throw new Error(
      `(${x}, ${y}) di luar gambar ${Math.round(viewport.width * scale)}×${Math.round(viewport.height * scale)} — panggil view untuk melihat layar sekarang`,
    );
  }
  return point;
}

export const MOUSE_NOTE: Record<string, string> = { left: "klik", right: "klik kanan", middle: "klik tengah" };
/** Tombol non-karakter yang layak dicatat di ringkasan owner (panah, Backspace, dll. terlalu ramai). */
export const NOTED_KEYS = new Set(["Enter", "Escape", "Tab"]);

/**
 * Screencast tab Live adaptif:
 * - Mode pasif (menonton bot): kualitas 55, maks 1280×800 — hemat CPU & bandwidth.
 * - Mode takeover (owner memegang kendali): kualitas 78, maks 1440×900 — teks form lebih tajam.
 * `everyNthFrame: 1` selalu dipertahankan supaya frame terakhir animasi tidak pernah jatuh di frame yang dilewati.
 */
export const SCREENCAST_PASSIVE = {
  format: "jpeg",
  quality: 55,
  maxWidth: 1280,
  maxHeight: 800,
  everyNthFrame: 1,
} as const;
export const SCREENCAST_CONTROL = {
  format: "jpeg",
  quality: 78,
  maxWidth: 1440,
  maxHeight: 900,
  everyNthFrame: 1,
} as const;

/** Batas maksimum tab terbuka dalam satu sesi browser agar memori Chromium tetap terkendali. */
export const MAX_TABS = 4;
export const VIEW_OVERLAY_ID = "__ai_team_view_overlay";
/** Batas tunggu screenshot penutup saat sesi browser ditutup tanpa penonton. */
export const FINAL_FRAME_TIMEOUT_MS = 2_000;
/** Kalau Chromium belum mengirim frame awal setelah `startScreencast` (halaman diam), ambil satu screenshot segar. */
export const INITIAL_FRAME_FALLBACK_MS = 400;
/** Halaman yang memuntahkan error terus-menerus tidak boleh menumbuhkan memori tanpa batas. */
export const MAX_LOGS = 500;
/** Batas aksi setelah sasarannya sudah ditemukan dan terlihat. */
export const ACTION_TIMEOUT_MS = 5_000;
/** Batas ukuran PNG sebelum dikompresi ulang ke JPEG saat dikirim balik ke konteks LLM (disk tetap PNG penuh). */
export const LLM_PNG_PASSTHROUGH_BYTES = 160_000;
/** Umur maksimum cache snapshot sebelum dipotret ulang meskipun tidak ada mutasi yang tercatat. */
export const SNAPSHOT_CACHE_TTL_MS = 15_000;

/**
 * Penghitung mutasi DOM ringan di dalam halaman: dipakai untuk memastikan cache snapshot hanya
 * dipakai ulang bila DOM benar-benar belum berubah sejak aksi/snapshot terakhir.
 * Mutasi pada overlay sementara `#__ai_team_view_overlay` diabaikan.
 */
export const DOM_TRACKER_SCRIPT = `(() => {
  if (globalThis.__aiTeamDomTracked) return;
  globalThis.__aiTeamDomTracked = true;
  globalThis.__aiTeamDomSeq = 1;
  const isOverlay = (n) => n && n.nodeType === 1 && (n.id === "${VIEW_OVERLAY_ID}" || (n.closest && n.closest("#${VIEW_OVERLAY_ID}")));
  const start = () => {
    const target = document.documentElement || document;
    if (!target) return;
    new MutationObserver((records) => {
      const ignorable = records.every((r) => {
        if (isOverlay(r.target)) return true;
        if (r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every(isOverlay)) return true;
        return r.type === "attributes" && (r.attributeName === "style" || r.target instanceof SVGElement);
      });
      if (!ignorable) globalThis.__aiTeamDomSeq = (globalThis.__aiTeamDomSeq || 1) + 1;
    }).observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();`;

export const sameDocument = (a: string, b: string): boolean => a.split("#")[0] === b.split("#")[0];

/**
 * Dijalankan DI halaman (diserialisasi Playwright), jadi harus mandiri. Nilai input tidak pernah
 * dibaca: nama diambil dari aria-label, <label>, placeholder, teks, atau atribut name.
 */
export function describeElement(el: Element): Target {
  const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
  const rect = el.getBoundingClientRect();
  const input = el instanceof HTMLInputElement ? el : null;
  // Mengisi <label> mengisi kontrol pasangannya, jadi kerahasiaannya ikut kontrol itu.
  const typed = input ?? el.closest("label")?.control;
  const field = input !== null || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  const labelled = (el as HTMLInputElement).labels?.[0];
  // Teks <label> tanpa kontrol di dalamnya: label yang membungkus <select> ikut memuat semua teks
  // opsinya ("Kota Bandung Jakarta"), dan yang membungkus <textarea> memuat isinya.
  const labelText = (label: HTMLLabelElement): string => {
    const copy = label.cloneNode(true) as HTMLElement;
    for (const control of copy.querySelectorAll("input, select, textarea, button")) control.remove();
    return clean(copy.textContent);
  };
  const name =
    clean(el.getAttribute("aria-label")) ||
    (labelled ? labelText(labelled) : "") ||
    clean(el.getAttribute("placeholder")) ||
    (field ? "" : clean((el as HTMLElement).innerText)) ||
    clean(el.getAttribute("name")) ||
    clean(el.getAttribute("title")) ||
    el.tagName.toLowerCase();
  return {
    box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    name: name.slice(0, 60),
    secret: typed instanceof HTMLInputElement && typed.type === "password",
  };
}

export type FieldState = { value: string; secret: boolean; rich: boolean; suggest: boolean };

/** Dijalankan DI halaman: isi field setelah `fill`, untuk dibandingkan dengan yang dikirim. */
export function readField(target: Element): FieldState {
  const own = target.matches("input, textarea, select") || (target as HTMLElement).isContentEditable;
  const el = own ? target : (target.closest("label")?.control ?? target);
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  const autocomplete = el.getAttribute("aria-autocomplete") ?? "";
  return {
    value: field ? (el as HTMLInputElement).value : ((el as HTMLElement).innerText ?? ""),
    secret: el instanceof HTMLInputElement && el.type === "password",
    rich: !field,
    suggest: el.getAttribute("role") === "combobox" || el.hasAttribute("list") || autocomplete === "list" || autocomplete === "both",
  };
}

/**
 * Catatan kalau isi field berbeda dari yang diisi — maxlength, mask, atau format otomatis diam-diam
 * mengubahnya, dan itu sering justru yang sedang diuji. Isi field password tidak pernah ditulis.
 */
export function fillNote(sent: string, field: FieldState | undefined): string | undefined {
  if (!field) return undefined;
  const length = (text: string) => [...text].length;
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();
  const same = field.rich ? squash(field.value) === squash(sent) : field.value === sent;
  const notes: string[] = [];
  if (!same) {
    notes.push(
      field.secret
        ? `Catatan: isi field sekarang ${length(field.value)} karakter, bukan ${length(sent)} yang diisi — ada maxlength atau format?`
        : `Catatan: nilai field sekarang ${JSON.stringify(clip(field.value, 120))} (${length(field.value)} karakter), bukan yang diisi (${length(sent)} karakter) — maxlength, mask, atau format otomatis?`,
    );
  }
  if (field.suggest) notes.push("Field ini autocomplete/combobox: pilih sarannya dari daftar perubahan di bawah dengan click ref — jangan menekan Enter.");
  return notes.length > 0 ? notes.join("\n") : undefined;
}

export type Special = { kind?: "select" | "file"; options: string[]; control?: boolean; ariaDisabled?: boolean };

/** Dijalankan DI halaman: elemen yang tidak dipakai lewat klik biasa, atau kontrol ringan. */
export function specialElement(el: Element): Special | undefined {
  const ariaDisabled = el.getAttribute("aria-disabled") === "true";
  if (el instanceof HTMLSelectElement) {
    return { kind: "select", options: Array.from(el.options).slice(0, 20).map((option) => option.label || option.value), ariaDisabled };
  }
  if (el instanceof HTMLInputElement && el.type === "file") return { kind: "file", options: [], ariaDisabled };
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    return { options: [], control: true, ariaDisabled };
  }
  return ariaDisabled ? { options: [], ariaDisabled } : undefined;
}

export function clickNote(special: Special | undefined): string | undefined {
  if (special?.kind === "select") {
    return `Catatan: ini <select> native — daftar opsinya tidak tampil di browser headless. Pakai select_option; opsinya: ${special.options.join(" | ") || "(kosong)"}`;
  }
  if (special?.kind === "file") return "Catatan: ini input berkas — pakai upload (berkas uji dibuat dengan make_file).";
  return undefined;
}

/** Elemen teratas di sebuah titik viewport, untuk keterangan aksi. Tidak pernah melempar. */
export async function describeAt(page: Page, x: number, y: number): Promise<Target | undefined> {
  try {
    const handle = await page.evaluateHandle(([px, py]) => document.elementFromPoint(px, py), [x, y] as const);
    const element = handle.asElement();
    const target = element ? await element.evaluate(describeElement) : undefined;
    await handle.dispose();
    return target;
  } catch {
    return undefined;
  }
}

export async function describeFocused(page: Page): Promise<Target | undefined> {
  try {
    const handle = await page.evaluateHandle(() => document.activeElement);
    const element = handle.asElement();
    const target = element ? await element.evaluate(describeElement) : undefined;
    await handle.dispose();
    return target;
  } catch {
    return undefined;
  }
}

export type EvidenceOptions = {
  name: string;
  fullPage?: boolean;
  ref?: string;
  selector?: string;
  crop?: boolean;
  from?: "live" | "last_action";
  returnImage?: boolean;
};

/** Konteks pembantu bersama yang disuntikkan ke setiap kelompok tool MCP di `server/browser/tools/*.ts`. */
export type ToolContext = {
  session: BrowserSession;
  getTaskId: () => string | undefined;
  shotDir: () => string;
  uploadDir: () => string;
  resolveUpload: (name: string) => string;
  aim: (page: Page, args: TargetArgs, failed: Omit<BrowserAction, "at">) => Promise<Locator>;
  hintOf: (args: TargetArgs, before: Snapshot | undefined) => string;
  nameOf: (element: Locator, args: TargetArgs, before: Snapshot | undefined, probed: Target | undefined) => Promise<string>;
  announce: (action: Omit<BrowserAction, "at">) => void;
  probe: (locator: Locator, scrollFirst: boolean) => Promise<Target | undefined>;
  named: (target: Target | undefined, fallback: string) => string;
  armInlineDialog: (action?: "accept" | "dismiss", promptText?: string) => void;
  captureEvidence: (
    page: Page,
    opts: EvidenceOptions,
  ) => Promise<{ text: string; image?: { type: "image"; data: string; mimeType: string } }>;
  finishWithShot: (page: Page, lines: string[], shotName?: string, fullPage?: boolean) => Promise<CallResult>;
  selectOptionOn: (
    element: Locator,
    name: string,
    value: string | undefined,
    label: string | undefined,
  ) => Promise<string[]>;
};
