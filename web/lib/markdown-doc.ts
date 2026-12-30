/**
 * Markdown ⇄ dokumen editor (`web/components/markdown/RichEditor.tsx`), tanpa DOM supaya bisa diuji langsung.
 *
 * Berkas yang disunting di sini (memori, konteks project, catatan, aturan bot) dibaca bot sebagai teks mentah dan sebagian
 * ditulis server (`server/memory.ts` mencari baris yang diawali `- [`). Karena itu ada dua pengaman:
 *
 * 1. `serializeMarkdown` hanya menambah `\` atau entitas HTML kalau teksnya memang akan terbaca lain tanpa itu.
 *    Penulis bawaan TipTap meng-escape semua `_ * [ ]`, jadi `nama_berkas` menjadi `nama\_berkas`.
 * 2. `isRichSafe` menolak dokumen yang isinya akan berubah kalau ditulis ulang (HTML, gambar, entitas, dan sejenisnya).
 *    Dokumen seperti itu hanya dibuka di mode Raw.
 *
 * Kerja per blok: dokumen besar diurai per potong dan ditulis per blok teratas dengan cache, jadi satu ketikan hanya
 * menghitung ulang blok yang berubah, dan satu blok yang bermasalah tidak membuat blok lain ikut di-escape.
 */
import { getSchema, type AnyExtension, type JSONContent } from "@tiptap/core";
import { Link } from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { splitMarkdown } from "./markdown-blocks.ts";

/**
 * Mode tulis. Hemat (`true`): teks dan tautan polos ditulis apa adanya. Penuh (`false`): perilaku bawaan TipTap, yang
 * dipakai sebagai pembanding di `serializeMarkdown`.
 */
let lean = true;

/**
 * Jaga awal baris. Hanya menyala untuk blok yang tulisan hematnya terbaca lain, mis. paragraf yang teksnya diawali `> `.
 * Yang ditambah hanya satu `\` di depan tandanya, dan hanya di paragraf itu.
 */
let guarding = false;

