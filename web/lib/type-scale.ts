/**
 * Skala huruf antarmuka. Pemilik meminta ukuran huruf sama dengan app sebelum redesign (30 Des 2026): tiap teks
 * disamakan dengan hasil ukur app lama, bukan dengan skala baru. Akibatnya teks kerangka (sidebar, tab, kepala halaman,
 * form, tabel) berhenti di 14 px. Ukuran di atas itu hanya untuk isi yang dibaca panjang dan angka/judul besar, dan
 * tempatnya didaftar di `LARGE_TEXT_ALLOWED`. Isi Markdown (chat, laporan) diatur `.markdown` di `styles.css`.
 */
export const UI_TEXT_MAX_PX = 14;

const NAMED_PX: Record<string, number> = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24 };
const SIZE_CLASS = /text-(\[([0-9.]+)px\]|xs|sm|base|lg|xl|2xl)(?![\w[/-])/g;

/** Ukuran (px) dari setiap kelas `text-…` di sebuah sumber, urut kemunculan. */
export function textSizesOf(source: string): number[] {
  return [...source.matchAll(SIZE_CLASS)].map((match) => (match[2] ? Number(match[2]) : NAMED_PX[match[1]!]!));
}

/** Banyaknya kelas ukuran di atas batas kerangka. */
export function largeTextCount(source: string): number {
  return textSizesOf(source).filter((size) => size > UI_TEXT_MAX_PX).length;
}

/** File yang boleh memakai huruf di atas batas, dengan jumlah paling banyak. Menambah isi di sini harus disengaja. */
export const LARGE_TEXT_ALLOWED: Record<string, number> = {
  "components/AnalyticsPage.tsx": 1, // angka ringkasan
  "components/ChatComposer.tsx": 1, // kotak tulis pesan
  "components/FindingActions.tsx": 2, // judul dialog temuan
  "components/NewTaskChat.tsx": 1, // sapaan halaman tugas baru
  "components/OpencodeDialog.tsx": 1, // kode login yang disalin pengguna
  "components/ProjectReport.tsx": 1, // judul report
  "components/StorageSection.tsx": 1, // angka pemakaian disk
  "components/report/FindingRow.tsx": 1, // judul temuan
};
