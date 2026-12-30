/** Nama hari dan tanggal pendek Bahasa Indonesia, tanpa bergantung pada data locale mesin. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** Tengah malam waktu setempat (ms epoch), pembeda satu hari dengan hari lain. */
export function startOfDay(ms: number): number {
  const date = new Date(ms);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Hari ini", "Kemarin", lalu "27 Des" (dengan tahun kalau bukan tahun ini). Waktu di masa depan dihitung hari ini. */
export function dayLabel(ms: number, now: number): string {
  if (!Number.isFinite(ms)) return "Tanpa tanggal";
  const today = new Date(now);
  const day = startOfDay(ms);
  if (day >= startOfDay(now)) return "Hari ini";
  if (day === new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime()) return "Kemarin";
  const date = new Date(ms);
  const year = date.getFullYear() === today.getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year}`;
}

/** Kunci tanggal dari server (`2026-12-21`) → "21 Des". Tidak lewat `Date`, jadi tidak bergeser oleh zona waktu. */
export function shortDate(key: string): string {
  const match = /^\d{4}-(\d{2})-(\d{2})/.exec(key);
  const month = match && MONTHS[Number(match[1]) - 1];
  return match && month ? `${Number(match[2])} ${month}` : key;
}
