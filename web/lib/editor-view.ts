/** Mode editor Markdown (`web/components/MarkdownEditor.tsx`). Terpisah dari `markdown-doc.ts` supaya TipTap tidak ikut dimuat. */
export type EditorView = "editor" | "raw";

/** Mode dari `?view=`. Nilai lama (`write`, `preview`) tetap dikenali supaya tautan lama tidak rusak. */
export function editorViewOf(value: string | null | undefined): EditorView {
  return value === "raw" || value === "write" ? "raw" : "editor";
}
