import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type TaskCheckpoint, type TaskWorktree, type WorktreeStatus } from "../api.ts";
import { formatRelativeAge } from "../lib/sidebar.ts";
import {
  commentsByFile,
  diffScopeKey,
  formatDiffCommentsPrompt,
  readStoredDiffComments,
  writeStoredDiffComments,
  type DiffComment,
} from "../lib/diff-comments.ts";
import { type DiffFileEntry, type DiffFileMeta, initialExpandedKeys, summarize } from "../lib/splitDiff.ts";
import { Button } from "./Button.tsx";
import { Combobox, type ComboOption } from "./Combobox.tsx";
import type { DiffLineTarget } from "./diff/DiffBody.tsx";
import { DiffFileCard } from "./diff/DiffFileCard.tsx";
import { DiffFileList } from "./diff/DiffFileList.tsx";
import { cardId, SOURCE_BADGE, splitPath } from "./diff/status.ts";
import { FullscreenButton, useFullscreen } from "./FullscreenButton.tsx";
import { Segmented } from "./report/Segmented.tsx";
import { Select } from "./Select.tsx";
import { TabTools } from "./TabTools.tsx";
import { Tooltip } from "./Tooltip.tsx";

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
  return (
    <Segmented
      kind="radio"
      ariaLabel="Mode tampilan diff"
      value={mode}
      onChange={onChange}
      options={[
        { value: "unified", label: "Unified" },
        {
          value: "split",
          label: "Split",
          disabled: splitDisabled,
          title: splitDisabled ? "Split butuh panel yang lebih lebar" : undefined,
        },
      ]}
    />
  );
}

const TOOL_BUTTON =
  "inline-flex h-7 shrink-0 items-center justify-center rounded-md text-xs font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40";

function ReloadIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-3.5">
      <path d="M13 8a5 5 0 1 1-1.5-3.6" />
      <path d="M13 2.5v2.4h-2.4" />
    </svg>
  );
}

function CollapseAllIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-3.5">
      <path d="m5 2.5 3 3 3-3M5 13.5l3-3 3 3" />
    </svg>
  );
}

/** Judul grup di daftar pemilih ref. */
const refGroup = (group: string) => <span className="text-[10.5px] font-medium normal-case tracking-normal text-faint">{group}</span>;

type SummaryData = Awaited<ReturnType<typeof api.diffSummary>>;
type RefsData = Awaited<ReturnType<typeof api.workspaceRefs>>;

/** Nilai pemilih lingkup diff: "" (working tree), "base:<ref>", atau "commit:<hash>". */
function parseScope(scope: string, head: string): { base?: string; head?: string; commit?: string } | undefined {
  if (!scope) return undefined;
  if (scope.startsWith("commit:")) return { commit: scope.slice("commit:".length) };
  if (scope.startsWith("base:")) {
    const base = scope.slice("base:".length);
    return head ? { base, head } : { base };
  }
  return undefined;
}

