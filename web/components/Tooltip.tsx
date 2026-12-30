import { cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type AriaAttributes, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { placeTooltip, type TooltipSide } from "../lib/tooltip.ts";

/**
 * Keterangan singkat untuk tombol ikon tanpa label teks. Muncul saat disorot tetikus atau difokus lewat papan ketik;
 * hilang saat Esc, blur, tetikus keluar, atau pemicunya ditekan. Dirender di `body` dengan posisi tetap, jadi tidak
 * terpotong `overflow`, dan pindah ke sisi seberang kalau ruangnya kurang.
 *
 * ```tsx
 * <Tooltip label="Project baru" side="right">
 *   <button type="button" onClick={…}><PlusIcon /></button>
 * </Tooltip>
 * ```
 *
 * - `label` ikut menjadi `aria-label` anak kalau anak belum punya. Kalau teks tooltip berubah-ubah ("Kotak Masuk ·
 *   3 belum dibaca") atau anak punya teks sendiri, isi `aria-label` anak supaya nama aksesibelnya tetap.
 * - Anaknya satu elemen yang meneruskan `aria-*` ke DOM: elemen HTML, `Button`, atau `Link`. Jangan beri `title` juga,
 *   nanti muncul dua keterangan.
 * - Pembungkusnya `display: contents`: tata letak flex/grid dan `gap` tidak berubah, tetapi `space-x-*` dan pemilih
 *   anak langsung (`[&>button]`) dari induk tidak mengenai anak.
 */
export function Tooltip({
  label,
  side = "top",
  children,
}: {
  label: string;
  side?: TooltipSide;
  children: ReactElement<AriaAttributes>;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const wrapper = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();

  const hide = useCallback(() => {
    setOpen(false);
    setPosition(undefined);
  }, []);

  const reposition = useCallback(() => {
    // Pembungkus `display: contents` tidak punya kotak sendiri, jadi yang diukur anaknya.
    const anchor = wrapper.current?.firstElementChild?.getBoundingClientRect();
    const popup = bubble.current;
    if (!anchor || !popup) return;
    setPosition(
      placeTooltip(
        anchor,
        { width: popup.offsetWidth, height: popup.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        side,
      ),
    );
  }, [side]);

  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, label, reposition]);

  useEffect(() => {
    if (!open) return;
    // Esc tidak ditahan: dialog atau pintasan di belakangnya tetap menerimanya.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, hide, reposition]);

  const own = children.props;
  const named = own["aria-label"] !== undefined || own["aria-labelledby"] !== undefined;
  const describes = open && named && own["aria-label"] !== label;

  return (
    <>
      {/* Event React juga naik dari portal (mis. daftar Select), jadi hanya yang berasal dari DOM anak yang dihitung. */}
      <span
        ref={wrapper}
        className="contents"
        onPointerOver={(event) => {
          if (event.pointerType !== "touch" && event.currentTarget.contains(event.target as Node)) setOpen(true);
        }}
        onPointerOut={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) hide();
        }}
        onPointerDown={hide}
        onFocus={(event) => {
          if (event.currentTarget.contains(event.target) && event.target.matches(":focus-visible")) setOpen(true);
        }}
        onBlur={hide}
      >
        {cloneElement(children, {
          ...(named ? {} : { "aria-label": label }),
          ...(describes ? { "aria-describedby": [own["aria-describedby"], id].filter(Boolean).join(" ") } : {}),
        })}
      </span>
      {open &&
        createPortal(
          <div
            ref={bubble}
            id={id}
            role="tooltip"
            style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? "visible" : "hidden" }}
            className="pointer-events-none fixed z-[60] w-max max-w-72 rounded-md bg-ink px-2 py-[5px] text-[11px] font-medium text-page shadow-lg shadow-black/20"
          >
            {label}
          </div>,
          document.body,
        )}
    </>
  );
}
