/** Aturan murni halaman Analitik: periode, format biaya, dan ukuran batang grafik. Diuji `check-analytics.ts`. */
import type { DailyTrendPoint } from "../../server/analytics.ts";

export type PeriodTab = "7" | "30" | "90" | "all";

export const PERIOD_TABS: readonly { id: PeriodTab; label: string }[] = [
  { id: "7", label: "7 hari" },
  { id: "30", label: "30 hari" },
  { id: "90", label: "90 hari" },
  { id: "all", label: "Semua" },
];

/** Jumlah hari untuk `api.usageAnalytics`; 0 berarti seluruh riwayat. */
export function periodDays(tab: PeriodTab): number {
  return tab === "all" ? 0 : Number(tab);
}

/** Dua desimal mulai $1, supaya "$1.590" tidak terbaca seribu lebih; di bawahnya lebih rinci. */
export function usd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value >= 0.1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(4)}`;
}

export function sharePercent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}

/** Hari dengan biaya tertinggi (yang pertama kalau seri), atau `undefined` kalau semuanya nol. */
export function peakDay(daily: readonly DailyTrendPoint[]): DailyTrendPoint | undefined {
  let peak: DailyTrendPoint | undefined;
  for (const point of daily) if (point.costUsd > (peak?.costUsd ?? 0)) peak = point;
  return peak;
}

/** Tinggi batang dalam persen. Hari berbiaya kecil tetap terlihat, hari kosong tinggal garis tipis. */
export function barHeight(costUsd: number, peakUsd: number): number {
  return costUsd > 0 && peakUsd > 0 ? Math.max(6, Math.round((costUsd / peakUsd) * 100)) : 2;
}
