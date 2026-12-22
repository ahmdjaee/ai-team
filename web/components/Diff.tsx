import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.ts";
import { type DiffFileEntry, type DiffFileMeta, initialExpandedKeys, summarize } from "../lib/splitDiff.ts";
import { DiffFileCard } from "./diff/DiffFileCard.tsx";
import { DiffFileList } from "./diff/DiffFileList.tsx";
import { cardId, SOURCE_BADGE, splitPath } from "./diff/status.ts";
import { FullscreenButton, useFullscreen } from "./FullscreenButton.tsx";
import { Select } from "./Select.tsx";

type Mode = "unified" | "split";
const MODE_KEY = "ai-team-diff-mode";
/** Di bawah lebar ini (px) panel memakai unified + dropdown file, bukan split + sidebar. */
const NARROW_PX = 640;
/** Batas maksimum patch file yang disimpan bersamaan di memori browser (LRU). */
const MAX_CACHED_FILES = 40;

function readMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

function ModeToggle({ mode, onChange, splitDisabled }: { mode: Mode; onChange: (m: Mode) => void; splitDisabled: boolean }) {
  const option = (value: Mode, label: string) => {
    const active = mode === value;
    const disabled = value === "split" && splitDisabled;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={active}
        disabled={disabled}
        title={disabled ? "Split butuh panel yang lebih lebar" : undefined}
        onClick={() => onChange(value)}
        className={`rounded-md px-3 py-1 text-xs font-medium ${
          active ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"
        } disabled:cursor-not-allowed disabled:opacity-50`}
      >
        {label}
      </button>
    );
  };
  return (
    <div role="radiogroup" aria-label="Mode tampilan diff" className="flex gap-0.5 rounded-lg bg-hover p-0.5">
      {option("unified", "Unified")}
      {option("split", "Split")}
    </div>
  );
}

type SummaryData = Awaited<ReturnType<typeof api.diffSummary>>;

