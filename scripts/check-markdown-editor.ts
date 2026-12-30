/**
 * Uji mesin editor Markdown tanpa browser: bolak-balik Markdown ⇄ dokumen, pengaman isi, pemetaan `?view=`, dan menu `/`.
 * Deterministik: bun run check:markdown-editor
 */
import { BLOCK_ITEMS, filterBlocks, lineCount, lineEndingOf, nextBlockIndex, splitMarkdown, withLineEnding } from "../web/lib/markdown-blocks.ts";
import { editorViewOf } from "../web/lib/editor-view.ts";
import { isRichSafe, parseMarkdown, serializeMarkdown, withTrailingLine } from "../web/lib/markdown-doc.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}
const rewrite = (markdown: string): string => serializeMarkdown(parseMarkdown(markdown));

// 1. Bolak-balik: teks yang sudah rapi harus kembali persis sama.
const exact: Record<string, string> = {
  "judul dan paragraf": "# Judul\n\nParagraf dengan **tebal**, *miring*, `kode`, dan [tautan](https://contoh.id).\n",
  "daftar bersarang": "- satu\n- dua\n  - anak\n  - anak dua\n- tiga\n",
  "daftar bernomor": "1. pertama\n2. kedua\n",
  "daftar centang": "- [ ] belum\n- [x] sudah\n",
  "blok kode dengan baris kosong": "```ts\nconst a = 1;\n\nconsole.log(a);\n```\n",
  kutipan: "> kutipan\n> baris dua\n",
  "garis pemisah": "atas\n\n---\n\nbawah\n",
  "ganti baris dalam paragraf": "baris satu\nbaris dua\n",
  "ganti baris paksa": "baris satu  \nbaris dua\n",
  "tabel rapi": "| A   | B   |\n| --- | --- |\n| 1   | 2   |\n",
};
for (const [name, markdown] of Object.entries(exact)) expect(`bolak-balik: ${name}`, rewrite(markdown), markdown);

// 2. Teks biasa tidak boleh diberi escape. Berkas ini dibaca bot dan server sebagai teks mentah.
expect("garis bawah di nama berkas dibiarkan", rewrite("lihat nama_berkas_x.ts dan cart_total\n"), "lihat nama_berkas_x.ts dan cart_total\n");
expect("bintang dan kurung sudut biasa dibiarkan", rewrite("harga 5 * 3 = 15, lalu a < b, skor > 0\n"), "harga 5 * 3 = 15, lalu a < b, skor > 0\n");
expect(
  "baris catatan tim milik kurator tetap diawali '- ['",
  rewrite("## Catatan tim\n\n- [2026-12-29] (T-147) Validasi alamat hanya di sisi klien.\n"),
  "## Catatan tim\n\n- [2026-12-29] (T-147) Validasi alamat hanya di sisi klien.\n",
);
expect("komentar HTML dibiarkan", rewrite("<!-- penanda -->\n\nisi\n"), "<!-- penanda -->\n\nisi\n");
expect("alamat polos tidak dijadikan [teks](alamat)", rewrite("buka https://stg.contoh.id/login_page sekarang\n"), "buka https://stg.contoh.id/login_page sekarang\n");
expect("alamat email polos dibiarkan", rewrite("akun: qa_user@contoh.id / rahasia123\n"), "akun: qa_user@contoh.id / rahasia123\n");
expect("tautan berteks tetap ditulis lengkap", rewrite("[panduan](https://contoh.id/a_b)\n"), "[panduan](https://contoh.id/a_b)\n");
expect("escape yang memang perlu dipertahankan", rewrite("tulis \\*bukan miring\\* di sini\n"), "tulis \\*bukan miring\\* di sini\n");

// 3. Perapian yang boleh terjadi saat ditulis ulang.
expect("baris kosong ditambahkan setelah judul", rewrite("## Lingkungan\n- staging\n"), "## Lingkungan\n\n- staging\n");
expect("tanda butir disamakan", rewrite("* satu\n* dua\n"), "- satu\n- dua\n");
expect("kolom tabel dirapikan", rewrite("| A | B |\n| --- | --- |\n| 1 | 2 |\n"), "| A   | B   |\n| --- | --- |\n| 1   | 2   |\n");
expect("baris kosong di awal dan akhir dibuang", rewrite("\n\nisi\n\n\n"), "isi\n");
expect("dokumen kosong tetap kosong", rewrite("  \n"), "");

