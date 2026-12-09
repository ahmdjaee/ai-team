import MarkdownIt from "markdown-it";

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

/**
 * Kode yang seluruh isinya path bukti: `./assets/x.png`, `assets/x.png`, atau `![](./assets/x.png)`.
 * Yang terakhir sudah lewat penggantian `](` di `renderMarkdown`, jadi bentuk `/api/tasks/<id>/assets/` juga diterima.
 */
const ASSET_CODE_RE = /^(?:!\[[^\]]*\]\()?(?:(?:\.{1,2}\/)*|\/api\/tasks\/[^/\s]+\/)assets\/([^\s/)]+\.(?:png|jpe?g|webp|gif))\)?$/i;

const defaultCodeInline = md.renderer.rules.code_inline!;

/** Laporan menulis bukti sebagai kode, bukan gambar; dengan `taskId` kode itu jadi tautan ke gambarnya. */
md.renderer.rules.code_inline = (tokens, index, options, env, self) => {
  const taskId = (env as { taskId?: string } | undefined)?.taskId;
  const content = tokens[index]?.content ?? "";
  const match = taskId ? ASSET_CODE_RE.exec(content.trim()) : null;
  if (!taskId || !match?.[1]) return defaultCodeInline(tokens, index, options, env, self);
  const base = `/api/tasks/${encodeURIComponent(taskId)}/assets/`;
  const href = base + encodeURIComponent(match[1]);
  const shown = content.replace(base, "./assets/");
  return `<a href="${md.utils.escapeHtml(href)}" target="_blank" rel="noreferrer" data-asset-ref="${md.utils.escapeHtml(match[1])}"><code>${md.utils.escapeHtml(shown)}</code></a>`;
};

/** Render markdown; path `./assets/x.png` (juga `../assets/` dari lampiran di subfolder) diarahkan ke endpoint bukti tugas. */
export function renderMarkdown(text: string, taskId?: string): string {
  const source = taskId
    ? text.replace(/\]\((?:\.{1,2}\/)*assets\//g, `](/api/tasks/${encodeURIComponent(taskId)}/assets/`)
    : text;
  return md.render(source, { taskId });
}

/** Definisi tautan rujukan (`[x]: url`) berlaku untuk seluruh dokumen; teks seperti ini tidak dipotong. */
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]\n]+\]:\s/m;

/**
 * Potong markdown menjadi blok tingkat atas (paragraf, list utuh, fence, tabel, …) menurut peta baris parser
 * markdown-it. Chat merender tiap blok terpisah dan di-memo, jadi saat jawaban mengalir hanya blok terakhir
 * yang berubah — blok di atasnya tidak dirender ulang dan seleksi teks di sana tidak hilang.
 */
export function splitMarkdownBlocks(text: string): string[] {
  if (!text.trim()) return [];
  if (REFERENCE_DEFINITION.test(text)) return [text];
  const lines = text.split("\n");
  const blocks: string[] = [];
  let end = 0;
  for (const token of md.parse(text, {})) {
    if (token.level !== 0 || !token.map || token.nesting === -1) continue;
    const [from, to] = token.map;
    if (from < end) continue;
    blocks.push(lines.slice(from, to).join("\n").replace(/\n+$/, ""));
    end = to;
  }
  return blocks.length > 0 ? blocks : [text];
}

/** Jumlah kemunculan `marker` (mis. `**`) di luar kode inline. */
function countOutsideCode(line: string, marker: string): number {
  const bare = line.replace(/`[^`]*`/g, "");
  let count = 0;
  for (let index = bare.indexOf(marker); index !== -1; index = bare.indexOf(marker, index + marker.length)) count += 1;
  return count;
}

/**
 * Rapikan ekor jawaban yang masih mengalir: penanda inline yang belum ditutup (`` ` ``, `**`, `~~`) ditutup
 * sementara, supaya bintang atau backtick mentah tidak berkedip sebelum pasangannya datang. Fence yang belum
 * ditutup sudah dirender markdown-it sebagai kode sampai akhir, jadi dibiarkan.
 */
export function healMarkdownTail(block: string): string {
  if (/^ {0,3}(```|~~~)/.test(block)) return block;
  const lines = block.split("\n");
  const last = lines[lines.length - 1] ?? "";
  let tail = "";
  const ticks = (last.replace(/```/g, "").match(/`/g) ?? []).length;
  if (ticks % 2 === 1) tail += "`";
  const closed = last + tail;
  for (const marker of ["**", "~~"]) {
    if (countOutsideCode(closed, marker) % 2 === 1) tail += marker;
  }
  return tail ? block + tail : block;
}
