import { useCallback, useEffect, useRef, useState } from "react";
import { CollapseIcon, ExpandIcon } from "./SidebarIcons.tsx";
import { Tooltip } from "./Tooltip.tsx";

const HIGHER_OVERLAY_SELECTOR = '[aria-modal="true"], [role="listbox"]';

/**
 * State layar penuh dalam jendela (fixed inset-0 z-40) agar konsisten di browser maupun Tauri desktop.
 * Tombol Esc menutup layar penuh, selama tidak ada dialog/dropdown di atasnya dan event belum dipakai
 * (mis. saat pengguna sedang memegang kendali browser di LiveView).
 */
export function useFullscreen(): [boolean, () => void] {
  const [fullscreen, setFullscreen] = useState(false);
  const toggle = useCallback(() => setFullscreen((value) => !value), []);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector(HIGHER_OVERLAY_SELECTOR) !== null) return;
      event.preventDefault();
      setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  // Tombolnya berpindah antara baris alat dan lapisan layar penuh, jadi fokus papan ketik diantar ke tombol yang baru.
  const previous = useRef(fullscreen);
  useEffect(() => {
    if (previous.current === fullscreen) return;
    previous.current = fullscreen;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-fullscreen-toggle]")?.focus();
  }, [fullscreen]);

  return [fullscreen, toggle];
}

export function FullscreenButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const label = active ? "Keluar dari layar penuh" : "Layar penuh";
  return (
    <Tooltip label={active ? `${label} (Esc)` : label} side="bottom">
      <button
        type="button"
        data-fullscreen-toggle
        onClick={onToggle}
        aria-label={label}
        aria-pressed={active}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        {active ? <CollapseIcon /> : <ExpandIcon />}
      </button>
    </Tooltip>
  );
}
