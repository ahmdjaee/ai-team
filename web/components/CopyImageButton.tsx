import { useState } from "react";
import { copyImageFromUrl } from "../lib/clipboard.ts";

export function CopyImageButton({ src, compact = false }: { src: string; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void copyImageFromUrl(src).then((ok) => {
          setState(ok ? "done" : "error");
          setTimeout(() => setState("idle"), 1600);
        });
      }}
      title="Salin gambar ke clipboard"
      className={`absolute top-1.5 right-1.5 rounded-md border border-line-strong bg-raised/90 ${compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[10.5px]"} font-medium text-ink opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-hover`}
    >
      {state === "done" ? "Tersalin" : state === "error" ? "Gagal" : compact ? "Salin" : "Salin gambar"}
    </button>
  );
}
