/**
 * HTML ekspor → PDF lewat Chromium yang juga dipakai bot QA. Browsernya terpisah dari sesi bot dan ditutup setelah tiap
 * berkas jadi, supaya tidak ada proses yang menganggur.
 *
 * Isi laporan ditulis bot, jadi halamannya dirender tanpa JavaScript dan tanpa jaringan: semua gambar sudah tertanam
 * sebagai data URI oleh `report-html.ts`, dan tidak ada yang perlu diambil dari luar.
 */
import { chromium } from "playwright";

const RENDER_TIMEOUT_MS = 60_000;

/** Ekspor berjalan bergantian: laporan bergambar bisa memakan ratusan MB memori saat dirender. */
let queue: Promise<unknown> = Promise.resolve();

const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Kaki halaman. Gayanya harus ditulis di sini, karena template ini tidak mewarisi CSS dokumen. */
export function pdfFooter(label: string): string {
  return (
    '<div style="width:100%;margin:0 14mm;display:flex;justify-content:space-between;font:8px sans-serif;color:#8a877d">' +
    `<span>${escapeHtml(label)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`
  );
}

/** Pesan yang bisa ditindaklanjuti kalau Chromium belum terpasang. */
export function pdfErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/Executable doesn't exist|playwright install/i.test(text)) {
    return "PDF butuh Chromium yang belum terpasang. Jalankan `bunx playwright install chromium`, lalu coba lagi.";
  }
  return `PDF gagal dibuat: ${text.split("\n")[0]}`;
}

/**
 * `route` tidak melihat permintaan `file://`. Chromium menolaknya sendiri untuk halaman `about:blank`; larangan di dokumen ini
 * lapis kedua, supaya tidak bergantung pada perilaku itu saja.
 */
const SEAL = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`;

function sealed(html: string): string {
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + SEAL) : SEAL + html;
}

async function render(html: string, footer: string): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true, locale: "id-ID" });
    const page = await context.newPage();
    page.setDefaultTimeout(RENDER_TIMEOUT_MS);
    await page.route("**/*", (route) => route.abort());
    await page.setContent(sealed(html), { waitUntil: "load", timeout: RENDER_TIMEOUT_MS });
    return await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: pdfFooter(footer),
      margin: { top: "14mm", right: "14mm", bottom: "18mm", left: "14mm" },
      outline: true,
      tagged: true,
    });
  } finally {
    await browser.close();
  }
}

/** `footer` tampil di kiri bawah tiap halaman, nomor halaman di kanan. */
export function htmlToPdf(html: string, footer: string): Promise<Buffer> {
  const next = queue.then(() => render(html, footer));
  // Antrean tetap jalan walau satu berkas gagal.
  queue = next.catch(() => undefined);
  return next;
}
