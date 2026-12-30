/** Aturan murni baris tab (`web/components/TabBar.tsx`), supaya bisa diuji tanpa DOM. */

export type TabItem<Id extends string = string> = {
  id: Id;
  label: string;
  /** Jumlah isi tab, tampil redup di samping label. 0 dan kosong tidak ditampilkan. */
  count?: number;
  /**
   * Titik kecil di samping label. `true` = merah, ada yang sedang berlangsung (mis. browser aktif di tab Live);
   * `"mark"` = biru, tab ini sudah punya isi (mis. Catatan yang sudah ditulis).
   */
  dot?: boolean | "mark";
};

/** Kelas warna titik tab, atau `null` kalau tab itu tidak bertitik. */
export function tabDotClass(dot: TabItem["dot"]): string | null {
  if (dot === "mark") return "bg-accent";
  return dot ? "bg-live-dot" : null;
}

/**
 * Indeks tab yang difokuskan setelah `key` ditekan di tab `current`: panah kiri/kanan berputar di ujung,
 * Home/End ke tab pertama/terakhir. `null` kalau tombol itu bukan urusan baris tab.
 */
export function nextTabIndex(current: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return current <= 0 ? count - 1 : current - 1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Id tab yang bisa dicapai tombol Tab: yang aktif, atau yang pertama kalau `value` tidak ada di daftar. */
export function tabStopId<Id extends string>(tabs: readonly TabItem<Id>[], value: Id): Id | undefined {
  return tabs.some((tab) => tab.id === value) ? value : tabs[0]?.id;
}

/** Teks hitungan tab dengan titik ribuan (`1.234`), atau `null` kalau tidak perlu ditampilkan. */
export function formatTabCount(count: number | undefined): string | null {
  if (count === undefined || !Number.isFinite(count) || count < 1) return null;
  return String(Math.trunc(count)).replace(/\B(?=(\d{3})+$)/g, ".");
}

/**
 * Baris tab muat di ruang yang ada. `own` dan `title` = lebar yang sekarang dipakai tab dan judul; judul boleh menyusut
 * sampai `titleMin`, jadi sisa ruangnya ikut dihitung.
 */
export function tabsFit({ natural, own, title, titleMin }: { natural: number; own: number; title: number; titleMin: number }): boolean {
  return natural <= own + Math.max(0, title - titleMin) + 1;
}

/** Label tab sebagai pilihan dropdown, dengan hitungannya. */
export function tabOptionLabel(tab: TabItem): string {
  const count = formatTabCount(tab.count);
  return count === null ? tab.label : `${tab.label} ${count}`;
}
