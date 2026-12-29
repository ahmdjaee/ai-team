import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type AutonomyMode, type EngineId, type RoleInfo } from "../api.ts";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { OVERLAY_SELECTOR, shouldStopOnEscape } from "../lib/escape-stop.ts";
import { lastBrowserAction } from "../lib/live-action.ts";
import { nextSettingsTab } from "../lib/task-header.ts";
import { projectPath, type Tab } from "../lib/paths.ts";
import { useTaskThread } from "../useTaskThread.ts";
import { ENGINE_SHORT, useEngines } from "./EnginePicker.tsx";
import { SpinnerIcon, StatusCard } from "./ChatBits.tsx";
import { TaskThread } from "./TaskThread.tsx";
import { OwnerMessage } from "./thread/ThreadMessages.tsx";

const AskPanel = lazy(() => import("./AskPanel.tsx").then((m) => ({ default: m.AskPanel })));
const Attachments = lazy(() => import("./Attachments.tsx").then((m) => ({ default: m.Attachments })));
const Diff = lazy(() => import("./Diff.tsx").then((m) => ({ default: m.Diff })));
const LiveView = lazy(() => import("./LiveView.tsx").then((m) => ({ default: m.LiveView })));
const TaskNotes = lazy(() => import("./TaskNotes.tsx").then((m) => ({ default: m.TaskNotes })));
const TaskReport = lazy(() => import("./TaskReport.tsx").then((m) => ({ default: m.TaskReport })));
const TaskSettings = lazy(() => import("./TaskSettings.tsx").then((m) => ({ default: m.TaskSettings })));

const tabFallback = <p className="p-6 text-xs text-faint">Memuat tampilan…</p>;

const ASK_KEY = "ai-team-ask";

/** Peringatan ringkas di header hanya jika akun mesin penugasan bermasalah. */
function EngineWarning({ engine = "claude" }: { engine?: EngineId }) {
  const { engines } = useEngines();
  const info = engines?.find((item) => item.id === engine);
  if (!info || info.available) return null;
  return (
    <Link
      to="/settings"
      title={info.reason}
      className="shrink-0 rounded bg-tag-yellow px-1.5 py-0.5 text-[11px] text-tag-yellow-ink hover:underline"
    >
      {ENGINE_SHORT[engine]} · akun belum siap
    </Link>
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="h-3.5 w-3.5 shrink-0">
      <path
        d="M8 2.2 9.4 6.1 13.3 7.5 9.4 8.9 8 12.8 6.6 8.9 2.7 7.5 6.6 6.1 8 2.2Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DotsHorizontalIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="h-4 w-4">
      <circle cx="3.25" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="12.75" cy="8" r="1.25" />
    </svg>
  );
}

/** Halaman tugas yang belum selesai dimuat. Dari chat tugas baru: pesan Anda sudah tampil dan agen terlihat bersiap. */
function TaskLoading({ taskId, pending }: { taskId: string; pending?: unknown }) {
  const text = typeof pending === "string" ? pending : undefined;
  const [since] = useState(() => Date.now());
  if (!text) {
    return (
      <p className="flex items-center justify-center gap-2 p-6 text-sm text-muted">
        <SpinnerIcon className="h-4 w-4 text-accent" />
        Memuat tugas…
      </p>
    );
  }
  return (
    <div data-task-loading className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <OwnerMessage text={text} taskId={taskId} />
      </div>
      <div className="px-4 pb-4 pt-2">
        <StatusCard
          tone="active"
          icon={<SpinnerIcon className="h-4 w-4" />}
          title="Menyiapkan tugas"
          description="Menyiapkan agen…"
          since={since}
        />
      </div>
    </div>
  );
}

