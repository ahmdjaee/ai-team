import type { Locator, Page } from "playwright";
import { clip } from "./outcome.ts";

/**
 * Menentukan elemen sasaran aksi browser, dan menjelaskan kegagalannya dalam bahasa yang bisa
 * langsung ditindaklanjuti agen. Idenya dari browser-use: agen menunjuk elemen bernomor dari
 * daftar elemen yang memang terlihat, bukan menebak teks atau selector dari gambar.
 */

/** Ref dari snapshot AI Playwright: `e12`, atau `f1e3` untuk elemen di dalam iframe. */
export const REF_RE = /^(f\d+)?e\d+$/;

export type TargetArgs = { ref?: string; selector?: string; text?: string };

/** Sasaran tidak bisa ditentukan; pesannya sudah siap dibaca agen. */
export class TargetError extends Error {}

/** Menunggu elemen yang cocok muncul (halaman masih memuat, data datang belakangan). */
const FIND_TIMEOUT_MS = 10_000;
/**
 * Yang cocok ada tetapi semuanya tersembunyi (menu tertutup, duplikat versi mobile): tunggu sebentar
 * kalau-kalau sedang beranimasi, lalu berhenti. Dulu kasus ini selalu menghabiskan 10 detik.
 */
const HIDDEN_GRACE_MS = 2_000;
/**
 * Jeda singkat sebelum fail-fast pada elemen disabled/readonly (mis. tombol yang sedang transisi
 * aktif setelah aksi sebelumnya). Jauh lebih cepat daripada menunggu 5 detik timeout Playwright.
 */
const ACTIONABLE_GRACE_MS = 450;
const POLL_MS = 100;

/** Ref seperti yang disalin agen: `e12`, `ref=e12`, atau `[ref=e12]`. */
export function cleanRef(raw: string): string {
  return raw.trim().replace(/^\[/, "").replace(/\]$/, "").replace(/^ref=/, "");
}

/** Nama sasaran untuk pesan, saat nama dari snapshot tidak tersedia. */
export function targetLabel(args: TargetArgs): string {
  if (args.ref) return `ref ${cleanRef(args.ref)}`;
  if (args.selector) return args.selector;
  if (args.text) return `teks "${args.text}"`;
  return "(tanpa sasaran)";
}

/**
 * Locator untuk aksi. `ref` menunjuk persis elemen dari snapshot; `selector`/`text` hanya mengenai
 * elemen yang TERLIHAT. Tanpa saringan itu `.first()` sering jatuh ke duplikat tersembunyi lalu
 * menunggu 10 detik — sebagian besar dari 194 klik gagal di tugas-tugas lama.
 */
export async function resolveTarget(page: Page, args: TargetArgs): Promise<Locator> {
  if (args.ref) return byRef(page, args.ref);
  if (args.selector || args.text) return byQuery(page, args);
  throw new TargetError("butuh `ref` (dari snapshot), `selector`, atau `text`");
}

/** Hitung elemen tanpa melempar bila ref iframe sudah basi ("Invalid frame in aria-ref selector"). */
export async function safeCount(locator: Locator): Promise<number> {
  try {
    return await locator.count();
  } catch {
    return 0;
  }
}

async function byRef(page: Page, raw: string): Promise<Locator> {
  const ref = cleanRef(raw);
  if (!REF_RE.test(ref)) throw new TargetError(`ref "${raw}" tidak dikenal — salin dari snapshot, mis. e12 atau f1e3`);
  const locator = page.locator(`aria-ref=${ref}`);
  if ((await safeCount(locator)) > 0) return locator;
  // Snapshot terbatas (`selector`) hanya mendaftarkan ref di dalam bagiannya. Snapshot penuh
  // mendaftarkan ulang semua elemen dengan nomor yang sama, jadi ref lama yang elemennya masih ada
  // kembali berlaku.
  await page.ariaSnapshot({ mode: "ai", timeout: 5_000 }).catch(() => undefined);
  if ((await safeCount(locator)) > 0) return locator;
  throw new TargetError(`ref ${ref} tidak ada lagi di halaman (elemennya hilang atau halaman berganti) — panggil snapshot lagi`);
}

type ActionabilityProbe =
  | { ok: true }
  | { ok: false; retry: boolean; message: string };

/**
 * Dijalankan DI halaman: periksa secara cepat apakah elemen benar-benar siap menerima `click`/`fill`/`select`,
 * termasuk mendeteksi wrapper Select2 (sering tampak sebagai `textbox` readonly di snapshot).
 */
