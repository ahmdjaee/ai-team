import { memo, useEffect, useMemo, useState } from "react";
import {
  ROLE_SHORT,
  STATUS_LABEL,
  type ProjectInfo,
  type RoleId,
  type TaskListItem,
  type TaskStatus,
} from "../api.ts";
import {
  ROLE_CODE,
  formatRelativeAge,
  groupSidebarTasks,
  taskMetaEmphasis,
  taskStatusSummary,
  type SidebarStatusTab,
  type TaskMetaEmphasis,
} from "../lib/sidebar.ts";
import { Select } from "./Select.tsx";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from "./SidebarIcons.tsx";

const DONE_PREVIEW_COUNT = 6;

const TONE_DOT: Record<"yellow" | "orange" | "red" | "blue" | "muted", string> = {
  yellow: "bg-tag-yellow-ink",
  orange: "bg-tag-orange-ink/80",
  red: "bg-tag-red-ink",
  blue: "bg-accent",
  muted: "bg-faint/70",
};

const META_TONE: Record<TaskMetaEmphasis, string> = {
  yellow: "text-tag-yellow-ink",
  red: "text-tag-red-ink",
  muted: "text-muted",
  faint: "text-faint",
};

function TaskRow({
  task,
  projectName,
  selected,
  onSelect,
}: {
  task: TaskListItem;
  projectName?: string;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const summary = taskStatusSummary(task);
  const metaTone = taskMetaEmphasis(task);
  return (
    <button
      type="button"
      onClick={() => onSelect(task.id)}
      className={`group block w-full rounded-md px-2 py-1.5 text-left transition-colors ${
        selected ? "bg-hover" : "hover:bg-hover/55"
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            task.live ? "animate-pulse bg-live-dot" : TONE_DOT[summary.tone]
          }`}
        />
        <span
          className={`min-w-0 flex-1 truncate text-[12.5px] leading-[1.35] ${
            selected ? "font-medium text-ink" : "text-ink/90 group-hover:text-ink"
          }`}
        >
          {task.title}
        </span>
      </div>
      <div className="mt-0.5 flex items-center gap-1.5 pl-3.5 text-[10.5px] leading-4 text-faint">
        <span className="shrink-0 tabular-nums text-faint/80">{task.id}</span>
        <span className="text-faint/40" aria-hidden="true">
          ·
        </span>
        <span className="shrink-0 font-medium text-muted/85">{ROLE_CODE[task.role]}</span>
        <span className="text-faint/40" aria-hidden="true">
          ·
        </span>
        <span className={`min-w-0 truncate ${META_TONE[metaTone]}`}>{summary.text}</span>
        {projectName && (
          <>
            <span className="shrink-0 text-faint/40" aria-hidden="true">
              ·
            </span>
            <span className="min-w-0 truncate text-faint/75">{projectName}</span>
          </>
        )}
        <span className="ml-auto shrink-0 tabular-nums text-[10px] text-faint/75">
          {formatRelativeAge(task.updatedAt)}
        </span>
      </div>
    </button>
  );
}

function DoneTaskRow({
  task,
  selected,
  onSelect,
}: {
  task: TaskListItem;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const cancelled = task.status === "cancelled";
  return (
    <button
      type="button"
      onClick={() => onSelect(task.id)}
      className={`group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
        selected ? "bg-hover" : "hover:bg-hover/55"
      }`}
    >
      {cancelled ? (
        <span className="flex h-3 w-3 shrink-0 items-center justify-center text-[10px] text-faint">—</span>
      ) : (
        <CheckIcon className="h-3 w-3 shrink-0 text-tag-green-ink/80" />
      )}
      <span
        className={`min-w-0 flex-1 truncate text-[12px] leading-[1.35] ${
          selected ? "font-medium text-ink" : "text-muted group-hover:text-ink"
        }`}
      >
        {task.title}
      </span>
      <span className="shrink-0 text-[10px] text-faint/70">{ROLE_CODE[task.role]}</span>
      <span className="shrink-0 tabular-nums text-[10px] text-faint/70">{formatRelativeAge(task.updatedAt)}</span>
    </button>
  );
}

/**
 * Daftar tugas Opsi D: filter tenang 1 baris (`Semua  Butuh Anda  Aktif  ···  Semua bot ▾`)
 * diikuti daftar terkelompok per urgensi (`BUTUH ANDA` → `SEDANG BERJALAN` → `SELESAI`).
 */
export const TaskList = memo(function TaskList({
  tasks,
  projects,
  showProject,
  selectedId,
  filterRole,
  statusTab,
  exactStatus,
  onSelect,
  onFilterRole,
  onSelectStatusTab,
}: {
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  /** Nama project hanya tampil saat "Semua project" dipilih. */
  showProject: boolean;
  selectedId?: string;
  filterRole: RoleId | "";
  statusTab: SidebarStatusTab;
  exactStatus?: TaskStatus;
  onSelect: (id: string) => void;
  onFilterRole: (role: RoleId | "") => void;
  onSelectStatusTab: (tab: SidebarStatusTab) => void;
}) {
  const [, setTick] = useState(0);
  const [doneOpen, setDoneOpen] = useState(true);
  const [showAllDone, setShowAllDone] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const names = useMemo(() => new Map(projects.map((item) => [item.id, item.name])), [projects]);
  const groups = useMemo(() => groupSidebarTasks(tasks), [tasks]);

  // Kalau tugas yang sedang dibuka ada di ekor daftar selesai, bentangkan otomatis supaya sorotannya kelihatan.
  const selectedInTail = Boolean(
    selectedId && groups.done.slice(DONE_PREVIEW_COUNT).some((task) => task.id === selectedId),
  );
  const expandedDone = showAllDone || selectedInTail;
  const visibleDone = expandedDone ? groups.done : groups.done.slice(0, DONE_PREVIEW_COUNT);
  const hiddenDoneCount = groups.done.length - visibleDone.length;

  const tabs: readonly { id: SidebarStatusTab; label: string }[] = [
    { id: "all", label: "Semua" },
    { id: "attention", label: "Butuh Anda" },
    { id: "active", label: "Aktif" },
  ];

  return (
    <div className="flex h-full flex-col">
      {/* Baris filter tenang tanpa kotak bertumpuk */}
      <div data-sidebar-filters className="flex items-center gap-2.5 border-b border-line/70 px-3 py-1.5">
        {tabs.map((tab) => {
          const active = !exactStatus && statusTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectStatusTab(tab.id)}
              className={`inline-flex items-center gap-1 py-0.5 text-[11px] leading-4 transition-colors ${
                active ? "font-semibold text-ink" : "text-faint hover:text-muted"
              }`}
            >
              {tab.id === "active" && groups.active.length > 0 && (
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-live-dot" aria-hidden="true" />
              )}
              <span>{tab.label}</span>
            </button>
          );
        })}

        <div className="ml-auto flex shrink-0 items-center">
          <Select
            variant="chip"
            size="sm"
            value={filterRole}
            onChange={(value) => onFilterRole(value as RoleId | "")}
            ariaLabel="Saring menurut bot"
            className="!gap-1 !px-1 !py-0.5 !text-[11px] !leading-4 text-faint hover:text-muted"
            options={[
              { value: "", label: "Semua bot" },
              ...(Object.entries(ROLE_SHORT) as [RoleId, string][]).map(([value, label]) => ({ value, label })),
            ]}
          />
        </div>
      </div>

      {/* Penanda ringan bila URL membawa status spesifik lama (mis. ?status=failed) */}
      {exactStatus && (
        <div className="flex items-center justify-between border-b border-line/60 px-3 py-1.5 text-[10.5px] text-muted">
          <span>Status: {STATUS_LABEL[exactStatus]}</span>
          <button type="button" onClick={() => onSelectStatusTab("all")} className="text-faint hover:text-ink">
            Reset
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 pt-1.5 pb-3">
        {tasks.length === 0 && <p className="px-2 py-6 text-xs text-faint">Belum ada tugas yang cocok.</p>}

        {groups.attention.length > 0 && (
          <section aria-label="Tugas butuh perhatian">
            <div className="flex items-center justify-between px-2 pt-1 pb-1">
              <span className="text-[10px] font-medium tracking-[0.06em] uppercase text-faint">Butuh Anda</span>
              <span className="text-[10px] tabular-nums text-faint/70">{groups.attention.length}</span>
            </div>
            <div className="space-y-0.5">
              {groups.attention.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  projectName={showProject ? names.get(task.projectId) : undefined}
                  selected={selectedId === task.id}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </section>
        )}

        {groups.active.length > 0 && (
          <section aria-label="Tugas sedang berjalan" className={groups.attention.length > 0 ? "mt-3" : ""}>
            <div className="flex items-center justify-between px-2 pt-1 pb-1">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-medium tracking-[0.06em] uppercase text-faint">
                {groups.active.some((task) => task.live) && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-live-dot" aria-hidden="true" />
                )}
                <span>Sedang berjalan</span>
              </span>
              <span className="text-[10px] tabular-nums text-faint/70">{groups.active.length}</span>
            </div>
            <div className="space-y-0.5">
              {groups.active.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  projectName={showProject ? names.get(task.projectId) : undefined}
                  selected={selectedId === task.id}
                  onSelect={onSelect}
                />
              ))}
            </div>
          </section>
        )}

        {groups.done.length > 0 && (
          <section
            aria-label="Tugas selesai"
            className={groups.attention.length > 0 || groups.active.length > 0 ? "mt-3" : ""}
          >
            <button
              type="button"
              onClick={() => setDoneOpen((value) => !value)}
              className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left transition-colors hover:bg-hover/40"
            >
              <span className="inline-flex items-center gap-1 text-[10px] font-medium tracking-[0.06em] uppercase text-faint">
                {doneOpen ? (
                  <ChevronDownIcon className="h-2.5 w-2.5" />
                ) : (
                  <ChevronRightIcon className="h-2.5 w-2.5" />
                )}
                <span>Selesai</span>
              </span>
              <span className="text-[10px] tabular-nums text-faint/70">{groups.done.length}</span>
            </button>
            {doneOpen && (
              <div className="mt-0.5 space-y-0.5">
                {visibleDone.map((task) => (
                  <DoneTaskRow
                    key={task.id}
                    task={task}
                    selected={selectedId === task.id}
                    onSelect={onSelect}
                  />
                ))}
                {hiddenDoneCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAllDone(true)}
                    className="w-full rounded-md px-2 py-1.5 pl-7 text-left text-[11px] text-faint transition-colors hover:bg-hover/40 hover:text-muted"
                  >
                    + {hiddenDoneCount} tugas selesai lainnya…
                  </button>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
});
