import { RoleLabel } from "./RoleLabel.tsx";
import { type TaskListItem } from "../api.ts";
import { RelativeTime } from "./RelativeTime.tsx";
import { ChevronRightIcon } from "./SidebarIcons.tsx";

/** Baris percakapan; status baca dan navigasi diberikan oleh pemanggil. */
export function ConversationRow({ task, projectName, isUnread, onOpen }: {
  task: TaskListItem;
  projectName?: string;
  isUnread: boolean;
  onOpen: () => void;
}) {
  const activity = task.status === "running" ? "Agen sedang bekerja"
    : task.status === "queued" ? "Menunggu giliran"
      : task.status === "waiting" ? "Agen menunggu jawaban Anda"
        : task.status === "failed" ? "Terjadi kendala"
          : undefined;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 border-b border-line px-4 py-3.5 text-left transition-colors last:border-b-0 hover:bg-hover/60"
    >
      <span className="flex w-2 shrink-0 items-center justify-center">
        {isUnread && (
          <span role="img" aria-label="Belum dibaca" className="h-2 w-2 rounded-full bg-tag-green-ink" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-[13px] ${isUnread ? "font-semibold text-ink" : "text-ink/85"}`}>
          {task.title}
        </div>
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-faint">
          <span className="truncate">{projectName ?? task.projectId}</span>
          <span aria-hidden="true">·</span>
          <RoleLabel role={task.role} full />
          <span aria-hidden="true">·</span>
          <span className="shrink-0">{task.id}</span>
        </div>
        {activity && <p className="mt-1 text-[11px] text-muted">{activity}</p>}
      </div>
      <span className="flex shrink-0 items-center gap-2 text-[11px] text-faint">
        <span><RelativeTime value={task.updatedAt} /></span>
        <ChevronRightIcon className="h-3 w-3" />
      </span>
    </button>
  );
}
