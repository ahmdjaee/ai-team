import type { FindingSeverity } from "../api.ts";
import { SEVERITY_ORDER } from "./finding-board.ts";

/** "a", "a dan b", "a, b, dan c". */
function joinWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")}${items.length > 2 ? "," : ""} dan ${items.at(-1)}`;
}

/** Hitungan temuan terbuka di baris hasil laporan: "2 major dan 1 minor masih terbuka". */
export function openFindingsText(severities: readonly FindingSeverity[]): string {
  const parts = SEVERITY_ORDER.map((severity) => ({ severity, count: severities.filter((item) => item === severity).length }))
    .filter(({ count }) => count > 0)
    .map(({ severity, count }) => `${count} ${severity}`);
  return parts.length === 0 ? "Tidak ada temuan terbuka" : `${joinWords(parts)} masih terbuka`;
}

/** Hitungan temuan yang tidak lagi terbuka: "1 menunggu uji ulang · 3 selesai". Kosong kalau keduanya nol. */
export function settledFindingsText(waiting: number, done: number): string {
  return [waiting > 0 ? `${waiting} menunggu uji ulang` : "", done > 0 ? `${done} selesai` : ""].filter(Boolean).join(" · ");
}

/** Label saklar bagian laporan; temuan membawa hitungannya ("Temuan 3"). */
export function reportSectionLabel(section: "main" | "findings", findings: number): string {
  return section === "main" ? "Ringkasan" : `Temuan ${findings}`;
}

/** Sama dengan `plain` di server/recap.ts, yang membentuk `round.title`. */
const plain = (text: string): string => text.replace(/[*_`]/g, "").trim();

/**
 * Isi putaran tanpa heading pembuka yang sama dengan judulnya, karena judul itu sudah tampil di atasnya. Teks lain
 * tidak pernah dibuang.
 */
export function roundBodyWithoutTitle(body: string, title: string): string {
  const match = /^\s*#{1,2}[ \t]+([^\r\n]+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(body);
  return match && plain(match[1]!) === plain(title) ? body.slice(match[0].length) : body;
}
