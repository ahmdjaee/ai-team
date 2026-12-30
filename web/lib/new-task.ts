import type { RoleId, RoleInfo } from "../api.ts";

export type NewTaskExample = { label: string; role: RoleId; text: string };

const EXAMPLES: NewTaskExample[] = [
  {
    label: "Uji alur login sampai dasbor",
    role: "qa",
    text: "Uji alur login sampai dasbor tampil. Catat temuan beserta buktinya.",
  },
  {
    label: "Review perubahan yang belum di-commit",
    role: "reviewer",
    text: "Review perubahan yang belum di-commit. Sebutkan masalah yang perlu diperbaiki sebelum di-commit.",
  },
  {
    label: "Cek log staging hari ini",
    role: "devops",
    text: "Cek log staging hari ini. Kalau ada error, jelaskan penyebabnya.",
  },
];

/** Contoh di chat tugas baru, hanya untuk bot yang memang ada. */
export function newTaskExamples(roles: readonly Pick<RoleInfo, "id">[]): NewTaskExample[] {
  return EXAMPLES.filter((example) => roles.some((role) => role.id === example.role));
}

/** Tautan PR atau issue pertama di dalam teks, untuk menawarkan impor. */
export function findTrackerUrl(text: string): string | undefined {
  return /https?:\/\/[^\s/]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(?:pull|issues)\/\d+(?:[/?#][^\s)\]>"']*)?/i.exec(text)?.[0];
}

/**
 * Gabungkan prompt hasil impor dengan draf. Tulisan pemilik tidak pernah hilang: prompt ditaruh di bawahnya. Draf yang
 * kosong atau hanya berisi tautan yang diimpor diganti seluruhnya (`replaced`).
 */
export function mergeImport(draft: string, prompt: string, source: string): { text: string; replaced: boolean } {
  const own = draft.trim();
  if (!own || own === source.trim()) return { text: prompt, replaced: true };
  return { text: `${draft.trimEnd()}\n\n${prompt}`, replaced: false };
}
