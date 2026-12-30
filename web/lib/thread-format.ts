/** Teks kecil di alur chat: jam balasan, ringkasan langkah, dan baris penutup giliran. Murni, diuji `scripts/check-task-chat.tsx`. */
import { formatElapsed, formatTokens } from "../activity.ts";
import type { StoredEvent } from "../api.ts";
import { eventKey, type ProcessSummary } from "../thread-items.ts";

/** Jam setempat bergaya Indonesia: `14.02`. Kosong kalau waktunya tidak diketahui. */
export function formatClock(ts: string | undefined): string {
  const date = new Date(ts ?? "");
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}.${String(date.getMinutes()).padStart(2, "0")}`;
}

/** Waktu event pembuka tiap grup bot, menurut key grupnya (`g-<key event>`, lihat `threadItems`). */
export function groupTimes(events: readonly StoredEvent[]): Map<string, string> {
  const times = new Map<string, string>();
  for (const event of events) if (event.ts) times.set(`g-${eventKey(event)}`, event.ts);
  return times;
}

/** Baris ringkas aktivitas: `17 langkah · 3 mnt 14 dtk`; selama berjalan, langkah yang sedang dikerjakan. */
export function formatProcessLine(summary: ProcessSummary, steps: number): string {
  if (summary.state === "running") return summary.label;
  const prefix = summary.state === "stopped" ? "Dihentikan" : summary.state === "failed" ? "Gagal" : undefined;
  const duration = summary.durationMs !== undefined && summary.durationMs >= 1_000 ? formatElapsed(summary.durationMs) : undefined;
  return [prefix, `${steps} langkah`, duration].filter(Boolean).join(" · ");
}

/** Baris penutup giliran: hasil, putaran, lama, token, dan biaya. */
export function formatResultLine(event: Extract<StoredEvent, { type: "result" }>): string {
  const outcome = event.interrupted ? "Dihentikan" : event.isError ? `Gagal (${event.subtype})` : "Selesai";
  return [
    outcome,
    event.background ? "dimulai agen sendiri" : undefined,
    `${event.numTurns} putaran`,
    formatElapsed(event.durationMs),
    event.tokens !== undefined ? `${formatTokens(event.tokens)} token` : undefined,
    // costUsd = total berjalan sesi; event lama belum punya biaya per turn.
    event.turnCostUsd !== undefined
      ? `$${event.turnCostUsd.toFixed(4)}`
      : event.costUsd !== undefined
        ? `total sesi $${event.costUsd.toFixed(4)}`
        : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}