// 4. Pengaman isi: dokumen yang isinya akan berubah hanya dibuka di Raw.
const safe = ["", "# Judul\n\n- a\n- b\n", "## Lingkungan\n- staging\n", "* satu\n* dua\n", "ini _miring_ dan __tebal__\n", "| A | B |\n| --- | --- |\n| 1 | 2 |\n", "- satu\n    - anak\n", "baris\r\nbaris\r\n", "teks\n\n\n"];
expect("dokumen yang aman disunting di Editor", safe.filter((markdown) => !isRichSafe(markdown)), []);
const unsafe = {
  gambar: "![alt](a.png)\n",
  "entitas HTML": "a &lt; b &amp; c\n",
  "judul bergaris bawah": "Judul\n=====\n\nisi\n",
  "nomor yang tidak urut": "1. a\n1. b\n",
  "coret satu tilde": "~satu~\n",
};
expect(
  "dokumen yang hanya boleh dibuka di Raw",
  Object.entries(unsafe).filter(([, markdown]) => isRichSafe(markdown)).map(([name]) => name),
  [],
);

// 5. Dokumen hasil editor: teks yang diketik apa adanya harus terbaca kembali sebagai teks.
const typed = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const textOf = (markdown: string): unknown => parseMarkdown(markdown).content?.[0]?.content;
for (const text of ["*bukan miring*", "[bukan](tautan)", "nama_berkas dan _garis_", "`bukan kode`", "a < b > c"]) {
  expect(`ketikan "${text}" tetap teks biasa`, textOf(serializeMarkdown(typed(text))), [{ type: "text", text }]);
}

const paragraph = (text?: string) => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) });
expect(
  "paragraf kosong (Enter berkali-kali) tidak ditulis sebagai &nbsp;",
  serializeMarkdown({ type: "doc", content: [paragraph("atas"), paragraph(), paragraph(), paragraph("bawah"), paragraph()] }),
  "atas\n\nbawah\n",
);
expect(
  "paragraf kosong di dalam butir daftar juga dibuang",
  serializeMarkdown({
    type: "doc",
    content: [{ type: "bulletList", content: [{ type: "listItem", content: [paragraph("butir"), paragraph(), paragraph()] }] }],
  }),
  "- butir\n",
);
expect(
  "butir yang belum diisi tetap ada",
  serializeMarkdown({ type: "doc", content: [{ type: "bulletList", content: [{ type: "listItem", content: [paragraph("a")] }, { type: "listItem", content: [paragraph()] }] }] }).startsWith("- a\n-"),
  true,
);
expect(
  "satu baris kosong di antara blok, termasuk sebelum dan sesudah tabel",
  rewrite("atas\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nbawah\n"),
  "atas\n\n| A   | B   |\n| --- | --- |\n| 1   | 2   |\n\nbawah\n",
);
expect("baris kosong di dalam blok kode dipertahankan", rewrite("```\na\n\n\n\nb\n```\n"), "```\na\n\n\n\nb\n```\n");
expect("baris kosong berlebih di sumber tetap aman", [isRichSafe("a\n\n\n\nb\n"), isRichSafe("a\n\n\n\n\n\nb\n")], [true, true]);

// 6. Pemetaan ?view= (nilai lama tetap dikenali).
expect(
  "view dari alamat",
  [null, "editor", "raw", "write", "preview", "lain"].map((value) => editorViewOf(value)),
  ["editor", "editor", "raw", "raw", "editor", "editor"],
);

// 7. Menu "/".
expect("tanpa ketikan: semua blok, urut", filterBlocks("").map((item) => item.id), BLOCK_ITEMS.map((item) => item.id));
expect("mencari label", filterBlocks("tab").map((item) => item.id), ["table"]);
expect("mencari kata lain", filterBlocks("todo").map((item) => item.id), ["taskList"]);
expect("awalan lebih dulu daripada yang hanya memuat", filterBlocks("ju").map((item) => item.id), ["heading1", "heading2", "heading3"]);
expect("daftar: tiga jenis", filterBlocks("daftar").map((item) => item.id), ["bulletList", "orderedList", "taskList"]);
expect("huruf besar dan spasi diabaikan", filterBlocks("Blok K").map((item) => item.id), ["codeBlock"]);
expect("tidak ada yang cocok", filterBlocks("zzz"), []);
expect("id blok unik", new Set(BLOCK_ITEMS.map((item) => item.id)).size, BLOCK_ITEMS.length);
expect("panah bawah berputar", [nextBlockIndex(0, 3, "ArrowDown"), nextBlockIndex(2, 3, "ArrowDown")], [1, 0]);
expect("panah atas berputar", [nextBlockIndex(0, 3, "ArrowUp"), nextBlockIndex(1, 3, "ArrowUp")], [2, 0]);
expect("menu kosong tidak memilih apa pun", nextBlockIndex(0, 0, "ArrowDown"), 0);