export const Diff = memo(function Diff({
  projectId,
  taskId,
  worktree,
  checkpoints,
  taskBusy = false,
  onTaskChanged,
  onOpenWork,
}: {
  projectId?: string;
  taskId?: string;
  worktree?: TaskWorktree;
  checkpoints?: TaskCheckpoint[];
  taskBusy?: boolean;
  onTaskChanged?: () => void;
  onOpenWork?: () => void;
}) {
  const [summary, setSummary] = useState<SummaryData>();
  const [refs, setRefs] = useState<RefsData>();
  const [summaryError, setSummaryError] = useState<string>();
  const [tick, setTick] = useState(0);
  const [scope, setScope] = useState("");
  const [headRef, setHeadRef] = useState("");
  const [mode, setMode] = useState<Mode>(readMode);
  const [fullscreen, toggleFullscreen] = useFullscreen();
  const [narrow, setNarrow] = useState(false);
  const [active, setActive] = useState<string>();
  const [query, setQuery] = useState("");
  const [cache, setCache] = useState<Map<string, DiffFileEntry>>(() => new Map());
  const [loadingKeys, setLoadingKeys] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Status worktree & kontrol merge/hapus + panel rollback checkpoint.
  const [wtStatus, setWtStatus] = useState<WorktreeStatus | null>(null);
  const [wtPanel, setWtPanel] = useState<"merge" | "remove" | null>(null);
  const [wtCommitMsg, setWtCommitMsg] = useState("");
  const [wtRemoveAfter, setWtRemoveAfter] = useState(true);
  const [wtBusy, setWtBusy] = useState(false);
  const [wtNotice, setWtNotice] = useState<{ ok: boolean; text: string }>();
  const [cpOpen, setCpOpen] = useState(false);
  const [cpConfirm, setCpConfirm] = useState<string>();
  const [cpBusy, setCpBusy] = useState(false);

  useEffect(() => {
    if (!taskId || !worktree) {
      setWtStatus(null);
      return;
    }
    let activeReq = true;
    void api
      .taskWorktree(taskId)
      .then((res) => {
        if (activeReq) setWtStatus(res.status);
      })
      .catch(() => undefined);
    return () => {
      activeReq = false;
    };
  }, [taskId, worktree, tick]);

  // Komentar inline pada baris diff → kumpulkan lalu kirim ke draf Kerja.
  const commentScope = taskId ?? projectId ?? "global";
  const [comments, setComments] = useState<DiffComment[]>(() => readStoredDiffComments(commentScope));
  const [activeDraft, setActiveDraft] = useState<{ fileKey: string; target: DiffLineTarget }>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sendingComments, setSendingComments] = useState(false);
  const [copiedComments, setCopiedComments] = useState(false);
  const [sendError, setSendError] = useState<string>();

  useEffect(() => {
    setComments(readStoredDiffComments(commentScope));
    setActiveDraft(undefined);
    setPreviewOpen(false);
    setSendError(undefined);
  }, [commentScope]);

  useEffect(() => {
    writeStoredDiffComments(commentScope, comments);
  }, [commentScope, comments]);

  // Reset pemilih ref saat berganti project.
  useEffect(() => {
    setScope("");
    setHeadRef("");
  }, [projectId]);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const genRef = useRef(0);
  const inFlightRef = useRef<Set<string>>(new Set());

  const compareParams = useMemo(() => parseScope(scope, headRef), [scope, headRef]);

  useEffect(() => {
    let activeReq = true;
    void api
      .workspaceRefs(projectId, taskId)
      .then((data) => {
        if (activeReq) setRefs(data);
      })
      .catch(() => undefined);
    return () => {
      activeReq = false;
    };
  }, [projectId, taskId, tick]);

  useEffect(() => {
    const gen = ++genRef.current;
    inFlightRef.current.clear();
    setSummary(undefined);
    setSummaryError(undefined);
    setCache(new Map());
    setLoadingKeys(new Set());
    setErrors({});
    setActive(undefined);
    setActiveDraft(undefined);
    void api
      .diffSummary(projectId, compareParams, taskId)
      .then((next) => {
        if (genRef.current === gen) setSummary(next);
      })
      .catch((cause: Error) => {
        if (genRef.current === gen) setSummaryError(cause.message || "Gagal memuat ringkasan perubahan.");
      });
  }, [tick, projectId, taskId, compareParams]);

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

  const scopeOptions = useMemo<ComboOption[]>(() => {
    const opts: ComboOption[] = [
      {
        value: "",
        label: "Working tree (belum di-commit)",
        hint: summary?.branch ? `Branch aktif: ${summary.branch}` : undefined,
        group: "Lingkup",
        keywords: "working tree unstaged staged local",
      },
    ];
    if (refs?.isRepo) {
      for (const b of refs.branches) {
        opts.push({
          value: `base:${b.name}`,
          label: `vs ${b.name}`,
          hint: b.subject || undefined,
          badge: b.kind === "remote" ? "remote" : undefined,
          meta: b.hash,
          group: "Bandingkan dengan branch",
          keywords: `branch compare ${b.name} ${b.hash}`,
        });
      }
      for (const c of refs.commits) {
        opts.push({
          value: `commit:${c.hash}`,
          label: `${c.hash} · ${c.subject}`,
          meta: c.age,
          group: "Commit terakhir",
          keywords: `commit ${c.hash} ${c.subject}`,
        });
      }
    }
    return opts;
  }, [refs, summary?.branch]);

  const headOptions = useMemo<ComboOption[]>(() => {
    const opts: ComboOption[] = [
      {
        value: "",
        label: summary?.branch ? `Working tree (${summary.branch})` : "Working tree",
        group: "Target",
      },
    ];
    if (refs?.isRepo) {
      for (const b of refs.branches) {
        opts.push({
          value: b.name,
          label: b.name,
          hint: b.subject || undefined,
          badge: b.kind === "remote" ? "remote" : undefined,
          meta: b.hash,
          group: "Branch",
        });
      }
    }
    return opts;
  }, [refs, summary?.branch]);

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
        .diffFile({
          projectId,
          taskId,
          source: meta.source,
          path: meta.path,
          oldPath: meta.oldPath,
          base: compareParams?.base,
          head: compareParams?.head,
          commit: compareParams?.commit,
        })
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
    [projectId, taskId, compareParams],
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

  const diffScopeLabel = summary?.compareLabel ?? (summary?.branch ? `working tree ${summary.branch}` : undefined);
  const scopeKey = diffScopeKey(scope, headRef);

  const startComment = useCallback((file: DiffFileMeta, target: DiffLineTarget) => {
    setActiveDraft({ fileKey: file.key, target });
    setSendError(undefined);
  }, []);

  const saveComment = useCallback(
    (file: DiffFileMeta, target: DiffLineTarget, body: string) => {
      const next: DiffComment = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        path: file.path,
        side: target.side,
        line: target.line,
        code: target.code,
        body,
        createdAt: Date.now(),
        fileKey: file.key,
        scope: scopeKey,
        scopeLabel: diffScopeLabel,
      };
      setComments((prev) => [...prev, next]);
      setActiveDraft(undefined);
    },
    [scopeKey, diffScopeLabel],
  );

  const deleteComment = useCallback((id: string) => {
    setComments((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const shownComments = useMemo(() => commentsByFile(comments, scopeKey), [comments, scopeKey]);

  const formattedPrompt = useMemo(
    () => formatDiffCommentsPrompt(comments, { scopeLabel: diffScopeLabel }),
    [comments, diffScopeLabel],
  );

  const sendToWorkDraft = async () => {
    if (!taskId || !formattedPrompt || sendingComments) return;
    setSendingComments(true);
    setSendError(undefined);
    try {
      await api.appendDraft(taskId, formattedPrompt);
      setComments([]);
      setPreviewOpen(false);
      onOpenWork?.();
    } catch (cause) {
      setSendError((cause as Error).message || "Gagal menambahkan catatan ke draf Kerja.");
    } finally {
      setSendingComments(false);
    }
  };

  const copyComments = () => {
    if (!formattedPrompt) return;
    void navigator.clipboard
      ?.writeText(formattedPrompt)
      .then(() => {
        setCopiedComments(true);
        window.setTimeout(() => setCopiedComments(false), 1800);
      })
      .catch(() => undefined);
  };

  const activeKey = active ?? files[0]?.key;
  const comparingBranch = scope.startsWith("base:");
  // Selama ringkasan dimuat ulang, pemilih ref tetap terpasang supaya baris alat tidak berkedip.
  const isRepo = summary ? summary.isRepo : Boolean(refs?.isRepo);

  const modeToggle = isRepo && (!summary || allFiles.length > 0) && (
    <ModeToggle mode={effectiveMode} onChange={changeMode} splitDisabled={narrow} />
  );
  const tools = (
    <div className="flex min-w-0 items-center gap-1.5">
      {isRepo && !scope && summary?.branch && (
        <span title={`${summary.branch} · ${summary.dir}`} className="max-w-40 truncate font-mono text-xs text-faint max-lg:hidden">
          {summary.branch}
        </span>
      )}
      {isRepo && (
        <Combobox
          variant="chip"
          align="end"
          value={scope}
          options={scopeOptions}
          onChange={(next) => {
            setScope(next);
            if (!next.startsWith("base:")) setHeadRef("");
          }}
          ariaLabel="Pilih lingkup perbandingan diff"
          searchPlaceholder="Cari branch atau commit…"
          placeholder="Working tree"
          trigger={
            <span className="truncate">
              {scope ? (scopeOptions.find((option) => option.value === scope)?.label ?? scope) : "Belum di-commit"}
            </span>
          }
          className="max-w-44"
          renderGroup={refGroup}
        />
      )}
      {isRepo && comparingBranch && (
        <>
          <span className="text-[11px] text-faint" aria-hidden="true">
            →
          </span>
          <Combobox
            variant="chip"
            align="end"
            value={headRef}
            options={headOptions}
            onChange={setHeadRef}
            ariaLabel="Pilih branch target perbandingan"
            searchPlaceholder="Cari branch target…"
            placeholder="Working tree"
            className="max-w-36"
            renderGroup={refGroup}
          />
        </>
      )}
      {taskId && checkpoints && checkpoints.length > 0 && (
        <button
          type="button"
          onClick={() => setCpOpen((v) => !v)}
          aria-expanded={cpOpen}
          className={`${TOOL_BUTTON} px-2 ${cpOpen ? "bg-hover text-ink" : ""}`}
        >
          Checkpoint ({checkpoints.length})
        </button>
      )}
      <Tooltip label="Muat ulang" side="bottom">
        <button type="button" onClick={() => setTick((v) => v + 1)} className={`${TOOL_BUTTON} w-7`}>
          <ReloadIcon />
        </button>
      </Tooltip>
      <FullscreenButton active={fullscreen} onToggle={toggleFullscreen} />
    </div>
  );
  // Layar penuh menutupi baris alat, jadi alatnya pindah ke baris sendiri di dalamnya.
  const toolbar = fullscreen ? (
    <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line px-6">
      <h2 className="text-[13px] font-semibold text-ink">Perubahan</h2>
      <div className="flex min-w-0 items-center gap-2">
        {modeToggle}
        {tools}
      </div>
    </div>
  ) : (
    <TabTools end={tools}>{modeToggle}</TabTools>
  );
  const rootProps = {
    ref: rootRef,
    "data-fullscreen": fullscreen ? "true" : undefined,
    className: fullscreen ? "@container fixed inset-0 z-40 flex flex-col bg-page" : "@container flex h-full flex-col border-t border-line",
  };

  if (summaryError) {
    return (
      <div {...rootProps}>
        {toolbar}
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
          <p className="text-sm font-semibold text-ink">Gagal memuat perubahan workspace</p>
          <p className="max-w-md text-xs text-muted">{summaryError}</p>
          <div className="flex items-center gap-2">
            {scope && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setScope("");
                  setHeadRef("");
                }}
              >
                Kembali ke Working tree
              </Button>
            )}
            <Button variant="secondary" size="xs" onClick={() => setTick((v) => v + 1)}>
              Coba lagi
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div {...rootProps}>
        {toolbar}
        <p className="p-6 text-sm text-faint">Memuat…</p>
      </div>
    );
  }

  const collapseAll = allFiles.length > 1 && expanded.size > 0 && (
    <Tooltip label="Ciutkan semua">
      <button type="button" onClick={() => setExpanded(new Set())} className={`${TOOL_BUTTON} w-7`}>
        <CollapseAllIcon />
      </button>
    </Tooltip>
  );
  const totals = (
    <span className="shrink-0 font-mono text-[11px]">
      <span className="text-tag-green-ink">+{total.additions}</span>{" "}
      <span className="text-tag-red-ink">−{total.deletions}</span>
    </span>
  );

  return (
    <div {...rootProps}>
      {toolbar}

      {/* Bilah Git Worktree (muncul bila tugas memakai worktree terisolasi) */}
      {taskId && worktree && (
        <div data-worktree-bar className="border-b border-line px-6 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-ink">
              worktree: {worktree.branch}
            </span>
            <span className="text-muted">dari {worktree.baseBranch}</span>
            {wtStatus && wtStatus.exists && (
              <span className="text-faint">
                · {wtStatus.ahead} commit di depan · {wtStatus.changedFiles} file belum di-commit
              </span>
            )}
            {worktree.mergedAt && (
              <span className="rounded bg-tag-green px-1.5 py-0.5 text-[10.5px] font-medium text-tag-green-ink">
                sudah di-merge
              </span>
            )}
            {worktree.removedAt && (
              <span className="rounded bg-hover px-1.5 py-0.5 text-[10.5px] text-muted">worktree dihapus</span>
            )}
            {!worktree.removedAt && (
              <div className="ml-auto flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={taskBusy || wtBusy}
                  onClick={() => {
                    setWtNotice(undefined);
                    setWtPanel((cur) => (cur === "merge" ? null : "merge"));
                  }}
                  className="rounded-md border border-line-strong bg-page px-2.5 py-1 font-medium text-ink hover:bg-hover disabled:opacity-40"
                >
                  Merge ke {worktree.baseBranch}
                </button>
                <button
                  type="button"
                  disabled={taskBusy || wtBusy}
                  onClick={() => {
                    setWtNotice(undefined);
                    setWtPanel((cur) => (cur === "remove" ? null : "remove"));
                  }}
                  className="rounded-md px-2 py-1 text-muted hover:bg-hover hover:text-tag-red-ink disabled:opacity-40"
                >
                  Hapus worktree
                </button>
              </div>
            )}
          </div>

          {wtPanel === "merge" && !worktree.removedAt && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-page p-2.5">
              <input
                type="text"
                value={wtCommitMsg}
                onChange={(e) => setWtCommitMsg(e.target.value)}
                placeholder={`Pesan commit (jika masih ada file belum di-commit), mis. feat: ${taskId}`}
                className="min-w-[14rem] flex-1 rounded-md border border-line bg-panel px-2.5 py-1 text-xs text-ink outline-none focus:border-accent"
              />
              <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <input
                  type="checkbox"
                  checked={wtRemoveAfter}
                  onChange={(e) => setWtRemoveAfter(e.target.checked)}
                />
                Hapus worktree setelah merge
              </label>
              <Button
                type="button"
                size="xs"
                disabled={wtBusy}
                onClick={async () => {
                  setWtBusy(true);
                  setWtNotice(undefined);
                  try {
                    const res = await api.mergeTaskWorktree(taskId, {
                      commitMessage: wtCommitMsg.trim() || undefined,
                      removeAfter: wtRemoveAfter,
                    });
                    setWtPanel(null);
                    setWtCommitMsg("");
                    setWtNotice({
                      ok: true,
                      text: `Berhasil merge ke ${res.result.targetBranch}${res.result.mergeCommit ? ` (${res.result.mergeCommit})` : ""}.`,
                    });
                    setTick((v) => v + 1);
                    onTaskChanged?.();
                  } catch (cause) {
                    setWtNotice({ ok: false, text: (cause as Error).message });
                  } finally {
                    setWtBusy(false);
                  }
                }}
              >
                {wtBusy ? "Menggabungkan…" : "Konfirmasi merge"}
              </Button>
              <button
                type="button"
                onClick={() => setWtPanel(null)}
                className="rounded px-2 py-1 text-muted hover:bg-hover"
              >
                Batal
              </button>
            </div>
          )}

          {wtPanel === "remove" && !worktree.removedAt && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-tag-red-ink/30 bg-tag-red/40 p-2.5">
              <span className="flex-1 text-ink">
                Hapus folder worktree dan branch <span className="font-mono">{worktree.branch}</span>? Perubahan yang
                belum di-merge akan ikut hilang.
              </span>
              <button
                type="button"
                disabled={wtBusy}
                onClick={async () => {
                  setWtBusy(true);
                  setWtNotice(undefined);
                  try {
                    await api.removeTaskWorktree(taskId, { force: true, deleteBranch: true });
                    setWtPanel(null);
                    setWtNotice({ ok: true, text: `Worktree ${worktree.branch} dihapus.` });
                    setTick((v) => v + 1);
                    onTaskChanged?.();
                  } catch (cause) {
                    setWtNotice({ ok: false, text: (cause as Error).message });
                  } finally {
                    setWtBusy(false);
                  }
                }}
                className="rounded-md bg-tag-red px-2.5 py-1 font-medium text-tag-red-ink"
              >
                {wtBusy ? "Menghapus…" : "Ya, hapus worktree"}
              </button>
              <button
                type="button"
                onClick={() => setWtPanel(null)}
                className="rounded px-2 py-1 text-muted hover:bg-hover"
              >
                Batal
              </button>
            </div>
          )}

          {wtNotice && (
            <p
              className={`mt-2 rounded px-2.5 py-1.5 text-xs ${
                wtNotice.ok ? "bg-tag-green text-tag-green-ink" : "bg-tag-red text-tag-red-ink"
              }`}
            >
              {wtNotice.text}
            </p>
          )}
        </div>
      )}

      {!worktree && wtNotice && (
        <p
          className={`border-b border-line px-6 py-2 text-xs ${
            wtNotice.ok ? "bg-tag-green text-tag-green-ink" : "bg-tag-red text-tag-red-ink"
          }`}
        >
          {wtNotice.text}
        </p>
      )}

      {/* Panel Auto-Checkpoint Rollback */}
      {cpOpen && taskId && checkpoints && checkpoints.length > 0 && (
        <div data-checkpoints-panel className="border-b border-line bg-panel px-6 py-3 text-xs">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium text-ink">
              Auto-Checkpoint sebelum giliran agen ({checkpoints.length})
            </span>
            <span className="text-[11px] text-faint">
              Mengembalikan checkpoint otomatis mencadangkan keadaan terkini dulu.
            </span>
          </div>
          <div className="max-h-44 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-page">
            {[...checkpoints].reverse().map((cp) => (
              <div key={cp.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className="font-mono text-[11px] text-muted">{cp.tree.slice(0, 7)}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-ink">{cp.label}</span>
                <span className="shrink-0 text-[11px] text-faint" title={new Date(cp.createdAt).toLocaleString("id-ID")}>
                  {formatRelativeAge(cp.createdAt)} lalu
                </span>
                {cpConfirm === cp.id ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={cpBusy || taskBusy}
                      onClick={async () => {
                        setCpBusy(true);
                        try {
                          await api.restoreCheckpoint(taskId, cp.id);
                          setCpConfirm(undefined);
                          setWtNotice({ ok: true, text: `Dikembalikan ke checkpoint “${cp.label}”.` });
                          setTick((v) => v + 1);
                          onTaskChanged?.();
                        } catch (cause) {
                          setWtNotice({ ok: false, text: (cause as Error).message });
                        } finally {
                          setCpBusy(false);
                        }
                      }}
                      className="rounded bg-tag-yellow px-2 py-0.5 font-medium text-tag-yellow-ink"
                    >
                      {cpBusy ? "Memulihkan…" : "Ya, kembalikan"}
                    </button>
                    <button
                      type="button"
                      disabled={cpBusy}
                      onClick={() => setCpConfirm(undefined)}
                      className="rounded px-1.5 py-0.5 text-muted hover:bg-hover"
                    >
                      Batal
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={taskBusy || cpBusy}
                    onClick={() => setCpConfirm(cp.id)}
                    className="shrink-0 rounded-md border border-line bg-panel px-2 py-0.5 text-ink hover:bg-hover disabled:opacity-40"
                  >
                    Kembalikan
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!summary.isRepo && (
        <div className="flex flex-col items-center gap-1 px-6 py-16 text-center">
          <p className="text-sm font-semibold text-ink">Folder ini bukan repositori git</p>
          <p className="font-mono text-xs text-muted">{summary.dir}</p>
          <p className="mt-2 max-w-md text-xs text-muted">
            Jalankan <code className="font-mono text-ink">git init</code> di folder itu kalau Anda ingin me-review
            perubahan Engineer sebagai diff.
          </p>
        </div>
      )}

      {summary.isRepo && allFiles.length === 0 && (
        <div className="flex flex-col items-center gap-1 px-6 py-16 text-center">
          <p className="text-sm font-semibold text-ink">Tidak ada perubahan</p>
          <p className="text-xs text-muted">
            {summary.compareLabel
              ? `Tidak ada perbedaan pada ${summary.compareLabel}`
              : `Working tree bersih di ${summary.branch}`}
          </p>
        </div>
      )}

      {summary.isRepo && allFiles.length > 0 && (
        <div className="flex min-h-0 flex-1">
          <aside className="hidden w-[280px] shrink-0 flex-col border-r border-line @3xl:flex">
            <div className="flex h-11 shrink-0 items-center gap-2 pl-4 pr-2">
              <span title={summary.dir} className="min-w-0 flex-1 truncate text-[11px] text-faint">
                {total.files} berkas
              </span>
              {totals}
              {collapseAll}
            </div>
            {allFiles.length > 10 && (
              <div className="px-2 pb-2">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Cari ${allFiles.length} file…`}
                  aria-label="Saring daftar file berubah"
                  className="h-8 w-full rounded-lg border border-line bg-page px-2.5 text-xs text-ink outline-none placeholder:text-faint focus:border-line-strong"
                />
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              <DiffFileList files={files} active={activeKey} onSelect={selectFile} />
            </div>
          </aside>
          <div ref={scrollRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 pb-6 pt-2">
            <div className="mb-2 flex items-center gap-2 @3xl:hidden">
              <Select
                value={activeKey ?? ""}
                onChange={selectFile}
                ariaLabel="Pilih file"
                size="lg"
                className="min-w-0 flex-1"
                options={files.map((file, index) => ({
                  value: file.key,
                  label: `${splitPath(file.path).name} (${SOURCE_BADGE[file.source].short}) · ${index + 1} dari ${files.length}`,
                  description: file.path,
                }))}
              />
              {totals}
              {collapseAll}
            </div>
            {largeDiff && (
              <p
                data-diff-budget-notice
                className="py-2 text-xs text-muted"
              >
                Menampilkan {expanded.size} dari {allFiles.length} file. Patch tiap file dimuat malas saat dibuka — klik header file atau pilih di daftar kiri.
                {summary.truncatedUntracked ? ` (${summary.truncatedUntracked} file untracked lainnya tidak ditampilkan.)` : ""}
              </p>
            )}
            {files.length === 0 ? (
              <p className="py-10 text-center text-xs text-muted">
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
                    comments={shownComments.get(meta.key)}
                    activeDraftLine={activeDraft?.fileKey === meta.key ? activeDraft.target : undefined}
                    onStartComment={startComment}
                    onSaveComment={saveComment}
                    onCancelComment={() => setActiveDraft(undefined)}
                    onDeleteComment={deleteComment}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bilah review inline saat ada catatan baris yang dikumpulkan */}
      {comments.length > 0 && (
        <div data-diff-review-bar className="border-t border-line-strong bg-panel px-6 py-2.5 text-xs">
          {previewOpen && (
            <pre className="mb-2.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-page p-3 font-mono text-[11.5px] text-ink">
              {formattedPrompt}
            </pre>
          )}
          {sendError && (
            <p className="mb-2 rounded-md bg-tag-red px-2.5 py-1.5 text-xs text-tag-red-ink">{sendError}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-ink">
              {comments.length} catatan review siap dikirim
            </span>
            <button
              type="button"
              onClick={() => setPreviewOpen((v) => !v)}
              className="rounded px-2 py-1 text-muted hover:bg-hover hover:text-ink"
            >
              {previewOpen ? "Sembunyikan pratinjau" : "Lihat pratinjau"}
            </button>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={copyComments}
                className="rounded-md border border-line-strong px-2.5 py-1 text-ink hover:bg-hover"
              >
                {copiedComments ? "Tersalin" : "Salin catatan"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setComments([]);
                  setPreviewOpen(false);
                }}
                className="rounded-md px-2.5 py-1 text-muted hover:bg-hover hover:text-tag-red-ink"
              >
                Hapus semua
              </button>
              {taskId && (
                <Button
                  type="button"
                  size="sm"
                  disabled={sendingComments}
                  onClick={() => void sendToWorkDraft()}
                >
                  {sendingComments ? "Mengirim…" : "Kirim ke draf Kerja"}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