export const Diff = memo(function Diff({ projectId }: { projectId?: string }) {
  const [summary, setSummary] = useState<SummaryData>();
  const [summaryError, setSummaryError] = useState<string>();
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState<Mode>(readMode);
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const [narrow, setNarrow] = useState(false);
  const [active, setActive] = useState<string>();
  const [query, setQuery] = useState("");
  const [cache, setCache] = useState<Map<string, DiffFileEntry>>(() => new Map());
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const genRef = useRef(0);
  const inFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const gen = ++genRef.current;
    inFlightRef.current.clear();
    setSummary(undefined);
    setSummaryError(undefined);
    setCache(new Map());
    setLoadingKeys(new Set());
    setErrors({});
    setActive(undefined);
    void api
      .diffSummary(projectId)
      .then((next) => {
        if (genRef.current === gen) setSummary(next);
      })
      .catch((cause: Error) => {
        if (genRef.current === gen) setSummaryError(cause.message || "Gagal memuat ringkasan perubahan.");
      });
  }, [tick, projectId]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setNarrow((entry?.contentRect.width ?? NARROW_PX) < NARROW_PX));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const allFiles = useMemo(() => summary?.files ?? [], [summary]);
  const needle = query.trim().toLowerCase();
  const files = useMemo<DiffFileMeta[]>(
    () => (needle ? allFiles.filter((file) => file.path.toLowerCase().includes(needle)) : allFiles),
    [allFiles, needle],
  );
  const total = useMemo(() => summarize(allFiles), [allFiles]);
  const initialExpanded = useMemo(() => initialExpandedKeys(allFiles), [allFiles]);
  const [expanded, setExpanded] = useState<Set<string>>(() => initialExpanded);
  useEffect(() => setExpanded(initialExpanded), [initialExpanded]);

  const effectiveMode: Mode = narrow ? "unified" : mode;
  const largeDiff = allFiles.length > initialExpanded.size;

  const loadFile = useCallback(
    (meta: DiffFileMeta) => {
      if (inFlightRef.current.has(meta.key)) return;
      const gen = genRef.current;
      inFlightRef.current.add(meta.key);
      setLoadingKeys((prev) => new Set(prev).add(meta.key));
      setErrors((prev) => {
        if (!(meta.key in prev)) return prev;
        const next = { ...prev };
        delete next[meta.key];
        return next;
      });
      void api
        .diffFile({ projectId, source: meta.source, path: meta.path, oldPath: meta.oldPath })
        .then(({ entry }) => {
          if (genRef.current !== gen) return;
          const resolved: DiffFileEntry = entry ?? { ...meta, hunks: [], lineCount: 0 };
          setCache((prev) => {
            const next = new Map(prev);
            next.delete(meta.key);
            next.set(meta.key, resolved);
            while (next.size > MAX_CACHED_FILES) {
              const oldest = next.keys().next().value;
              if (oldest === undefined) break;
              next.delete(oldest);
            }
            return next;
          });
        })
        .catch((cause: Error) => {
          if (genRef.current !== gen) return;
          setErrors((prev) => ({ ...prev, [meta.key]: cause.message }));
        })
        .finally(() => {
          inFlightRef.current.delete(meta.key);
          if (genRef.current !== gen) return;
          setLoadingKeys((prev) => {
            if (!prev.has(meta.key)) return prev;
            const next = new Set(prev);
            next.delete(meta.key);
            return next;
          });
        });
    },
    [projectId],
  );

  const toggleFile = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const changeMode = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // localStorage bisa diblokir; mode tetap berlaku untuk sesi ini
    }
  };

  const selectFile = (key: string) => {
    setActive(key);
    setExpanded((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    const entry = allFiles.find((file) => file.key === key);
    if (entry && !cache.has(key) && !entry.binary && !entry.tooLargeBytes) loadFile(entry);
    // Lompat instan setelah kartu terbuka: smooth-scroll melewati ribuan baris butuh beberapa detik.
    if (entry) requestAnimationFrame(() => document.getElementById(cardId(entry))?.scrollIntoView({ block: "start" }));
  };

  if (summaryError) {
    return (
      <div
        data-fullscreen={fullscreen ? "true" : undefined}
        className={fullscreen ? "fixed inset-0 z-40 flex flex-col bg-page p-6" : "p-6"}
      >
        <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-panel px-4 py-7 text-center">
          <p className="text-sm font-semibold text-ink">Gagal memuat perubahan workspace</p>
          <p className="max-w-md text-xs text-muted">{summaryError}</p>
          <button
            type="button"
            onClick={() => setTick((v) => v + 1)}
            className="rounded-md border border-line-strong px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
          >
            Coba lagi
          </button>
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div
        data-fullscreen={fullscreen ? "true" : undefined}
        className={fullscreen ? "fixed inset-0 z-40 bg-page" : undefined}
      >
        <p className="p-6 text-sm text-faint">Memuat…</p>
      </div>
    );
  }

  const activeKey = active ?? files[0]?.key;

  return (
    <div
      ref={rootRef}
      data-fullscreen={fullscreen ? "true" : undefined}
      className={fullscreen ? "@container fixed inset-0 z-40 flex flex-col bg-page" : "@container flex h-full flex-col"}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-5 py-3">
        <h2 className="text-sm font-semibold text-ink">Perubahan di workspace</h2>
        {summary.isRepo && <span className="rounded bg-hover px-2 py-0.5 font-mono text-xs text-muted">{summary.branch}</span>}
        {summary.isRepo && allFiles.length > 0 && (
          <span className="text-xs text-muted">
            {total.files} file berubah{" "}
            <span className="font-mono text-tag-green-ink">+{total.additions}</span>{" "}
            <span className="font-mono text-tag-red-ink">−{total.deletions}</span>
          </span>
        )}
        <span className="hidden min-w-0 flex-1 truncate font-mono text-xs text-faint @4xl:block" title={summary.dir}>
          {summary.dir}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {summary.isRepo && allFiles.length > 1 && expanded.size > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(new Set())}
              className="rounded-md border border-line-strong px-2.5 py-1 text-xs font-medium text-muted hover:bg-hover hover:text-ink"
            >
              Ciutkan semua
            </button>
          )}
          {summary.isRepo && allFiles.length > 0 && <ModeToggle mode={effectiveMode} onChange={changeMode} splitDisabled={narrow} />}
          <button
            type="button"
            onClick={() => setTick((v) => v + 1)}
            className="rounded-md border border-line-strong px-3 py-1 text-xs font-medium text-ink hover:bg-hover"
          >
            Muat ulang
          </button>
          <FullscreenButton active={fullscreen} onToggle={toggleFullscreen} />
        </div>
      </div>

      {!summary.isRepo && (
        <div className="m-5 flex flex-col items-center gap-1 rounded-lg border border-line bg-panel px-4 py-7 text-center">
          <p className="text-sm font-semibold text-ink">Folder ini bukan repositori git</p>
          <p className="font-mono text-xs text-muted">{summary.dir}</p>
          <p className="mt-2 max-w-md text-xs text-muted">
            Jalankan <code className="font-mono text-code-ink">git init</code> di folder itu kalau Anda ingin me-review
            perubahan Engineer sebagai diff.
          </p>
        </div>
      )}

      {summary.isRepo && allFiles.length === 0 && (
        <div className="m-5 flex flex-col items-center gap-1 rounded-lg border border-line bg-panel px-4 py-7 text-center">
          <p className="text-sm font-semibold text-ink">Tidak ada perubahan</p>
          <p className="text-xs text-muted">Working tree bersih di {summary.branch}</p>
        </div>
      )}

      {summary.isRepo && allFiles.length > 0 && (
        <div className="flex min-h-0 flex-1">
          <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-panel @3xl:flex">
            {allFiles.length > 10 && (
              <div className="border-b border-line p-2">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Cari ${allFiles.length} file…`}
                  aria-label="Saring daftar file berubah"
                  className="w-full rounded-md border border-line bg-page px-2.5 py-1 text-xs text-ink outline-none placeholder:text-faint focus:border-line-strong"
                />
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              <DiffFileList files={files} active={activeKey} onSelect={selectFile} />
            </div>
          </aside>
          <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto p-4">
            <div className="mb-3 @3xl:hidden">
              <Select
                value={activeKey ?? ""}
                onChange={selectFile}
                ariaLabel="Pilih file"
                size="lg"
                className="w-full"
                options={files.map((file, index) => ({
                  value: file.key,
                  label: `${splitPath(file.path).name} (${SOURCE_BADGE[file.source].short}) · ${index + 1} dari ${files.length}`,
                  description: file.path,
                }))}
              />
            </div>
            {largeDiff && (
              <p
                data-diff-budget-notice
                className="mb-3 rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted"
              >
                Menampilkan {expanded.size} dari {allFiles.length} file. Patch tiap file dimuat malas saat dibuka — klik header file atau pilih di daftar kiri.
                {summary.truncatedUntracked ? ` (${summary.truncatedUntracked} file untracked lainnya tidak ditampilkan.)` : ""}
              </p>
            )}
            {files.length === 0 ? (
              <p className="rounded-lg border border-line bg-panel p-4 text-center text-xs text-muted">
                Tidak ada file yang cocok dengan “{query}”.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                {files.map((meta) => (
                  <DiffFileCard
                    key={meta.key}
                    meta={meta}
                    entry={cache.get(meta.key)}
                    loading={loadingKeys.has(meta.key)}
                    error={errors[meta.key]}
                    mode={effectiveMode}
                    collapsed={!expanded.has(meta.key)}
                    scrollRoot={scrollRef}
                    onToggle={toggleFile}
                    onNeedLoad={loadFile}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
