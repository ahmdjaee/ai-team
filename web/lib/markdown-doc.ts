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
 */
import type { AnyExtension, JSONContent } from "@tiptap/core";
import { Link } from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";

/**
 * Mode tulis. Hemat (`true`): teks dan tautan polos ditulis apa adanya. Penuh (`false`): perilaku bawaan TipTap, yang
 * dipakai sebagai pembanding di `serializeMarkdown`.
 */
let lean = true;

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
type HtmlLiteral = (html: string, isBlock: boolean) => JSONContent | JSONContent[] | null;
type HtmlTokenParser = (token: { text?: string; raw?: string; block?: boolean }) => ReturnType<HtmlLiteral>;

/** `MarkdownManager` yang membiarkan teks apa adanya selama teks itu terbaca sama tanpa escape. */
class LeanMarkdownManager extends MarkdownManager {
  private readonly plain = new Map<string, boolean>();

  constructor(extensions: AnyExtension[]) {
    super({ extensions, indentation: { style: "space", size: 2 } });
    // `encodeTextForMarkdown` privat di tipe TipTap tetapi metode biasa saat jalan. `check:markdown-editor` menjaga
    // supaya kenaikan versi yang mengganti namanya langsung ketahuan.
    const self = this as unknown as { encodeTextForMarkdown: TextEncoder; parseHTMLToken: HtmlTokenParser; htmlAsLiteralText: HtmlLiteral };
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

/** Markdown → dokumen editor. */
export function parseMarkdown(markdown: string): JSONContent {
  return withoutEmptyParagraphs(manager().parse(markdown.replace(/\r\n?/g, "\n").trim()));
}

/**
 * Dokumen editor → Markdown, diakhiri satu baris baru. Hasil tanpa escape dipakai hanya kalau terbaca kembali sebagai
 * dokumen yang sama dengan hasil ber-escape penuh; kalau tidak, hasil ber-escape penuh yang dipakai.
 */
export function serializeMarkdown(input: JSONContent): string {
  const md = manager();
  const doc = withoutEmptyParagraphs(input);
  lean = false;
  let full: string;
  try {
    full = md.serialize(doc);
  } finally {
    lean = true;
  }
  let written = full;
  try {
    written = md.serialize(doc);
    if (written !== full && !same(md.parse(written), md.parse(full))) written = full;
  } catch {
    written = full;
  }
  const text = collapseBlankLines(written).replace(/^\n+/, "").replace(/\s+$/, "");
  return text ? `${text}\n` : "";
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
    const rewritten = serializeMarkdown(doc);
    return squeeze(rewritten) === squeeze(markdown) && same(parseMarkdown(rewritten), doc);
  } catch {
    return false;
  }
}
