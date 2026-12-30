import { Fragment, type ReactNode } from "react";
import type { Slots } from "../api.ts";
import {
  RAIL_PATH,
  SIDEBAR_COLLAPSED_WIDTH,
  railLabel,
  railLayout,
  railTooltip,
  type RailItem,
  type RailState,
} from "../lib/sidebar.ts";
import { THEME_LABEL, type Theme } from "../theme.ts";
import {
  ActivityIcon,
  BarChartIcon,
  BellIcon,
  BookIcon,
  ComposeIcon,
  ContrastIcon,
  FolderPlusIcon,
  MoonIcon,
  PanelLeftIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from "./SidebarIcons.tsx";
import { Tooltip } from "./Tooltip.tsx";

function railIcon(item: RailItem, theme: Theme): ReactNode {
  const className = "h-4 w-4";
  switch (item) {
    case "toggle":
      return <PanelLeftIcon className={className} />;
    case "new-project":
      return <FolderPlusIcon className={className} />;
    case "new-task":
      return <ComposeIcon className={className} />;
    case "search":
      return <SearchIcon className={className} />;
    case "inbox":
      return <BellIcon className={className} />;
    case "active":
      return <ActivityIcon className={className} />;
    case "memory":
      return <BookIcon className={className} />;
    case "analytics":
      return <BarChartIcon className={className} />;
    case "settings":
      return <SettingsIcon className={className} />;
    case "theme":
      if (theme === "dark") return <MoonIcon className={className} />;
      if (theme === "light") return <SunIcon className={className} />;
      return <ContrastIcon className={className} />;
  }
}

function RailButton({
  label,
  tooltip,
  active,
  soft,
  blocked,
  dot,
  onClick,
  children,
}: {
  label: string;
  tooltip: string;
  active: boolean;
  /** Latar netral lembut walau tidak aktif (Tugas baru). */
  soft: boolean;
  blocked: boolean;
  dot: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const tone = active ? "bg-hover text-ink" : `text-muted ${soft ? "bg-hover/60" : ""}`;
  return (
    <Tooltip label={tooltip} side="right">
      <button
        type="button"
        onClick={blocked ? undefined : onClick}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        // Bukan `disabled`: tombolnya tetap bisa disorot supaya tooltip menjelaskan alasannya.
        aria-disabled={blocked || undefined}
        className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${tone} ${
          blocked ? "cursor-default opacity-40" : "hover:bg-hover hover:text-ink"
        }`}
      >
        {children}
        {dot && (
          <span
            className="absolute top-1.5 right-1.5 h-[7px] w-[7px] rounded-full bg-accent-ink ring-2 ring-sunken"
            aria-hidden="true"
          />
        )}
      </button>
    </Tooltip>
  );
}

/** Rel ikon 52 px yang selalu tampil, hanya untuk hal global. Isi dan teksnya dari `railLayout` dan `railTooltip`. */
export function SidebarRail({
  collapsed,
  pathname,
  inboxUnreadCount,
  activeCount,
  slots,
  theme,
  projectName,
  newTaskBlocked,
  onToggleCollapse,
  onCreateProject,
  onNewTask,
  onOpenPalette,
  onNavigatePage,
  onCycleTheme,
}: {
  collapsed: boolean;
  pathname: string;
  inboxUnreadCount: number;
  activeCount: number;
  slots?: Slots;
  theme: Theme;
  projectName?: string;
  newTaskBlocked?: string;
  onToggleCollapse: () => void;
  onCreateProject: () => void;
  onNewTask: () => void;
  onOpenPalette: () => void;
  onNavigatePage: (path: string) => void;
  onCycleTheme: () => void;
}) {
  const state: RailState = {
    collapsed,
    inboxUnreadCount,
    activeCount,
    slots,
    themeLabel: THEME_LABEL[theme],
    projectName,
    newTaskBlocked,
  };
  const layout = railLayout(collapsed);

  const run = (item: RailItem) => {
    if (item === "toggle") onToggleCollapse();
    else if (item === "new-project") onCreateProject();
    else if (item === "new-task") onNewTask();
    else if (item === "search") onOpenPalette();
    else if (item === "theme") onCycleTheme();
    else if (RAIL_PATH[item]) onNavigatePage(RAIL_PATH[item]);
  };

  const button = (item: RailItem) => (
    <RailButton
      key={item}
      label={railLabel(item, state)}
      tooltip={railTooltip(item, state)}
      active={RAIL_PATH[item] === pathname}
      soft={item === "new-task"}
      blocked={item === "new-task" && Boolean(newTaskBlocked)}
      dot={item === "inbox" && inboxUnreadCount > 0}
      onClick={() => run(item)}
    >
      {railIcon(item, theme)}
    </RailButton>
  );

  return (
    <nav
      data-sidebar-rail
      aria-label="Navigasi utama"
      style={{ width: SIDEBAR_COLLAPSED_WIDTH }}
      className="flex h-full shrink-0 flex-col items-center gap-1 border-r border-line bg-sunken pt-2 pb-3"
    >
      {layout.top.map((group, index) => (
        <Fragment key={group[0]}>
          {index > 0 && (
            // Garis pertama jatuh di 51–52 px, segaris dengan garis bawah kepala halaman (h-13).
            <div className={`h-px w-5 shrink-0 bg-line-strong ${index === 1 ? "mt-[3px] mb-px" : "my-1.5"}`} aria-hidden="true" />
          )}
          {group.map(button)}
        </Fragment>
      ))}
      <div className="flex-1" />
      {layout.bottom.map(button)}
    </nav>
  );
}