function probeActionability(target: Element, mode: "click" | "fill" | "select"): ActionabilityProbe {
  // Sama seperti Playwright: mengisi <label> (atau teks di dalamnya) berarti mengisi kontrol pasangannya.
  const own = target.matches("input, textarea, select") || (target as HTMLElement).isContentEditable;
  const el = mode === "click" || own ? target : (target.closest("label")?.control ?? target);
  const findSelect2Backing = (node: Element): { hint: string; options: string[] } | undefined => {
    const container = node.closest(".select2-container");
    if (!container && !node.className?.toString().includes("select2")) return undefined;
    let select: HTMLSelectElement | null = null;
    if (node.id) {
      const m = /^select2-(.+)-container$/.exec(node.id);
      if (m?.[1]) {
        const candidate = document.getElementById(m[1]);
        if (candidate instanceof HTMLSelectElement) select = candidate;
      }
    }
    if (!select && container?.previousElementSibling instanceof HTMLSelectElement) {
      select = container.previousElementSibling;
    }
    if (!select && container?.parentElement) {
      select = container.parentElement.querySelector("select.select2-hidden-accessible, select");
    }
    if (!select) return { hint: "elemen <select> pasangannya", options: [] };
    const hint = select.id
      ? `#${select.id}`
      : select.name
        ? `select[name="${select.name}"]`
        : "elemen <select> pasangannya";
    const options = Array.from(select.options)
      .slice(0, 20)
      .map((o) => (o.label === o.value ? o.label : `${o.label} (value=${o.value})`));
    return { hint, options };
  };

  const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";

  if (mode === "click") {
    if (disabled) {
      return {
        ok: false,
        retry: true,
        message: "elemen disabled — periksa syarat yang belum terpenuhi; kalau seharusnya aktif, itu temuan",
      };
    }
    return { ok: true };
  }

  if (mode === "select") {
    if (!(el instanceof HTMLSelectElement)) {
      const s2 = findSelect2Backing(el);
      if (s2) {
        return {
          ok: false,
          retry: false,
          message: `elemen ini pembungkus Select2, bukan <select> aslinya — pakai select_option({ selector: ${JSON.stringify(s2.hint)}, ... })${s2.options.length ? `. Opsi: ${s2.options.join(" | ")}` : ""}`,
        };
      }
      return {
        ok: false,
        retry: false,
        message: "elemen ini bukan <select> native — buka dropdown-nya dengan click, lalu klik opsinya (opsi yang muncul tercantum di hasil click)",
      };
    }
    if (disabled) {
      return {
        ok: false,
        retry: true,
        message: "elemen <select> disabled — periksa syarat yang belum terpenuhi; kalau seharusnya aktif, itu temuan",
      };
    }
    return { ok: true };
  }

  // mode === "fill"
  const isInput = el instanceof HTMLInputElement;
  const isTextarea = el instanceof HTMLTextAreaElement;
  const isEditableHost = (el as HTMLElement).isContentEditable === true;
  if (!isInput && !isTextarea && !isEditableHost) {
    const s2 = findSelect2Backing(el);
    if (s2) {
      return {
        ok: false,
        retry: false,
        message: `elemen ini tampilan Select2 (bukan field ketik) — pakai select_option({ selector: ${JSON.stringify(s2.hint)}, ... })${s2.options.length ? `. Opsi: ${s2.options.join(" | ")}` : ""}`,
      };
    }
    if (el instanceof HTMLSelectElement) {
      return { ok: false, retry: false, message: "elemen ini <select> native — pakai select_option, bukan fill" };
    }
    return {
      ok: false,
      retry: false,
      message: `elemen ini bukan field isian (<${el.tagName.toLowerCase()}>) — panggil snapshot dan pakai ref textbox-nya`,
    };
  }
  if (disabled) {
    return {
      ok: false,
      retry: true,
      message: "field ini disabled — periksa syarat yang belum terpenuhi; kalau seharusnya aktif, itu temuan",
    };
  }
  const readonly =
    (isInput && (el.readOnly || el.getAttribute("aria-readonly") === "true")) ||
    (isTextarea && (el.readOnly || el.getAttribute("aria-readonly") === "true"));
  if (readonly) {
    return { ok: false, retry: true, message: "field ini read-only, tidak bisa diisi" };
  }
  return { ok: true };
}

/**
 * Fail-fast untuk elemen yang sudah pasti disabled, read-only, bukan field isian, atau pembungkus
 * Select2 — memangkas timeout 5 detik Playwright menjadi ~2–450 ms.
 */
