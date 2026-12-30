/**
 * Ekspor laporan mandiri (HTML single-file) dengan screenshot tertanam sebagai data URI base64.
 * Siap dibuka offline di browser mana pun maupun dicetak langsung ke PDF (`window.print()`).
 *
 * Fungsi murni: pembacaan berkas gambar disuntikkan lewat `readAsset`, sehingga mudah diuji tanpa disk.
 */
import { createHash } from "node:crypto";
import MarkdownIt from "markdown-it";
import type { DeletedRef } from "./deleted-tasks.ts";
import type { EvidenceItem } from "./evidence.ts";
import type { CoverageCell, CoverageState, Finding, FindingSeverity, FindingStatus } from "./findings.ts";
import { OPEN_STATUSES } from "./findings.ts";
import type { DeletedRecapEntry, ProjectRecap, RecapEntry, RecapTone, RecapVerdict, ReportRound } from "./recap.ts";
import type { TaskFinding, TaskUnlinkedFinding } from "./task-report.ts";

const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

const STATUS_LABEL: Record<FindingStatus, string> = {
  open: "Terbuka",
  needs_retest: "Perlu uji ulang",
  fixed: "Diperbaiki",
  wontfix: "Tidak diperbaiki",
  invalid: "Bukan masalah",
};

const COVERAGE_LABEL: Record<CoverageState, string> = {
  tested: "Teruji",
  partial: "Sebagian",
  blocked: "Terblokir",
  untested: "Belum",
};

const SEVERITY_RANK: FindingSeverity[] = ["blocker", "major", "minor"];

/** Batas ukuran per gambar dan total gambar base64 agar berkas HTML tetap cepat dibuka di browser. */
const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_IMAGE_BYTES = 30 * 1024 * 1024;

export type AssetData = { mime: string; buffer: Buffer };
export type ReadTaskAsset = (fileName: string) => AssetData | undefined;
export type ReadProjectAsset = (taskId: string, fileName: string) => AssetData | undefined;

export function mimeForImage(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/png";
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  } catch {
    return iso;
  }
}

function slugAnchor(text: string): string {
  return text.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export class ImageEmbedder {
  private totalBytes = 0;
  private skipped = 0;
  private readonly cache = new Map<string, string | null>();

  constructor(
    private readonly maxSingleBytes = DEFAULT_MAX_IMAGE_BYTES,
    private readonly maxTotalBytes = DEFAULT_MAX_TOTAL_IMAGE_BYTES,
  ) {}

  get skippedCount(): number {
    return this.skipped;
  }

  embed(key: string, load: () => AssetData | undefined): string | undefined {
    if (this.cache.has(key)) return this.cache.get(key) ?? undefined;
    const data = load();
    if (!data || data.buffer.byteLength === 0) {
      this.cache.set(key, null);
      return undefined;
    }
    if (data.buffer.byteLength > this.maxSingleBytes || this.totalBytes + data.buffer.byteLength > this.maxTotalBytes) {
      this.skipped += 1;
      this.cache.set(key, null);
      return undefined;
    }
    this.totalBytes += data.buffer.byteLength;
    const uri = `data:${data.mime};base64,${data.buffer.toString("base64")}`;
    this.cache.set(key, uri);
    return uri;
  }
}

const MD_ASSET_IMG_RE = /!\[([^\]]*)\]\((?:(?:\.{1,2}\/)*|\/api\/tasks\/[^/\s)]+\/)assets\/([^/\s)]+\.(?:png|jpe?g|webp|gif))\)/gi;

/** `%20` jadi spasi; nama yang memuat `%` biasa (mis. `diskon%.png`) dipakai apa adanya. */
function decodeName(file: string): string {
  try {
    return decodeURIComponent(file);
  } catch {
    return file;
  }
}

