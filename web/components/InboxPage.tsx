import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { type ProjectInfo, type TaskListItem } from "../api.ts";
import { startOfDay } from "../lib/day.ts";
import { groupInboxByDay, inboxTabs, type InboxTab } from "../lib/inbox.ts";
import { isTaskUnread, sortSidebarTasks, type TaskSeenState } from "../lib/sidebar.ts";
import { taskPath } from "../lib/paths.ts";
import { Button } from "./Button.tsx";
import { ConversationRow } from "./ConversationRow.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { Select } from "./Select.tsx";
import { CheckIcon } from "./SidebarIcons.tsx";
import { TabBar } from "./TabBar.tsx";

const EMPTY: Record<InboxTab, string> = {
  all: "Belum ada percakapan.",
  unread: "Semua percakapan sudah dibaca.",
  attention: "Tidak ada yang menunggu Anda.",
};

/** Hari ini (tengah malam setempat). Daftar baru dirender ulang saat harinya berganti, bukan tiap menit. */
function useToday(): number {
  const [today, setToday] = useState(() => startOfDay(Date.now()));
  useEffect(() => {
    const timer = setInterval(() => setToday(startOfDay(Date.now())), 60_000);
    return () => clearInterval(timer);
  }, []);
  return today;
}

/** Daftar percakapan lintas project, memakai status baca yang sama dengan sidebar. */
export function InboxPage({
  tasks,
  projects,
  seenTasks,
  onMarkRead,
}: {
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  seenTasks: TaskSeenState;
  /** Tandai tugas-tugas ini sudah dibaca. Tanpa ini tombol "Tandai semua dibaca" tidak ditampilkan. */
  onMarkRead?: (ids: string[]) => void;
}) {
  const [tab, setTab] = useState<InboxTab>("all");
  const [project, setProject] = useState("");
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const today = useToday();

  const names = useMemo(() => new Map(projects.map((item) => [item.id, item.name])), [projects]);
  // Project yang dihapus selagi disaring kembali ke semua project.
  const scope = names.has(project) ? project : "";
  const conversations = useMemo(() => sortSidebarTasks(tasks), [tasks]);
  const lists = useMemo(() => inboxTabs(conversations, seenTasks, scope), [conversations, seenTasks, scope]);
  const days = useMemo(() => groupInboxByDay(lists[tab], today), [lists, tab, today]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Kotak Masuk"
        tabs={
          <TabBar
            ariaLabel="Saringan Kotak Masuk"
            tabs={[
              { id: "all", label: "Semua", count: lists.all.length },
              { id: "unread", label: "Belum dibaca", count: lists.unread.length },
              { id: "attention", label: "Butuh Anda", count: lists.attention.length },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
        actions={
          <>
            <Select
              value={scope}
              onChange={setProject}
              ariaLabel="Saring menurut project"
              options={[{ value: "", label: "Semua project" }, ...projects.map((item) => ({ value: item.id, label: item.name }))]}
              size="sm"
              muted
              className="max-w-48"
            />
            {onMarkRead && (
              <Button
                variant="ghost"
                size="xs"
                disabled={lists.unread.length === 0}
                onClick={() => onMarkRead(lists.unread.map((task) => task.id))}
              >
                <CheckIcon />
                Tandai semua dibaca
              </Button>
            )}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-8">
        {days.length === 0 ? (
          <p className="py-16 text-center text-xs text-faint">{EMPTY[tab]}</p>
        ) : (
          days.map((day) => (
            <section key={day.label} className="pt-6">
              <h2 className="pb-1 text-[11px] font-medium text-muted">{day.label}</h2>
              {day.tasks.map((task) => (
                <ConversationRow
                  key={task.id}
                  task={task}
                  projectName={names.get(task.projectId)}
                  isUnread={isTaskUnread(task, seenTasks)}
                  onOpen={() => navigate(taskPath(task.id, "work", search))}
                />
              ))}
            </section>
          ))
        )}
      </div>
    </div>
  );
}
