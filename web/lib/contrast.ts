/** Hitungan kontras warna WCAG 2.x (fungsi murni). Dipakai `scripts/check-tokens.ts` untuk menjaga token di `web/styles.css`. */

export type Rgb = { r: number; g: number; b: number };

/** Batas kontras teks biasa menurut WCAG AA. */
export const AA_TEXT = 4.5;

/** `#rgb` atau `#rrggbb` → kanal 0–255; `null` untuk bentuk lain (termasuk warna beralfa). */
export function parseHex(value: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!hex) return null;
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const channel = (start: number) => Number.parseInt(full.slice(start, start + 2), 16);
  return { r: channel(0), g: channel(2), b: channel(4) };
}

/** Luminans relatif: 0 untuk hitam, 1 untuk putih. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const linear = (channel: number) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Rasio kontras dua warna hex, 1 sampai 21; urutannya tidak berpengaruh. Melempar galat kalau salah satunya bukan hex. */
export function contrastRatio(first: string, second: string): number {
  const [a, b] = [first, second].map((value) => {
    const rgb = parseHex(value);
    if (!rgb) throw new Error(`Bukan warna hex: ${value}`);
    return relativeLuminance(rgb);
  }) as [number, number];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
