/** Ukuran dan komposisi penyimpanan untuk Pengaturan → Penyimpanan, tanpa React. */
import type { StorageSummary } from "../api.ts";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace(".", ",")} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1).replace(".", ",")} MB`;
  return `${(mb / 1024).toFixed(2).replace(".", ",")} GB`;
}

export type StoragePart = { id: "cliCache" | "taskData" | "dummyUploads"; bytes: number; percent: number };

/** Tiga kategori dan porsinya (persen dari jumlah ketiganya), dalam urutan tampil yang tetap. */
export function storageParts(storage: StorageSummary): StoragePart[] {
  const sizes: Array<[StoragePart["id"], number]> = [
    ["cliCache", storage.claudeCliBytes + storage.geminiCliBytes],
    ["taskData", storage.tasksAssetsBytes + storage.tasksThreadsBytes + storage.tasksDownloadsBytes],
    ["dummyUploads", storage.tasksUploadsBytes],
  ];
  const total = sizes.reduce((sum, [, bytes]) => sum + bytes, 0);
  return sizes.map(([id, bytes]) => ({ id, bytes, percent: total > 0 ? (bytes / total) * 100 : 0 }));
}
