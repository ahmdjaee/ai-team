/** Aturan murni tab Report di halaman Project. Diuji `scripts/check-project-page.ts`. */
import type { Finding, ProjectReport } from "../api.ts";
import { ENGINE_SHORT } from "./engines.ts";
import { OPEN, stamp } from "./finding-presentation.ts";

export type ReportSection = "summary" | "findings";
export type ReportVerdict = "SIAP" | "SIAP DENGAN CATATAN" | "BELUM SIAP";

/** Kesimpulan rilis yang ditulis kurator di dokumen status project. */
export function reportVerdict(state: string): ReportVerdict | undefined {
  const match = /\*\*Kesimpulan:?\*\*:?\s*(SIAP DENGAN CATATAN|BELUM SIAP|SIAP)/i.exec(state);
  return match?.[1]?.toUpperCase() as ReportVerdict | undefined;
}

export const VERDICT_LABEL: Record<ReportVerdict, string> = {
  SIAP: "Siap rilis",
  "SIAP DENGAN CATATAN": "Siap dengan catatan",
  "BELUM SIAP": "Belum siap rilis",
};

/**
 * Bagian yang terbuka: `?section=findings`, atau tautan ke satu temuan (`?finding=F-012`) yang harus langsung
 * membuka papannya. Selain itu Ringkasan.
 */
export function resolveReportSection(search: URLSearchParams): ReportSection {
  return search.get("section") === "findings" || search.has("finding") ? "findings" : "summary";
}

/** Parameter URL setelah pindah bagian. Rujukan satu temuan dilepas saat kembali ke Ringkasan. */
export function withReportSection(search: URLSearchParams, next: ReportSection): URLSearchParams {
  const params = new URLSearchParams(search);
  if (next === "findings") params.set("section", "findings");
  else {
    params.delete("section");
    params.delete("finding");
  }
  return params;
}

/** "2 blocker, 8 major, dan 15 minor terbuka". */
export function openCountsText(counts: Record<string, number>): string {
  return `${counts.blocker ?? 0} blocker, ${counts.major ?? 0} major, dan ${counts.minor ?? 0} minor terbuka`;
}

/** Waktu di ujung kanan baris hasil. */
export function curatorStamp(curator: Pick<ProjectReport["curator"], "running" | "scheduledAt" | "lastRunAt">): string {
  if (curator.running) return "Kurator sedang merapikan report…";
  if (curator.scheduledAt) return `Kurasi otomatis dijadwalkan ${stamp(curator.scheduledAt)}`;
  return curator.lastRunAt ? `Diperbarui ${stamp(curator.lastRunAt)}` : "Belum pernah dikurasi";
}

/** Keterangan kurator di bawah kesimpulan: mesin, antrean, dan biaya. */
export function curatorDetails(curator: ProjectReport["curator"]): string {
  const parts = [curator.engine ? `Kurator di ${ENGINE_SHORT[curator.engine]}` : "Belum ada akun AI untuk kurator"];
  if (curator.pending > 0) parts.push(`${curator.pending} laporan belum dikurasi`);
  if (curator.inbox > 0) parts.push(`${curator.inbox} catatan memori menunggu`);
  if (curator.costUsd > 0) parts.push(`biaya kurator $${curator.costUsd.toFixed(4)}`);
  const text = parts.join(" · ");
  return curator.engine === "antigravity" ? `${text} (Gemini tidak melaporkan biaya)` : text;
}

/** Temuan yang tampil di Ringkasan. `active` sudah tanpa duplikat yang digabung. */
export function summaryFindings(active: readonly Finding[]): { blocking: Finding[]; retest: Finding[]; open: number } {
  const byId = (a: Finding, b: Finding) => a.id.localeCompare(b.id, undefined, { numeric: true });
  return {
    blocking: active.filter((finding) => finding.status === "open" && finding.severity === "blocker").sort(byId),
    retest: active.filter((finding) => finding.status === "needs_retest").sort(byId),
    open: active.filter((finding) => OPEN.includes(finding.status)).length,
  };
}

export type AreaRow = { area: string; open: number; retest: number; fixed: number };

/** Tabel "Per area": yang paling banyak masalah terbukanya di atas. Area yang isinya hanya temuan ditutup dilewati. */
export function areaRows(active: readonly Finding[]): AreaRow[] {
  const rows = new Map<string, AreaRow>();
  for (const finding of active) {
    const key = finding.status === "open" ? "open" : finding.status === "needs_retest" ? "retest" : finding.status === "fixed" ? "fixed" : undefined;
    if (!key) continue;
    const area = finding.area || "Tanpa area";
    const row = rows.get(area) ?? { area, open: 0, retest: 0, fixed: 0 };
    row[key] += 1;
    rows.set(area, row);
  }
  return [...rows.values()].sort((a, b) => b.open - a.open || b.retest - a.retest || a.area.localeCompare(b.area));
}
