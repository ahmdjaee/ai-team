import { Link, useSearchParams } from "react-router-dom";
import type { ProjectInfo } from "../api.ts";
import { projectPath } from "../routes.tsx";
import { Combobox, type ComboOption } from "./Combobox.tsx";
import { FolderIcon, PlusIcon } from "./SidebarIcons.tsx";

/**
 * Pemilih project 1 baris ringkas: `[ 📁 Project ▾ ] [ Hub ] [ + Tugas baru ]`.
 * Pilihannya disimpan di alamat (`?project=…`) oleh pemanggil, jadi tahan refresh.
 */
export function ProjectPicker({
  projects,
  value,
  hubProject,
  hubActive = false,
  onChange,
  onCreateProject,
  onNewTask,
  newTaskBlocked,
}: {
  projects: ProjectInfo[];
  value: string;
  /** Project tujuan tombol Hub (project terpilih, atau fallback ke project tugas aktif / project pertama). */
  hubProject?: ProjectInfo;
  /** True saat sedang berada di halaman `/projects/:id`. */
  hubActive?: boolean;
  onChange: (projectId: string) => void;
  onCreateProject: () => void;
  onNewTask: () => void;
  newTaskBlocked?: string;
}) {
  const [search] = useSearchParams();
  const active = projects.find((project) => project.id === value);
  const targetHub = active ?? hubProject;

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
    <div data-project-picker className="flex shrink-0 items-center gap-1.5 px-2.5 pt-2 pb-1">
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
      {targetHub && (
        <Link
          to={projectPath(targetHub.id, search)}
          title={`Buka Hub ${targetHub.name}`}
          aria-label={`Buka Hub project ${targetHub.name}`}
          className={`inline-flex h-[30px] shrink-0 items-center rounded-lg border px-2 text-[11px] font-medium transition-colors ${
            hubActive
              ? "border-line-strong bg-hover text-ink"
              : "border-line bg-raised text-muted hover:border-line-strong hover:text-ink"
          }`}
        >
          Hub
        </Link>
      )}
      <button
        type="button"
        onClick={onNewTask}
        disabled={Boolean(newTaskBlocked)}
        title={newTaskBlocked ?? "Tugas baru"}
        aria-label="Tugas baru"
        className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-muted transition-colors hover:border-line-strong hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        <PlusIcon className="h-3 w-3" />
      </button>
    </div>
  );
}