/** Render Markdown ke HTML aman (`html: false`) sekaligus menyematkan gambar bukti lokal sebagai data URI. */
export function renderMarkdownEmbedded(text: string, embedder: ImageEmbedder, readAsset?: ReadTaskAsset, keyPrefix = ""): string {
  if (!text.trim()) return "";
  const placeholders = new Map<string, { alt: string; file: string; uri?: string }>();
  let idx = 0;
  const prepared = readAsset
    ? text.replace(MD_ASSET_IMG_RE, (_full, alt: string, file: string) => {
        const cleanFile = decodeName(file);
        const token = `AITEAMIMGTOKEN${idx++}END`;
        const uri = embedder.embed(`${keyPrefix}${cleanFile}`, () => readAsset(cleanFile));
        placeholders.set(token, { alt: alt || cleanFile, file: cleanFile, uri });
        return token;
      })
    : text;

  let html = md.render(prepared);
  for (const [token, info] of placeholders) {
    const figure = info.uri
      ? `<figure class="ev-inline"><img src="${info.uri}" alt="${esc(info.alt)}" loading="lazy" /><figcaption>${esc(info.alt)}</figcaption></figure>`
      : `<span class="muted">(bukti: ${esc(info.file)})</span>`;
    // Fungsi, bukan string: `$&` dan sejenisnya di teks alt tidak boleh ditafsirkan sebagai pola pengganti.
    html = html.replace(token, () => figure);
  }
  return html;
}

function severityPill(severity: string): string {
  const cls = severity === "blocker" ? "pill-red" : severity === "major" ? "pill-orange" : "pill-gray";
  return `<span class="pill ${cls}">${esc(severity)}</span>`;
}

function statusPill(status: FindingStatus): string {
  const cls =
    status === "open"
      ? "pill-red"
      : status === "needs_retest"
        ? "pill-yellow"
        : status === "fixed"
          ? "pill-green"
          : "pill-gray";
  return `<span class="pill ${cls}">${esc(STATUS_LABEL[status])}</span>`;
}

function toneClass(tone: RecapTone): string {
  return tone === "good" ? "pill-green" : tone === "warn" ? "pill-yellow" : "pill-red";
}

function verdictClass(verdict: string): string {
  const upper = verdict.toUpperCase();
  if (upper === "SIAP") return "pill-green";
  if (upper === "SIAP DENGAN CATATAN") return "pill-yellow";
  return "pill-red";
}

function verdictOfState(state: string): string | undefined {
  const match = /\*\*Kesimpulan:?\*\*:?\s*(SIAP DENGAN CATATAN|BELUM SIAP|SIAP)/i.exec(state);
  return match?.[1]?.toUpperCase();
}

