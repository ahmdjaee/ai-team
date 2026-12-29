/** Isi menu `/` di editor Markdown (`web/components/markdown/SlashMenu.tsx`), tanpa DOM supaya bisa diuji. */

export type BlockId =
  | "paragraph"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "blockquote"
  | "heading1"
  | "heading2"
  | "heading3"
  | "codeBlock"
  | "table"
  | "divider";

export type BlockItem = {
  id: BlockId;
  label: string;
  group: "Blok dasar" | "Judul" | "Lanjutan";
  /** Penulisan Markdown-nya, tampil redup di kanan sebagai pengingat. */
  hint: string;
  /** Kata lain yang ikut dicari, huruf kecil. */
  keywords: string[];
};

export const BLOCK_ITEMS: readonly BlockItem[] = [
  { id: "paragraph", label: "Paragraf", group: "Blok dasar", hint: "teks", keywords: ["teks", "text", "paragraph"] },
  { id: "bulletList", label: "Daftar butir", group: "Blok dasar", hint: "-", keywords: ["bullet", "list", "ul"] },
  { id: "orderedList", label: "Daftar bernomor", group: "Blok dasar", hint: "1.", keywords: ["nomor", "numbered", "list", "ol"] },
  { id: "taskList", label: "Daftar centang", group: "Blok dasar", hint: "- [ ]", keywords: ["todo", "task", "checkbox", "checklist"] },
  { id: "blockquote", label: "Kutipan", group: "Blok dasar", hint: ">", keywords: ["quote", "kutip"] },
  { id: "heading1", label: "Judul 1", group: "Judul", hint: "#", keywords: ["h1", "heading"] },
  { id: "heading2", label: "Judul 2", group: "Judul", hint: "##", keywords: ["h2", "heading"] },
  { id: "heading3", label: "Judul 3", group: "Judul", hint: "###", keywords: ["h3", "heading"] },
  { id: "codeBlock", label: "Blok kode", group: "Lanjutan", hint: "```", keywords: ["code", "kode"] },
  { id: "table", label: "Tabel", group: "Lanjutan", hint: "3 × 3", keywords: ["table", "tabel"] },
  { id: "divider", label: "Garis pemisah", group: "Lanjutan", hint: "---", keywords: ["divider", "garis", "hr"] },
];

const fold = (text: string): string => text.toLowerCase().replace(/\s+/g, "");

/**
 * Blok yang cocok dengan ketikan setelah `/`. Kosong berarti semua. Yang labelnya diawali ketikan itu tampil lebih
 * dulu, lalu yang hanya memuatnya; urutan dalam tiap kelompok mengikuti `BLOCK_ITEMS`.
 */
export function filterBlocks(query: string): BlockItem[] {
  const needle = fold(query);
  if (!needle) return [...BLOCK_ITEMS];
  const starts: BlockItem[] = [];
  const contains: BlockItem[] = [];
  for (const item of BLOCK_ITEMS) {
    const words = [fold(item.label), ...item.keywords];
    if (words.some((word) => word.startsWith(needle))) starts.push(item);
    else if (words.some((word) => word.includes(needle))) contains.push(item);
  }
  return [...starts, ...contains];
}

/** Indeks pilihan berikutnya di menu; berputar di kedua ujung. */
export function nextBlockIndex(current: number, count: number, key: "ArrowDown" | "ArrowUp"): number {
  if (count <= 0) return 0;
  return key === "ArrowDown" ? (current + 1) % count : (current - 1 + count) % count;
}

/** Jumlah baris sumber Markdown, untuk nomor baris di mode Raw. Teks kosong tetap satu baris. */
export function lineCount(text: string): number {
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lines += 1;
  return lines;
}
