/** Jarak maksimum dari dasar (px) agar guliran ke bawah menempel kembali ke dasar. */
export const RE_STICK_THRESHOLD = 24;

/** Jarak dari dasar (px) untuk menyembunyikan tombol "Pesan baru ↓" saat sudah dekat dasar. */
export const NEAR_BOTTOM_THRESHOLD = 80;

export type ScrollMetrics = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
};

export type StickUpdate = {
  stick: boolean;
  atBottom: boolean;
};

/**
 * Menentukan status auto-follow dasar (`stick`) setelah event scroll.
 *
 * - Begitu posisi bergerak ke atas walau sedikit (> 1px), `stick` langsung `false`
 *   meskipun masih di dekat dasar — mencegah layar ditarik paksa balik ke bawah saat
 *   pengguna mulai drag/hold scrollbar atau scroll perlahan ke atas.
 * - Selama pointer/sentuhan masih ditahan (`holding`), `stick` tidak diaktifkan ulang.
 * - `stick` baru aktif kembali ketika pengguna menggulir ke bawah hingga `distance <= RE_STICK_THRESHOLD`.
 */
export function nextStickState(input: {
  metrics: ScrollMetrics;
  prevScrollTop: number;
  prevStick: boolean;
  holding: boolean;
}): StickUpdate {
  const { metrics, prevScrollTop, prevStick, holding } = input;
  const distance = Math.max(0, metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight);
  const movedUp = metrics.scrollTop < prevScrollTop - 1;
  const atBottom = distance <= NEAR_BOTTOM_THRESHOLD;

  if (movedUp) {
    return { stick: false, atBottom: false };
  }
  if (holding) {
    return { stick: false, atBottom };
  }
  if (distance <= RE_STICK_THRESHOLD) {
    return { stick: true, atBottom: true };
  }
  return { stick: prevStick && distance <= RE_STICK_THRESHOLD, atBottom };
}

/** Hitung posisi `scrollTop` baru setelah riwayat lama disisipkan di atas agar bacaan tidak melompat. */
export function restorePrependScrollTop(anchor: { scrollTop: number; scrollHeight: number }, nextScrollHeight: number): number {
  const delta = nextScrollHeight - anchor.scrollHeight;
  return delta > 0 ? anchor.scrollTop + delta : anchor.scrollTop;
}
