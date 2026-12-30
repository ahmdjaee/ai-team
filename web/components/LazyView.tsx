import { Component, Suspense, type ReactNode } from "react";
import { loadErrorText } from "../lib/load-error.ts";
import { Button } from "./Button.tsx";

/** Menahan kegagalan di satu bagian halaman, supaya sidebar dan bagian lain tetap bisa dipakai. */
class LoadBoundary extends Component<{ children: ReactNode }, { error?: unknown; failed: boolean }> {
  override state: { error?: unknown; failed: boolean } = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const { title, detail } = loadErrorText(this.state.error);
    return (
      <div role="alert" data-load-error className="flex h-full min-h-40 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 p-6 text-center">
        <p className="text-[13px] font-medium text-ink">{title}</p>
        <p className="max-w-sm break-words text-xs leading-5 text-muted">{detail}</p>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => window.location.reload()}>
          Muat ulang
        </Button>
      </div>
    );
  }
}

/**
 * Bagian yang diunduh saat dibuka (`lazy`). Pakai ini, bukan `Suspense` langsung: unduhan yang gagal tanpa penahan
 * mengosongkan seluruh app. Beri `key` yang berubah kalau isinya bisa berganti tanpa dilepas (mis. tab), supaya
 * kegagalan satu tab tidak menutupi tab lain.
 */
export function LazyView({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  return (
    <LoadBoundary>
      <Suspense fallback={fallback}>{children}</Suspense>
    </LoadBoundary>
  );
}