const BASE_CSS = `
:root {
  color-scheme: light;
  --bg: #ffffff;
  --panel: #f7f7f5;
  --ink: #37352f;
  --muted: #6b6860;
  --faint: #9b988e;
  --line: #e6e5e0;
  --accent: #2383e2;
  --green-bg: #edf7ed; --green-ink: #1e6b36;
  --yellow-bg: #fdf5dc; --yellow-ink: #8a5b00;
  --orange-bg: #feefe2; --orange-ink: #a64908;
  --red-bg: #fdecec; --red-ink: #b42318;
  --gray-bg: #f1f0ec; --gray-ink: #5f5c54;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  padding: 28px 20px 56px;
  background: var(--bg);
  color: var(--ink);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  font-size: 14px;
  line-height: 1.6;
}
.page { max-width: 960px; margin: 0 auto; }
.topbar {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
  border-bottom: 1px solid var(--line); padding-bottom: 16px; margin-bottom: 20px;
}
h1 { margin: 0; font-size: 22px; line-height: 1.3; letter-spacing: -0.01em; }
h2 { margin: 28px 0 12px; font-size: 16px; border-bottom: 1px solid var(--line); padding-bottom: 6px; }
h3 { margin: 16px 0 8px; font-size: 14.5px; }
.meta { margin-top: 6px; color: var(--muted); font-size: 12.5px; display: flex; flex-wrap: wrap; gap: 6px 14px; }
.print-btn {
  appearance: none; border: 1px solid var(--line); background: var(--panel); color: var(--ink);
  padding: 7px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.print-btn:hover { background: #efeee9; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin: 16px 0 20px; }
.kpi { border: 1px solid var(--line); background: var(--panel); border-radius: 8px; padding: 10px 12px; }
.kpi-num { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; line-height: 1.2; }
.kpi-label { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
.card { border: 1px solid var(--line); border-radius: 10px; background: var(--bg); margin-bottom: 14px; overflow: hidden; break-inside: avoid; }
.card-head {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding: 10px 14px; background: var(--panel); border-bottom: 1px solid var(--line);
}
.card-title { font-weight: 600; font-size: 13.5px; }
.card-body { padding: 14px 16px; }
.pill {
  display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 5px;
  font-size: 11.5px; font-weight: 600; line-height: 1.4;
}
.pill-green { background: var(--green-bg); color: var(--green-ink); }
.pill-yellow { background: var(--yellow-bg); color: var(--yellow-ink); }
.pill-orange { background: var(--orange-bg); color: var(--orange-ink); }
.pill-red { background: var(--red-bg); color: var(--red-ink); }
.pill-gray { background: var(--gray-bg); color: var(--gray-ink); }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.muted { color: var(--muted); }
a { color: #1a6fc4; }
.faint { color: var(--faint); font-size: 12px; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md p { margin: 8px 0; }
.md ul, .md ol { margin: 8px 0; padding-left: 22px; }
.md li { margin: 3px 0; }
.md code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px; background: var(--panel); padding: 1px 5px; border-radius: 4px;
}
.md pre {
  background: var(--panel); border: 1px solid var(--line); border-radius: 7px;
  padding: 10px 12px; overflow-x: auto; font-size: 12px;
}
.md pre code { background: none; padding: 0; }
.md blockquote { margin: 8px 0; padding: 4px 12px; border-left: 3px solid var(--line); color: var(--muted); }
.md table, table.matrix { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 12.5px; }
.md th, .md td, table.matrix th, table.matrix td {
  border: 1px solid var(--line); padding: 7px 10px; text-align: left; vertical-align: top;
}
.md th, table.matrix th { background: var(--panel); font-weight: 600; }
.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; margin-top: 12px; }
.ev-card, .ev-inline {
  margin: 0; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--panel); break-inside: avoid;
}
.ev-card img, .ev-inline img { display: block; width: 100%; height: auto; background: #fff; }
.ev-card figcaption, .ev-inline figcaption {
  padding: 6px 10px; font-size: 11.5px; color: var(--muted); border-top: 1px solid var(--line); word-break: break-word;
}
.ev-inline { margin: 10px 0; max-width: 720px; }
.deleted { text-decoration: line-through; color: var(--faint); }
.footer-note { margin-top: 32px; padding-top: 12px; border-top: 1px solid var(--line); color: var(--faint); font-size: 12px; }
@media print {
  body { padding: 0; font-size: 12px; }
  .print-btn { display: none !important; }
  .page { max-width: none; }
  .card { break-inside: auto; }
  .ev-card, .ev-inline, .kpi, tr { break-inside: avoid; }
  h1, h2, h3, .card-head { break-after: avoid; }
  .gallery { grid-template-columns: 1fr 1fr; }
  .md pre, .md code { overflow-wrap: anywhere; }
  .ev-inline, .ev-card { width: fit-content; max-width: 100%; }
  .ev-inline img, .ev-card img { width: auto; max-width: 100%; max-height: 95mm; }
  .md pre { white-space: pre-wrap; }
}
`;

const PRINT = "window.print()";
/**
 * Dokumen ekspor berdiri sendiri: gambarnya data URI, gayanya di dalam, dan satu-satunya skrip adalah tombol cetak. Selain
 * itu tidak ada yang boleh dimuat, termasuk berkas lokal, kalau suatu saat ada isi laporan yang lolos dari escaping.
 */
const EXPORT_CSP = `default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-hashes' 'sha256-${createHash("sha256").update(PRINT).digest("base64")}'; base-uri 'none'; form-action 'none'`;

