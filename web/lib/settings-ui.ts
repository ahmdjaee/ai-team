/** Kelas bersama halaman Pengaturan: daftar bergaris tipis, isian form, dan tombol teks. */

/** Daftar baris bergaris tipis, tanpa kotak. */
export const LINE_LIST = "divide-y divide-line border-y border-line";

/** Kalimat penjelasan di awal tab. */
export const LEAD = "text-sm leading-[22px] text-muted";

export const SECTION_TITLE = "text-base font-semibold text-ink";

export const TAG = "inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-medium";

/** Aksi sekunder di ujung baris. Marginnya negatif supaya teksnya, bukan bantalannya, yang rata tepi kolom. */
export const TEXT_BUTTON =
  "-mx-2 shrink-0 rounded-md px-2 py-1 text-[13px] font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 disabled:pointer-events-none disabled:opacity-40";

/** Jarak antar-`TEXT_BUTTON` dan tombol biasa di ujung baris. */
export const ROW_ACTIONS = "flex shrink-0 flex-wrap items-center gap-5";

export const FIELD_LABEL = "block text-[13px] font-medium text-ink";

const FIELD_BOX =
  "w-full rounded-lg border border-line-strong bg-raised px-3 text-[13px] text-ink outline-none placeholder:text-faint focus:border-accent disabled:opacity-50";

export const FIELD = `${FIELD_BOX} h-9`;
export const TEXTAREA = `${FIELD_BOX} resize-y py-2 leading-relaxed`;

export const ERROR_NOTE = "rounded-lg bg-tag-red px-3 py-2 text-[13px] text-tag-red-ink";
export const SUCCESS_NOTE = "rounded-lg bg-tag-green px-3 py-2 text-[13px] text-tag-green-ink";
