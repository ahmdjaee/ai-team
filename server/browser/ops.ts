/**
 * Operasi halaman yang butuh diperiksa di dalam DOM: scroll, inspeksi overflow, baca teks.
 * Dipisah dari `mcp.ts` supaya bisa diuji tanpa menjalankan agen (`bun run check:browser`).
 * Mendukung `ref` dari snapshot maupun selector Playwright (termasuk `:has-text()`, `:visible`,
 * dan elemen di dalam iframe).
 */
import type { Locator, Page } from "playwright";
import { cleanRef, resolveTarget, safeCount, targetLabel, type TargetArgs } from "./targets.ts";

export type ScrollerInfo = {
  name: string;
  clientWidth: number;
  scrollWidth: number;
  clientHeight: number;
  scrollHeight: number;
  overflowX: string;
  overflowY: string;
  scrollableX: boolean;
  scrollableY: boolean;
  maxLeft: number;
  maxTop: number;
};

export type ScrollReport = {
  /** Selector/ref yang diminta, atau "dokumen" kalau tidak ada. */
  target: string;
  /** Elemen yang benar-benar menggulung — sering kali nenek-moyang dari target. */
  scroller: string;
  left: number;
  maxLeft: number;
  top: number;
  maxTop: number;
};

/** Gaya yang menentukan keterbacaan, untuk audit UI/UX. */
export type VisualReport = {
  color: string;
  background?: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  /** Rasio kontras WCAG, dibulatkan ke bawah supaya 4,496 tidak terbaca lolos 4,5. */
  contrast?: number;
  /** Batas AA untuk ukuran teks ini: 3 untuk teks besar, 4,5 untuk teks biasa. */
  contrastTarget: number;
  /** Kenapa kontras tidak dihitung. */
  contrastNote?: string;
};

export type ElementReport = {
  name: string;
  box: { x: number; y: number; width: number; height: number };
  clientWidth: number;
  scrollWidth: number;
  clientHeight: number;
  scrollHeight: number;
  overflowX: string;
  overflowY: string;
  whiteSpace: string;
  textOverflow: string;
  /** Elemen ini sendiri bisa digulung (overflow auto|scroll + isinya lebih besar). */
  scrollableX: boolean;
  scrollableY: boolean;
  /** Isinya lebih besar tapi overflow-nya `hidden` — hanya bisa digulung lewat JS. */
  hiddenOverflowX: boolean;
  hiddenOverflowY: boolean;
  clippedByEllipsis: boolean;
  /** Scroller terdekat ke atas, kalau elemen ini bukan scroller-nya sendiri. */
  scroller?: ScrollerInfo;
  text: string;
  visual: VisualReport;
};

export type OpsTarget = string | Pick<TargetArgs, "ref" | "selector">;

type ScrollInput = {
  dx?: number;
  dy?: number;
  to?: "left" | "right" | "top" | "bottom";
};

/**
 * Dijalankan DI halaman (diserialisasi Playwright): gulung `target` (atau dokumen bila `null`)
 * dengan mencari ancestor scroller yang sama seperti `inspect`.
 */
function scrollInPage(target: Element | null, args: ScrollInput): ScrollReport {
  const name = (el: Element): string => {
    const id = el.id ? `#${el.id}` : "";
    const className = typeof el.className === "string" ? el.className.trim() : "";
    const cls = className ? `.${className.split(/\s+/).slice(0, 2).join(".")}` : "";
    return `${el.tagName.toLowerCase()}${id}${cls}`;
  };
  const overflows = (el: Element, axis: "x" | "y"): boolean =>
    axis === "x" ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1;
  const canScroll = (el: Element, axis: "x" | "y"): boolean => {
    const style = getComputedStyle(el);
    const overflow = axis === "x" ? style.overflowX : style.overflowY;
    return /(auto|scroll)/.test(overflow) && overflows(el, axis);
  };
  const root = (): Element => document.scrollingElement ?? document.documentElement;
  const findScroller = (el: Element): Element => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (canScroll(node, "x") || canScroll(node, "y")) return node;
    }
    return root();
  };

  const el = target ? findScroller(target) : root();
  if (args.to === "left") el.scrollLeft = 0;
  if (args.to === "right") el.scrollLeft = el.scrollWidth;
  if (args.to === "top") el.scrollTop = 0;
  if (args.to === "bottom") el.scrollTop = el.scrollHeight;
  if (args.dx) el.scrollLeft += args.dx;
  if (args.dy) el.scrollTop += args.dy;

  return {
    target: target ? name(target) : "dokumen",
    scroller: name(el),
    left: Math.round(el.scrollLeft),
    maxLeft: Math.max(0, el.scrollWidth - el.clientWidth),
    top: Math.round(el.scrollTop),
    maxTop: Math.max(0, el.scrollHeight - el.clientHeight),
  };
}