function wrapHtml(title: string, body: string, footerNote: string): string {
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<style>${BASE_CSS}</style>
</head>
<body>
<main class="page">
${body}
<footer class="footer-note">${esc(footerNote)}</footer>
</main>
</body>
</html>
`;
}

/** Ekspor Markdown (mis. daftar temuan) sebagai dokumen HTML bergaya sama dengan laporan, bahan PDF-nya. */
export function renderMarkdownDocumentHtml(title: string, markdown: string, footerNote: string): string {
  return wrapHtml(title, `<article class="md">${md.render(markdown)}</article>`, footerNote);
}

function renderEvidenceGalleryHtml(
  items: Array<Pick<EvidenceItem, "name">>,
  embedder: ImageEmbedder,
  readAsset: ReadTaskAsset,
  title: string,
  keyPrefix = "",
): string {
  if (items.length === 0) return "";
  const cards = items
    .map((item) => {
      const uri = embedder.embed(`${keyPrefix}${item.name}`, () => readAsset(item.name));
      if (!uri) {
        return `<figure class="ev-card" id="ev-${slugAnchor(item.name)}"><figcaption>${esc(item.name)} (gambar tidak disematkan)</figcaption></figure>`;
      }
      return `<figure class="ev-card" id="ev-${slugAnchor(item.name)}"><img src="${uri}" alt="${esc(item.name)}" /><figcaption class="mono">${esc(item.name)}</figcaption></figure>`;
    })
    .join("\n");
  return `<div style="margin-top:14px"><p class="faint" style="margin:0 0 6px;font-weight:600">${esc(title)}</p><div class="gallery">${cards}</div></div>`;
}

function renderFindingCardHtml(
  finding: Finding,
  embedder: ImageEmbedder,
  options: {
    deleted?: Record<string, DeletedRef>;
    showOccurrences?: boolean;
    blocks?: TaskFinding["blocks"];
    readAsset?: ReadTaskAsset;
  } = {},
): string {
  const parts: string[] = [];
  if (finding.summary?.trim()) {
    parts.push(`<div class="md">${renderMarkdownEmbedded(finding.summary, embedder, options.readAsset)}</div>`);
  }
  if (finding.fix && finding.status === "needs_retest") {
    parts.push(
      `<p class="muted" style="margin:8px 0 0;font-size:12.5px"><strong>Dilaporkan diperbaiki oleh</strong> <span class="mono">${esc(finding.fix.by)}</span> (${esc(stamp(finding.fix.at))}): ${esc(finding.fix.note)}</p>`,
    );
  }
  if (finding.resolution && !OPEN_STATUSES.includes(finding.status)) {
    parts.push(
      `<p class="muted" style="margin:8px 0 0;font-size:12.5px"><strong>Ditutup oleh</strong> <span class="mono">${esc(finding.resolution.by)}</span> (${esc(stamp(finding.resolution.at))}): ${esc(finding.resolution.note)}</p>`,
    );
  }
  if (finding.reopenedAt) {
    parts.push(`<p style="margin:8px 0 0;font-size:12.5px;color:var(--red-ink)"><strong>Regresi:</strong> dibuka lagi ${esc(stamp(finding.reopenedAt))}</p>`);
  }
  if (finding.lastVerifiedAt) {
    parts.push(`<p class="faint" style="margin:6px 0 0">Terverifikasi uji ulang: ${esc(stamp(finding.lastVerifiedAt))}</p>`);
  }
  if (options.showOccurrences && finding.occurrences.length > 0) {
    const rows = finding.occurrences
      .map((item) => {
        const gone = options.deleted?.[item.taskId];
        const idTag = gone
          ? `<span class="mono deleted">${esc(item.taskId)}</span> <span class="pill pill-gray">dihapus</span>`
          : `<span class="mono">${esc(item.taskId)}</span>`;
        const local = item.localId ? ` ${esc(item.localId)}` : "";
        const note = item.note ? `: ${esc(item.note)}` : "";
        return `<li>${idTag}${local} (${esc(stamp(item.at))})${note}</li>`;
      })
      .join("");
    parts.push(`<div style="margin-top:8px"><strong style="font-size:12px" class="muted">Dilaporkan di:</strong><ul style="margin:4px 0 0;padding-left:18px;font-size:12.5px">${rows}</ul></div>`);
  }
  if (options.blocks && options.blocks.length > 0) {
    for (const block of options.blocks) {
      parts.push(
        `<div style="margin-top:10px;padding:10px 12px;border:1px solid var(--line);border-radius:7px;background:var(--panel)">` +
          `<div class="faint" style="margin-bottom:6px;font-weight:600">Dari laporan: ${esc(block.heading)}</div>` +
          `<div class="md">${renderMarkdownEmbedded(block.body, embedder, options.readAsset)}</div>` +
          `</div>`,
      );
    }
  }

  return `<article class="card">
  <div class="card-head">
    <span class="mono muted">${esc(finding.id)}</span>
    ${severityPill(finding.severity)}
    ${statusPill(finding.status)}
    ${finding.area ? `<span class="pill pill-gray">${esc(finding.area)}</span>` : ""}
    <span class="card-title">${esc(finding.title)}</span>
  </div>
  ${parts.length > 0 ? `<div class="card-body">${parts.join("\n")}</div>` : ""}
</article>`;
}

export type TaskReportHtmlInput = {
  task: { id: string; title: string; role: string; status: string; targetUrl?: string };
  project: { name: string };
  generatedAt: string;
  verdict: RecapVerdict | null;
  rounds: ReportRound[];
  evidence: EvidenceItem[];
  opened: TaskFinding[];
  resolved: TaskFinding[];
  unlinked: TaskUnlinkedFinding[];
  deletedTasks?: Record<string, DeletedRef>;
  readAsset: ReadTaskAsset;
  maxTotalImageBytes?: number;
};

/** Render laporan satu tugas menjadi dokumen HTML mandiri dengan seluruh screenshot tertanam (base64). */
export function renderTaskReportHtml(input: TaskReportHtmlInput): string {
  const embedder = new ImageEmbedder(DEFAULT_MAX_IMAGE_BYTES, input.maxTotalImageBytes ?? DEFAULT_MAX_TOTAL_IMAGE_BYTES);
  const countOpen = (sev: FindingSeverity) =>
    input.opened.filter((item) => item.finding.severity === sev).length +
    input.unlinked.filter((item) => item.severity === sev).length;
  const waiting = input.resolved.filter((item) => item.finding.status === "needs_retest").length;
  const closed = input.resolved.length - waiting;

  const header = `<header class="topbar">
  <div>
    <h1>${esc(input.task.id)} · ${esc(input.task.title)}</h1>
    <div class="meta">
      <span>Project: <strong>${esc(input.project.name)}</strong></span>
      <span>Peran: <strong>${esc(input.task.role)}</strong></span>
      <span>Status: <strong>${esc(input.task.status)}</strong></span>
      ${input.task.targetUrl ? `<span>Target: <span class="mono">${esc(input.task.targetUrl)}</span></span>` : ""}
      <span>Diekspor: ${esc(stamp(input.generatedAt))}</span>
    </div>
  </div>
  <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
    ${input.verdict ? `<span class="pill ${toneClass(input.verdict.tone)}">${esc(input.verdict.text)}</span>` : ""}
    <button type="button" class="print-btn" onclick="${PRINT}">Cetak / Simpan PDF</button>
  </div>
</header>`;

  const kpis = `<section class="kpi-grid">
  <div class="kpi"><div class="kpi-num" style="color:var(--red-ink)">${countOpen("blocker")}</div><div class="kpi-label">Blocker terbuka</div></div>
  <div class="kpi"><div class="kpi-num" style="color:var(--orange-ink)">${countOpen("major")}</div><div class="kpi-label">Major terbuka</div></div>
  <div class="kpi"><div class="kpi-num">${countOpen("minor")}</div><div class="kpi-label">Minor terbuka</div></div>
  <div class="kpi"><div class="kpi-num" style="color:var(--yellow-ink)">${waiting}</div><div class="kpi-label">Menunggu uji ulang</div></div>
  <div class="kpi"><div class="kpi-num" style="color:var(--green-ink)">${closed}</div><div class="kpi-label">Selesai</div></div>
</section>`;

  const newestFirst = input.rounds.map((round, index) => ({ round, index })).reverse();
  const roundsHtml =
    newestFirst.length > 0
      ? newestFirst
          .map(({ round, index }, position) => {
            const label = position === 0 ? "Terbaru" : `Putaran ${index + 1}`;
            const roundEvidence = input.evidence.filter((item) => item.round === index);
            return `<article class="card">
  <div class="card-head">
    <span class="faint">${esc(label)}</span>
    <span class="card-title">${esc(round.title)}</span>
    ${round.verdict ? `<span class="pill ${toneClass(round.verdict.tone)}" style="margin-left:auto">${esc(round.verdict.text)}</span>` : ""}
  </div>
  <div class="card-body">
    <div class="md">${renderMarkdownEmbedded(round.body, embedder, input.readAsset)}</div>
    ${renderEvidenceGalleryHtml(roundEvidence, embedder, input.readAsset, `Bukti putaran ini (${roundEvidence.length})`)}
  </div>
</article>`;
          })
          .join("\n")
      : `<p class="muted">Belum ada laporan untuk tugas ini.</p>`;

  const untraced = input.evidence.filter((item) => item.round === undefined);
  const untracedHtml =
    untraced.length > 0
      ? `<h2>Bukti lainnya (${untraced.length})</h2>${renderEvidenceGalleryHtml(untraced, embedder, input.readAsset, "Screenshot belum tertaut ke putaran")}`
      : "";

  const openCards = [
    ...input.opened.map((item) =>
      renderFindingCardHtml(item.finding, embedder, {
        deleted: input.deletedTasks,
        blocks: item.blocks,
        readAsset: input.readAsset,
      }),
    ),
    ...input.unlinked.map(
      (item) => `<article class="card">
  <div class="card-head">
    ${item.id ? `<span class="mono muted">${esc(item.id)}</span>` : ""}
    ${severityPill(item.severity)}
    <span class="pill pill-gray">Belum masuk register</span>
    <span class="card-title">${esc(item.title)}</span>
  </div>
  ${item.body ? `<div class="card-body"><div class="md">${renderMarkdownEmbedded(item.body, embedder, input.readAsset)}</div></div>` : ""}
</article>`,
    ),
  ];

  const resolvedCards = input.resolved.map((item) =>
    renderFindingCardHtml(item.finding, embedder, {
      deleted: input.deletedTasks,
      blocks: item.blocks,
      readAsset: input.readAsset,
    }),
  );

  const findingsHtml =
    openCards.length > 0 || resolvedCards.length > 0
      ? `<h2>Temuan terbuka (${openCards.length})</h2>
${openCards.length > 0 ? openCards.join("\n") : `<p class="muted">Tidak ada temuan terbuka.</p>`}
<h2>Temuan selesai (${resolvedCards.length})</h2>
${resolvedCards.length > 0 ? resolvedCards.join("\n") : `<p class="muted">Tidak ada temuan selesai.</p>`}`
      : "";

  const skippedNote =
    embedder.skippedCount > 0
      ? ` · ${embedder.skippedCount} gambar dilewati karena melewati batas ukuran ekspor.`
      : "";
  const footer = `Diekspor dari AI Team pada ${stamp(input.generatedAt)} · Dokumen HTML mandiri (offline-ready)${skippedNote}`;

  return wrapHtml(
    `Laporan ${input.task.id}: ${input.task.title}`,
    `${header}\n${kpis}\n<h2>Laporan</h2>\n${roundsHtml}\n${untracedHtml}\n${findingsHtml}`,
    footer,
  );
}

export type ProjectReportHtmlInput = {
  project: { name: string; targetUrl?: string };
  generatedAt: string;
  state: string;
  findings: Finding[];
  counts: Record<string, number>;
  coverage: CoverageCell[];
  recap: ProjectRecap;
  deleted?: Record<string, DeletedRef>;
  /** Daftar file bukti per tugas aktif untuk ikut disematkan di lampiran. */
  taskAssets?: Record<string, string[]>;
  readAsset?: ReadProjectAsset;
  maxTotalImageBytes?: number;
};

function renderCoverageHtml(cells: CoverageCell[]): string {
  if (cells.length === 0) return `<p class="muted">Belum ada data cakupan uji.</p>`;
  const areas = [...new Set(cells.map((item) => item.area))].sort();
  const subjects = [...new Set(cells.map((item) => item.subject))].sort();
  const byKey = new Map(cells.map((item) => [`${item.area}\u0000${item.subject}`, item]));

  const pillFor = (state: CoverageState): string => {
    const cls = state === "tested" ? "pill-green" : state === "partial" ? "pill-yellow" : state === "blocked" ? "pill-red" : "pill-gray";
    return `<span class="pill ${cls}">${esc(COVERAGE_LABEL[state])}</span>`;
  };

  const head = `<tr><th>Area</th>${subjects.map((s) => `<th>${esc(s)}</th>`).join("")}</tr>`;
  const rows = areas
    .map((area) => {
      const cols = subjects
        .map((subject) => {
          const found = byKey.get(`${area}\u0000${subject}`);
          if (!found) return `<td class="faint">·</td>`;
          return `<td>${pillFor(found.state)}${found.note ? `<div class="faint" style="margin-top:3px">${esc(found.note)}</div>` : ""}</td>`;
        })
        .join("");
      return `<tr><td><strong>${esc(area)}</strong></td>${cols}</tr>`;
    })
    .join("\n");

  return `<table class="matrix"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
}

