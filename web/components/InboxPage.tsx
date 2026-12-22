import { ConversationRow } from "./ConversationRow.tsx";

import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { type ProjectInfo, type TaskListItem } from "../api.ts";
import { isTaskUnread, sortSidebarTasks, type TaskSeenState } from "../lib/sidebar.ts";
import { taskPath } from "../lib/paths.ts";
import { InboxIcon } from "./SidebarIcons.tsx";

/** Daftar percakapan lintas project, memakai status baca yang sama dengan sidebar. */
export function InboxPage({
  tasks,
  projects,
  seenTasks,
}: {
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  seenTasks: TaskSeenState;
}) {
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const navigate = useNavigate();
  const [search] = useSearchParams();

  const names = useMemo(() => new Map(projects.map(project => [project.id, project.name])), [projects]);
  const conversations = useMemo(() => sortSidebarTasks(tasks), [tasks]);
  const unread = conversations.filter(task => isTaskUnread(task, seenTasks));
  const visible = filter === "unread" ? unread : conversations;

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-8 pt-5 pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <InboxIcon className="h-4 w-4 text-muted" />
          <h2 className="text-lg font-semibold text-ink">Kotak Masuk</h2>
          {unread.length > 0 && (
            <span className="rounded-full bg-hover px-2 py-0.5 text-[10.5px] font-medium text-muted">
              {unread.length} belum dibaca
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-muted">Percakapan dari semua project, aktivitas terbaru di atas.</p>
        <div className="mt-3 flex items-center gap-1.5">
          {([
            ["all", `Semua · ${conversations.length}`],
            ["unread", `Belum dibaca · ${unread.length}`],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`rounded-md border px-2.5 py-1 text-[11.5px] transition-colors ${
                filter === id
                  ? "border-line-strong bg-hover font-medium text-ink"
                  : "border-line bg-panel text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-[880px]">
          {visible.length === 0 ? (
            <p className="rounded-xl border border-line bg-panel px-4 py-6 text-center text-xs text-faint">
              {filter === "unread" ? "Semua percakapan sudah dibaca." : "Belum ada percakapan."}
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-panel">
              {visible.map(task => (
                <ConversationRow
                  key={task.id}
                  task={task}
                  projectName={names.get(task.projectId)}
                  isUnread={isTaskUnread(task, seenTasks)}
                  onOpen={() => navigate(taskPath(task.id, "work", search))}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