/** Dijalankan DI halaman pada array elemen hasil Playwright locator: baca teks penuh. */
function readTextInPage(elements: Element[], limit: number): { texts: string[]; total: number } {
  const textOf = (el: Element): string => {
    const inner = el instanceof HTMLElement ? el.innerText : "";
    const raw = inner.trim() ? inner : (el.textContent ?? "");
    return raw.replace(/\t/g, " | ").replace(/\s+/g, " ").trim().slice(0, 2_000);
  };
  return {
    total: elements.length,
    texts: elements.slice(0, limit).map(textOf),
  };
}

/** Dijalankan DI halaman pada array elemen hasil Playwright locator: ukur overflow, scroller, dan kontras. */
function inspectInPage(elements: Element[], limit: number): ElementReport[] {
  const name = (el: Element): string => {
    const id = el.id ? `#${el.id}` : "";
    const className = typeof el.className === "string" ? el.className.trim() : "";
    const cls = className ? `.${className.split(/\s+/).slice(0, 2).join(".")}` : "";
    return `${el.tagName.toLowerCase()}${id}${cls}`;
  };

  const textOf = (el: Element): string => {
    const inner = el instanceof HTMLElement ? el.innerText : "";
    const raw = inner.trim() ? inner : (el.textContent ?? "");
    return raw.replace(/\t/g, " | ").replace(/\s+/g, " ").trim().slice(0, 2_000);
  };

  const overflows = (el: Element, axis: "x" | "y"): boolean =>
    axis === "x" ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1;

  const canScroll = (el: Element, axis: "x" | "y"): boolean => {
    const style = getComputedStyle(el);
    const overflow = axis === "x" ? style.overflowX : style.overflowY;
    return /(auto|scroll)/.test(overflow) && overflows(el, axis);
  };

  const root = (): Element => document.scrollingElement ?? document.documentElement;

  const findScroller = (el: Element): Element => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (canScroll(node, "x") || canScroll(node, "y")) return node;
    }
    return root();
  };

  const describeScroller = (el: Element): ScrollerInfo => {
    const style = getComputedStyle(el);
    return {
      name: name(el),
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      scrollableX: canScroll(el, "x"),
      scrollableY: canScroll(el, "y"),
      maxLeft: Math.max(0, el.scrollWidth - el.clientWidth),
      maxTop: Math.max(0, el.scrollHeight - el.clientHeight),
    };
  };

  type Rgba = { r: number; g: number; b: number; a: number };

  /** Computed style bisa berupa `oklch()` atau `color()`, jadi warnanya dibaca lewat canvas, bukan di-parse. */
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgbaOf = (css: string): Rgba | undefined => {
    if (!paint) return undefined;
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = css;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return { r: r!, g: g!, b: b!, a: a! / 255 };
  };

  const over = (top: Rgba, under: Rgba): Rgba => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });

  const hex = (color: Rgba): string =>
    `#${[color.r, color.g, color.b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;

  const luminance = (color: Rgba): number => {
    const [r, g, b] = [color.r, color.g, color.b].map((part) => {
      const value = part / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };

  const backdropOf = (el: Element): { color?: Rgba; reason?: string } => {
    const layers: Rgba[] = [];
    let settled = false;
    for (let node: Element | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (Number(style.opacity) < 1) return { reason: `${name(node)} memakai opacity ${style.opacity}` };
      if (settled) continue;
      if (style.backgroundImage !== "none") return { reason: `background ${name(node)} memakai gambar atau gradient` };
      const color = rgbaOf(style.backgroundColor);
      if (!color) return { reason: "warna tidak bisa dibaca di halaman ini" };
      if (color.a === 0) continue;
      layers.push(color);
      if (color.a === 1) settled = true;
    }
    const base: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    return { color: layers.reduceRight((under, top) => over(top, under), base) };
  };

  const hasOwnText = (el: Element): boolean =>
    /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ||
    Array.from(el.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "");

  const visualOf = (el: Element): VisualReport => {
    const style = getComputedStyle(el);
    const size = Number.parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    const color = rgbaOf(style.color);
    const backdrop = backdropOf(el);
    const report: VisualReport = {
      color: color ? hex(backdrop.color ? over(color, backdrop.color) : color) : style.color,
      background: backdrop.color ? hex(backdrop.color) : undefined,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      lineHeight: style.lineHeight,
      contrastTarget: large ? 3 : 4.5,
    };
    if (!hasOwnText(el)) return { ...report, contrastNote: "elemen ini tidak memuat teks langsung; inspect elemen teksnya" };
    if (!color || !backdrop.color) return { ...report, contrastNote: backdrop.reason ?? "warna tidak bisa dibaca di halaman ini" };
    const [lighter, darker] = [luminance(over(color, backdrop.color)), luminance(backdrop.color)].sort((a, b) => b - a);
    return { ...report, contrast: Math.floor(((lighter! + 0.05) / (darker! + 0.05)) * 100) / 100 };
  };

  return elements.slice(0, limit).map((el): ElementReport => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const scroller = findScroller(el);
    return {
      name: name(el),
      box: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      },
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
      scrollableX: canScroll(el, "x"),
      scrollableY: canScroll(el, "y"),
      hiddenOverflowX: style.overflowX === "hidden" && overflows(el, "x"),
      hiddenOverflowY: style.overflowY === "hidden" && overflows(el, "y"),
      clippedByEllipsis: style.textOverflow === "ellipsis" && overflows(el, "x"),
      scroller: scroller === el ? undefined : describeScroller(scroller),
      text: textOf(el),
      visual: visualOf(el),
    };
  });
}

/**
 * tsx/esbuild memakai `keepNames`, jadi fungsi yang diserialisasi ke dalam halaman
 * memuat pemanggilan helper `__name` yang tidak ada di browser. Sediakan helper itu
 * lebih dulu (sebagai string, supaya tidak ikut ditransformasi) setiap kali dipakai.
 */
const ESBUILD_SHIM = "globalThis.__name = globalThis.__name || ((fn) => fn);";

async function ensureShim(page: Page, withFrames = false): Promise<void> {
  if (!withFrames) {
    await page.evaluate(ESBUILD_SHIM).catch(() => undefined);
    return;
  }
  await Promise.all(page.frames().map((frame) => frame.evaluate(ESBUILD_SHIM).catch(() => undefined)));
}

function normalizeTarget(target: OpsTarget): Pick<TargetArgs, "ref" | "selector"> {
  return typeof target === "string" ? { selector: target } : target;
}

/** Resolusi `ref` atau selector Playwright untuk `inspect`/`text`/`scroll`, langsung gagal bila tidak cocok. */
async function resolveOpsLocator(
  page: Page,
  target: Pick<TargetArgs, "ref" | "selector">,
): Promise<{ locator: Locator; label: string; byRef: boolean; inFrame: boolean }> {
  if (target.ref) {
    const ref = cleanRef(target.ref);
    const locator = await resolveTarget(page, { ref });
    return { locator, label: `ref ${ref}`, byRef: true, inFrame: ref.startsWith("f") };
  }
  if (!target.selector) throw new Error("butuh `ref` (dari snapshot) atau `selector`");
  const locator = page.locator(target.selector);
  const count = await safeCount(locator);
  if (count === 0) throw new Error(`tidak ada elemen ${target.selector}`);
  return { locator, label: target.selector, byRef: false, inFrame: false };
}

/**
 * Gulung halaman atau container. Tanpa `to`/`dx`/`dy` ia hanya melaporkan posisi sekarang,
 * jadi bisa dipakai untuk bertanya "masih ada sisa di kanan?".
 */
export async function scroll(
  page: Page,
  args: { ref?: string; selector?: string; dx?: number; dy?: number; to?: "left" | "right" | "top" | "bottom" },
): Promise<ScrollReport> {
  const input: ScrollInput = { dx: args.dx, dy: args.dy, to: args.to };
  if (!args.ref && !args.selector) {
    await ensureShim(page);
    return await page.evaluate(([scrollArgs]) => {
      const root = document.scrollingElement ?? document.documentElement;
      if (scrollArgs.to === "left") root.scrollLeft = 0;
      if (scrollArgs.to === "right") root.scrollLeft = root.scrollWidth;
      if (scrollArgs.to === "top") root.scrollTop = 0;
      if (scrollArgs.to === "bottom") root.scrollTop = root.scrollHeight;
      if (scrollArgs.dx) root.scrollLeft += scrollArgs.dx;
      if (scrollArgs.dy) root.scrollTop += scrollArgs.dy;
      const id = root.id ? `#${root.id}` : "";
      const className = typeof root.className === "string" ? root.className.trim() : "";
      const cls = className ? `.${className.split(/\s+/).slice(0, 2).join(".")}` : "";
      return {
        target: "dokumen",
        scroller: `${root.tagName.toLowerCase()}${id}${cls}`,
        left: Math.round(root.scrollLeft),
        maxLeft: Math.max(0, root.scrollWidth - root.clientWidth),
        top: Math.round(root.scrollTop),
        maxTop: Math.max(0, root.scrollHeight - root.clientHeight),
      };
    }, [input] as const);
  }
  const { locator, inFrame } = await resolveOpsLocator(page, { ref: args.ref, selector: args.selector });
  await ensureShim(page, inFrame);
  return await locator.first().evaluate(scrollInPage, input, { timeout: 5_000 });
}

