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

/** Akhir baris yang paling banyak dipakai teks ini, supaya berkas CRLF tetap CRLF setelah disunting. */
export function lineEndingOf(text: string): "\n" | "\r\n" {
  const crlf = text.split("\r\n").length - 1;
  const all = text.split("\n").length - 1;
  return crlf * 2 > all ? "\r\n" : "\n";
}

/** Tulis semua akhir baris dengan `ending`. */
export function withLineEnding(text: string, ending: "\n" | "\r\n"): string {
  const lf = text.replace(/\r\n?/g, "\n");
  return ending === "\n" ? lf : lf.replace(/\n/g, "\r\n");
}

/** Di atas ukuran ini dokumen diurai per potong; pengurai TipTap membaca ulang sisa dokumen di setiap blok. */
const PART_CHARS = 4_000;

/**
 * Potong Markdown (akhir baris LF) menjadi bagian yang boleh diurai terpisah tanpa mengubah hasilnya. Batasnya hanya
 * baris kosong di luar blok kode yang diikuti awal baris tanpa indentasi dan bukan butir daftar, karena baris seperti
 * itu selalu memulai blok teratas baru. Dokumen dengan definisi tautan atau HTML yang bisa melewati baris kosong tidak
 * dipotong.
 */
export function splitMarkdown(text: string, partChars = PART_CHARS): string[] {
  if (text.length <= partChars) return [text];
  if (/^ {0,3}(?:\[[^\]\n]+\]:|<(?:!|\?|pre\b|script\b|style\b|textarea\b))/im.test(text)) return [text];
  const parts: string[] = [];
  let part: string[] = [];
  let size = 0;
  let fence: string | undefined;
  /** Blok kode di dalam butir atau kutipan: ikut berakhir kalau induknya berakhir, walau penutupnya tidak ada. */
  let nested = false;
  let blank = false;
  for (const line of text.split("\n")) {
    if (!fence && blank && size >= partChars && /^[^\s\-*+\d]/.test(line)) {
      parts.push(part.join("\n"));
      part = [];
      size = 0;
    }
    const open = /^(\s*(?:(?:[-*+>]|\d+[.)])\s*)*)(`{3,}(?!.*`)|~{3,})/.exec(line);
    const mark = open?.[2];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim().replace(/^>\s*/, "") === mark) fence = undefined;
      // Akhir blok kode ini tidak pasti, jadi dokumennya diurai utuh.
      else if (nested && /^\S/.test(line) && !line.startsWith(">")) return [text];
    } else if (mark) {
      fence = mark;
      nested = Boolean(open?.[1]);
    }
    blank = !line.trim();
    part.push(line);
    size += line.length + 1;
  }
  parts.push(part.join("\n"));
  return parts;
}
