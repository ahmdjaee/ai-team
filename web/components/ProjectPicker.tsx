import type { ProjectInfo } from "../api.ts";
import { Select } from "./Select.tsx";

const projectName = (project: ProjectInfo) => (project.archived ? `${project.name} (arsip)` : project.name);

/**
 * Pemilih project yang tampil sebagai judul panel: `Select` tanpa kotak, isinya hanya daftar project.
 * Project baru dibuat dari rel; mencari project lewat palet (Ctrl+P).
 * Pilihannya disimpan di alamat (`?project=…`) oleh pemanggil, jadi tahan refresh.
 */
export function ProjectPicker({
  projects,
  value,
  workspaceDir,
  onChange,
}: {
  projects: ProjectInfo[];
  value: string;
  /** Folder kerja yang berlaku, tampil saat pemilih disorot. */
  workspaceDir: string;
  onChange: (projectId: string) => void;
}) {
  const active = projects.find((project) => project.id === value);
  return (
    <div data-project-picker className="flex min-w-0 flex-1">
      <Select
        muted
        value={value}
        onChange={onChange}
        ariaLabel="Pilih project"
        title={workspaceDir || undefined}
        trigger={
          <span className="min-w-0 truncate text-sm font-semibold text-ink">
            {active ? projectName(active) : "Semua project"}
          </span>
        }
        className="max-w-full !border-transparent !bg-transparent !px-2 !shadow-none hover:!bg-hover/60 focus-visible:!border-line-strong"
        options={[
          { value: "", label: "Semua project", description: `${projects.length} project` },
          ...projects.map((project) => ({
            value: project.id,
            label: projectName(project),
            description: `${project.taskCount} tugas · ${project.workspaceDir}`,
          })),
        ]}
      />
    </div>
  );
}
