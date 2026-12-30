import { RoleLabel } from "./RoleLabel.tsx";
import { RelativeTime } from "./RelativeTime.tsx";
import { memo, useMemo } from "react";
import {
  ROLE_SHORT,
  STATUS_LABEL,
  type ProjectInfo,
  type RoleId,
  type RoleInfo,
  type TaskListItem,
  type TaskStatus,
} from "../api.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import {
  sortSidebarTasks,
  isTaskUnread,
  taskMetaEmphasis,
  taskRowMarker,
  taskRowStatus,
  type SidebarStatusTab,
  type TaskMetaEmphasis,
  type TaskRowMarker,
  type TaskSeenState,
} from "../lib/sidebar.ts";
import { Select } from "./Select.tsx";
import { FilterIcon } from "./SidebarIcons.tsx";
import { Tooltip } from "./Tooltip.tsx";

const META_TONE: Record<TaskMetaEmphasis, string> = {
  red: "text-tag-red-ink",
  muted: "text-muted",
  faint: "text-faint",
};

const MARKER_TONE: Record<TaskRowMarker["kind"], string> = {
  attention: "bg-tag-yellow-ink",
  failed: "bg-tag-red-ink",
  unread: "bg-accent-ink",
  running: "bg-live-dot",
};

function TaskRow({
  task,
  projectName,
  selected,
  unread,
  onSelect,
}: {
  task: TaskListItem;
  projectName?: string;
  selected: boolean;
  unread: boolean;
  onSelect: (id: string) => void;
}) {
  const status = taskRowStatus(task);
  const metaTone = taskMetaEmphasis(task);
  const marker = taskRowMarker(task, unread);
  return (
    <button
      type="button"
      onClick={() => onSelect(task.id)}
      className={`group block w-full rounded-lg border px-2.5 py-2.5 text-left transition-colors ${
        selected ? "border-line bg-hover" : "border-transparent hover:bg-hover/55"
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`min-w-0 flex-1 truncate text-[12.5px] leading-[1.35] ${
            selected || unread ? "font-medium text-ink" : "text-ink/85 group-hover:text-ink"
          }`}
        >
          {task.title}
        </span>
        {marker && (
          <span
            data-unread-dot={unread || undefined}
            data-active-dot={marker.kind === "running" || undefined}
            title={marker.label}
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${MARKER_TONE[marker.kind]} ${
              marker.kind === "running" ? "animate-pulse" : ""
            }`}
          />
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] leading-4 text-faint">
        <span className="shrink-0 tabular-nums text-faint/80">{task.id}</span>
        <span className="text-faint/40" aria-hidden="true">
          ·
        </span>
        <RoleLabel role={task.role} />
        {status && (
          <>
            <span className="text-faint/40" aria-hidden="true">
              ·
            </span>
            <span className={`min-w-0 truncate ${META_TONE[metaTone]}`}>{status}</span>
          </>
        )}
        {projectName && (
          <>
            <span className="shrink-0 text-faint/40" aria-hidden="true">
              ·
            </span>
            <span className="min-w-0 truncate text-faint/80">{projectName}</span>
          </>
        )}
        <span className="ml-auto shrink-0 tabular-nums text-[10px] text-faint/75">
          <RelativeTime value={task.updatedAt} />
        </span>
      </div>
    </button>
  );
}

/** Saringan bot sebagai tombol ikon di samping pemilih project; bertitik kalau sedang menyaring. */
export function BotFilterSelect({
  value,
  roles,
  onChange,
}: {
  value: RoleId | "";
  roles?: RoleInfo[];
  onChange: (role: RoleId | "") => void;
}) {
  const roleEntries: Array<{ value: string; label: string }> =
    roles && roles.length > 0
      ? roles.map((r) => ({ value: r.id, label: r.shortLabel || r.title }))
      : (Object.entries(ROLE_SHORT) as [RoleId, string][]).map(([role, label]) => ({ value: role, label }));
  return (
    <Tooltip label={value ? `Saring bot · ${roleShortOf(value)}` : "Saring menurut bot"} side="bottom">
      <Select
        size="sm"
        value={value}
        muted={!value}
        onChange={(next) => onChange(next as RoleId | "")}
        ariaLabel="Saring menurut bot"
        trigger={
          <span className="relative">
            <FilterIcon className="h-4 w-4" />
            {value && (
              <span className="absolute -top-1 -right-1 h-1.5 w-1.5 rounded-full bg-accent-ink" aria-hidden="true" />
            )}
          </span>
        }
        // Tombol ikon polos: tanpa kotak dan tanpa panah bawaan Select.
        className="!h-8 w-8 shrink-0 justify-center !rounded-lg !border-transparent !bg-transparent !px-0 !shadow-none hover:!bg-hover hover:text-ink focus-visible:!border-line-strong [&>svg]:hidden"
        options={[{ value: "", label: "Semua bot" }, ...roleEntries]}
      />
    </Tooltip>
  );
}

/**
 * Daftar tugas terurut menurut aktivitas terbaru, tanpa pengelompokan status.
 * Tiap baris kartu dua tingkat: judul, lalu nomor, bot, status, dan umur.
 */
export const TaskList = memo(function TaskList({
  tasks,
  projects,
  showProject,
  selectedId,
  seenTasks,
  statusTab,
  exactStatus,
  onSelect,
  onSelectStatusTab,
}: {
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  /** Nama project hanya tampil saat "Semua project" dipilih. */
  showProject: boolean;
  selectedId?: string;
  seenTasks: TaskSeenState;
  statusTab: SidebarStatusTab;
  exactStatus?: TaskStatus;
  onSelect: (id: string) => void;
  onSelectStatusTab: (tab: SidebarStatusTab) => void;
}) {
  const names = useMemo(() => new Map(projects.map((item) => [item.id, item.name])), [projects]);
  const orderedTasks = useMemo(() => sortSidebarTasks(tasks), [tasks]);

  const statusFilterLabel = exactStatus
    ? STATUS_LABEL[exactStatus]
    : statusTab === "attention"
      ? "Butuh Anda"
      : statusTab === "active"
        ? "Aktif"
        : undefined;

  return (
    <div className="flex h-full flex-col">
      {/* Penanda ringan bila URL membawa filter status (mis. ?status=failed) */}
      {statusFilterLabel && (
        <div className="flex items-center justify-between px-4.5 py-1.5 text-[10.5px] text-muted">
          <span>Status: {statusFilterLabel}</span>
          <button type="button" onClick={() => onSelectStatusTab("all")} className="text-faint hover:text-ink">
            Reset
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-2 pt-2 pb-4">
        {tasks.length === 0 && <p className="px-2 py-6 text-xs text-faint">Belum ada tugas yang cocok.</p>}

        <div className="space-y-1.5">
          {orderedTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              projectName={showProject ? names.get(task.projectId) : undefined}
              selected={selectedId === task.id}
              unread={isTaskUnread(task, seenTasks, selectedId)}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
    </div>
  );
});
