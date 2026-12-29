/** Aturan murni tabel tab Tugas di halaman Project. Diuji `scripts/check-project-page.ts`. */
import { STATUS_LABEL, type RoleId, type TaskStatus, type TaskSummary } from "../api.ts";
import { STATUSES } from "./paths.ts";
import { roleShortOf } from "./role-presentation.ts";
import { isActiveStatus, isAttentionStatus } from "./sidebar.ts";
import { formatCompactCost } from "./task-header.ts";

export type ProjectTaskFilter = { status: string; role: string };

/**
 * Kunci URL saringan tabel. Sengaja bukan `status` dan `role`: keduanya milik saringan sidebar, dan menyaring tabel
 * tidak boleh ikut mengubah daftar di sidebar.
 */
export const TASK_FILTER_KEYS = { status: "taskStatus", role: "taskRole" } as const;

export function readTaskFilter(search: URLSearchParams): ProjectTaskFilter {
  return { status: search.get(TASK_FILTER_KEYS.status) ?? "", role: search.get(TASK_FILTER_KEYS.role) ?? "" };
}

export type ProjectTaskRow = {
  id: string;
  title: string;
  role: RoleId;
  roleLabel: string;
  status: TaskStatus;
  /** "–" kalau belum ada biaya. */
  cost: string;
  /** Biaya 4 desimal untuk keterangan saat disorot. */
  costTitle?: string;
  updatedAt: string;
  /** Tugas yang berjalan atau menunggu Anda tampil lebih tebal daripada yang sudah selesai. */
  strong: boolean;
};

/** Baris tabel setelah disaring, yang terakhir diubah di atas. */
export function projectTaskRows(tasks: readonly TaskSummary[], filter: ProjectTaskFilter): ProjectTaskRow[] {
  return tasks
    .filter((task) => (!filter.status || task.status === filter.status) && (!filter.role || task.role === filter.role))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id, undefined, { numeric: true }))
    .map((task) => ({
      id: task.id,
      title: task.title,
      role: task.role,
      roleLabel: roleShortOf(task.role),
      status: task.status,
      cost: formatCompactCost(task.costUsd) || "–",
      costTitle: task.costUsd > 0 ? `$${task.costUsd.toFixed(4)}` : undefined,
      updatedAt: task.updatedAt,
      strong: isActiveStatus(task.status) || isAttentionStatus(task.status),
    }));
}

type Option = { value: string; label: string };

/**
 * Pilihan saringan: hanya status dan bot yang memang ada di project. Nilai yang sedang dipilih tetap ikut walau
 * tugas terakhirnya sudah berganti status, supaya tombolnya tidak kehilangan label.
 */
export function taskFilterOptions(
  tasks: readonly TaskSummary[],
  filter: ProjectTaskFilter,
): { status: Option[]; role: Option[] } {
  const statuses = new Set<string>(tasks.map((task) => task.status));
  const roles = new Set<string>(tasks.map((task) => task.role));
  if (filter.status) statuses.add(filter.status);
  if (filter.role) roles.add(filter.role);
  return {
    status: [
      { value: "", label: "Semua status" },
      ...STATUSES.filter((status) => statuses.has(status)).map((status) => ({ value: status, label: STATUS_LABEL[status] })),
    ],
    role: [
      { value: "", label: "Semua bot" },
      ...[...roles]
        .map((role) => ({ value: role, label: roleShortOf(role) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
  };
}