/** Awal baris yang akan terbaca sebagai blok: kutipan, butir, garis pemisah, blok kode, atau definisi tautan. */
const BLOCK_START = /^( {0,3})(?=>|\*(?:\s|$)|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$|~~~|```|\[[^\]]+\]:)/gm;

/** Tautan yang teksnya sama dengan alamatnya, mis. `https://contoh.id/a_b` atau `nama@contoh.id`. */
function isBareLink(text: string | undefined, attrs: Record<string, unknown> | undefined): boolean {
  const href = String(attrs?.href ?? "");
  return Boolean(text) && !attrs?.title && (text === href || `mailto:${text}` === href);
}

/**
 * Tautan polos ditulis sebagai alamatnya saja, persis seperti yang biasa diketik di berkas memori, bukan
 * `[alamat](alamat)`.
 */
const PlainLink = Link.extend({
  renderMarkdown(node, helpers, context) {
    const marked = (context.meta as { markText?: string } | undefined)?.markText;
    if (lean && isBareLink(marked, node.attrs)) return helpers.renderChildren(node);
    return this.parent?.(node, helpers, context) ?? "";
  },
});

/** Ekstensi isi dokumen. Dipakai editor dan pengurai Markdown, jadi keduanya selalu mengenal blok yang sama. */
export function documentExtensions(): AnyExtension[] {
  return [
    // Garis bawah tidak punya padanan Markdown; tautan diganti `PlainLink` di bawah.
    StarterKit.configure({ underline: false, link: false }),
    PlainLink.configure({ openOnClick: false, autolink: true }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
  ];
}

type TextEncoder = (text: string, node: JSONContent, parent?: JSONContent) => string;
type NodesRenderer = (nodes: JSONContent[], parent?: JSONContent, separator?: string, level?: number) => string;
type HtmlLiteral = (html: string, isBlock: boolean) => JSONContent | JSONContent[] | null;
type HtmlTokenParser = (token: { text?: string; raw?: string; block?: boolean }) => ReturnType<HtmlLiteral>;

/** `MarkdownManager` yang membiarkan teks apa adanya selama teks itu terbaca sama tanpa escape. */
class LeanMarkdownManager extends MarkdownManager {
  private readonly plain = new Map<string, boolean>();

  constructor(extensions: AnyExtension[]) {
    super({ extensions, indentation: { style: "space", size: 2 } });
    // `encodeTextForMarkdown` privat di tipe TipTap tetapi metode biasa saat jalan. `check:markdown-editor` menjaga
    // supaya kenaikan versi yang mengganti namanya langsung ketahuan.
    const self = this as unknown as { encodeTextForMarkdown: TextEncoder; renderNodesWithMarkBoundaries: NodesRenderer; parseHTMLToken: HtmlTokenParser; htmlAsLiteralText: HtmlLiteral };
    // Bot sering menulis tag sebagai teks biasa ("heading <h1> juga memuatnya"). Bawaan TipTap mengurainya jadi elemen,
    // tetapi hanya kalau ada `window.DOMParser`: di browser tag itu hilang, di Bun tidak. Di sini tag selalu jadi teks.
    self.parseHTMLToken = (token) => self.htmlAsLiteralText(token.text || token.raw || "", Boolean(token.block));
    const escaped = self.encodeTextForMarkdown.bind(this);
    self.encodeTextForMarkdown = (text, node, parent) => {
      const full = escaped(text, node, parent);
      if (!lean || full === text) return full;
      const link = node.marks?.find((mark) => mark.type === "link");
      return isBareLink(text, link?.attrs) || this.readsAsPlainText(text) ? text : full;
    };
    const render = self.renderNodesWithMarkBoundaries.bind(this);
    self.renderNodesWithMarkBoundaries = (nodes, parent, separator, level) => {
      const text = render(nodes, parent, separator, level);
      const leaf = parent?.type === "paragraph" || parent?.type === "heading";
      if (!guarding || !lean || !leaf) return text;
      const guarded = parent.type === "paragraph" ? text.replace(BLOCK_START, "$1\\") : text;
      const full = inMode({ lean: false }, () => render(nodes, parent, separator, level));
      const lead = parent.type === "heading" ? "x " : "";
      return guarded === full || this.readsSame(lead + guarded, lead + full) ? guarded : full;
    };
  }

  /** Kedua tulisan terbaca sebagai dokumen yang sama. */
  readsSame(a: string, b: string): boolean {
    try {
      return same(this.parse(a), this.parse(b));
    } catch {
      return false;
    }
  }

  /** Teks ini, kalau ditulis tanpa escape, terbaca kembali sebagai teks yang sama persis. */
  private readsAsPlainText(text: string): boolean {
    const core = text.trim();
    if (!core) return true;
    const known = this.plain.get(core);
    if (known !== undefined) return known;
    let plain = false;
    try {
      // Kata di depan mencegah awal teks terbaca sebagai awal blok (`>`, `#`, `-`); teks ini ada di tengah baris.
      const probe = `x ${core}`;
      const blocks = this.parse(probe).content ?? [];
      const inline = blocks.length === 1 && blocks[0]?.type === "paragraph" ? (blocks[0].content ?? []) : [];
      const only = inline.length === 1 ? inline[0] : undefined;
      plain = only?.type === "text" && !only.marks?.length && only.text === probe;
    } catch {
      plain = false;
    }
    if (this.plain.size > 5_000) this.plain.clear();
    this.plain.set(core, plain);
    return plain;
  }
}

/** Jalankan dengan mode tulis tertentu, lalu kembalikan mode semula walau gagal. */
function inMode<T>(mode: { lean?: boolean; guarding?: boolean }, run: () => T): T {
  const before = { lean, guarding };
  lean = mode.lean ?? lean;
  guarding = mode.guarding ?? guarding;
  try {
    return run();
  } finally {
    ({ lean, guarding } = before);
  }
}

let shared: LeanMarkdownManager | undefined;
function manager(): LeanMarkdownManager {
  shared ??= new LeanMarkdownManager(documentExtensions());
  return shared;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const isEmptyParagraph = (node: JSONContent): boolean => node.type === "paragraph" && !node.content?.length;

/**
 * Dokumen untuk editor: selalu diakhiri satu paragraf kosong, tempat petunjuk "Ketik / untuk menyisipkan blok" tampil
 * dan tempat mengetik tanpa harus menekan Enter dulu. Dokumen kosong pun jadi punya satu baris. Baris ini tidak pernah
 * ikut tertulis, karena `serializeMarkdown` membuang paragraf kosong.
 */
export function withTrailingLine(doc: JSONContent): JSONContent {
  const content = doc.content ?? [];
  const last = content.at(-1);
  if (last && isEmptyParagraph(last)) return doc;
  return { ...doc, content: [...content, { type: "paragraph" }] };
}

/**
 * Buang paragraf kosong di semua tingkat. Markdown tidak bisa menyimpan baris kosong tambahan; TipTap menulisnya
 * sebagai `&nbsp;`, yang lalu ikut terbaca bot. Induk yang isinya hanya paragraf kosong (butir daftar atau sel tabel
 * yang belum diisi) tetap menyimpan satu.
 */
function withoutEmptyParagraphs(node: JSONContent, top = true): JSONContent {
  if (!node.content?.length) return node;
  const children = node.content.map((child) => withoutEmptyParagraphs(child, false));
  const filled = children.filter((child) => !isEmptyParagraph(child));
  const content = filled.length > 0 || top ? filled : children.slice(0, 1);
  const unchanged = content.length === node.content.length && content.every((child, index) => child === node.content![index]);
  return unchanged ? node : { ...node, content };
}

/** Paling banyak satu baris kosong di antara blok; isi blok kode tidak disentuh. */
function collapseBlankLines(markdown: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  let blank = false;
  for (const line of markdown.split("\n")) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      out.push(line);
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = undefined;
      continue;
    }
    if (mark) fence = mark;
    if (!line.trim()) {
      if (!blank) out.push("");
      blank = true;
      continue;
    }
    blank = false;
    out.push(line);
  }
  return out.join("\n");
}

/**
 * Markdown → dokumen editor. Baris kosong di awal dibuang, tetapi indentasi baris pertama tidak: `    kode` di awal
 * dokumen adalah blok kode.
 */
export function parseMarkdown(markdown: string): JSONContent {
  const text = markdown.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  const content = splitMarkdown(text).flatMap((part) => manager().parse(part).content ?? []);
  return withoutEmptyParagraphs({ type: "doc", content });
}

/**
 * Satu blok teratas → Markdown. Tulisan tanpa escape dipakai kalau terbaca sama dengan tulisan ber-escape penuh. Kalau
 * tidak, blok ini ditulis dengan awal baris dijaga; escape penuh adalah jalan terakhir, dan hanya untuk blok ini.
 */
function writeBlock(block: JSONContent): string {
  const md = manager();
  const doc: JSONContent = { type: "doc", content: [block] };
  const full = inMode({ lean: false }, () => md.serialize(doc));
  try {
    const plain = md.serialize(doc);
    if (plain === full || md.readsSame(plain, full)) return plain;
    const guarded = inMode({ guarding: true }, () => md.serialize(doc));
    return md.readsSame(guarded, full) ? guarded : full;
  } catch {
    return full;
  }
}

/** Tulisan blok yang sudah pernah dihitung. Dibuang yang paling lama tidak dipakai. */
const written = new Map<string, string>();
const WRITTEN_LIMIT = 5_000;

function writeCached(block: JSONContent): string {
  const key = JSON.stringify(block);
  const text = written.get(key) ?? writeBlock(block);
  written.delete(key);
  written.set(key, text);
  if (written.size > WRITTEN_LIMIT) written.delete(written.keys().next().value!);
  return text;
}

/** Dokumen editor → Markdown, diakhiri satu baris baru. */
export function serializeMarkdown(input: JSONContent): string {
  const blocks = withoutEmptyParagraphs(input).content ?? [];
  const text = collapseBlankLines(blocks.map(writeCached).join("\n\n")).replace(/^\n+/, "").replace(/\s+$/, "");
  return text ? `${text}\n` : "";
}

let schema: ReturnType<typeof getSchema> | undefined;

/** Susunan blok ini bisa dimuat editor. Mis. kutipan sebagai isi pertama butir daftar (`- > a`) tidak bisa. */
function fitsSchema(doc: JSONContent): boolean {
  schema ??= getSchema(documentExtensions());
  try {
    schema.nodeFromJSON(doc).check();
    return true;
  } catch {
    return false;
  }
}

/** Perbedaan yang tidak mengubah isi: spasi, baris kosong, tanda butir, garis tabel, dan tanda miring/tebal. */
const squeeze = (markdown: string): string => markdown.replace(/[\s\-*+_|:]/g, "");

/**
 * `true` kalau dokumen boleh disunting di mode Editor: ditulis ulang, isinya tetap sama (yang boleh berubah hanya
 * spasi, baris kosong, dan tanda butir). Dokumen kosong selalu aman.
 */
export function isRichSafe(markdown: string): boolean {
  if (!markdown.trim()) return true;
  try {
    const doc = parseMarkdown(markdown);
    if (!fitsSchema(doc)) return false;
    const rewritten = serializeMarkdown(doc);
    return squeeze(rewritten) === squeeze(markdown) && same(parseMarkdown(rewritten), doc);
  } catch {
    return false;
  }
}
