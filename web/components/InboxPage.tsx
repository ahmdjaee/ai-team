import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ROLE_SHORT, type ProjectInfo, type TaskListItem } from "../api.ts";
import {
  ROLE_CODE,
  formatRelativeAge,
  isAttentionStatus,
  isDoneStatus,
  taskStatusSummary,
} from "../lib/sidebar.ts";
import { taskPath } from "../routes.tsx";
import { CheckIcon, ChevronRightIcon, InboxIcon } from "./SidebarIcons.tsx";

type InboxFilter = "all" | "attention" | "done";

const BADGE_STYLE: Record<"yellow" | "orange" | "red" | "blue" | "muted", string> = {
  yellow: "bg-tag-yellow text-tag-yellow-ink",
  orange: "bg-tag-orange text-tag-orange-ink",
  red: "bg-tag-red text-tag-red-ink",
  blue: "bg-tag-blue text-tag-blue-ink",
  muted: "bg-hover text-muted",
};

const DOT_STYLE: Record<"yellow" | "orange" | "red" | "blue" | "muted", string> = {
  yellow: "bg-tag-yellow-ink",
  orange: "bg-tag-orange-ink",
  red: "bg-tag-red-ink",
  blue: "bg-accent",
  muted: "bg-faint",
};

function descriptionFor(task: TaskListItem): string {
  if (task.status === "waiting") return "Menunggu persetujuan atau jawaban Anda di thread tugas.";
  if (task.status === "needs_review") {
    if (task.suggestedNext) {
      return `Agen mengusulkan oper ke ${ROLE_SHORT[task.suggestedNext.role]}${task.suggestedNext.note ? ` — ${task.suggestedNext.note}` : ""}`;
    }
    return "Tugas selesai dikerjakan dan siap dibaca / ditinjau.";
  }
  if (task.status === "failed") return "Giliran terakhir berakhir gagal — buka tugas untuk memeriksa galat.";
  if (task.review?.status === "approved") {
    return task.review.comment ? `Disetujui — ${task.review.comment}` : "Tugas telah disetujui.";
  }
  if (task.status === "cancelled") return "Tugas dibatalkan.";
  return task.costUsd > 0 ? `Tugas selesai · $${task.costUsd.toFixed(4)}` : "Tugas selesai.";
}

function NotificationRow({
  task,
  projectName,
  done,
  onOpen,
}: {
  task: TaskListItem;
  projectName?: string;
  done: boolean;
  onOpen: () => void;
}) {
  const summary = taskStatusSummary(task);
  const tagText =
    done && task.review?.status === "approved"
      ? "Disetujui"
      : done
        ? task.status === "cancelled"
          ? "Dibatalkan"
          : "Selesai"
        : summary.text;
  const tagClass = done
    ? task.status === "cancelled"
      ? "bg-hover text-muted"
      : "bg-tag-green text-tag-green-ink"
    : BADGE_STYLE[summary.tone];

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 hover:bg-hover/60"
    >
      <span className="mt-1 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        {done ? (
          <CheckIcon className="h-3 w-3 text-tag-green-ink" />
        ) : (
          <span className={`h-1.5 w-1.5 rounded-full ${DOT_STYLE[summary.tone]}`} />
        )}
      </span>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`truncate text-[13px] ${done ? "text-muted" : "font-medium text-ink"}`}>{task.title}</span>
          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${tagClass}`}>{tagText}</span>
        </div>
        <p className="flex items-center gap-1.5 truncate text-[11.5px] text-faint">
          {projectName && <span className={done ? "text-faint" : "font-medium text-muted"}>{projectName}</span>}
          {projectName && <span aria-hidden="true">·</span>}
          <span className="font-mono">{task.id}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono font-medium">{ROLE_CODE[task.role]}</span>
          <span aria-hidden="true">·</span>
          <span className={`min-w-0 truncate ${done ? "text-faint" : "text-muted"}`}>{descriptionFor(task)}</span>
        </p>
      </div>

      <span className="mt-0.5 flex shrink-0 items-center gap-2 font-mono text-[11px] text-faint">
        <span>{formatRelativeAge(task.updatedAt)}</span>
        <ChevronRightIcon className="h-3 w-3" />
      </span>
    </button>
  );
}

/**
 * Halaman Kotak Masuk (`/inbox`) — daftar notifikasi sederhana lintas project.
 * Hanya menampilkan informasi status & ringkasan; klik baris mana saja untuk langsung membuka tugasnya.
 */
export function InboxPage({ tasks, projects }: { tasks: TaskListItem[]; projects: ProjectInfo[] }) {
  const [filter, setFilter] = useState<InboxFilter>("all");
  const navigate = useNavigate();
  const [search] = useSearchParams();

  const names = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const attention = useMemo(() => tasks.filter((t) => isAttentionStatus(t.status)), [tasks]);
  const recentDone = useMemo(() => tasks.filter((t) => isDoneStatus(t.status)).slice(0, 12), [tasks]);

  const showAttention = filter === "all" || filter === "attention";
  const showDone = filter === "all" || filter === "done";

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-8 pt-5 pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <InboxIcon className="h-4 w-4 text-tag-yellow-ink" />
          <h2 className="text-lg font-semibold text-ink">Kotak Masuk</h2>
          {attention.length > 0 && (
            <span className="rounded-full bg-tag-yellow px-2 py-0.5 font-mono text-[10.5px] font-semibold text-tag-yellow-ink">
              {attention.length} baru
            </span>
          )}
          <span className="ml-auto text-xs text-faint">Klik notifikasi untuk membuka tugas terkait</span>
        </div>

        <div className="mt-3 flex items-center gap-1.5">
          {(
            [
              ["all", `Semua · ${attention.length + recentDone.length}`],
              ["attention", `Butuh Anda · ${attention.length}`],
              ["done", `Selesai · ${recentDone.length}`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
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
        <div className="mx-auto max-w-[880px] space-y-6">
          {showAttention && (
            <section>
              <div className="mb-2 flex items-center gap-1.5 px-1 font-mono text-[10px] font-semibold tracking-wider text-muted">
                <span>PERLU PERHATIAN</span>
                <span className="text-faint">· {attention.length}</span>
              </div>
              {attention.length === 0 ? (
                <p className="rounded-xl border border-line bg-panel px-4 py-6 text-center text-xs text-faint">
                  Tidak ada tugas yang menunggu keputusan Anda saat ini.
                </p>
              ) : (
                <div className="overflow-hidden rounded-xl border border-line bg-panel">
                  {attention.map((task) => (
                    <NotificationRow
                      key={task.id}
                      task={task}
                      projectName={names.get(task.projectId)}
                      done={false}
                      onOpen={() => navigate(taskPath(task.id, undefined, search))}
                    />
                  ))}
                </div>
              )}
            </section>
          )}

          {showDone && (
            <section>
              <div className="mb-2 flex items-center gap-1.5 px-1 font-mono text-[10px] font-semibold tracking-wider text-faint">
                <span>RIWAYAT TERBARU</span>
                <span>· {recentDone.length}</span>
              </div>
              {recentDone.length === 0 ? (
                <p className="rounded-xl border border-line bg-sunken px-4 py-6 text-center text-xs text-faint">
                  Belum ada riwayat tugas selesai.
                </p>
              ) : (
                <div className="overflow-hidden rounded-xl border border-line bg-sunken">
                  {recentDone.map((task) => (
                    <NotificationRow
                      key={task.id}
                      task={task}
                      projectName={names.get(task.projectId)}
                      done
                      onOpen={() => navigate(taskPath(task.id, undefined, search))}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