/** Dijalankan DI halaman pada satu elemen (dipakai untuk `ref`, termasuk di dalam iframe). */
function readSingleTextInPage(el: Element): { texts: string[]; total: number } {
  const inner = el instanceof HTMLElement ? el.innerText : "";
  const raw = inner.trim() ? inner : (el.textContent ?? "");
  return { total: 1, texts: [raw.replace(/\t/g, " | ").replace(/\s+/g, " ").trim().slice(0, 2_000)] };
}

/** Dijalankan DI halaman pada satu elemen (dipakai untuk `ref`, termasuk di dalam iframe). */
function inspectSingleInPage(el: Element): ElementReport[] {
  const name = (node: Element): string => {
    const id = node.id ? `#${node.id}` : "";
    const className = typeof node.className === "string" ? node.className.trim() : "";
    const cls = className ? `.${className.split(/\s+/).slice(0, 2).join(".")}` : "";
    return `${node.tagName.toLowerCase()}${id}${cls}`;
  };
  const textOf = (node: Element): string => {
    const inner = node instanceof HTMLElement ? node.innerText : "";
    const raw = inner.trim() ? inner : (node.textContent ?? "");
    return raw.replace(/\t/g, " | ").replace(/\s+/g, " ").trim().slice(0, 2_000);
  };
  const overflows = (node: Element, axis: "x" | "y"): boolean =>
    axis === "x" ? node.scrollWidth > node.clientWidth + 1 : node.scrollHeight > node.clientHeight + 1;
  const canScroll = (node: Element, axis: "x" | "y"): boolean => {
    const style = getComputedStyle(node);
    const overflow = axis === "x" ? style.overflowX : style.overflowY;
    return /(auto|scroll)/.test(overflow) && overflows(node, axis);
  };
  const root = (): Element => document.scrollingElement ?? document.documentElement;
  const findScroller = (node: Element): Element => {
    for (let cur: Element | null = node; cur; cur = cur.parentElement) {
      if (canScroll(cur, "x") || canScroll(cur, "y")) return cur;
    }
    return root();
  };
  const describeScroller = (node: Element): ScrollerInfo => {
    const style = getComputedStyle(node);
    return {
      name: name(node),
      clientWidth: node.clientWidth,
      scrollWidth: node.scrollWidth,
      clientHeight: node.clientHeight,
      scrollHeight: node.scrollHeight,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      scrollableX: canScroll(node, "x"),
      scrollableY: canScroll(node, "y"),
      maxLeft: Math.max(0, node.scrollWidth - node.clientWidth),
      maxTop: Math.max(0, node.scrollHeight - node.clientHeight),
    };
  };
  type Rgba = { r: number; g: number; b: number; a: number };
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgbaOf = (css: string): Rgba | undefined => {
    if (!paint) return undefined;
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = css;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return { r: r!, g: g!, b: b!, a: a! / 255 };
  };
  const over = (top: Rgba, under: Rgba): Rgba => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const hex = (color: Rgba): string =>
    `#${[color.r, color.g, color.b].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
  const luminance = (color: Rgba): number => {
    const [r, g, b] = [color.r, color.g, color.b].map((part) => {
      const value = part / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const backdropOf = (node: Element): { color?: Rgba; reason?: string } => {
    const layers: Rgba[] = [];
    let settled = false;
    for (let cur: Element | null = node; cur; cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      if (Number(style.opacity) < 1) return { reason: `${name(cur)} memakai opacity ${style.opacity}` };
      if (settled) continue;
      if (style.backgroundImage !== "none") return { reason: `background ${name(cur)} memakai gambar atau gradient` };
      const color = rgbaOf(style.backgroundColor);
      if (!color) return { reason: "warna tidak bisa dibaca di halaman ini" };
      if (color.a === 0) continue;
      layers.push(color);
      if (color.a === 1) settled = true;
    }
    const base: Rgba = { r: 255, g: 255, b: 255, a: 1 };
    return { color: layers.reduceRight((under, top) => over(top, under), base) };
  };
  const hasOwnText = (node: Element): boolean =>
    /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName) ||
    Array.from(node.childNodes).some((child) => child.nodeType === Node.TEXT_NODE && (child.textContent ?? "").trim() !== "");
  const style = getComputedStyle(el);
  const size = Number.parseFloat(style.fontSize);
  const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
  const color = rgbaOf(style.color);
  const backdrop = backdropOf(el);
  const visual: VisualReport = {
    color: color ? hex(backdrop.color ? over(color, backdrop.color) : color) : style.color,
    background: backdrop.color ? hex(backdrop.color) : undefined,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeight,
    contrastTarget: large ? 3 : 4.5,
  };
  if (!hasOwnText(el)) visual.contrastNote = "elemen ini tidak memuat teks langsung; inspect elemen teksnya";
  else if (!color || !backdrop.color) visual.contrastNote = backdrop.reason ?? "warna tidak bisa dibaca di halaman ini";
  else {
    const [lighter, darker] = [luminance(over(color, backdrop.color)), luminance(backdrop.color)].sort((a, b) => b - a);
    visual.contrast = Math.floor(((lighter! + 0.05) / (darker! + 0.05)) * 100) / 100;
  }
  const rect = el.getBoundingClientRect();
  const scroller = findScroller(el);
  return [
    {
      name: name(el),
      box: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
      clientWidth: el.clientWidth,
      scrollWidth: el.scrollWidth,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      whiteSpace: style.whiteSpace,
      textOverflow: style.textOverflow,
      scrollableX: canScroll(el, "x"),
      scrollableY: canScroll(el, "y"),
      hiddenOverflowX: style.overflowX === "hidden" && overflows(el, "x"),
      hiddenOverflowY: style.overflowY === "hidden" && overflows(el, "y"),
      clippedByEllipsis: style.textOverflow === "ellipsis" && overflows(el, "x"),
      scroller: scroller === el ? undefined : describeScroller(scroller),
      text: textOf(el),
      visual,
    },
  ];
}

/** Ukuran, overflow, dan teks penuh elemen — untuk membedakan "terpotong" dari "bisa di-scroll". */
export async function inspect(page: Page, target: OpsTarget, limit = 3): Promise<ElementReport[]> {
  const { locator, byRef, inFrame } = await resolveOpsLocator(page, normalizeTarget(target));
  await ensureShim(page, inFrame);
  // `evaluateAll` tidak menembus iframe `aria-ref=fN...`; untuk ref (selalu 1 elemen) pakai `evaluate`.
  if (byRef) return await locator.evaluate(inspectSingleInPage, undefined, { timeout: 5_000 });
  return await locator.evaluateAll(inspectInPage, limit);
}

/**
 * Teks penuh tiap elemen yang cocok (tanpa bergantung pada apa yang terlihat di layar).
 * Tanpa `target`, membaca isi utama halaman (`main`/`[role=main]` bila ada, selain itu `body`).
 */
export async function readText(
  page: Page,
  target?: OpsTarget,
  limit = 20,
): Promise<{ texts: string[]; total: number; label: string }> {
  const normalized = target ? normalizeTarget(target) : {};
  if (!normalized.ref && !normalized.selector) {
    await ensureShim(page);
    const hasMain = (await safeCount(page.locator("main, [role=main]"))) > 0;
    const fallback = hasMain ? "main, [role=main]" : "body";
    const result = await page.locator(fallback).evaluateAll(readTextInPage, limit);
    return { ...result, label: fallback };
  }
  const { locator, label, byRef, inFrame } = await resolveOpsLocator(page, normalized);
  await ensureShim(page, inFrame);
  const result = byRef
    ? await locator.evaluate(readSingleTextInPage, undefined, { timeout: 5_000 })
    : await locator.evaluateAll(readTextInPage, limit);
  return { ...result, label: targetLabel(normalized) || label };
}

/**
 * Pencatat dialog native (confirm/alert/prompt).
 *
 * Tanpa handler, Playwright membuang dialog diam-diam sehingga QA tidak tahu tombol
 * konfirmasi pernah muncul. Bawaannya tetap dibuang — supaya tugas lama tidak berubah
 * perilaku — tapi selalu dicatat, dan tool `dialog` bisa memasang keputusan sebelum klik.
 */
export class DialogWatcher {
  private dialogs: string[] = [];
  private cursor = 0;
  private armed?: { action: "accept" | "dismiss"; promptText?: string; count: number };
  /** Keputusan dari opsi `dialog` sebuah aksi: hanya untuk aksi itu, tidak menyentuh yang dipasang tool `dialog`. */
  private inline?: { action: "accept" | "dismiss"; promptText?: string; count: number };

  attach(page: Page): void {
    page.on("dialog", async (dialog) => {
      const armed = this.inline ?? this.armed;
      if (armed) {
        armed.count -= 1;
        if (armed.count <= 0) {
          if (armed === this.inline) this.inline = undefined;
          else this.armed = undefined;
        }
      }
      const action = armed?.action ?? "dismiss";
      this.dialogs.push(
        `[dialog.${dialog.type()}] ${dialog.message()} → ${action}${armed ? "" : " (bawaan, tidak dipasang lewat tool dialog)"}`,
      );
      if (action === "accept") await dialog.accept(armed?.promptText ?? "").catch(() => undefined);
      else await dialog.dismiss().catch(() => undefined);
    });
  }

  /** Keputusan untuk N dialog berikutnya. */
  arm(action: "accept" | "dismiss", promptText: string | undefined, count: number): void {
    this.armed = { action, promptText, count };
  }

  /** Keputusan untuk satu dialog dari aksi yang sedang berjalan; dilepas `clearInline` begitu aksinya selesai atau gagal. */
  armInline(action: "accept" | "dismiss", promptText: string | undefined): void {
    this.inline = { action, promptText, count: 1 };
  }

  clearInline(): void {
    this.inline = undefined;
  }

  count(): number {
    return this.dialogs.length;
  }

  /** Dialog sejak posisi tertentu, sekalian ditandai sudah dilaporkan supaya tidak dobel di `console`. */
  takeSince(from: number): string[] {
    const seen = this.dialogs.slice(from);
    this.cursor = Math.max(this.cursor, this.dialogs.length);
    return seen;
  }

  drain(): string[] {
    return this.takeSince(this.cursor);
  }
}

/** Satu baris kesimpulan per elemen — bagian yang dibaca QA sebelum menulis "terpotong". */
export function verdictLines(report: ElementReport): string[] {
  const lines: string[] = [];
  const scroller = report.scroller;
  // Elemen yang memotong isinya sendiri tidak boleh "diselamatkan" oleh container yang bisa
  // di-scroll: menggeser container tidak membuat teks ber-ellipsis jadi terbaca.
  const ownClipped = report.clippedByEllipsis || report.hiddenOverflowX;

  if (report.clippedByEllipsis) {
    lines.push(
      `Teks dipotong ellipsis (text-overflow: ellipsis, scrollWidth ${report.scrollWidth} > clientWidth ${report.clientWidth}) — menggeser container TIDAK membuatnya terbaca. Teks lengkapnya ada di baris "Teks:" di bawah; periksa juga apakah ada tooltip (hover/atribut title).`,
    );
  } else if (report.hiddenOverflowX) {
    lines.push(
      `Isi lebih lebar dari kotaknya (scrollWidth ${report.scrollWidth} > clientWidth ${report.clientWidth}) tapi overflow-x: hidden — tidak ada scrollbar; hanya bisa digulung lewat JS. Ini benar-benar terpotong bagi pengguna.`,
    );
  }

  if (report.scrollableX) {
    lines.push(
      `Bisa di-scroll horizontal: YA pada elemen ini (scrollWidth ${report.scrollWidth} > clientWidth ${report.clientWidth}, overflow-x: ${report.overflowX}) — ini BUKAN teks terpotong.`,
    );
  } else if (scroller?.scrollableX) {
    lines.push(
      ownClipped
        ? `Container-nya, ${scroller.name}, memang bisa di-scroll horizontal (sisa ${scroller.maxLeft}px) — itu menjelaskan kolom yang berada di luar layar, tapi BUKAN pemotongan di elemen ini.`
        : `Bisa di-scroll horizontal: YA lewat ${scroller.name} (scrollWidth ${scroller.scrollWidth} > clientWidth ${scroller.clientWidth}, overflow-x: ${scroller.overflowX}, sisa ${scroller.maxLeft}px) — ini BUKAN teks terpotong.`,
    );
  }

  if (report.scrollableY) {
    lines.push(`Bisa di-scroll vertikal: YA pada elemen ini (sisa ${report.scrollHeight - report.clientHeight}px).`);
  } else if (scroller?.scrollableY) {
    lines.push(`Bisa di-scroll vertikal: YA lewat ${scroller.name} (sisa ${scroller.maxTop}px).`);
  }

  if (lines.length === 0) lines.push("Tidak ada overflow: isinya pas di dalam kotaknya, tidak ada yang tersembunyi.");
  return lines;
}

/** Teks hasil `inspect` untuk dikirim ke agen. */
export function formatInspect(reports: ElementReport[], targetLabelText: string): string {
  return reports
    .map((report) => {
      const lines = [
        `${report.name} — kotak ${report.box.width}×${report.box.height} di (${report.box.x}, ${report.box.y})`,
        `  client ${report.clientWidth}×${report.clientHeight} · scroll ${report.scrollWidth}×${report.scrollHeight}`,
        `  overflow-x: ${report.overflowX} · overflow-y: ${report.overflowY} · white-space: ${report.whiteSpace} · text-overflow: ${report.textOverflow}`,
      ];
      if (report.scroller) {
        lines.push(
          `  scroller terdekat: ${report.scroller.name} (client ${report.scroller.clientWidth}×${report.scroller.clientHeight}, scroll ${report.scroller.scrollWidth}×${report.scroller.scrollHeight}, overflow-x: ${report.scroller.overflowX})`,
        );
      }
      for (const line of verdictLines(report)) lines.push(`  ${line}`);
      const { visual } = report;
      lines.push(
        `  warna ${visual.color} di atas ${visual.background ?? "(background tidak pasti)"} · font ${visual.fontSize}/${visual.lineHeight} weight ${visual.fontWeight}`,
        `  ${contrastLine(visual)}`,
      );
      lines.push(`  Teks: ${report.text || "(kosong)"}`);
      return lines.join("\n");
    })
    .join("\n\n")
    .concat(`\n\n(sasaran: ${targetLabelText} — ${reports.length} elemen dilaporkan)`);
}

function contrastLine(visual: VisualReport): string {
  if (visual.contrast === undefined) return `kontras tidak bisa dihitung: ${visual.contrastNote ?? "alasan tidak diketahui"}`;
  const verdict = visual.contrast >= visual.contrastTarget ? "lolos" : "GAGAL";
  return `kontras ${visual.contrast}:1 — ${verdict} AA (batas ${visual.contrastTarget}:1 untuk ukuran ini)`;
}

/** Teks hasil `scroll` untuk dikirim ke agen. */
export function formatScroll(report: ScrollReport): string {
  const horiz =
    report.maxLeft === 0
      ? "horizontal: tidak bisa di-scroll (isinya pas)"
      : `horizontal: ${report.left} dari maks ${report.maxLeft}${report.left >= report.maxLeft ? " (mentok kanan)" : ` (masih ada ${report.maxLeft - report.left}px di kanan)`}`;
  const vert =
    report.maxTop === 0
      ? "vertikal: tidak bisa di-scroll"
      : `vertikal: ${report.top} dari maks ${report.maxTop}${report.top >= report.maxTop ? " (mentok bawah)" : ""}`;
  const via = report.target === "dokumen" ? "dokumen" : `${report.scroller} (dari ${report.target})`;
  return `Scroll pada ${via}\n  ${horiz}\n  ${vert}`;
}
