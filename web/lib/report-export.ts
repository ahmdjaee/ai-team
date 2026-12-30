/** Isi menu Ekspor di tab Laporan tugas dan Report project (`web/components/report/ExportMenu.tsx`). */

export type ExportItem = {
  value: string;
  label: string;
  description: string;
  /** Alamat berkas yang diunduh saat pilihan ini diklik. */
  url: string;
};

/** Ekspor satu laporan tugas. Alamat diberikan tanpa akhiran; tiap format hanya beda akhiran. */
export function taskExportItems(base: { report: string; findings: string }): ExportItem[] {
  return [
    {
      value: "report-pdf",
      label: "Laporan PDF",
      description: "Lengkap dengan screenshot, siap cetak",
      url: `${base.report}.pdf`,
    },
    {
      value: "report-html",
      label: "Laporan HTML",
      description: "Satu berkas, dibuka di browser",
      url: `${base.report}.html`,
    },
    {
      value: "findings-pdf",
      label: "Temuan PDF",
      description: "Hanya temuan tugas ini",
      url: `${base.findings}.pdf`,
    },
    {
      value: "findings-md",
      label: "Temuan Markdown",
      description: "Teks, mudah ditempel ke tempat lain",
      url: `${base.findings}.md`,
    },
  ];
}

/** Ekspor report satu project. */
export function projectExportItems(base: { report: string; findings: string }): ExportItem[] {
  return [
    {
      value: "report-pdf",
      label: "Report PDF",
      description: "Lengkap dengan screenshot, siap cetak",
      url: `${base.report}.pdf`,
    },
    {
      value: "report-html",
      label: "Report HTML",
      description: "Satu berkas, dibuka di browser",
      url: `${base.report}.html`,
    },
    {
      value: "report-md",
      label: "Report Markdown",
      description: "Report lengkap sebagai teks",
      url: `${base.report}.md`,
    },
    {
      value: "findings-pdf",
      label: "Temuan PDF",
      description: "Hanya ringkasan dan semua temuan",
      url: `${base.findings}.pdf`,
    },
    {
      value: "findings-md",
      label: "Temuan Markdown",
      description: "Teks, mudah ditempel ke tempat lain",
      url: `${base.findings}.md`,
    },
  ];
}

/** Alamat unduhan untuk pilihan `value`, atau `undefined` kalau pilihan itu tidak ada. */
export function exportUrl(items: readonly ExportItem[], value: string): string | undefined {
  return items.find((item) => item.value === value)?.url;
}

/** PDF dirender di server beberapa detik, jadi menunya menunggu dan bisa menampilkan sebab kalau gagal. */
export function isRenderedExport(url: string): boolean {
  return url.endsWith(".pdf");
}

/** Nama berkas dari header `Content-Disposition`, atau `fallback` kalau tidak ada. */
export function downloadName(header: string | null, fallback: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? "")?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // Header rusak: coba bentuk biasa di bawah.
    }
  }
  return /filename="?([^";]+)"?/i.exec(header ?? "")?.[1] ?? fallback;
}
