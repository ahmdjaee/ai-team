import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ProjectInfo, type SearchHit, type SearchHitKind, type TaskListItem } from "../api.ts";
import { activeRowIndex, groupPaletteRows, splitFindingTitle, type PaletteGroup } from "../lib/palette.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { searchPalette, taskStatusSummary } from "../lib/sidebar.ts";
import { SearchIcon } from "./SidebarIcons.tsx";

type PaletteRow = {
  id: string;
  group: PaletteGroup;
  /** ID di depan judul, tampil sebagai kode. */
  code?: string;
  title: string;
  snippet?: string;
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

const HIT_KIND_LABEL: Record<SearchHitKind, string> = {
  finding: "Temuan",
  report: "Laporan",
  note: "Catatan",
  memory: "Memori",
  context: "Konteks",
};

function severityTone(severity: SearchHit["severity"]): "red" | "orange" | "muted" {
  if (severity === "blocker") return "red";
  if (severity === "major") return "orange";
  return "muted";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Sorot kata kunci pencarian secara aman dengan elemen React (tanpa dangerouslySetInnerHTML). */
function HighlightedSnippet({ text, query }: { text: string; query: string }) {
  const terms = useMemo(
    () =>
      [...new Set(query.trim().toLowerCase().split(/\s+/).filter((t) => t.length >= 2))].slice(0, 6),
    [query],
  );
  if (terms.length === 0) return <>{text}</>;
  const regex = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="rounded bg-accent-soft px-0.5 font-medium text-ink">
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        ),
      )}
    </>
  );
}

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
  onNavigatePath,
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
  onNavigatePath: (path: string) => void;
  onNewTask: () => void;
  onCreateProject: () => void;
  onOpenInbox: () => void;
  onOpenActive: () => void;
  onToggleCollapse: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<string>();
  const [onlyActiveProject, setOnlyActiveProject] = useState(false);
  const [remoteHits, setRemoteHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveId(undefined);
    setRemoteHits([]);
    setSearching(false);
    setOnlyActiveProject(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // Pencarian full-text ke server (register temuan, report.md, notes.md, konteks, memori) dengan debounce 150ms.
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteHits([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      void api
        .search(trimmed, {
          projectId: onlyActiveProject && activeProjectId ? activeProjectId : undefined,
          limit: 12,
          signal: controller.signal,
        })
        .then((res) => {
          if (controller.signal.aborted) return;
          setRemoteHits(res.hits);
          setSearching(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, onlyActiveProject, activeProjectId]);

  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  const rows = useMemo<PaletteRow[]>(() => {
    const scopedTasks = onlyActiveProject && activeProjectId ? tasks.filter((t) => t.projectId === activeProjectId) : tasks;
    const matched = searchPalette(query, scopedTasks, projects, 6);
    const items: PaletteRow[] = [];

    for (const task of matched.tasks) {
      const summary = taskStatusSummary(task);
      items.push({
        id: `task:${task.id}`,
        group: "tasks",
        code: task.id,
        title: task.title,
        badge:
          task.status === "done" || task.status === "cancelled"
            ? undefined
            : { text: summary.text, tone: summary.tone },
        meta: [roleShortOf(task.role), projectNames.get(task.projectId)].filter(Boolean).join(" · "),
        onSelect: () => {
          onSelectTask(task.id);
          onClose();
        },
      });
    }

    // Hasil full-text dari server: pisahkan Temuan dan Isi Dokumen (laporan, catatan, memori, konteks).
    const findingHits = remoteHits.filter((hit) => hit.kind === "finding");
    const docHits = remoteHits.filter((hit) => hit.kind !== "finding");

    for (const hit of findingHits) {
      items.push({
        id: `hit:${hit.id}`,
        group: "findings",
        ...splitFindingTitle(hit.title),
        snippet: hit.snippet,
        badge: hit.severity ? { text: hit.severity, tone: severityTone(hit.severity) } : undefined,
        meta: hit.projectName,
        onSelect: () => {
          onNavigatePath(hit.url);
          onClose();
        },
      });
    }

    for (const hit of docHits) {
      items.push({
        id: `hit:${hit.id}`,
        group: "docs",
        title: hit.title,
        snippet: hit.snippet,
        badge: { text: HIT_KIND_LABEL[hit.kind], tone: hit.kind === "report" ? "blue" : "muted" },
        meta: hit.projectName,
        onSelect: () => {
          onNavigatePath(hit.url);
          onClose();
        },
      });
    }

    const needle = query.trim().toLowerCase();
    for (const project of matched.projects) {
      items.push({
        id: `proj:${project.id}`,
        group: "projects",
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
        group: "projects",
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
              group: "commands" as const,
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
        group: "commands",
        title: "Buat project baru…",
        onSelect: () => {
          onCreateProject();
          onClose();
        },
      },
      {
        id: "act:inbox",
        group: "commands",
        title: inboxUnreadCount > 0 ? `Buka Kotak Masuk (${inboxUnreadCount} belum dibaca)` : "Buka Kotak Masuk",
        onSelect: () => {
          onOpenInbox();
          onClose();
        },
      },
      {
        id: "act:active",
        group: "commands",
        title: activeCount > 0 ? `Buka Sedang Berjalan (${activeCount} aktif)` : "Buka Sedang Berjalan",
        onSelect: () => {
          onOpenActive();
          onClose();
        },
      },
      {
        id: "act:analytics",
        group: "commands",
        title: "Buka Analitik & Biaya",
        onSelect: () => {
          onNavigatePath("/analytics");
          onClose();
        },
      },
      {
        id: "act:sidebar",
        group: "commands",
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
    remoteHits,
    onlyActiveProject,
    activeProjectId,
    inboxUnreadCount,
    activeCount,
    canCreateTask,
    onSelectTask,
    onSelectProject,
    onNavigatePath,
    onNewTask,
    onCreateProject,
    onOpenInbox,
    onOpenActive,
    onToggleCollapse,
    onClose,
  ]);

  const activeIndex = activeRowIndex(rows, activeId);
  const moveActive = (step: number) => setActiveId(rows[(activeIndex + step + rows.length) % rows.length]?.id);

  // Baris yang sudah tampil tersorot dikunci lewat id-nya, supaya hasil yang datang belakangan tidak menggantikannya.
  useEffect(() => {
    const shown = rows[activeIndex]?.id;
    if (shown !== activeId) setActiveId(shown);
  }, [rows, activeIndex, activeId]);

  useEffect(() => {
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  const grouped = groupPaletteRows(rows);
  const activeProjectName = activeProjectId ? projectNames.get(activeProjectId) : undefined;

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
        <div className="flex items-center h-[52px] gap-2.5 border-b border-line px-4">
          <SearchIcon className="h-4 w-4 text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveId(undefined);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                if (rows.length > 0) moveActive(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (rows.length > 0) moveActive(-1);
              } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                rows[activeIndex]?.onSelect();
              }
            }}
            placeholder="Cari tugas, temuan F-nnn, isi laporan, catatan, atau memori…"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
          />
          {activeProjectName && (
            <button
              type="button"
              onClick={() => setOnlyActiveProject((v) => !v)}
              title="Batasi pencarian ke project aktif saja atau cari lintas semua project"
              className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                onlyActiveProject
                  ? "border-accent bg-accent-soft font-medium text-accent-ink"
                  : "border-line bg-page text-muted hover:text-ink"
              }`}
            >
              {onlyActiveProject ? activeProjectName : "Semua project"}
            </button>
          )}
          <kbd className="shrink-0 font-sans text-[10px] text-faint">Esc</kbd>
        </div>

        <div className="max-h-[440px] overflow-y-auto p-2">
          {rows.length === 0 && !searching && (
            <p className="px-3 py-8 text-center text-xs text-faint">
              Tidak ada tugas, temuan, dokumen, atau perintah yang cocok.
            </p>
          )}
          {grouped.map((section) => (
            <div key={section.group} className="mb-1.5 last:mb-0">
              <div className="px-2 pb-1.5 pt-2 text-[11px] font-medium text-faint">{section.label}</div>
              {section.items.map(({ row, index }) => {
                const selected = index === activeIndex;
                return (
                  <button
                    key={row.id}
                    ref={(el) => {
                      itemRefs.current[index] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setActiveId(row.id)}
                    onClick={row.onSelect}
                    className={`block w-full rounded-lg px-2.5 py-2.5 text-left text-xs text-ink ${selected ? "bg-hover" : ""}`}
                  >
                    <span className="flex items-center gap-2.5">
                      {row.code && <span className="shrink-0 font-mono text-[11px] text-faint">{row.code}</span>}
                      <span className={`min-w-0 flex-1 truncate ${selected ? "font-medium" : ""}`}>{row.title}</span>
                      {row.badge && (
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${BADGE_CLASS[row.badge.tone]}`}>
                          {row.badge.text}
                        </span>
                      )}
                      {row.meta && <span className="max-w-48 shrink-0 truncate text-[10.5px] text-faint">{row.meta}</span>}
                      {selected && (
                        <span aria-hidden="true" className="shrink-0 text-[11px] text-faint">
                          Enter
                        </span>
                      )}
                    </span>
                    {row.snippet && (
                      <span className="mt-0.5 block truncate text-[11px] text-faint">
                        <HighlightedSnippet text={row.snippet} query={query} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="flex h-9 items-center gap-3 border-t border-line bg-panel px-4 text-[10.5px] text-faint">
          <span>Panah untuk memilih · Enter untuk membuka · Esc untuk menutup</span>
          {searching && <span className="ml-auto text-muted">Mencari di laporan, temuan &amp; memori…</span>}
        </div>
      </div>
    </div>
  );
}
