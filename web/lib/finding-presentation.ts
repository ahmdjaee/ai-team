import type { FindingSeverity, FindingStatus } from "../api.ts";

export const SEVERITY_STYLE: Record<FindingSeverity, string> = {
  blocker: "bg-tag-red text-tag-red-ink",
  major: "bg-tag-orange text-tag-orange-ink",
  minor: "bg-tag-gray text-tag-gray-ink",
};

export const STATUS_STYLE: Record<FindingStatus, string> = {
  open: "bg-tag-red text-tag-red-ink",
  needs_retest: "bg-tag-yellow text-tag-yellow-ink",
  fixed: "bg-tag-green text-tag-green-ink",
  wontfix: "bg-tag-gray text-tag-gray-ink",
  invalid: "bg-hover text-muted",
};

export const STATUS_LABEL: Record<FindingStatus, string> = {
  open: "terbuka",
  needs_retest: "perlu uji ulang",
  fixed: "diperbaiki",
  wontfix: "tidak diperbaiki",
  invalid: "bukan masalah",
};

export const OPEN: FindingStatus[] = ["open", "needs_retest"];
export const STATUSES: FindingStatus[] = ["open", "needs_retest", "fixed", "wontfix", "invalid"];
export function stamp(iso?: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
