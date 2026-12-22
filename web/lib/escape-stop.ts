/**
 * Esc menghentikan giliran yang sedang berjalan (sama seperti tombol Stop), tapi hanya kalau Esc itu tidak
 * dimaksudkan untuk hal lain: menutup daftar pilihan, dialog, atau panel Tanya; membatalkan sunting judul;
 * atau memilih kata di IME.
 */
export type EscapeStopInput = {
  key: string;
  /** Giliran sedang berjalan (bekerja, bersiap, atau menunggu keputusan). */
  busy: boolean;
  defaultPrevented: boolean;
  isComposing: boolean;
  repeat: boolean;
  /** Ada Ctrl/Cmd/Alt/Shift yang ditahan. */
  modified: boolean;
  /** Ada lapisan yang akan memakai Esc: dialog modal, daftar pilihan terbuka, panel Tanya, sunting judul. */
  overlayOpen: boolean;
};

export function shouldStopOnEscape(input: EscapeStopInput): boolean {
  return (
    input.key === "Escape" &&
    input.busy &&
    !input.defaultPrevented &&
    !input.isComposing &&
    !input.repeat &&
    !input.modified &&
    !input.overlayOpen
  );
}

/** Dialog modal, daftar pilihan, atau panel layar penuh yang memakai Esc lebih dulu sebelum tombol Stop. */
export const OVERLAY_SELECTOR = '[aria-modal="true"], [role="listbox"], [data-fullscreen="true"]';
