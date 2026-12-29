/**
 * Helper murni untuk pemicu `/playbook` di kotak chat dan tampilan rantai tahapan pipeline.
 * Diuji deterministik di `scripts/check-point2.ts`.
 */
import type { Playbook, RoleId } from "../api.ts";

export type SlashMatch = { start: number; end: number; query: string };

/** Deteksi `/kata` yang sedang diketik tepat sebelum kursor (di awal teks atau setelah spasi/baris baru). */
export function slashBefore(text: string, caret: number): SlashMatch | undefined {
  const match = /(^|\s)\/([a-z0-9-]*)$/i.exec(text.slice(0, caret));
  if (!match) return undefined;
  const query = match[2] ?? "";
  const start = caret - query.length - 1;
  return { start, end: caret, query };
}

/** Saring daftar playbook berdasarkan kata kunci setelah `/`. */
export function filterPlaybooks(playbooks: Playbook[], query: string): Playbook[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return playbooks;
  return playbooks.filter(
    (pb) =>
      pb.slug.toLowerCase().includes(needle) ||
      pb.title.toLowerCase().includes(needle) ||
      (pb.description?.toLowerCase().includes(needle) ?? false),
  );
}

/** Ganti token `/slug` pada teks composer dengan isi prompt playbook, kembalikan teks baru & posisi kursor. */
export function applySlashPlaybook(
  text: string,
  match: SlashMatch,
  playbook: Pick<Playbook, "prompt">,
): { text: string; caret: number } {
  const before = text.slice(0, match.start);
  const after = text.slice(match.end).replace(/^[^\S\n]+/, "");
  const inserted = playbook.prompt;
  const joinAfter = after ? (inserted.endsWith("\n") || inserted.endsWith(" ") ? after : ` ${after}`) : "";
  const next = `${before}${inserted}${joinAfter}`;
  return { text: next, caret: before.length + inserted.length };
}

const SHORT_ROLE: Record<RoleId, string> = {
  qa: "QA",
  engineer: "Engineer",
  devops: "DevOps",
  uiux: "UI/UX",
  reviewer: "Reviewer",
};

/** Ringkasan satu baris rantai tahapan, mis. `Engineer → Reviewer → QA`. */
export function formatPipelineChain(steps: Array<{ role: RoleId }>): string {
  return steps.map((step) => SHORT_ROLE[step.role] ?? step.role).join(" → ");
}
