/** Penempatan gelembung tooltip (`web/components/Tooltip.tsx`), dihitung tanpa DOM supaya bisa diuji. */

export type TooltipSide = "right" | "top" | "bottom";

type Box = { left: number; top: number; width: number; height: number };
type Size = { width: number; height: number };

/** Jarak gelembung dari elemen pemicu. */
export const TOOLTIP_GAP = 6;
/** Jarak minimum gelembung dari tepi jendela. */
export const TOOLTIP_EDGE = 8;

/**
 * Posisi kiri-atas gelembung terhadap jendela. Gelembung berada di tengah sisi yang diminta, pindah ke sisi
 * seberangnya kalau tidak muat di sana tetapi muat di seberang, lalu digeser supaya tidak keluar jendela.
 */
export function placeTooltip(anchor: Box, bubble: Size, viewport: Size, side: TooltipSide): { left: number; top: number } {
  const clamp = (value: number, size: number, limit: number) => Math.max(TOOLTIP_EDGE, Math.min(value, limit - size - TOOLTIP_EDGE));
  const pick = (before: number, after: number, size: number, limit: number, preferAfter: boolean) => {
    const beforeFits = before >= TOOLTIP_EDGE;
    const afterFits = after + size <= limit - TOOLTIP_EDGE;
    if (preferAfter) return afterFits || !beforeFits ? after : before;
    return beforeFits || !afterFits ? before : after;
  };

  let left = anchor.left + (anchor.width - bubble.width) / 2;
  let top = anchor.top + (anchor.height - bubble.height) / 2;
  if (side === "right") {
    left = pick(anchor.left - TOOLTIP_GAP - bubble.width, anchor.left + anchor.width + TOOLTIP_GAP, bubble.width, viewport.width, true);
  } else {
    top = pick(
      anchor.top - TOOLTIP_GAP - bubble.height,
      anchor.top + anchor.height + TOOLTIP_GAP,
      bubble.height,
      viewport.height,
      side === "bottom",
    );
  }
  return {
    left: Math.round(clamp(left, bubble.width, viewport.width)),
    top: Math.round(clamp(top, bubble.height, viewport.height)),
  };
}
