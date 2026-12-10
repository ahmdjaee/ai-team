/** Panjang maksimum kutipan otomatis agar blok tidak sengaja sepanjang halaman tidak memenuhi kotak chat. */
export const MAX_QUOTE_CHARS = 4_000;

export type SelectionBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

export type PopoverCoords = {
  left: number;
  top: number;
  placement: "above" | "below";
};

/**
 * Membersihkan teks yang diblok pengguna lalu memformatnya sebagai kutipan Markdown (`> ...`).
 * Mengembalikan string kosong jika teks hanya spasi/baris kosong.
 */
export function formatSelectionQuote(selected: string): string {
  const normalized = selected.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";
  const clipped =
    normalized.length > MAX_QUOTE_CHARS
      ? `${normalized.slice(0, MAX_QUOTE_CHARS).trimEnd()}…`
      : normalized;
  const lines = clipped.split("\n");
  return lines.map((line) => (line.trim() ? `> ${line}` : ">")).join("\n");
}

/**
 * Menempelkan kutipan teks ke draf kotak chat tanpa menghapus teks yang sudah diketik.
 */
export function appendQuoteToDraft(draft: string, selected: string): string {
  const quote = formatSelectionQuote(selected);
  if (!quote) return draft;
  const head = draft.trimEnd();
  return head ? `${head}\n\n${quote}\n\n` : `${quote}\n\n`;
}

/**
 * Menghitung posisi popover melayang tepat di atas (atau di bawah bila terlalu dekat tepi atas)
 * kotak seleksi, tetap dijepit di dalam batas layar.
 */
export function computeSelectionPopover(
  box: SelectionBox,
  viewport: { width: number; height: number },
  popover: { width: number; height: number } = { width: 168, height: 32 },
  gap = 8,
  edge = 12,
): PopoverCoords {
  const centerX = (box.left + box.right) / 2;
  const halfW = popover.width / 2;
  const left = Math.max(edge, Math.min(centerX - halfW, viewport.width - popover.width - edge));
  const fitsAbove = box.top - popover.height - gap >= edge;
  const placement = fitsAbove ? "above" : "below";
  const rawTop = fitsAbove ? box.top - popover.height - gap : box.bottom + gap;
  const top = Math.max(edge, Math.min(rawTop, viewport.height - popover.height - edge));
  return { left: Math.round(left), top: Math.round(top), placement };
}
