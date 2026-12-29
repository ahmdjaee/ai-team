import type { DiffFileMeta } from "./splitDiff.ts";

export type DiffStatusNote = { text: string; tone: "green" | "red" | "blue" };

/** Keterangan status di daftar berkas. Berkas yang sekadar diubah tidak diberi keterangan supaya daftarnya tenang. */
export function diffStatusNote(status: DiffFileMeta["status"]): DiffStatusNote | undefined {
  if (status === "A" || status === "U") return { text: "baru", tone: "green" };
  if (status === "D") return { text: "dihapus", tone: "red" };
  if (status === "R") return { text: "ganti nama", tone: "blue" };
  return undefined;
}

const SOURCE_NOTE: Record<DiffFileMeta["source"], string> = {
  staged: "staged",
  unstaged: "unstaged",
  untracked: "",
  compare: "",
  commit: "",
};

/** Baris kedua di daftar berkas: folder, lalu asal perubahannya kalau membedakan ("app/Models · staged"). */
export function diffFileDetail(dir: string, source: DiffFileMeta["source"]): string {
  return [dir, SOURCE_NOTE[source]].filter(Boolean).join(" · ");
}
