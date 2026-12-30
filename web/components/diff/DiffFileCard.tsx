import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { lineKey, type DiffComment } from "../../lib/diff-comments.ts";
import type { DiffFileEntry, DiffFileMeta } from "../../lib/splitDiff.ts";
import { Button } from "../Button.tsx";
import { ChevronDownIcon, ChevronRightIcon } from "../SidebarIcons.tsx";
import DiffBody, { type DiffLineTarget } from "./DiffBody.tsx";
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
  comments,
  activeDraftLine,
  onStartComment,
  onSaveComment,
  onCancelComment,
  onDeleteComment,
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
  comments?: DiffComment[];
  activeDraftLine?: DiffLineTarget;
  onStartComment?: (path: string, target: DiffLineTarget) => void;
  onSaveComment?: (path: string, target: DiffLineTarget, body: string) => void;
  onCancelComment?: () => void;
  onDeleteComment?: (id: string) => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const [draftBody, setDraftBody] = useState("");
  const activeMeta = entry ?? meta;
  const status = STATUS_BADGE[activeMeta.status];
  const source = SOURCE_BADGE[activeMeta.source];
  const needsFetch = !collapsed && !entry && !loading && !error && !meta.binary && !meta.tooLargeBytes;

  useEffect(() => {
    setDraftBody("");
  }, [activeDraftLine?.side, activeDraftLine?.line, activeMeta.path]);

  const commentedLines = useMemo(() => {
    if (!comments || comments.length === 0) return undefined;
    return new Set(comments.map((item) => lineKey(item.side, item.line)));
  }, [comments]);

  const handleSelectLine = useCallback(
    (target: DiffLineTarget) => {
      onStartComment?.(activeMeta.path, target);
    },
    [onStartComment, activeMeta.path],
  );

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
      body = (
        <DiffBody
          entry={entry}
          mode={mode}
          scrollRoot={scrollRoot}
          commentedLines={commentedLines}
          onSelectLine={onStartComment ? handleSelectLine : undefined}
        />
      );
    }
  }

  const submitComment = () => {
    const trimmed = draftBody.trim();
    if (!trimmed || !activeDraftLine || !onSaveComment) return;
    onSaveComment(activeMeta.path, activeDraftLine, trimmed);
    setDraftBody("");
  };

  // Kartu tertutup tanpa catatan hanya berupa kepala berkas, tanpa bingkai kosong di bawahnya.
  const hasContent = !collapsed || Boolean(activeDraftLine && onSaveComment) || Boolean(comments && comments.length > 0);

  return (
    <section
      ref={sectionRef}
      id={cardId(meta)}
      data-diff-card={meta.key}
      className="min-w-0"
    >
      <header className="sticky top-0 z-10 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 bg-page py-1.5">
        <button
          type="button"
          onClick={() => onToggle(meta.key)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Buka ${activeMeta.path}` : `Ciutkan ${activeMeta.path}`}
          className="flex min-w-[8rem] flex-1 items-center gap-2 text-left hover:opacity-85"
        >
          <span className="shrink-0 text-faint">{collapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}</span>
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
        {comments && comments.length > 0 && (
          <span className="shrink-0 rounded bg-accent-soft px-1.5 py-px text-[11px] font-medium text-accent-ink">
            {comments.length} catatan
          </span>
        )}
        <span className="shrink-0 text-[11px] text-faint">{source.label}</span>
        <button
          type="button"
          onClick={copyPath}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink hover:bg-hover"
        >
          {copied ? "Tersalin" : "Salin path"}
        </button>
        <span className="flex shrink-0 items-center gap-2 font-mono text-xs font-medium">
          {activeMeta.additions > 0 && <span className="text-tag-green-ink">+{activeMeta.additions}</span>}
          {activeMeta.deletions > 0 && <span className="text-tag-red-ink">−{activeMeta.deletions}</span>}
          <ChangeBar additions={activeMeta.additions} deletions={activeMeta.deletions} />
        </span>
      </header>
      {hasContent && (
        <div className="overflow-hidden rounded-lg border border-line bg-page">
          {activeDraftLine && onSaveComment && (
            <div data-diff-comment-editor className="border-b border-line bg-sunken/70 px-3.5 py-2.5 text-xs">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold text-ink">
                  {activeMeta.path}:{activeDraftLine.line}
                </span>
                <span className="rounded bg-hover px-1.5 py-0.5 text-[10.5px] text-muted">
                  {activeDraftLine.side === "old" ? "baris lama" : "baris baru"}
                </span>
                {activeDraftLine.code.trim() && (
                  <code className="min-w-0 flex-1 truncate rounded bg-page px-1.5 py-0.5 font-mono text-[11px] text-muted">
                    {activeDraftLine.code.trim()}
                  </code>
                )}
              </div>
              <textarea
                autoFocus
                rows={2}
                value={draftBody}
                onChange={(event) => setDraftBody(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    onCancelComment?.();
                  } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    submitComment();
                  }
                }}
                placeholder="Tulis catatan review untuk baris ini… (Ctrl+Enter untuk simpan)"
                className="w-full resize-y rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-faint focus:border-accent"
              />
              <div className="mt-2 flex items-center justify-end gap-1.5">
                <Button type="button" variant="ghost" size="xs" onClick={onCancelComment}>
                  Batal
                </Button>
                <Button type="button" size="xs" disabled={!draftBody.trim()} onClick={submitComment}>
                  Simpan catatan
                </Button>
              </div>
            </div>
          )}
          {comments && comments.length > 0 && (
            <div data-diff-file-comments className="divide-y divide-line border-b border-line bg-panel/50 text-[11px]">
              {comments.map((item) => (
                <div key={item.id} className="flex items-start gap-2.5 px-3.5 py-2">
                  <span className="mt-0.5 shrink-0 rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-accent-ink">
                    {item.side === "old" ? `−L${item.line}` : `L${item.line}`}
                  </span>
                  <div className="min-w-0 flex-1">
                    {item.code.trim() && (
                      <code className="mb-0.5 block truncate font-mono text-[10.5px] text-faint">{item.code.trim()}</code>
                    )}
                    <p className="whitespace-pre-wrap text-ink">{item.body}</p>
                  </div>
                  {onDeleteComment && (
                    <button
                      type="button"
                      onClick={() => onDeleteComment(item.id)}
                      aria-label={`Hapus catatan baris ${item.line}`}
                      title="Hapus catatan"
                      className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-faint hover:bg-hover hover:text-tag-red-ink"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {body}
        </div>
      )}
    </section>
  );
});
