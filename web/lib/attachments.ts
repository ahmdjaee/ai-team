import type { DocInfo } from "../api.ts";

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Kelompokkan per folder, urutan folder mengikuti urutan daftar dari server (akar lebih dulu). */
export function groupByFolder(docs: DocInfo[]): { folder: string; docs: DocInfo[] }[] {
  const groups: { folder: string; docs: DocInfo[] }[] = [];
  for (const doc of docs) {
    const slash = doc.path.lastIndexOf("/");
    const folder = slash < 0 ? "" : doc.path.slice(0, slash + 1);
    const group = groups.find((item) => item.folder === folder);
    if (group) group.docs.push(doc);
    else groups.push({ folder, docs: [doc] });
  }
  return groups;
}
