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
  taskStatusSummary,
  type SidebarStatusTab,
  type TaskMetaEmphasis,
  type TaskSeenState,
} from "../lib/sidebar.ts";
import { Select } from "./Select.tsx";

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
  unread,
  onSelect,
}: {
  task: TaskListItem;
  projectName?: string;
  selected: boolean;
  unread: boolean;
  onSelect: (id: string) => void;
}) {
  const summary = taskStatusSummary(task);
  const metaTone = taskMetaEmphasis(task);
  // Teks rutin ("perlu dibaca", "dikerjakan", "selesai") disembunyikan supaya nama project tidak terpotong.
  const showSummary =
    summary.text !== "perlu dibaca" && summary.text !== "dikerjakan" && summary.text !== "selesai";
  const unreadDotClass = task.status === "failed" ? "bg-tag-red-ink" : "bg-tag-green-ink";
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
        {unread && (
          <span
            data-unread-dot
            title="Belum dibuka"
            className={`h-2 w-2 shrink-0 rounded-full ${unreadDotClass}`}
          />
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] leading-4 text-faint">
        <span className="shrink-0 tabular-nums text-faint/80">{task.id}</span>
        <span className="text-faint/40" aria-hidden="true">
          ·
        </span>
        <RoleLabel role={task.role} />
        {showSummary && (
          <>
            <span className="text-faint/40" aria-hidden="true">
              ·
            </span>
            <span className={`min-w-0 truncate ${META_TONE[metaTone]}`}>{summary.text}</span>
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

/** Pemilih saringan bot ringkas yang seragam tinggi & gayanya dengan pemilih project. */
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
  const currentLabel = value ? roleShortOf(value) : "Bot";
  return (
    <Select
      size="sm"
      value={value}
      muted={!value}
      onChange={(next) => onChange(next as RoleId | "")}
      ariaLabel="Saring menurut bot"
      title={value ? `Filter bot: ${currentLabel}` : "Saring menurut bot"}
      trigger={<span className={`truncate ${value ? "font-medium text-ink" : "text-muted"}`}>{currentLabel}</span>}
      className="!h-[30px] shrink-0 !gap-1.5 !rounded-lg !px-2 !text-[11.5px] !shadow-none"
      options={[{ value: "", label: "Semua bot" }, ...roleEntries]}
    />
  );
}

/**
 * Daftar tugas terurut menurut aktivitas terbaru, tanpa pengelompokan status.
 * dengan format kartu 2 baris yang seragam.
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
        <div className="flex items-center justify-between border-b border-line/60 px-3 py-1.5 text-[10.5px] text-muted">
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
