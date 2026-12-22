import { memo, useEffect, useRef, useState, type RefObject } from "react";
import type { DiffFileEntry, DiffFileMeta } from "../../lib/splitDiff.ts";
import DiffBody from "./DiffBody.tsx";
import { cardId, SOURCE_BADGE, STATUS_BADGE } from "./status.ts";

/** Lima kotak hijau/merah ala GitHub: proporsi tambah vs hapus. */
function ChangeBar({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const green = total === 0 ? 0 : Math.max(additions > 0 ? 1 : 0, Math.min(5, Math.round((5 * additions) / total)));
  const red = total === 0 ? 0 : 5 - green;
  return (
    <span className="flex gap-0.5" aria-hidden>
      {Array.from({ length: 5 }, (_, i) => (
        <span
          key={i}
          className={`size-2 rounded-[1px] ${i < green ? "bg-tag-green-ink" : i < green + red ? "bg-tag-red-ink" : "bg-line-strong"}`}
        />
      ))}
    </span>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col items-center gap-2 px-4 py-5 text-center text-[13px] text-muted">{children}</div>;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export const DiffFileCard = memo(function DiffFileCard({
  meta,
  entry,
  loading,
  error,
  mode,
  collapsed,
  scrollRoot,
  onToggle,
  onNeedLoad,
}: {
  meta: DiffFileMeta;
  entry?: DiffFileEntry;
  loading: boolean;
  error?: string;
  mode: "unified" | "split";
  collapsed: boolean;
  scrollRoot: RefObject<HTMLDivElement | null>;
  onToggle: (key: string) => void;
  onNeedLoad: (meta: DiffFileMeta) => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const activeMeta = entry ?? meta;
  const status = STATUS_BADGE[activeMeta.status];
  const source = SOURCE_BADGE[activeMeta.source];
  const needsFetch = !collapsed && !entry && !loading && !error && !meta.binary && !meta.tooLargeBytes;

  // Muat patch hanya ketika kartu terbuka DAN mendekati area pandang.
  useEffect(() => {
    if (!needsFetch) return;
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      onNeedLoad(meta);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          observer.disconnect();
          onNeedLoad(meta);
        }
      },
      { root: scrollRoot.current, rootMargin: "500px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [needsFetch, meta, scrollRoot, onNeedLoad]);

  const copyPath = () => {
    void navigator.clipboard
      ?.writeText(activeMeta.path)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  let body: React.ReactNode = null;
  if (!collapsed) {
    if (activeMeta.binary) {
      body = <Notice>File biner tidak ditampilkan</Notice>;
    } else if (activeMeta.tooLargeBytes) {
      body = (
        <Notice>
          <span>File terlalu besar ({formatBytes(activeMeta.tooLargeBytes)}) untuk ditampilkan sebagai diff</span>
        </Notice>
      );
    } else if (error) {
      body = (
        <Notice>
          <span>Gagal memuat diff: {error}</span>
          <button
            type="button"
            onClick={() => onNeedLoad(meta)}
            className="rounded-md border border-line-strong px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
          >
            Coba lagi
          </button>
        </Notice>
      );
    } else if (!entry) {
      body = <Notice>{loading ? "Memuat diff…" : "Menunggu masuk layar…"}</Notice>;
    } else if (entry.hunks.length === 0) {
      body = (
        <Notice>
          {entry.status === "R" ? "Nama file diubah, isi sama. Tidak ada perubahan baris." : "Tidak ada perubahan baris."}
        </Notice>
      );
    } else {
      body = <DiffBody entry={entry} mode={mode} scrollRoot={scrollRoot} />;
    }
  }

  return (
    <section
      ref={sectionRef}
      id={cardId(meta)}
      data-diff-card={meta.key}
      className="scroll-mt-3 overflow-hidden rounded-lg border border-line bg-page"
    >
      <header className="sticky top-0 z-10 flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-panel px-3 py-1.5">
        <button
          type="button"
          onClick={() => onToggle(meta.key)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Buka ${activeMeta.path}` : `Ciutkan ${activeMeta.path}`}
          className="flex min-w-[8rem] flex-1 items-center gap-2 text-left hover:opacity-85"
        >
          <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded text-xs text-muted">
            {collapsed ? "▸" : "▾"}
          </span>
          <span
            title={status.title}
            className={`flex size-[18px] shrink-0 items-center justify-center rounded font-mono text-[11px] font-semibold ${status.className}`}
          >
            {status.label}
          </span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-ink" title={activeMeta.path}>
            {activeMeta.oldPath ? `${activeMeta.oldPath}  →  ${activeMeta.path}` : activeMeta.path}
          </span>
        </button>
        <span className={`shrink-0 rounded px-1.5 py-px text-[11px] font-medium ${source.className}`}>{source.label}</span>
        <button
          type="button"
          onClick={copyPath}
          className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-hover hover:text-ink"
        >
          {copied ? "Tersalin" : "Salin path"}
        </button>
        <span className="ml-auto flex shrink-0 items-center gap-2 font-mono text-xs font-medium">
          {activeMeta.additions > 0 && <span className="text-tag-green-ink">+{activeMeta.additions}</span>}
          {activeMeta.deletions > 0 && <span className="text-tag-red-ink">−{activeMeta.deletions}</span>}
          <ChangeBar additions={activeMeta.additions} deletions={activeMeta.deletions} />
        </span>
      </header>
      {body}
    </section>
  );
});