export async function assertActionable(locator: Locator, mode: "click" | "fill" | "select"): Promise<void> {
  const deadline = Date.now() + ACTIONABLE_GRACE_MS;
  for (;;) {
    let check: ActionabilityProbe | undefined;
    try {
      check = await locator.evaluate(probeActionability, mode, { timeout: 1_000 });
    } catch {
      return;
    }
    if (!check || check.ok) return;
    if (!check.retry || Date.now() >= deadline) throw new TargetError(check.message);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

async function byQuery(page: Page, args: TargetArgs): Promise<Locator> {
  const all = args.selector ? page.locator(args.selector) : page.getByText(args.text ?? "", { exact: false });
  const visible = all.visible();
  const label = targetLabel(args);
  const start = Date.now();
  let hiddenSince: number | undefined;
  for (;;) {
    if ((await visible.count()) > 0) return visible.first();
    const total = await all.count();
    const now = Date.now();
    if (total > 0) {
      hiddenSince ??= now;
      if (now - hiddenSince >= HIDDEN_GRACE_MS) {
        throw new TargetError(
          `${total} elemen cocok dengan ${label}, tetapi tidak satu pun terlihat — mungkin di dalam menu, tab, atau ` +
            "akordeon yang tertutup, atau versi mobile. Buka dulu wadahnya, atau panggil snapshot lalu pakai ref.",
        );
      }
    } else {
      hiddenSince = undefined;
    }
    if (now - start >= FIND_TIMEOUT_MS) {
      throw new TargetError(
        `tidak ada elemen yang cocok dengan ${label} setelah ${FIND_TIMEOUT_MS / 1000} s — panggil snapshot dan pakai ref; jangan menebak teks/selector`,
      );
    }
    await page.waitForTimeout(POLL_MS);
  }
}

/** Elemen penghalang dari call log Playwright, tanpa ekor "from … subtree". */
function coveringElement(log: string): string | undefined {
  const line = log.match(/^\s*-\s+(.+?)\s+intercepts pointer events\s*$/m)?.[1];
  if (!line) return undefined;
  const element = line.replace(/\s+from\s+<.*\bsubtree$/, "");
  return element.length > 140 ? `${element.slice(0, 139)}…` : element;
}

const HINTS: Array<[RegExp, string]> = [
  [/Element is not a <select> element/, "elemen ini bukan <select> native — buka dropdown-nya dengan click, lalu klik opsinya (opsi yang muncul tercantum di hasil click)"],
  [/did not find some options/, "opsi yang diminta tidak ada di <select> ini"],
  [/Element is not an <input>, <textarea>/, "elemen ini bukan field isian — panggil snapshot dan pakai ref textbox-nya"],
  [/element is not enabled|element is disabled/, "elemen disabled — periksa syarat yang belum terpenuhi; kalau seharusnya aktif, itu temuan"],
  [/element is not editable|readonly/i, "field ini read-only, tidak bisa diisi"],
  [/element is not stable/, "elemen terus bergerak (animasi), jadi tidak bisa dikenai aksi"],
  [/element is not visible/, "elemen menjadi tersembunyi sebelum sempat dikenai aksi"],
  [/outside of the viewport/, "elemen berada di luar viewport dan tidak bisa digulung ke layar"],
  [/has been closed|Target closed/, "browser atau halamannya sudah tertutup — panggil open lagi"],
  [/Timeout \d+ms exceeded/, "aksi tidak selesai dalam batas waktu"],
];

/**
 * Ringkas galat Playwright (yang membawa call log panjang berkode warna) menjadi sebab dan saran.
 * Elemen yang tertutup modal/overlay sengaja TIDAK diklik lewat JavaScript seperti browser-use:
 * pengguna pun tidak bisa mengkliknya, jadi itu bisa jadi temuan.
 */
export function explainFailure(message: string): string {
  const log = message.replace(/\u001b\[[0-9;]*m/g, "");
  const first = log.split("\n").find((line) => line.trim())?.trim() ?? log.trim();
  const covering = coveringElement(log);
  if (covering) {
    return `tertutup oleh ${covering} — elemen itu menghalangi aksi. Tutup dulu (modal, overlay, banner); laporkan bila memang mengganggu pengguna. (${first})`;
  }
  const hint = HINTS.find(([pattern]) => pattern.test(log))?.[1];
  return hint ? `${hint} (${first})` : first;
}

/** Teks galat untuk agen dari apa pun yang dilempar aksi. */
/**
 * Alamat yang boleh dibuka agen. `file://` dan skema lain ditolak: Chromium membacanya langsung dari disk, melewati semua
 * larangan Read/Bash, termasuk profil sesi login di `data/browser-sessions` dan akun di `data/accounts`.
 */
export function webUrl(raw: string): string {
  const url = raw.trim();
  if (url === "about:blank") return url;
  let protocol = "";
  try {
    protocol = new URL(url).protocol;
  } catch {
    // bukan URL lengkap
  }
  if (protocol === "http:" || protocol === "https:") return url;
  throw new TargetError(
    `hanya alamat http:// atau https:// yang bisa dibuka (bukan ${JSON.stringify(clip(url, 80))}). Untuk berkas lokal, jalankan server statis dulu lalu buka alamatnya.`,
  );
}

export function failureText(error: unknown): string {
  if (error instanceof TargetError) return error.message;
  return explainFailure(error instanceof Error ? error.message : String(error));
}
