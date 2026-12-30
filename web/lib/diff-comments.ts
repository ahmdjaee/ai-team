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
  /** Kunci kartu berkas (`staged:src/a.ts`): satu berkas bisa punya kartu staged dan unstaged sekaligus. */
  fileKey?: string;
  /** Diff tempat komentar ini ditulis (lihat `diffScopeKey`), dan namanya untuk kepala prompt. */
  scope?: string;
  scopeLabel?: string;
};

/** Kunci diff yang sedang dilihat: lingkup (`""`, `base:<ref>`, `commit:<hash>`) dan ref pembandingnya. */
export function diffScopeKey(scope: string, head: string): string {
  return head ? `${scope}…${head}` : scope;
}

/**
 * Komentar milik diff yang sedang dilihat, per kartu berkas. Nomor baris hanya berarti di diff tempat komentar ditulis,
 * jadi komentar dari lingkup lain tidak ditampilkan di sini, tetapi tetap ikut terkirim.
 */
export function commentsByFile(comments: readonly DiffComment[], scope: string): Map<string, DiffComment[]> {
  const map = new Map<string, DiffComment[]>();
  for (const item of comments) {
    if (!item.fileKey || (item.scope ?? "") !== scope) continue;
    map.set(item.fileKey, [...(map.get(item.fileKey) ?? []), item]);
  }
  return map;
}

export function lineKey(side: DiffCommentSide, line: number): string {
  return `${side}:${line}`;
}

/**
 * Format daftar komentar inline menjadi catatan review yang jelas bagi Engineer maupun Reviewer. Komentar dikelompokkan
 * menurut diff tempat ia ditulis; `scopeLabel` dipakai untuk komentar yang tidak menyimpan namanya.
 */
export function formatDiffCommentsPrompt(
  comments: DiffComment[],
  options: { scopeLabel?: string } = {},
): string {
  const groups = new Map<string, DiffComment[]>();
  for (const item of [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.createdAt - b.createdAt)) {
    const label = item.scopeLabel ?? options.scopeLabel ?? "";
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return [...groups]
    .map(([label, items]) => `${label ? `Catatan review pada diff (${label}):` : "Catatan review pada diff:"}\n\n${items.map(formatComment).join("\n\n")}`)
    .join("\n\n");
}

function formatComment(item: DiffComment): string {
  const sideLabel = item.side === "old" ? "baris lama" : "baris baru";
  const snippet = item.code.trim();
  const lines = [`- \`${item.path}:${item.line}\` (${sideLabel}):`];
  if (snippet) {
    const clipped = snippet.length > 140 ? `${snippet.slice(0, 140)}…` : snippet;
    lines.push(`  > \`${clipped.replace(/`/g, "'")}\``);
  }
  lines.push(...item.body.trim().split("\n").map((line) => `  ${line}`));
  return lines.join("\n");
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