/** Render laporan lengkap satu project menjadi dokumen HTML mandiri siap bagikan & cetak PDF. */
export function renderProjectReportHtml(input: ProjectReportHtmlInput): string {
  const embedder = new ImageEmbedder(DEFAULT_MAX_IMAGE_BYTES, input.maxTotalImageBytes ?? DEFAULT_MAX_TOTAL_IMAGE_BYTES);
  const verdict = verdictOfState(input.state);
  const active = input.findings
    .filter((finding) => !finding.mergedInto)
    .sort((a, b) => SEVERITY_RANK.indexOf(a.severity) - SEVERITY_RANK.indexOf(b.severity) || a.id.localeCompare(b.id));
  const opened = active.filter((finding) => OPEN_STATUSES.includes(finding.status));
  const closed = active.filter((finding) => !OPEN_STATUSES.includes(finding.status));

  const header = `<header class="topbar">
  <div>
    <h1>Report Project: ${esc(input.project.name)}</h1>
    <div class="meta">
      ${input.project.targetUrl ? `<span>Target: <span class="mono">${esc(input.project.targetUrl)}</span></span>` : ""}
      <span>Diekspor: ${esc(stamp(input.generatedAt))}</span>
      <span>Total temuan aktif: <strong>${active.length}</strong></span>
    </div>
  </div>
  <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
    ${verdict ? `<span class="pill ${verdictClass(verdict)}">${esc(verdict)}</span>` : ""}
    <button type="button" class="print-btn" onclick="${PRINT}">Cetak / Simpan PDF</button>
  </div>
</header>`;

  const kpis = `<section class="kpi-grid">
  <div class="kpi"><div class="kpi-num" style="color:var(--red-ink)">${input.counts.blocker ?? 0}</div><div class="kpi-label">Blocker terbuka</div></div>
  <div class="kpi"><div class="kpi-num" style="color:var(--orange-ink)">${input.counts.major ?? 0}</div><div class="kpi-label">Major terbuka</div></div>
  <div class="kpi"><div class="kpi-num">${input.counts.minor ?? 0}</div><div class="kpi-label">Minor terbuka</div></div>
  <div class="kpi"><div class="kpi-num" style="color:var(--yellow-ink)">${input.counts.needs_retest ?? 0}</div><div class="kpi-label">Perlu uji ulang</div></div>
  <div class="kpi"><div class="kpi-num" style="color:var(--green-ink)">${input.counts.fixed ?? 0}</div><div class="kpi-label">Diperbaiki</div></div>
  <div class="kpi"><div class="kpi-num">${active.length}</div><div class="kpi-label">Total temuan</div></div>
</section>`;

  const stateHtml = input.state.trim()
    ? `<div class="card"><div class="card-body"><div class="md">${renderMarkdownEmbedded(input.state, embedder)}</div></div></div>`
    : `<p class="muted">Belum ada kesimpulan project.</p>`;

  const openHtml =
    opened.length > 0
      ? opened.map((item) => renderFindingCardHtml(item, embedder, { deleted: input.deleted, showOccurrences: true })).join("\n")
      : `<p class="muted">Tidak ada temuan terbuka.</p>`;

  const closedHtml =
    closed.length > 0
      ? closed.map((item) => renderFindingCardHtml(item, embedder, { deleted: input.deleted, showOccurrences: true })).join("\n")
      : `<p class="muted">Tidak ada temuan ditutup.</p>`;

  const entries: Array<RecapEntry | DeletedRecapEntry> = [...input.recap.entries, ...(input.recap.deleted ?? [])];
  const entriesHtml =
    entries.length > 0
      ? entries
          .map((entry) => {
            const isGone = "deletedAt" in entry;
            const assetFiles = !isGone ? (input.taskAssets?.[entry.taskId] ?? []) : [];
            const taskReader: ReadTaskAsset | undefined =
              !isGone && input.readAsset ? (file) => input.readAsset!(entry.taskId, file) : undefined;
            const findingsList =
              entry.findings.length > 0
                ? `<ul style="margin:8px 0 0;padding-left:18px;font-size:12.5px">${entry.findings
                    .map(
                      (f) =>
                        `<li>${f.id ? `<span class="mono muted">${esc(f.id)}</span> · ` : ""}${esc(f.title)} ${severityPill(f.severity)}${f.note ? ` <span class="muted">(${esc(f.note)})</span>` : ""}</li>`,
                    )
                    .join("")}</ul>`
                : "";
            const gallery =
              taskReader && assetFiles.length > 0
                ? renderEvidenceGalleryHtml(
                    assetFiles.map((name) => ({ name })),
                    embedder,
                    taskReader,
                    `Bukti ${entry.taskId} (${assetFiles.length})`,
                    `${entry.taskId}:`,
                  )
                : "";

            return `<article class="card">
  <div class="card-head">
    <span class="mono ${isGone ? "deleted" : "muted"}">${esc(entry.taskId)}</span>
    <span class="pill pill-gray">${esc(entry.role)}</span>
    ${isGone ? `<span class="pill pill-gray">dihapus</span>` : ""}
    <span class="card-title">${esc(entry.title)}</span>
    ${entry.verdict ? `<span class="pill ${toneClass(entry.verdict.tone)}" style="margin-left:auto">${esc(entry.verdict.text)}</span>` : ""}
  </div>
  <div class="card-body">
    ${entry.summary?.trim() ? `<div class="md">${renderMarkdownEmbedded(entry.summary, embedder, taskReader, `${entry.taskId}:`)}</div>` : ""}
    ${findingsList}
    ${gallery}
  </div>
</article>`;
          })
          .join("\n")
      : `<p class="muted">Belum ada laporan tugas.</p>`;

  const skippedNote =
    embedder.skippedCount > 0
      ? ` · ${embedder.skippedCount} gambar dilewati karena melewati batas ukuran ekspor.`
      : "";
  const footer = `Diekspor dari AI Team pada ${stamp(input.generatedAt)} · Dokumen HTML mandiri (offline-ready)${skippedNote}`;

  return wrapHtml(
    `Report Project: ${input.project.name}`,
    `${header}\n${kpis}\n<h2>Kesimpulan</h2>\n${stateHtml}\n<h2>Temuan terbuka (${opened.length})</h2>\n${openHtml}\n<h2>Temuan ditutup (${closed.length})</h2>\n${closedHtml}\n<h2>Cakupan uji</h2>\n${renderCoverageHtml(input.coverage)}\n<h2>Lampiran: laporan per tugas (${entries.length})</h2>\n${entriesHtml}`,
    footer,
  );
}
