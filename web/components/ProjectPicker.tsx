import type { ReactNode } from "react";
import type { ProjectInfo } from "../api.ts";
import { Combobox, type ComboOption } from "./Combobox.tsx";
import { FolderIcon, PlusIcon } from "./SidebarIcons.tsx";

/**
 * Baris konteks project 1 baris seragam: `[ 📁 Project ▾ ] [ Bot ▾ ] [ + ]`.
 * Pilihannya disimpan di alamat (`?project=…`) oleh pemanggil, jadi tahan refresh.
 */
export function ProjectPicker({
  projects,
  value,
  onChange,
  onCreateProject,
  onNewTask,
  newTaskBlocked,
  botFilter,
}: {
  projects: ProjectInfo[];
  value: string;
  onChange: (projectId: string) => void;
  onCreateProject: () => void;
  onNewTask: () => void;
  newTaskBlocked?: string;
  /** Pemilih saringan bot sejajar di samping project. */
  botFilter?: ReactNode;
}) {
  const active = projects.find((project) => project.id === value);

  const options: ComboOption[] = [
    { value: "", label: "Semua project", hint: `${projects.length} project`, badge: undefined },
    ...projects.map((project) => ({
      value: project.id,
      label: project.archived ? `${project.name} (arsip)` : project.name,
      hint: project.workspaceDir,
      badge: String(project.taskCount),
    })),
  ];

  return (
    <div data-project-picker className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2.5 pb-1.5">
      <Combobox
        compact
        className="min-w-0 flex-1"
        value={value}
        options={options}
        onChange={onChange}
        ariaLabel="Pilih project"
        searchPlaceholder="Cari project…"
        emptyText="Tidak ada project yang cocok."
        action={{ label: "+ Project baru…", onSelect: onCreateProject }}
        trigger={
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <FolderIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">
              {active ? (active.archived ? `${active.name} (arsip)` : active.name) : "Semua project"}
            </span>
          </span>
        }
      />
      {botFilter}
      <button
        type="button"
        onClick={onNewTask}
        disabled={Boolean(newTaskBlocked)}
        title={newTaskBlocked ?? "Tugas baru"}
        aria-label="Tugas baru"
        className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-ink/90 transition-colors hover:border-line-strong hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        <PlusIcon className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
