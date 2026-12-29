/** Kelas bersama form Setelan project dan dialog project, supaya semua bagiannya tampil seragam. */
export const FORM_SECTION = "mt-10";
export const FORM_TITLE = "text-base font-semibold text-ink";
export const FORM_NOTE = "mt-1 text-[13px] leading-5 text-muted";

const INPUT_BASE =
  "w-full rounded-lg border border-line-strong bg-page px-3 text-ink outline-none transition-colors placeholder:text-faint focus:border-accent disabled:opacity-40";

export const FIELD_LABEL = "block text-[13px] font-medium text-ink";
export const FIELD_INPUT = `mt-1.5 h-9 text-sm ${INPUT_BASE}`;
/** Untuk path, URL koneksi, token, dan id. */
export const FIELD_INPUT_MONO = `mt-1.5 h-9 font-mono text-[13px] ${INPUT_BASE}`;
export const FIELD_TEXTAREA = `mt-1.5 resize-y py-2 text-sm leading-relaxed ${INPUT_BASE}`;
export const FIELD_HELP = "mt-1.5 block text-xs text-faint";

/** Baris saklar: keterangan di kiri, `Switch` di kanan, bergaris tipis atas dan bawah. */
export const SWITCH_ROW = "flex items-center justify-between gap-4 border-y border-line py-3";

export function noticeClass(tone: "ok" | "err"): string {
  return `rounded-lg px-3 py-2 text-xs ${tone === "ok" ? "bg-tag-green text-tag-green-ink" : "bg-tag-red text-tag-red-ink"}`;
}
