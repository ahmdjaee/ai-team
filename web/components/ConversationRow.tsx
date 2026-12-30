import { STATUS_LABEL, STATUS_STYLE, type TaskListItem } from "../api.ts";
import { inboxSnippet, needsOwner } from "../lib/inbox.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { RelativeTime } from "./RelativeTime.tsx";

/** Baris percakapan; status baca dan navigasi diberikan oleh pemanggil. */
export function ConversationRow({ task, projectName, isUnread, onOpen }: {
  task: TaskListItem;
  projectName?: string;
  isUnread: boolean;
  onOpen: () => void;
}) {
  const waiting = needsOwner(task);
  const dot = waiting ? "bg-tag-yellow-ink" : "bg-accent";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex h-[68px] w-full items-center gap-3.5 border-b border-line text-left outline-none transition-colors hover:bg-hover/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
    >
      <span className="flex w-2 shrink-0 items-center justify-center">
        {isUnread ? (
          <span role="img" aria-label="Belum dibaca" className={`h-2 w-2 rounded-full ${dot}`} />
        ) : (
          // Tag "butuh Anda" di kanan sudah menyebut keadaannya.
          waiting && <span aria-hidden="true" className={`h-2 w-2 rounded-full ${dot}`} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[13px] text-ink ${isUnread ? "font-semibold" : ""}`}>{task.title}</span>
        <span className="mt-0.5 block truncate text-xs text-muted">{inboxSnippet(task)}</span>
      </span>
      {waiting && (
        <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE.waiting}`}>{STATUS_LABEL.waiting}</span>
      )}
      <span className="max-w-[35%] shrink-0 truncate text-[11px] text-faint">
        {task.id} · {roleShortOf(task.role)} · {projectName ?? task.projectId}
      </span>
      <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-faint">
        <RelativeTime value={task.updatedAt} />
      </span>
    </button>
  );
}
