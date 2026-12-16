import { useCallback, useEffect, useState } from "react";
import { CollapseIcon, ExpandIcon } from "./SidebarIcons.tsx";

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

  return [fullscreen, toggle];
}

export function FullscreenButton({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const label = active ? "Keluar dari layar penuh" : "Layar penuh";
  return (
    <button
      type="button"
      data-fullscreen-toggle
      onClick={onToggle}
      aria-label={label}
      aria-pressed={active}
      title={active ? `${label} (Esc)` : label}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line-strong text-muted transition-colors hover:bg-hover hover:text-ink"
    >
      {active ? <CollapseIcon /> : <ExpandIcon />}
    </button>
  );
}
