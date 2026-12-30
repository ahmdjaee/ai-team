import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { ProjectInfo, RoleId, RoleInfo } from "../api.ts";
import { newTaskTooltip, projectPills } from "../lib/sidebar.ts";
import { ProjectPicker } from "./ProjectPicker.tsx";
import { BookIcon, ComposeIcon, GridIcon } from "./SidebarIcons.tsx";
import { BotFilterSelect } from "./TaskList.tsx";
import { Tooltip } from "./Tooltip.tsx";

function ProjectPill({
  to,
  active,
  ariaLabel,
  className,
  children,
}: {
  to: string;
  active: boolean;
  ariaLabel: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <Link
      to={to}
      aria-label={ariaLabel}
      aria-current={active ? "page" : undefined}
      className={`flex h-8 min-w-0 items-center justify-center gap-2 rounded-lg px-2.5 text-[11.5px] font-medium text-ink transition-colors ${
        active ? "bg-line-strong" : "bg-hover hover:bg-line-strong/70"
      } ${className}`}
    >
      {children}
    </Link>
  );
}

/** Panel milik satu project: pemilih project, saringan bot, tugas baru, riwayat (`children`), Hub, dan Memori project. */
export function SidebarPanel({
  pathname,
  projects,
  activeProject,
  targetHub,
  filterProject,
  filterRole,
  roles,
  workspaceDir,
  newTaskBlocked,
  onSelectProject,
  onFilterRole,
  onNewTask,
  children,
}: {
  pathname: string;
  projects: ProjectInfo[];
  activeProject?: ProjectInfo;
  /** Project tujuan kedua pil; saat "Semua project" mengikuti tugas yang terbuka. */
  targetHub?: ProjectInfo;
  filterProject: string;
  filterRole: RoleId | "";
  roles?: RoleInfo[];
  workspaceDir: string;
  newTaskBlocked?: string;
  onSelectProject: (projectId: string) => void;
  onFilterRole: (role: RoleId | "") => void;
  onNewTask: () => void;
  children: ReactNode;
}) {
  const [search] = useSearchParams();
  const pills = projectPills(targetHub, pathname, search);
  const composing = pathname === "/tasks/new";

  return (
    <div data-sidebar-panel className="flex h-full min-w-0 flex-1 flex-col border-r border-line">
      {/* Setinggi kepala halaman, dan garisnya sejajar dengan garis pertama di rel (`SidebarRail.tsx`). */}
      <div data-sidebar-topbar className="flex h-13 shrink-0 items-center border-b border-line px-4.5">
        <h1 aria-label="AI TEAM" className="flex items-baseline gap-1.5 text-[12.5px] font-semibold tracking-wide text-ink">
          <span className="grid h-5 place-items-center rounded-[5px] bg-ink px-1.5 pt-0.5 text-[11px] font-bold text-page">AI</span>
          TEAM
        </h1>
      </div>

      <div className="mt-1 flex h-10 shrink-0 items-center px-2.5">
        <ProjectPicker projects={projects} value={filterProject} workspaceDir={workspaceDir} onChange={onSelectProject} />
        <BotFilterSelect value={filterRole} roles={roles} onChange={onFilterRole} />
        <Tooltip label={newTaskTooltip(activeProject?.name, newTaskBlocked)} side="bottom">
          <button
            type="button"
            onClick={newTaskBlocked ? undefined : onNewTask}
            aria-label="Tugas baru"
            aria-current={composing ? "page" : undefined}
            // Bukan `disabled`: tombolnya tetap bisa disorot supaya tooltip menjelaskan alasannya.
            aria-disabled={newTaskBlocked ? true : undefined}
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
              composing ? "bg-hover text-ink" : "text-muted"
            } ${newTaskBlocked ? "cursor-default opacity-40" : "hover:bg-hover hover:text-ink"}`}
          >
            <ComposeIcon className="h-4 w-4" />
          </button>
        </Tooltip>
      </div>

      <div className="min-h-0 flex-1">{children}</div>

      {targetHub && pills && (
        <nav data-sidebar-nav aria-label="Navigasi project" className="flex shrink-0 gap-1.5 px-2.5 pt-2 pb-3">
          <ProjectPill
            to={pills.hub.to}
            active={pills.hub.active}
            ariaLabel={`Buka Hub project ${targetHub.name}`}
            className="shrink-0"
          >
            <GridIcon className="h-3.5 w-3.5" />
            <span>Hub</span>
          </ProjectPill>
          <ProjectPill
            to={pills.memory.to}
            active={pills.memory.active}
            ariaLabel={`Memori project ${targetHub.name}`}
            className="flex-1"
          >
            <BookIcon className="h-3.5 w-3.5" />
            <span className="truncate">Memori project</span>
          </ProjectPill>
        </nav>
      )}
    </div>
  );
}
