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
