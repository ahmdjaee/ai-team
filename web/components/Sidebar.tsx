import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ProjectInfo, RoleId, RoleInfo, Slots, TaskListItem, TaskStatus } from "../api.ts";
import {
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  type SidebarStatusTab,
  type TaskSeenState,
} from "../lib/sidebar.ts";
import type { Theme } from "../theme.ts";
import { SidebarPanel } from "./SidebarPanel.tsx";
import { SidebarRail } from "./SidebarRail.tsx";
import { TaskList } from "./TaskList.tsx";

const SIDEBAR_WIDTH_KEY = "ai-team-sidebar-width";

function readSidebarWidth(): number {
  try {
    return clampSidebarWidth(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

/**
 * Sidebar = rel ikon yang selalu tampil (hal global) + panel satu project yang hilang saat dilipat.
 * Berkas ini hanya menyusun keduanya dan mengurus lebar serta geser.
 */
export function Sidebar({
  collapsed,
  onToggleCollapse,
  pathname,
  selectedTaskId,
  seenTasks,
  tasks,
  roles,
  projects,
  activeProject,
  hubProject,
  filterProject,
  filterRole,
  statusTab,
  exactStatus,
  slots,
  workspaceDir,
  theme,
  inboxUnreadCount,
  activeCount,
  newTaskBlocked,
  onNewTask,
  onOpenPalette,
  onNavigatePage,
  onSelectProject,
  onCreateProject,
  onSelectTask,
  onFilterRole,
  onSelectStatusTab,
  onCycleTheme,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  pathname: string;
  selectedTaskId?: string;
  seenTasks: TaskSeenState;
  tasks: TaskListItem[];
  roles?: RoleInfo[];
  projects: ProjectInfo[];
  activeProject?: ProjectInfo;
  hubProject?: ProjectInfo;
  filterProject: string;
  filterRole: RoleId | "";
  statusTab: SidebarStatusTab;
  exactStatus?: TaskStatus;
  slots?: Slots;
  workspaceDir: string;
  theme: Theme;
  inboxUnreadCount: number;
  activeCount: number;
  newTaskBlocked?: string;
  onNewTask: () => void;
  onOpenPalette: () => void;
  onNavigatePage: (path: string) => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: () => void;
  onSelectTask: (id: string) => void;
  onFilterRole: (role: RoleId | "") => void;
  onSelectStatusTab: (tab: SidebarStatusTab) => void;
  onCycleTheme: () => void;
}) {
  const [width, setWidth] = useState<number>(() => readSidebarWidth());
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;

  // Simpan lebar ke localStorage setelah drag selesai atau saat reset.
  useEffect(() => {
    if (dragging) return;
    try {
      localStorage.setItem(SIDEBAR_WIDTH_KEY, String(width));
    } catch {
      // localStorage bisa diblokir; abaikan
    }
  }, [width, dragging]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (collapsed || event.button !== 0 || event.detail >= 2) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = widthRef.current;
    setDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const next = clampSidebarWidth(startWidth + (moveEvent.clientX - startX));
      setWidth(next);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const resetWidth = () => {
    setWidth(SIDEBAR_DEFAULT_WIDTH);
  };

  const targetHub = projects.find((project) => project.id === filterProject) ?? hubProject;

  return (
    <aside
      data-sidebar
      style={{ width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : width }}
      className={`relative flex h-full shrink-0 bg-panel ${dragging ? "" : "transition-[width] duration-150"}`}
    >
      <SidebarRail
        collapsed={collapsed}
        pathname={pathname}
        inboxUnreadCount={inboxUnreadCount}
        activeCount={activeCount}
        slots={slots}
        theme={theme}
        projectName={activeProject?.name}
        newTaskBlocked={newTaskBlocked}
        onToggleCollapse={onToggleCollapse}
        onCreateProject={onCreateProject}
        onNewTask={onNewTask}
        onOpenPalette={onOpenPalette}
        onNavigatePage={onNavigatePage}
        onCycleTheme={onCycleTheme}
      />

      {!collapsed && (
        <>
          <SidebarPanel
            pathname={pathname}
            projects={projects}
            activeProject={activeProject}
            targetHub={targetHub}
            filterProject={filterProject}
            filterRole={filterRole}
            roles={roles}
            workspaceDir={activeProject?.workspaceDir ?? workspaceDir}
            newTaskBlocked={newTaskBlocked}
            onSelectProject={onSelectProject}
            onFilterRole={onFilterRole}
            onNewTask={onNewTask}
          >
            <TaskList
              tasks={tasks}
              projects={projects}
              showProject={!filterProject}
              selectedId={selectedTaskId}
              seenTasks={seenTasks}
              statusTab={statusTab}
              exactStatus={exactStatus}
              onSelect={onSelectTask}
              onSelectStatusTab={onSelectStatusTab}
            />
          </SidebarPanel>

          {/* Handle resize tepi kanan (min 260px, maks 440px, double-click reset ke 292px) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Ubah lebar sidebar"
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={width}
            title="Seret untuk mengubah lebar sidebar · Klik ganda untuk reset"
            onPointerDown={startResize}
            onDoubleClick={resetWidth}
            className="group absolute top-0 -right-[3px] z-20 h-full w-[6px] cursor-col-resize select-none"
          >
            <div
              className={`mx-auto h-full w-[2px] transition-colors ${
                dragging ? "bg-accent" : "bg-transparent group-hover:bg-line-strong"
              }`}
            />
          </div>
        </>
      )}
    </aside>
  );
}