// 8. Nomor baris mode Raw.
expect("jumlah baris", [lineCount(""), lineCount("a"), lineCount("a\nb"), lineCount("a\n")], [1, 1, 2, 2]);

// 9. Baris kosong di ujung dokumen editor: tempat petunjuk "/" tampil, tidak pernah ikut tertulis.
const lastType = (markdown: string) => withTrailingLine(parseMarkdown(markdown)).content?.map((node) => [node.type, node.content?.length ?? 0]);
expect("dokumen kosong mendapat satu baris", lastType(""), [["paragraph", 0]]);
expect("baris kosong ditambahkan setelah paragraf", lastType("isi\n"), [["paragraph", 1], ["paragraph", 0]]);
expect("baris kosong ditambahkan setelah daftar", lastType("- satu\n")?.at(-1), ["paragraph", 0]);
const lined = withTrailingLine(parseMarkdown("# Judul\n\nisi\n"));
expect("tidak menumpuk kalau sudah ada", withTrailingLine(lined) === lined, true);
expect("baris kosong di ujung tidak ikut tertulis", [serializeMarkdown(lined), serializeMarkdown(withTrailingLine(parseMarkdown("")))], ["# Judul\n\nisi\n", ""]);
expect("dokumen asal tidak diubah di tempat", parseMarkdown("isi\n").content?.length, 1);

// 10. Tag HTML di dalam tulisan bot tetap teks, juga di browser. TipTap hanya mengurai HTML kalau ada
// `window.DOMParser`, jadi keadaan itu ditiru di sini; tanpa ini uji di Bun lolos padahal di browser tagnya hilang.
const tagged: Record<string, string> = {
  "tag di tengah kalimat": "Teks ambigu karena heading <h1> juga memuatnya. Pakai #email.\n",
  "pasangan tag": "Tombol <b>Simpan</b> ada di kanan.\n",
  "tag di butir daftar": "- isi <input type=\"file\"> tidak terlihat\n- butir dua\n",
  "ganti baris di tabel": "| a | b |\n| --- | --- |\n| satu<br>dua | tiga |\n",
};
const host = globalThis as { window?: unknown };
const before = host.window;
host.window = { DOMParser: class { parseFromString(): never { throw new Error("HTML tidak boleh diurai"); } } };
for (const [name, markdown] of Object.entries(tagged)) {
  let kept = "";
  try { kept = rewrite(markdown).replace(/\s+/g, ""); } catch (error) { kept = (error as Error).message; }
  expect(`HTML di browser: ${name} tidak hilang`, kept.replace(/-+/g, "-"), markdown.replace(/\s+/g, "").replace(/-+/g, "-"));
  expect(`HTML di browser: ${name} bisa disunting`, isRichSafe(markdown), true);
}
// Blok HTML beberapa baris belum bisa ditulis ulang persis, jadi pengaman menahannya di Raw; isinya tidak tersentuh.
expect("HTML di browser: blok beberapa baris ditahan di Raw", isRichSafe("<details>\nisi\n</details>\n"), false);
if (before === undefined) delete host.window; else host.window = before;

// 11. Satu blok yang bermasalah tidak membuat blok lain ikut di-escape. Baris kurator harus tetap diawali "- [".
const memo =
  "## Catatan tim\n\n- [2026-12-29] (T-147) lihat nama_berkas_x.ts\n- [2026-12-30] (T-148) akun qa_user@contoh.id\n\nLihat `a_b` dan cart_total.\n";
