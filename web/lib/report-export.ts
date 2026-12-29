/** Isi menu Ekspor di tab Laporan tugas dan Report project (`web/components/report/ExportMenu.tsx`). */

export type ExportItem = {
  value: string;
  label: string;
  description: string;
  /** Alamat berkas yang diunduh saat pilihan ini diklik. */
  url: string;
};

/** Ekspor satu laporan tugas. */
export function taskExportItems(urls: { html: string; findings: string }): ExportItem[] {
  return [
    {
      value: "html",
      label: "Export HTML",
      description: "Laporan lengkap dengan screenshot tertanam. Bisa dibuka offline atau dicetak ke PDF.",
      url: urls.html,
    },
    {
      value: "findings",
      label: "Download temuan",
      description: "Temuan tugas ini sebagai Markdown, dibagi Temuan dan Resolved.",
      url: urls.findings,
    },
  ];
}

/** Ekspor report satu project. */
export function projectExportItems(urls: { report: string; findings: string; html: string }): ExportItem[] {
  return [
    {
      value: "report",
      label: "Download report lengkap",
      description: "Markdown: kesimpulan, semua temuan, cakupan uji, dan lampiran",
      url: urls.report,
    },
    {
      value: "findings",
      label: "Download temuan",
      description: "Markdown: ringkasan dan semua temuan, tanpa saringan",
      url: urls.findings,
    },
    {
      value: "html",
      label: "Export HTML",
      description: "Satu berkas dengan screenshot tertanam, siap dibagikan atau dicetak PDF",
      url: urls.html,
    },
  ];
}

/** Alamat unduhan untuk pilihan `value`, atau `undefined` kalau pilihan itu tidak ada. */
export function exportUrl(items: readonly ExportItem[], value: string): string | undefined {
  return items.find((item) => item.value === value)?.url;
}
