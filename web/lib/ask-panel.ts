export const ASK_DEFAULT_WIDTH = 360;
export const ASK_MIN_WIDTH = 280;
/** Bawaan sebelum redesign. Lebar selalu disimpan, jadi nilai ini berarti belum pernah diatur sendiri. */
const PREVIOUS_DEFAULT_WIDTH = 352;

/** Jepit lebar panel; sisakan ruang untuk isi tugas, berapa pun lebar layarnya. */
export function clampAskWidth(value: number, windowWidth: number): number {
  const max = Math.max(ASK_MIN_WIDTH, Math.min(900, windowWidth - 420));
  return Math.max(ASK_MIN_WIDTH, Math.min(max, Math.round(value)));
}

/** Lebar awal dari nilai yang tersimpan di browser. */
export function storedAskWidth(raw: string | null): number {
  const stored = Number(raw);
  if (!Number.isFinite(stored) || stored < ASK_MIN_WIDTH || stored === PREVIOUS_DEFAULT_WIDTH) return ASK_DEFAULT_WIDTH;
  return stored;
}
