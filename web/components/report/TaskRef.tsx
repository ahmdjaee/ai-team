import { Link } from "react-router-dom";
import type { DeletedRef } from "../../api.ts";
import { taskPath } from "../../lib/paths.ts";
import { stamp } from "../../lib/finding-presentation.ts";

export type DeletedTasks = Record<string, DeletedRef>;

/**
 * Rujukan ke tugas: tautan biasa, atau — kalau tugasnya sudah dihapus — ID yang dicoret dengan
 * label "dihapus". Tidak ada tautan ke halaman yang sudah tidak ada.
 */
export function TaskRef({ taskId, deleted, search }: { taskId: string; deleted: DeletedTasks; search: URLSearchParams }) {
  const gone = deleted[taskId];
  if (!gone) {
    return (
      <Link to={taskPath(taskId, "report", search)} className="shrink-0 whitespace-nowrap font-mono text-accent-ink hover:underline">
        {taskId}
      </Link>
    );
  }
  return (
    <span data-task-ref-deleted={taskId} title={`${gone.title} — dihapus ${stamp(gone.deletedAt)}`} className="inline-flex shrink-0 items-baseline gap-1 whitespace-nowrap">
      <span className="font-mono text-faint line-through">{taskId}</span>
      <span className="rounded bg-hover px-1 text-[10px] text-muted">dihapus</span>
    </span>
  );
}

/** Kesimpulan diambil dari baris "**Kesimpulan:**" yang ditulis kurator. */
