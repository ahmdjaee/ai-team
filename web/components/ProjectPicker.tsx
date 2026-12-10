import { Link, useSearchParams } from "react-router-dom";
import type { ProjectInfo } from "../api.ts";
import { projectPath } from "../routes.tsx";
import { Combobox, type ComboOption } from "./Combobox.tsx";
import { FolderIcon } from "./SidebarIcons.tsx";

/**
 * Pemilih project Opsi D: header tenang (`PROJECT  ···  Hub · + Baru`) + 1 Select/Combobox penuh.
 * Pilihannya disimpan di alamat (`?project=…`) oleh pemanggil, jadi tahan refresh.
 */
export function ProjectPicker({
  projects,
  value,
  hubProject,
  hubActive = false,
  onChange,
  onCreate,
}: {
  projects: ProjectInfo[];
  value: string;
  /** Project tujuan tombol Hub (project terpilih, atau fallback ke project tugas aktif / project pertama). */
  hubProject?: ProjectInfo;
  /** True saat sedang berada di halaman `/projects/:id`. */
  hubActive?: boolean;
  onChange: (projectId: string) => void;
  onCreate: () => void;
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
    <div className="px-3 pt-2.5 pb-1">
      <div className="mb-1.5 flex items-center gap-2 px-0.5">
        <span className="font-mono text-[10px] font-semibold tracking-wider text-faint">PROJECT</span>
        <div className="ml-auto flex items-center gap-1.5 text-[11px]">
          {targetHub && (
            <>
              <Link
                to={projectPath(targetHub.id, search)}
                title={`Buka Hub ${targetHub.name}`}
                aria-label={`Buka Hub project ${targetHub.name}`}
                className={`transition-colors ${
                  hubActive ? "font-semibold text-ink" : "font-medium text-muted hover:text-ink"
                }`}
              >
                Hub
              </Link>
              <span className="text-line-strong" aria-hidden="true">
                ·
              </span>
            </>
          )}
          <button
            type="button"
            onClick={onCreate}
            title="Buat project baru"
            className="font-medium text-muted transition-colors hover:text-ink"
          >
            + Baru
          </button>
        </div>
      </div>

      <Combobox
        compact
        className="w-full"
        value={value}
        options={options}
        onChange={onChange}
        ariaLabel="Pilih project"
        searchPlaceholder="Cari project…"
        emptyText="Tidak ada project yang cocok."
        action={{ label: "+ Project baru…", onSelect: onCreate }}
        trigger={
          <span className="flex min-w-0 flex-1 items-center gap-2 py-0.5">
            <FolderIcon className="h-3.5 w-3.5 text-muted" />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">
              {active ? (active.archived ? `${active.name} (arsip)` : active.name) : "Semua project"}
            </span>
          </span>
        }
      />
    </div>
  );
}