export function TaskDetail({
  taskId,
  tab,
  onTab,
  roles,
  targetUrlFor,
  refreshKey,
  onChanged,
}: {
  taskId: string;
  tab: Tab;
  onTab: (tab: Tab, replace?: boolean) => void;
  roles: RoleInfo[];
  /** URL uji bawaan project (lalu `.env`) untuk kotak chat, kalau tugasnya belum punya. */
  targetUrlFor?: (projectId: string) => string;
  refreshKey: number;
  onChanged: () => void;
}) {
  // undefined = judul sedang tidak disunting.
  const [titleDraft, setTitleDraft] = useState<string | undefined>(undefined);
  const [search] = useSearchParams();
  const [asking, setAsking] = useState(() => {
    try {
      return localStorage.getItem(ASK_KEY) === "1";
    } catch {
      return false;
    }
  });

  // Ctrl+K (Cmd+K) membuka/menutup panel Tanya dari tab mana pun; Esc menutupnya.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setAsking((value) => !value);
        return;
      }
      if (event.key === "Escape") setAsking(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(ASK_KEY, asking ? "1" : "0");
    } catch {
      // localStorage bisa diblokir; abaikan
    }
  }, [asking]);
  const {
    detail,
    events,
    status,
    streaming,
    context: liveContext,
    live,
    reportRevision,
    error,
    deleted,
    disconnected,
    hasMore,
    loadingOlder,
    loadOlder,
  } = useTaskThread(taskId, refreshKey);
  // Pesan pembuka dari chat tugas baru: ditampilkan selama tugasnya dimuat, supaya halaman tidak berkedip kosong.
  const location = useLocation();
  const pendingOpening = (location.state as { pending?: unknown } | null)?.pending;
  // Esc = tombol Stop, selama tidak ada lapisan lain (dialog, daftar pilihan, panel Tanya, sunting judul) yang memakainya.
  const stopState = useRef({ busy: false, overlay: false });
  stopState.current.busy = status === "working" || status === "starting" || status === "waiting";
  stopState.current.overlay = asking || titleDraft !== undefined;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { busy, overlay } = stopState.current;
      if (
        !shouldStopOnEscape({
          key: event.key,
          busy,
          defaultPrevented: event.defaultPrevented,
          isComposing: event.isComposing,
          repeat: event.repeat,
          modified: event.ctrlKey || event.metaKey || event.altKey || event.shiftKey,
          overlayOpen: overlay || document.querySelector(OVERLAY_SELECTOR) !== null,
        })
      )
        return;
      event.preventDefault();
      void api.interrupt(taskId).then(onChanged);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [taskId, onChanged]);

  // Tab Live hanya butuh satu string; dihitung hanya saat tab itu terbuka.
  const lastAction = useMemo(() => (tab === "live" ? lastBrowserAction(events) : undefined), [tab, events]);
  const closeAsk = useCallback(() => setAsking(false), []);
  // Pindah tugas tidak boleh meninggalkan nama tugas sebelumnya di kotak sunting.
  useEffect(() => setTitleDraft(undefined), [taskId]);

  // Dihapus selagi terbuka (di tab ini atau tab lain), atau alamat lama dari tugas yang sudah dihapus.
  if (deleted) {
    return (
      <div className="p-6">
        <p data-task-deleted className="rounded-lg border border-line bg-panel p-3 text-sm text-muted">
          Tugas <span className="font-mono text-ink">{taskId}</span> sudah dihapus beserta lampirannya. Rujukannya di
          Report project tetap ada dengan label dihapus.
        </p>
        <Link to="/" className="mt-3 inline-block text-sm text-accent underline underline-offset-2">
          Kembali ke daftar tugas
        </Link>
      </div>
    );
  }

  if (!detail) {
    // Tautan dalam membuat id yang sudah tidak ada jadi mudah dibuka (mis. bookmark lama).
    if (error) {
      return (
        <div className="p-6">
          <p className="rounded-lg border border-line bg-panel p-3 text-sm text-muted">
            Tugas <span className="font-mono text-ink">{taskId}</span> tidak ditemukan — {error}
          </p>
          <Link to="/" className="mt-3 inline-block text-sm text-accent underline underline-offset-2">
            Kembali ke daftar tugas
          </Link>
        </div>
      );
    }
    return <TaskLoading taskId={taskId} pending={pendingOpening} />;
  }
  const { task } = detail;
  const busy = status === "working" || status === "starting" || status === "waiting";

  const saveTitle = () => {
    const next = titleDraft?.trim() ?? "";
    setTitleDraft(undefined);
    if (!next || next === task.title) return;
    void api
      .renameTask(task.id, next)
      .then(onChanged)
      .catch((error: Error) => alert(error.message));
  };

  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
      <header data-task-header className="border-b border-line px-4">
        <div className="flex h-12 min-w-0 items-center gap-3">
          {/* Kiri: project / judul tugas (klik untuk ganti nama) */}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {detail.project && (
              <>
                <Link
                  to={projectPath(detail.project.id, search)}
                  title={`Project ${detail.project.name} · workspace ${detail.project.workspaceDir}`}
                  className="max-w-[9rem] shrink-0 truncate text-xs font-medium text-muted transition-colors hover:text-ink"
                >
                  {detail.project.name}
                </Link>
                <span aria-hidden="true" className="shrink-0 text-xs text-faint">
                  /
                </span>
              </>
            )}
            {titleDraft === undefined ? (
              <h2
                onClick={() => setTitleDraft(task.title)}
                title={`${task.id} · ${task.title} — klik untuk mengganti nama`}
                className="min-w-0 cursor-text truncate rounded px-1 py-0.5 text-[13px] font-semibold text-ink hover:bg-hover"
              >
                {task.title}
              </h2>
            ) : (
              <input
                autoFocus
                value={titleDraft}
                maxLength={140}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={saveTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveTitle();
                  if (e.key === "Escape") setTitleDraft(undefined);
                }}
                className="min-w-0 flex-1 rounded border border-accent bg-page px-1.5 py-0.5 text-[13px] font-semibold text-ink outline-none"
              />
            )}
            <EngineWarning engine={task.assignments.at(-1)?.engine} />
            {task.worktree && !task.worktree.removedAt && (
              <button
                type="button"
                onClick={() => onTab("diff")}
                title={`Worktree terisolasi: ${task.worktree.branch} (${task.worktree.path})`}
                className="hidden shrink-0 rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-accent-ink hover:opacity-90 sm:inline-flex"
              >
                {task.worktree.branch}
              </button>
            )}
          </div>

          {/* Tengah-kanan: segmented view switcher */}
          <nav
            aria-label="Tampilan tugas"
            className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-xs"
          >
            {(
              [
                ["work", "Kerja"],
                ["live", "Live"],
                ["report", "Laporan"],
                ["docs", "Lampiran"],
                ["notes", "Catatan"],
                ["diff", "Diff"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onTab(value)}
                className={`flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors ${
                  tab === value ? "bg-hover font-medium text-ink" : "text-muted hover:bg-hover/70 hover:text-ink"
                }`}
              >
                {value === "live" && live.active && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-tag-red-ink" />
                )}
                {value === "notes" && detail.hasNotes && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                <span>{label}</span>
                {value === "report" && detail.assets.length > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-faint">{detail.assets.length}</span>
                )}
                {value === "docs" && detail.docs.length > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-faint">{detail.docs.length}</span>
                )}
              </button>
            ))}
          </nav>

          {/* Kanan: Tanya · Stop (saat berjalan) · Setelan (⋯) */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAsking((value) => !value)}
              title="Tanya soal tugas ini tanpa mengganggu percakapan utama (Ctrl+K)"
              aria-pressed={asking}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                asking ? "bg-accent-soft text-accent-ink" : "text-muted hover:bg-hover hover:text-ink"
              }`}
            >
              <SparkIcon />
              <span>Tanya</span>
            </button>

            {busy && (
              <button
                type="button"
                onClick={() => void api.interrupt(task.id).then(onChanged)}
                title="Hentikan giliran agen (Esc)"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-tag-red-ink/40 bg-tag-red px-2.5 text-xs font-medium text-tag-red-ink transition-colors hover:border-tag-red-ink"
              >
                <span className="h-2 w-2 rounded-[2px] bg-current" aria-hidden="true" />
                <span>Stop</span>
              </button>
            )}

            <button
              type="button"
              data-task-settings-trigger
              onClick={() => onTab(nextSettingsTab(tab))}
              title="Setelan tugas"
              aria-label="Setelan tugas"
              aria-pressed={tab === "settings"}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                tab === "settings" ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
              }`}
            >
              <DotsHorizontalIcon />
            </button>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1">
        {tab === "work" && (
          <TaskThread
            taskId={task.id}
            task={task}
            roles={roles}
            defaultTargetUrl={targetUrlFor?.(task.projectId)}
            mode={detail.mode}
            onChangeMode={(next: AutonomyMode) => void api.setMode(task.id, next).then(onChanged)}
            contextUsage={liveContext ?? task.assignments.at(-1)?.context}
            costUsd={task.costUsd}
            onChanged={onChanged}
            events={events}
            status={status}
            streaming={streaming}
            error={error}
            taskStatus={task.status}
            canSend={task.status !== "cancelled"}
            disconnected={disconnected}
            hasMore={hasMore}
            loadingOlder={loadingOlder}
            onLoadOlder={loadOlder}
          />
        )}

        {tab !== "work" && (
          <Suspense fallback={tabFallback}>
            {tab === "live" && <LiveView taskId={task.id} live={live} lastAction={lastAction} />}

            {tab === "report" && (
              <TaskReport key={task.id} taskId={task.id} projectId={task.projectId} revision={reportRevision} />
            )}

            {tab === "docs" && <Attachments taskId={task.id} docs={detail.docs} />}

            {tab === "notes" && <TaskNotes taskId={task.id} onSaved={onChanged} />}

            {tab === "diff" && (
              <Diff
                projectId={detail.project?.id}
                taskId={task.id}
                worktree={task.worktree}
                checkpoints={task.checkpoints}
                taskBusy={busy}
                onTaskChanged={onChanged}
                onOpenWork={() => onTab("work")}
              />
            )}

            {tab === "settings" && <TaskSettings detail={detail} />}
          </Suspense>
        )}
      </div>

      </div>

      {asking && (
        <Suspense fallback={null}>
          <AskPanel taskId={task.id} onClose={closeAsk} />
        </Suspense>
      )}
    </div>
  );
}