const withPasted = (text: string) => {
  const doc = parseMarkdown(memo);
  return { ...doc, content: [...(doc.content ?? []), paragraph(text)] };
};
const pasted: Record<string, string> = {
  "> kutip dari chat": "\\> kutip dari chat",
  "* butir dari terminal": "\\* butir dari terminal",
  "***": "\\***",
  "```": "\\```",
  "[a]: /alamat": "\\[a]: /alamat",
};
for (const [text, wanted] of Object.entries(pasted)) {
  const markdown = serializeMarkdown(withPasted(text));
  expect(`"${text}" ditempel: hanya baris itu yang dijaga`, markdown, `${memo}\n${wanted}\n`);
  expect(`"${text}" ditempel: terbaca kembali sebagai teks`, parseMarkdown(markdown).content?.at(-1), paragraph(text));
}
{
  const item = (text: string) => ({ type: "listItem", content: [paragraph(text)] });
  const list = { type: "doc", content: [{ type: "bulletList", content: [item("[2026-12-29] (T-147) nama_berkas"), item("> kutip"), item("[2026-12-30] a_b")] }] };
  expect("teks di dalam satu daftar: butir lain tetap utuh", serializeMarkdown(list), "- [2026-12-29] (T-147) nama_berkas\n- \\> kutip\n- [2026-12-30] a_b\n");
}
expect("baris yang dijaga tetap bisa dibuka di Editor", isRichSafe("a_b\n\n\\> kutip\n"), true);

// 12. Indentasi di awal dokumen, akhir baris, dan susunan yang tidak dikenal editor.
expect("blok kode berindentasi di awal tidak jadi paragraf", ["    kode\n    baris2\n", "\tteks\n"].map((markdown) => [parseMarkdown(markdown).content?.[0]?.type, isRichSafe(markdown)]), [["codeBlock", false], ["codeBlock", false]]);
expect("kutipan sebagai isi pertama butir hanya di Raw", isRichSafe("- > a\n"), false);
expect("akhir baris berkas dikenali", [lineEndingOf("a\r\nb\r\n"), lineEndingOf("a\nb\n"), lineEndingOf("a"), lineEndingOf("a\nb\nc\r\n")], ["\r\n", "\n", "\n", "\n"]);
expect("akhir baris dikembalikan tanpa digandakan", [withLineEnding("a\nb\n", "\r\n"), withLineEnding("a\r\nb\n", "\r\n"), withLineEnding("a\r\nb\r\n", "\n")], ["a\r\nb\r\n", "a\r\nb\r\n", "a\nb\n"]);

// 13. Dokumen besar diurai per potong: hasilnya harus sama dengan diurai utuh, dan tidak melambat kuadratik.
const mixed =
  "## Bagian\n\nParagraf nama_berkas_x.ts dan **tebal**.\n\n- [2026-12-29] satu\n\n  lanjutan butir\n- dua\n\n  ```ts\n  const a = 1;\n\nX\n  ```\n\n1. a\n\n2. b\n\n```\nkode\n\nBukan judul\n```\n\n> kutip\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nakhir\n\n    kode indentasi\n\nlagi\n";
const closed = mixed.replace("\n\nX\n  ```", "\n\n  X\n  ```");
expect("potongan digabung kembali persis", [mixed, closed].map((text) => splitMarkdown(text.repeat(20), 100).join("\n") === text.repeat(20)), [true, true]);
expect("dokumen dengan blok kode yang tidak jelas ujungnya tidak dipotong", splitMarkdown(mixed.repeat(20), 100).length, 1);
expect("dokumen dengan definisi tautan tidak dipotong", splitMarkdown(`${closed.repeat(5)}\n[a]: https://contoh.id\n`, 100).length, 1);
expect("dokumen biasa dipotong", splitMarkdown(closed.repeat(5), 100).length > 5, true);
{
  const parsed = (parts: string[]) => parts.flatMap((part) => parseMarkdown(part).content ?? []);
  expect("diurai per potong sama dengan diurai utuh", JSON.stringify(parsed(splitMarkdown(closed.repeat(4), 100))) === JSON.stringify(parsed([closed.repeat(4)])), true);
}
{
  const big = closed.repeat(Math.ceil(200_000 / closed.length));
  const started = performance.now();
  const doc = parseMarkdown(big);
  serializeMarkdown(doc);
  const opened = performance.now() - started;
  const edited = { ...doc, content: [...(doc.content ?? []), paragraph("ketikan baru")] };
  const again = performance.now();
  serializeMarkdown(edited);
  const typedIn = performance.now() - again;
  console.log(`     dokumen 200 KB: buka ${Math.round(opened)} ms, satu ketikan ${Math.round(typedIn)} ms`);
  expect("dokumen 200 KB: satu ketikan jauh lebih murah daripada membuka", typedIn < 150, true);
}

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian editor Markdown lulus.");
