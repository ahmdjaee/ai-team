import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ProjectInfo, TaskListItem } from "../api.ts";
import { searchPalette, taskStatusSummary } from "../lib/sidebar.ts";
import {
  ActivityIcon,
  DoubleRightIcon,
  FolderIcon,
  InboxIcon,
  PlusIcon,
  SearchIcon,
} from "./SidebarIcons.tsx";

type PaletteRow = {
  id: string;
  group: "TUGAS" | "GANTI PROJECT" | "AKSI CEPAT";
  icon: ReactNode;
  title: string;
  badge?: { text: string; tone: "yellow" | "orange" | "red" | "blue" | "muted" };
  meta?: string;
  onSelect: () => void;
};

const BADGE_CLASS: Record<"yellow" | "orange" | "red" | "blue" | "muted", string> = {
  yellow: "bg-tag-yellow text-tag-yellow-ink",
  orange: "bg-tag-orange text-tag-orange-ink",
  red: "bg-tag-red text-tag-red-ink",
  blue: "bg-tag-blue text-tag-blue-ink",
  muted: "bg-hover text-muted",
};

export function CommandPalette({
  open,
  onClose,
  tasks,
  projects,
  activeProjectId,
  inboxUnreadCount,
  activeCount,
  canCreateTask,
  onSelectTask,
  onSelectProject,
  onNewTask,
  onCreateProject,
  onOpenInbox,
  onOpenActive,
  onToggleCollapse,
}: {
  open: boolean;
  onClose: () => void;
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  activeProjectId: string;
  inboxUnreadCount: number;
  activeCount: number;
  canCreateTask: boolean;
  onSelectTask: (id: string) => void;
  onSelectProject: (projectId: string) => void;
  onNewTask: () => void;
  onCreateProject: () => void;
  onOpenInbox: () => void;
  onOpenActive: () => void;
  onToggleCollapse: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const rows = useMemo<PaletteRow[]>(() => {
    const matched = searchPalette(query, tasks, projects, 6);
    const items: PaletteRow[] = [];

    for (const task of matched.tasks) {
      const summary = taskStatusSummary(task);
      items.push({
        id: `task:${task.id}`,
        group: "TUGAS",
        icon: task.live ? (
          <ActivityIcon className="h-3.5 w-3.5 text-tag-red-ink" />
        ) : (
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-muted" />
        ),
        title: `${task.id} · ${task.title}`,
        badge:
          task.status === "done" || task.status === "cancelled"
            ? undefined
            : { text: summary.text, tone: summary.tone },
        meta: projectNames.get(task.projectId),
        onSelect: () => {
          onSelectTask(task.id);
          onClose();
        },
      });
    }

    const needle = query.trim().toLowerCase();
    for (const project of matched.projects) {
      items.push({
        id: `proj:${project.id}`,
        group: "GANTI PROJECT",
        icon: <FolderIcon className="h-3.5 w-3.5 text-muted" />,
        title: `${project.name} — ${project.workspaceDir}`,
        badge:
          project.id === activeProjectId
            ? { text: "Aktif", tone: "blue" }
            : project.waitingCount > 0
              ? { text: `${project.waitingCount} butuh`, tone: "yellow" }
              : undefined,
        meta: `${project.taskCount} tugas`,
        onSelect: () => {
          onSelectProject(project.id);
          onClose();
        },
      });
    }
    if (!needle || "semua project lintas repo".includes(needle)) {
      items.push({
        id: "proj:all",
        group: "GANTI PROJECT",
        icon: <FolderIcon className="h-3.5 w-3.5 text-faint" />,
        title: "Semua project — tampilkan lintas repo",
        badge: !activeProjectId ? { text: "Aktif", tone: "blue" } : undefined,
        meta: `${tasks.length} tugas`,
        onSelect: () => {
          onSelectProject("");
          onClose();
        },
      });
    }

    const actions: PaletteRow[] = [
      ...(canCreateTask
        ? [
            {
              id: "act:new-task",
              group: "AKSI CEPAT" as const,
              icon: <PlusIcon className="h-3 w-3 text-ink" />,
              title: "Buat tugas baru",
              onSelect: () => {
                onNewTask();
                onClose();
              },
            },
          ]
        : []),
      {
        id: "act:new-project",
        group: "AKSI CEPAT",
        icon: <FolderIcon className="h-3.5 w-3.5 text-muted" />,
        title: "Buat project baru…",
        onSelect: () => {
          onCreateProject();
          onClose();
        },
      },
      {
        id: "act:inbox",
        group: "AKSI CEPAT",
        icon: <InboxIcon className="h-3.5 w-3.5 text-muted" />,
        title: inboxUnreadCount > 0 ? `Buka Kotak Masuk (${inboxUnreadCount} belum dibaca)` : "Buka Kotak Masuk",
        onSelect: () => {
          onOpenInbox();
          onClose();
        },
      },
      {
        id: "act:active",
        group: "AKSI CEPAT",
        icon: <ActivityIcon className="h-3.5 w-3.5 text-muted" />,
        title: activeCount > 0 ? `Buka Sedang Berjalan (${activeCount} aktif)` : "Buka Sedang Berjalan",
        onSelect: () => {
          onOpenActive();
          onClose();
        },
      },
      {
        id: "act:sidebar",
        group: "AKSI CEPAT",
        icon: <DoubleRightIcon className="h-3 w-3 text-muted" />,
        title: "Buka / Lipat Sidebar",
        meta: "Ctrl+B",
        onSelect: () => {
          onToggleCollapse();
          onClose();
        },
      },
    ];

    for (const action of actions) {
      if (!needle || action.title.toLowerCase().includes(needle)) items.push(action);
    }

    return items;
  }, [
    query,
    tasks,
    projects,
    projectNames,
    activeProjectId,
    inboxUnreadCount,
    activeCount,
    canCreateTask,
    onSelectTask,
    onSelectProject,
    onNewTask,
    onCreateProject,
    onOpenInbox,
    onOpenActive,
    onToggleCollapse,
    onClose,
  ]);

  useEffect(() => {
    setActiveIndex((current) => (rows.length === 0 ? 0 : Math.min(current, rows.length - 1)));
  }, [rows.length]);

  if (!open) return null;

  const grouped: { group: PaletteRow["group"]; items: { row: PaletteRow; index: number }[] }[] = [];
  rows.forEach((row, index) => {
    const last = grouped[grouped.length - 1];
    if (last && last.group === row.group) last.items.push({ row, index });
    else grouped.push({ group: row.group, items: [{ row, index }] });
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pencarian cepat"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-scrim px-4 pt-[12vh]"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-[600px] overflow-hidden rounded-xl border border-line-strong bg-raised shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-line bg-panel px-4 py-3">
          <SearchIcon className="h-4 w-4 text-muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                if (rows.length > 0) setActiveIndex((i) => (i + 1) % rows.length);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (rows.length > 0) setActiveIndex((i) => (i - 1 + rows.length) % rows.length);
              } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                rows[activeIndex]?.onSelect();
              }
            }}
            placeholder="Cari tugas, ganti project, atau jalankan perintah…"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
          />
          <kbd className="rounded border border-line bg-sunken px-1.5 py-0.5 font-mono text-[10px] text-faint">ESC</kbd>
        </div>

        <div className="max-h-[420px] overflow-y-auto p-2">
          {rows.length === 0 && (
            <p className="px-3 py-8 text-center text-xs text-faint">Tidak ada tugas, project, atau perintah yang cocok.</p>
          )}
          {grouped.map((section) => (
            <div key={section.group} className="mb-1.5 last:mb-0">
              <div className="px-2.5 pt-1.5 pb-1 font-mono text-[9.5px] font-semibold tracking-wider text-faint">
                {section.group}
              </div>
              {section.items.map(({ row, index }) => {
                const selected = index === activeIndex;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={row.onSelect}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                      selected ? "bg-hover text-ink" : "text-muted hover:bg-hover/60"
                    }`}
                  >
                    <span className="flex w-4 shrink-0 items-center justify-center">{row.icon}</span>
                    <span className={`min-w-0 flex-1 truncate ${selected ? "font-medium text-ink" : ""}`}>
                      {row.title}
                    </span>
                    {row.badge && (
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${BADGE_CLASS[row.badge.tone]}`}>
                        {row.badge.text}
                      </span>
                    )}
                    {row.meta && <span className="shrink-0 font-mono text-[10.5px] text-faint">{row.meta}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex items-center gap-3.5 border-t border-line bg-panel px-4 py-2 font-mono text-[10.5px] text-faint">
          <span>↑↓ pilih</span>
          <span>↵ buka</span>
          <span>Esc tutup</span>
        </div>
      </div>
    </div>
  );
}
