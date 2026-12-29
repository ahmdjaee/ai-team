/**
 * Komentar review inline pada tab Diff: disimpan sementara di sessionStorage per tugas,
 * lalu diformat menjadi prompt terstruktur untuk dikirim ke draf chat Kerja.
 */

export type DiffCommentSide = "old" | "new";

export type DiffComment = {
  id: string;
  path: string;
  side: DiffCommentSide;
  line: number;
  code: string;
  body: string;
  createdAt: number;
};

export function lineKey(side: DiffCommentSide, line: number): string {
  return `${side}:${line}`;
}

/** Format daftar komentar inline menjadi catatan review yang jelas bagi Engineer maupun Reviewer. */
export function formatDiffCommentsPrompt(
  comments: DiffComment[],
  options: { scopeLabel?: string } = {},
): string {
  if (comments.length === 0) return "";
  const sorted = [...comments].sort(
    (a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.createdAt - b.createdAt,
  );
  const header = options.scopeLabel
    ? `Catatan review pada diff (${options.scopeLabel}):`
    : "Catatan review pada diff:";
  const blocks = sorted.map((item) => {
    const sideLabel = item.side === "old" ? "baris lama" : "baris baru";
    const snippet = item.code.trim();
    const lines = [`- \`${item.path}:${item.line}\` (${sideLabel}):`];
    if (snippet) {
      const clipped = snippet.length > 140 ? `${snippet.slice(0, 140)}…` : snippet;
      lines.push(`  > \`${clipped.replace(/`/g, "'")}\``);
    }
    const bodyLines = item.body.trim().split("\n");
    lines.push(...bodyLines.map((line) => `  ${line}`));
    return lines.join("\n");
  });
  return `${header}\n\n${blocks.join("\n\n")}`;
}

function storageKey(scope: string): string {
  return `ai-team-diff-comments:${scope}`;
}

export function readStoredDiffComments(scope: string): DiffComment[] {
  if (!scope) return [];
  try {
    const raw = sessionStorage.getItem(storageKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DiffComment =>
        Boolean(item) &&
        typeof item.id === "string" &&
        typeof item.path === "string" &&
        (item.side === "old" || item.side === "new") &&
        typeof item.line === "number" &&
        typeof item.code === "string" &&
        typeof item.body === "string",
    );
  } catch {
    return [];
  }
}

export function writeStoredDiffComments(scope: string, comments: DiffComment[]): void {
  if (!scope) return;
  try {
    if (comments.length === 0) sessionStorage.removeItem(storageKey(scope));
    else sessionStorage.setItem(storageKey(scope), JSON.stringify(comments));
  } catch {
    // sessionStorage bisa penuh atau diblokir
  }
}
