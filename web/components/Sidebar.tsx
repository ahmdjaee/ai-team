import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
import { projectPath } from "../lib/paths.ts";
import { THEME_LABEL, type Theme } from "../theme.ts";
import { ProjectPicker } from "./ProjectPicker.tsx";
import {
  ActivityIcon,
  BarChartIcon,
  BellIcon,
  BookIcon,
  ContrastIcon,
  DoubleLeftIcon,
  DoubleRightIcon,
  FolderIcon,
  FolderPlusIcon,
  GridIcon,
  LockIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from "./SidebarIcons.tsx";
import { BotFilterSelect, TaskList } from "./TaskList.tsx";

const SIDEBAR_WIDTH_KEY = "ai-team-sidebar-width";

function readSidebarWidth(): number {
  try {
    return clampSidebarWidth(localStorage.getItem(SIDEBAR_WIDTH_KEY));
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

function ThemeIcon({ theme, className = "h-3 w-3" }: { theme: Theme; className?: string }) {
  if (theme === "dark") return <MoonIcon className={className} />;
  if (theme === "light") return <SunIcon className={className} />;
  return <ContrastIcon className={className} />;
}

function MiniSlotDots({ inUse, max }: { inUse: number; max: number }) {
  const total = Math.max(1, Math.min(6, max || 4));
  return (
    <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={`h-[5px] w-[5px] rounded-full ${index < inUse ? "bg-accent" : "bg-line-strong"}`}
        />
      ))}
    </span>
  );
}

