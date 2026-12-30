export type PaletteGroup = "tasks" | "findings" | "docs" | "projects" | "commands";

export const PALETTE_GROUP_LABEL: Record<PaletteGroup, string> = {
  tasks: "Tugas",
  findings: "Temuan",
  docs: "Isi dan dokumen",
  projects: "Ganti project",
  commands: "Perintah",
};

/**
 * Kelompokkan baris berurutan yang grupnya sama. `index` adalah posisi di daftar datar, dipakai navigasi panah, jadi
 * urutan baris tidak pernah berubah.
 */
export function groupPaletteRows<Row extends { group: PaletteGroup }>(
  rows: readonly Row[],
): { group: PaletteGroup; label: string; items: { row: Row; index: number }[] }[] {
  const grouped: { group: PaletteGroup; label: string; items: { row: Row; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const last = grouped.at(-1);
    if (last?.group === row.group) last.items.push({ row, index });
    else grouped.push({ group: row.group, label: PALETTE_GROUP_LABEL[row.group], items: [{ row, index }] });
  });
  return grouped;
}

/** Pisahkan ID di depan judul temuan ("F-005 · Halaman kosong") supaya bisa tampil sebagai kode. */
export function splitFindingTitle(title: string): { code?: string; title: string } {
  const match = /^(F-\d+) · (.+)$/s.exec(title);
  return match ? { code: match[1]!, title: match[2]! } : { title };
}

/**
 * Baris yang tersorot, diingat lewat id-nya. Hasil pencarian dari server datang belakangan dan menyisip di atas baris
 * lain; tanpa ini Enter membuka baris yang baru saja menempati posisi itu. Belum ada yang tersorot, atau barisnya sudah
 * hilang: baris pertama.
 */
export function activeRowIndex(rows: readonly { id: string }[], activeId: string | undefined): number {
  return Math.max(0, rows.findIndex((row) => row.id === activeId));
}
