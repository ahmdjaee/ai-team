import type { ProjectInfo } from "../api.ts";
import { projectLabel, projectOptions } from "../lib/sidebar.ts";
import { Combobox } from "./Combobox.tsx";

/**
 * Pemilih project yang tampil sebagai judul panel: `Combobox` tanpa kotak dengan pencarian nama atau folder kerja.
 * Isinya hanya daftar project; project baru dibuat dari rel.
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
      <Combobox
        variant="title"
        className="min-w-0 max-w-full"
        value={value}
        options={projectOptions(projects)}
        onChange={onChange}
        ariaLabel="Pilih project"
        title={workspaceDir || undefined}
        searchPlaceholder="Cari project…"
        emptyText="Tidak ada project yang cocok."
        trigger={<span className="min-w-0 truncate">{active ? projectLabel(active) : "Semua project"}</span>}
      />
    </div>
  );
}