function RailButton({
  onClick,
  title,
  active = false,
  primary = false,
  disabled = false,
  badge,
  badgeTone = "yellow",
  children,
}: {
  onClick: () => void;
  title: string;
  active?: boolean;
  primary?: boolean;
  disabled?: boolean;
  badge?: number;
  badgeTone?: "yellow" | "red";
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={
        primary
          ? `relative flex h-[34px] w-[34px] items-center justify-center rounded-lg border transition-colors disabled:pointer-events-none disabled:opacity-40 ${
              active
                ? "border-line-strong bg-hover text-ink"
                : "border-line-strong/80 bg-raised text-ink/90 hover:border-line-strong hover:bg-hover hover:text-ink"
            }`
          : `relative flex h-[34px] w-[34px] items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
              active ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
            }`
      }
    >
      {active && (
        <span className="absolute -left-[9px] top-1.5 h-5 w-[3px] rounded-full bg-accent" aria-hidden="true" />
      )}
      {children}
      {badge !== undefined && badge > 0 && (
        <span
          className={`absolute -top-1 -right-1 flex min-w-[16px] items-center justify-center rounded-full border border-panel px-1 font-mono text-[9px] font-bold leading-[14px] ${
            badgeTone === "red" ? "bg-tag-red text-tag-red-ink" : "bg-tag-yellow text-tag-yellow-ink"
          }`}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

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

  const [search] = useSearchParams();
  const effectiveWorkspace = activeProject?.workspaceDir ?? workspaceDir;
  const targetHub = projects.find((project) => project.id === filterProject) ?? hubProject;
  const hubActive = pathname.startsWith("/projects/");
  const inUse = slots?.inUse ?? 0;
  const maxSlots = slots?.max ?? 0;

  return (
    <aside
      data-sidebar
      style={{ width: collapsed ? SIDEBAR_COLLAPSED_WIDTH : width }}
      className={`relative flex h-full shrink-0 flex-col border-r border-line bg-panel ${
        dragging ? "" : "transition-[width] duration-150"
      }`}
    >
      {collapsed ? (
        <div className="flex h-full flex-col items-center gap-2 py-3">
          <RailButton onClick={onToggleCollapse} title="Buka sidebar (Ctrl+B)">
            <DoubleRightIcon className="h-3 w-3" />
          </RailButton>

          <RailButton
            onClick={onNewTask}
            active={pathname === "/tasks/new"}
            disabled={Boolean(newTaskBlocked)}
            primary
            title={newTaskBlocked ?? "Tugas baru"}
          >
            <PlusIcon className="h-3.5 w-3.5" />
          </RailButton>

          <div className="my-0.5 h-px w-6 bg-line" aria-hidden="true" />

          <RailButton
            onClick={() => onNavigatePage("/inbox")}
            active={pathname === "/inbox"}
            badge={inboxUnreadCount}
            badgeTone="yellow"
            title={inboxUnreadCount > 0 ? `Kotak Masuk (${inboxUnreadCount} belum dibaca)` : "Kotak Masuk"}
          >
            <BellIcon className="h-3.5 w-3.5" />
          </RailButton>

          <RailButton
            onClick={() => onNavigatePage("/active")}
            active={pathname === "/active"}
            badge={activeCount}
            badgeTone="red"
            title={activeCount > 0 ? `Sedang Berjalan (${activeCount} aktif)` : "Sedang Berjalan"}
          >
            <ActivityIcon className="h-3.5 w-3.5" />
          </RailButton>

          <RailButton
            onClick={onOpenPalette}
            active={pathname.startsWith("/projects/")}
            title="Cari tugas / ganti project (Ctrl+P)"
          >
            <FolderIcon className="h-3.5 w-3.5" />
          </RailButton>

          <div className="flex-1" />

          <RailButton onClick={() => onNavigatePage("/memory")} active={pathname === "/memory"} title="Memori Global">
            <BookIcon className="h-3.5 w-3.5" />
          </RailButton>

          <RailButton onClick={() => onNavigatePage("/settings")} active={pathname === "/settings"} title="Pengaturan">
            <SettingsIcon className="h-3.5 w-3.5" />
          </RailButton>

          <div className="my-0.5 h-px w-6 bg-line" aria-hidden="true" />

          <div
            title={`Slot agen: ${inUse}/${maxSlots}${slots?.workspaceBusy ? " · workspace terkunci" : ""}`}
            className="py-1"
          >
            <MiniSlotDots inUse={inUse} max={maxSlots} />
          </div>

          <button
            type="button"
            onClick={onCycleTheme}
            title={`Tema: ${THEME_LABEL[theme]} — klik untuk ganti`}
            aria-label={`Tema: ${THEME_LABEL[theme]}`}
            className="flex h-7 w-7 items-center justify-center rounded-md text-faint transition-colors hover:bg-hover hover:text-ink"
          >
            <ThemeIcon theme={theme} className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : (
        <>
          {/* Baris atas 49px (sejajar header kanan): wordmark + ikon cari, project baru, masuk (lonceng), lipat */}
          <div data-sidebar-topbar className="flex h-[49px] shrink-0 items-center justify-between border-b border-line px-3.5">
            <h1 className="shrink-0 text-[12.5px] font-semibold tracking-wider text-ink">AI TEAM</h1>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onOpenPalette}
                title="Cari tugas, ganti project, atau aksi cepat (Ctrl+P)"
                aria-label="Buka pencarian cepat"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <SearchIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onCreateProject}
                title="Buat project baru"
                aria-label="Buat project baru"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <FolderPlusIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onNavigatePage("/inbox")}
                title={inboxUnreadCount > 0 ? `Kotak Masuk (${inboxUnreadCount} belum dibaca)` : "Kotak Masuk"}
                aria-label={inboxUnreadCount > 0 ? `Kotak Masuk (${inboxUnreadCount} belum dibaca)` : "Kotak Masuk"}
                className={`relative flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                  pathname === "/inbox" ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
                }`}
              >
                <BellIcon className="h-3.5 w-3.5" />
                {inboxUnreadCount > 0 && (
                  <span
                    className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-tag-green-ink ring-[1.5px] ring-panel"
                    aria-hidden="true"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Lipat sidebar (Ctrl+B)"
                aria-label="Lipat sidebar"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <DoubleLeftIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Baris 1: Pemilih Project + Filter Bot + tombol Tugas baru (seragam h-30px) */}
          <ProjectPicker
            projects={projects}
            value={filterProject}
            onChange={onSelectProject}
            onCreateProject={onCreateProject}
            onNewTask={onNewTask}
            newTaskBlocked={newTaskBlocked}
            botFilter={<BotFilterSelect value={filterRole} roles={roles} onChange={onFilterRole} />}
          />

          {/* Baris 2: Navigasi 3 kolom ber-ikon (Aktif · Memori · Hub) */}
          <nav
            data-sidebar-nav
            aria-label="Navigasi utama"
            className={`grid shrink-0 gap-1 border-b border-line px-2.5 pt-0.5 pb-2.5 ${
              targetHub ? "grid-cols-3" : "grid-cols-2"
            }`}
          >
            <button
              type="button"
              onClick={() => onNavigatePage("/active")}
              title={activeCount > 0 ? `Sedang Berjalan (${activeCount} aktif)` : "Sedang Berjalan"}
              className={`group flex h-[27px] min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] leading-none transition-colors ${
                pathname === "/active"
                  ? "bg-hover font-medium text-ink"
                  : "bg-hover/35 text-muted hover:bg-hover/70 hover:text-ink"
              }`}
            >
              {activeCount > 0 ? (
                <span data-active-dot className="relative flex h-2 w-2 shrink-0 items-center justify-center" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-live-dot opacity-60" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-live-dot" />
                </span>
              ) : (
                <ActivityIcon
                  className={`h-3 w-3 shrink-0 transition-colors ${
                    pathname === "/active" ? "text-ink/80" : "text-faint group-hover:text-muted"
                  }`}
                />
              )}
              <span className="truncate">Aktif</span>
              {activeCount > 0 && (
                <span className="shrink-0 font-mono text-[10.5px] font-medium tabular-nums text-tag-red-ink">
                  {activeCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onNavigatePage("/memory")}
              title="Memori Global"
              className={`group flex h-[27px] min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] leading-none transition-colors ${
                pathname === "/memory"
                  ? "bg-hover font-medium text-ink"
                  : "bg-hover/35 text-muted hover:bg-hover/70 hover:text-ink"
              }`}
            >
              <BookIcon
                className={`h-3 w-3 shrink-0 transition-colors ${
                  pathname === "/memory" ? "text-ink/80" : "text-faint group-hover:text-muted"
                }`}
              />
              <span className="truncate">Memori</span>
            </button>

            {targetHub && (
              <Link
                to={projectPath(targetHub.id, search)}
                title={`Buka Hub ${targetHub.name}`}
                aria-label={`Buka Hub project ${targetHub.name}`}
                className={`group flex h-[27px] min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-[11.5px] leading-none transition-colors ${
                  hubActive
                    ? "bg-hover font-medium text-ink"
                    : "bg-hover/35 text-muted hover:bg-hover/70 hover:text-ink"
                }`}
              >
                <GridIcon
                  className={`h-3 w-3 shrink-0 transition-colors ${
                    hubActive ? "text-ink/80" : "text-faint group-hover:text-muted"
                  }`}
                />
                <span className="truncate">Hub</span>
              </Link>
            )}
          </nav>

          {/* Daftar tugas */}
          <div className="min-h-0 flex-1">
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
          </div>

          {/* Footer minimal: Pengaturan + Analitik + Tema + Slot & Workspace */}
          <div className="space-y-2 border-t border-line bg-sunken px-2.5 py-2.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onNavigatePage("/settings")}
                className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors ${
                  pathname === "/settings"
                    ? "bg-hover font-medium text-ink"
                    : "text-muted hover:bg-hover/70 hover:text-ink"
                }`}
              >
                <SettingsIcon className={`h-3.5 w-3.5 ${pathname === "/settings" ? "text-ink" : "text-faint"}`} />
                <span className="truncate">Pengaturan</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigatePage("/analytics")}
                title="Analitik & Biaya"
                aria-label="Analitik dan Biaya"
                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] transition-colors ${
                  pathname === "/analytics"
                    ? "bg-hover font-medium text-ink"
                    : "text-muted hover:bg-hover/70 hover:text-ink"
                }`}
              >
                <BarChartIcon className={`h-3.5 w-3.5 ${pathname === "/analytics" ? "text-ink" : "text-faint"}`} />
              </button>

              <button
                type="button"
                onClick={onCycleTheme}
                title="Ganti tema"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-raised px-2 py-1 text-[10.5px] text-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                <ThemeIcon theme={theme} className="h-2.5 w-2.5" />
                <span>{THEME_LABEL[theme]}</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 px-1.5 text-[10px] text-faint">
              <MiniSlotDots inUse={inUse} max={maxSlots} />
              <span className="shrink-0 font-mono text-muted">
                {inUse}/{maxSlots} slot
              </span>
              {slots?.workspaceBusy && (
                <span title="Workspace sedang terkunci oleh tugas berjalan" className="inline-flex items-center text-tag-yellow-ink">
                  <LockIcon className="h-2.5 w-2.5" />
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span className="min-w-0 flex-1 truncate font-mono" title={effectiveWorkspace}>
                {effectiveWorkspace}
              </span>
            </div>
          </div>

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
            className={`group absolute top-0 -right-[3px] z-20 h-full w-[6px] cursor-col-resize select-none`}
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
