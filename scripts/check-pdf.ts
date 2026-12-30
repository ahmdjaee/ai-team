/**
 * Ekspor PDF: berkasnya PDF sungguhan dengan isi laporan, dan laporan (ditulis bot) tidak bisa menjalankan skrip atau
 * memanggil jaringan saat dirender. Memakai Chromium Playwright: bun run check:pdf
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { htmlToPdf, pdfErrorMessage, pdfFooter } from "../server/pdf.ts";
import { ImageEmbedder, renderMarkdownDocumentHtml, renderMarkdownEmbedded } from "../server/report-html.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

/** Isi semua stream terkompresi di PDF, cukup untuk mencari gambar dan judul. */
function streams(pdf: Buffer): string {
  const text = pdf.toString("latin1");
  let out = text;
  for (const match of text.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endstream", start);
    try {
      out += inflateSync(pdf.subarray(start, end)).toString("latin1");
    } catch {
      // Bukan stream Flate (mis. gambar JPEG).
    }
  }
  return out;
}

// 1. Bagian tanpa browser
expect("label kaki halaman di-escape", pdfFooter("T-1 <b>&").includes("T-1 &lt;b&gt;&amp;"), true);
expect("nomor halaman ada", /pageNumber.*totalPages/.test(pdfFooter("x")), true);
expect("Chromium belum terpasang: ada petunjuknya", pdfErrorMessage(new Error("browserType.launch: Executable doesn't exist at /x")).includes("playwright install chromium"), true);
expect("galat lain: baris pertama saja", pdfErrorMessage(new Error("habis waktu\nlog panjang")), "PDF gagal dibuat: habis waktu");
const doc = renderMarkdownDocumentHtml("Temuan <T-1>", "# Temuan\n\n<script>x()</script>\n\n| a | b |\n| - | - |\n| 1 | 2 |", "Diekspor dari AI Team");
expect("Markdown jadi dokumen HTML dengan tabel", [doc.startsWith("<!DOCTYPE html>"), doc.includes("<table>"), doc.includes("<title>Temuan &lt;T-1&gt;</title>")], [true, true, true]);
expect("tag di Markdown tetap teks", [doc.includes("<script>x()"), doc.includes("&lt;script&gt;")], [false, true]);

const png = { mime: "image/png", buffer: Buffer.from("x") };
const odd = renderMarkdownEmbedded("sebelum\n\n![](assets/diskon%.png)\n\n![harga $` x $& $'](assets/a%20b.png)", new ImageEmbedder(), (name) => (name === "diskon%.png" || name === "a b.png" ? png : undefined));
expect("nama gambar dengan % biasa tetap disematkan", [odd.includes("diskon%.png"), (odd.match(/data:image\/png/g) ?? []).length], [true, 2]);
expect("pola pengganti di teks alt dipakai apa adanya", [odd.includes("harga $` x $&amp; $'") || odd.includes("harga $` x $&amp; $&#39;"), (odd.match(/sebelum/g) ?? []).length], [true, 1]);
const csp = /Content-Security-Policy" content="([^"]+)"/.exec(doc)?.[1] ?? "";
const printHash = createHash("sha256").update("window.print()").digest("base64");
expect("dokumen ekspor hanya boleh memuat data URI dan tombol cetak", [csp.startsWith("default-src 'none'; img-src data:"), csp.includes(printHash)], [true, true]);

// 2. Render sungguhan
const hits: string[] = [];
const server = createServer((req, res) => {
  hits.push(req.url ?? "");
  res.end("x");
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const html = `<!DOCTYPE html><html><head><title>Laporan Uji</title><link rel="stylesheet" href="${origin}/luar.css"></head><body>
<h1>Laporan Uji</h1><img src="data:image/png;base64,${pixel}" width="40" height="40"><img src="${origin}/pelacak.png">
<script>document.body.innerHTML = "";fetch("${origin}/skrip")</script>${"<p>Baris isi laporan.</p>".repeat(120)}</body></html>`;
const [first, second] = await Promise.all([htmlToPdf(html, "Laporan T-1"), htmlToPdf("<h1>Kedua</h1>", "Kedua")]);
const inside = streams(first!);
expect("berkas PDF", [first!.subarray(0, 5).toString(), second!.subarray(0, 5).toString()], ["%PDF-", "%PDF-"]);
expect("gambar tertanam ikut masuk", /\/Width 1\s*\/Height 1\b/.test(inside), true);
expect("lebih dari satu halaman, jadi isinya tidak dihapus skrip", (inside.match(/\/Type\s*\/Page\b/g) ?? []).length > 1, true);
expect("tidak ada permintaan ke luar", hits, []);
const folder = mkdtempSync(join(tmpdir(), "ai-team-pdf-"));
writeFileSync(join(folder, "lokal.png"), Buffer.from(pixel, "base64"));
const local = `<img src="file://${folder}/lokal.png" width="40" height="40">`;
const [withHead, bare] = await Promise.all([htmlToPdf(`<!DOCTYPE html><html><head><title>x</title></head><body><p>isi</p>${local}</body></html>`, "x"), htmlToPdf(`<p>isi</p>${local}`, "x")]);
rmSync(folder, { recursive: true, force: true });
expect("berkas lokal server tidak ikut tertanam", [withHead!, bare!].map((pdf) => /\/Width 1\s*\/Height 1\b/.test(streams(pdf))), [false, false]); // ikon gambar rusak: 14×16
server.close();

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian ekspor PDF lulus.");
