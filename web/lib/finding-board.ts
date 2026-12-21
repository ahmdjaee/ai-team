import type { Finding, FindingSeverity, FindingStatus } from "../api.ts";

export type LaneStatus = "open" | "needs_retest" | "fixed" | "wontfix";
export type BoardOrder = "severity" | "recent";

export const SEVERITY_ORDER: readonly FindingSeverity[] = ["blocker", "major", "minor"];

export const laneOf = (item: Pick<Finding, "status">): LaneStatus =>
  item.status === "invalid" ? "wontfix" : item.status;

export const actionable = (item: Pick<Finding, "status">): boolean =>
  item.status === "open" || item.status === "needs_retest";

export function filterAndSortFindings(
  findings: readonly Finding[],
  opts: { query: string; area: string; level: string; order: BoardOrder },
): Finding[] {
  const needle = opts.query.toLowerCase().trim();
  return findings
    .filter(
      (item) =>
        (!opts.area || item.area === opts.area) &&
        (!opts.level || item.severity === opts.level) &&
        (item.id + " " + item.title).toLowerCase().includes(needle),
    )
    .sort(
      (a, b) =>
        (opts.order === "recent"
          ? b.updatedAt.localeCompare(a.updatedAt)
          : SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)) ||
        a.id.localeCompare(b.id),
    );
}

export function summarizeBoard(findings: readonly Finding[], selectedCount = 0): string {
  const open = findings.filter((item) => item.status === "open");
  const retest = findings.filter((item) => item.status === "needs_retest");
  const blockers = open.filter((item) => item.severity === "blocker").length;
  const parts: string[] = [];
  if (open.length > 0) parts.push(`${open.length} terbuka`);
  if (retest.length > 0) parts.push(`${retest.length} uji ulang`);
  if (blockers > 0) parts.push(`${blockers} blocker`);
  if (selectedCount > 0) parts.push(`${selectedCount} dipilih`);
  if (parts.length === 0) return findings.length ? `${findings.length} selesai` : "Belum ada temuan";
  return parts.join(" · ");
}

export function findingCommand(items: readonly Pick<Finding, "id" | "status">[]): string {
  const prefix = items[0]?.status === "needs_retest" ? "Uji ulang temuan " : "Fix temuan ";
  return prefix + items.map((item) => item.id).join(", ");
}

export function statusMetaLabel(item: Finding, relativeAge: string): string {
  if (item.status === "invalid") return "Bukan masalah";
  if (item.status === "wontfix") return "Tidak diperbaiki";
  if (item.status === "fixed" && item.lastVerifiedAt) return "Lolos uji ulang";
  if (item.reopenedAt && item.status === "open") return "Regresi";
  const taskCount = new Set(item.occurrences.map((o) => o.taskId)).size;
  return `${taskCount} tugas · ${relativeAge}`;
}
