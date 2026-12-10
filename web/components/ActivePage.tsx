import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ROLE_SHORT, api, type ProjectInfo, type Slots, type TaskListItem } from "../api.ts";
import { ROLE_CODE, formatRelativeAge } from "../lib/sidebar.ts";
import { taskPath } from "../routes.tsx";
import { Button } from "./Button.tsx";
import { ActivityIcon, ArrowUpRightIcon, LockIcon } from "./SidebarIcons.tsx";

/**
 * Halaman Sedang Berjalan (`/active`) — memantau semua agen aktif & antrean lintas project,
 * lengkap dengan kapasitas slot agen dan pintasan ke Live / Chat.
 */
export function ActivePage({
  tasks,
  projects,
  slots,
  onChanged,
}: {
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  slots?: Slots;
  onChanged: () => void;
}) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const projectsMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const running = useMemo(() => tasks.filter((t) => t.status === "running"), [tasks]);
  const queued = useMemo(() => tasks.filter((t) => t.status === "queued"), [tasks]);
  const inUse = slots?.inUse ?? running.length;
  const maxSlots = slots?.max ?? 2;

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-8 pt-5 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <ActivityIcon className="h-4 w-4 text-tag-red-ink" />
          <h2 className="text-lg font-semibold text-ink">Sedang Berjalan</h2>
          <span className="rounded-full bg-tag-red px-2 py-0.5 font-mono text-[10.5px] font-semibold text-tag-red-ink">
            {running.length} agen aktif
          </span>

          <div className="ml-auto flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-1.5 text-xs">
            <span className="text-muted">Slot agen</span>
            <span className="inline-flex items-center gap-1" aria-hidden="true">
              {Array.from({ length: Math.max(1, maxSlots) }, (_, i) => (
                <span
                  key={i}
                  className={`h-1.5 w-3 rounded-sm ${i < inUse ? "bg-accent" : "bg-line-strong"}`}
                />
              ))}
            </span>
            <span className="font-mono font-semibold text-ink">
              {inUse} / {maxSlots}
            </span>
          </div>
        </div>
        <p className="mt-2 text-xs text-muted">
          Pantau seluruh bot yang sedang berjalan lintas project beserta status slot dan antrean workspace.
        </p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-[1040px] space-y-6">
          {running.length === 0 ? (
            <div className="rounded-xl border border-line bg-panel px-6 py-10 text-center text-sm text-faint">
              Tidak ada agen yang sedang berjalan saat ini.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {running.map((task) => {
                const project = projectsMap.get(task.projectId);
                const latest = task.assignments.at(-1);
                return (
                  <div
                    key={task.id}
                    className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4"
                  >
                    <div className="flex items-center gap-2 text-xs">
                      {project && <span className="font-medium text-accent-ink">{project.name}</span>}
                      {project && <span className="text-faint">·</span>}
                      <span className="font-mono text-muted">{task.id}</span>
                      <span className="rounded bg-hover px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted">
                        {ROLE_CODE[task.role]}
                      </span>
                      {task.live && (
                        <span className="inline-flex items-center gap-1 rounded bg-tag-red px-1.5 py-0.5 text-[10px] font-semibold text-tag-red-ink">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-tag-red-ink" />
                          live browser
                        </span>
                      )}
                      <span className="ml-auto font-mono text-[11px] text-faint">
                        {formatRelativeAge(task.startedAt ?? task.updatedAt)}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-ink">{task.title}</h3>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-sunken px-3 py-2 text-[11.5px] text-muted">
                      <span>{ROLE_SHORT[task.role]}</span>
                      {latest?.engine === "antigravity" && <span>· Gemini</span>}
                      {latest?.context && <span>· Konteks {Math.round(latest.context.percentage)}%</span>}
                      {task.assetCount > 0 && <span>· {task.assetCount} bukti</span>}
                      {task.costUsd > 0 && <span className="font-mono">· ${task.costUsd.toFixed(4)}</span>}
                      {project && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-faint">
                          <LockIcon className="h-2.5 w-2.5 text-tag-yellow-ink" />
                          {project.workspaceDir}
                        </span>
                      )}
                    </div>

                    <div className="mt-auto flex items-center gap-2 pt-1">
                      {task.live ? (
                        <>
                          <Button size="sm" onClick={() => navigate(taskPath(task.id, "live", search))}>
                            <span>Pantau Live</span>
                            <ArrowUpRightIcon className="h-2.5 w-2.5" />
                          </Button>
                          <button
                            type="button"
                            onClick={() => navigate(taskPath(task.id, "work", search))}
                            className="rounded-lg border border-line bg-raised px-3 py-1.5 text-xs text-ink transition-colors hover:bg-hover"
                          >
                            Buka Chat
                          </button>
                        </>
                      ) : (
                        <Button size="sm" onClick={() => navigate(taskPath(task.id, "work", search))}>
                          <span>Buka Chat</span>
                          <ArrowUpRightIcon className="h-2.5 w-2.5" />
                        </Button>
                      )}
                      <button
                        type="button"
                        onClick={() => void api.interrupt(task.id).then(onChanged)}
                        className="ml-auto rounded-lg bg-tag-red px-3 py-1.5 text-xs font-medium text-tag-red-ink transition-opacity hover:opacity-90"
                      >
                        Stop
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {queued.length > 0 && (
            <section className="rounded-xl border border-line bg-panel p-4">
              <div className="mb-3 flex items-center gap-2">
                <span className="font-mono text-[10px] font-semibold tracking-wider text-muted">ANTREAN WORKSPACE</span>
                <span className="rounded-full bg-tag-gray px-2 py-0.5 text-[10px] text-tag-gray-ink">
                  {queued.length} mengantre
                </span>
              </div>
              <div className="space-y-2">
                {queued.map((task) => {
                  const project = projectsMap.get(task.projectId);
                  return (
                    <div
                      key={task.id}
                      className="flex flex-wrap items-center gap-2.5 rounded-lg border border-line bg-sunken px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-muted">{task.id}</span>
                      <span className="rounded bg-hover px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted">
                        {ROLE_CODE[task.role]}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate(taskPath(task.id, undefined, search))}
                        className="min-w-0 flex-1 truncate text-left font-medium text-ink hover:underline"
                      >
                        {project ? `${project.name} · ` : ""}
                        {task.title}
                      </button>
                      <span className="text-[11px] text-faint">Menunggu giliran slot / kunci workspace</span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
