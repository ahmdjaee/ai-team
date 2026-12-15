import { memo, useMemo, useEffect, useState, type ReactNode } from "react";
import { api, type Finding, type FindingStatus } from "../../api.ts";
import { SEVERITY_STYLE, STATUS_STYLE, STATUS_LABEL, OPEN, STATUSES, stamp } from "../../lib/finding-presentation.ts";
import { TaskRef, type DeletedTasks } from "./TaskRef.tsx";
import { Button } from "../Button.tsx";
import { Select } from "../Select.tsx";

export const FindingRow = memo(function FindingRow({
  finding,
  expanded,
  onToggle,
  projectId,
  others,
  search,
  onChanged,
  deleted,
  proposed,
  drawer,
  extra,
  taskFinding,
}: {
  drawer?: boolean;
  proposed?: FindingStatus;
  finding: Finding;
  expanded: boolean;
  onToggle: () => void;
  projectId: string;
  others: Finding[];
  search: URLSearchParams;
  onChanged: (updated: Finding, logAt?: string) => void;
  deleted: DeletedTasks;
  extra?: ReactNode;
  taskFinding?: boolean;
}) {
  const [status, setStatus] = useState<FindingStatus>(proposed ?? finding.status);
  const [note, setNote] = useState("");
  const [mergeInto, setMergeInto] = useState("");
  const [error, setError] = useState<string>();
  const tasks = useMemo(() => [...new Set(finding.occurrences.map((item) => item.taskId))], [finding.occurrences]);
  // Kurator bisa mengubah status saat baris terbuka; pilihan di select harus ikut, bukan membalikkannya.
  useEffect(() => setStatus(proposed ?? finding.status), [finding.status, proposed]);
  const mergeTargets = useMemo(() => others.filter((item) => item.id !== finding.id), [others, finding.id]);

  const [saving, setSaving] = useState(false);
  const save = (): void => {
    setSaving(true);
    setError(undefined);
    const body = mergeInto ? { mergeInto } : { status, note: note.trim() || undefined };
    void api
      .patchFinding(projectId, finding.id, body)
      .then(({ finding: updated, logAt }) => {
        setNote("");
        setMergeInto("");
        onChanged(updated, logAt);
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setSaving(false));
  };

  return (
    <li
      data-finding-row={finding.id}
      data-task-finding={taskFinding ? finding.id : undefined}
      className="border-b border-line last:border-b-0"
    >
      {drawer ? (
        <div className="space-y-3 px-6 pb-4">
          <div className="flex items-center gap-2 text-xs">
            <span className={`rounded-md px-2 py-1 capitalize ${SEVERITY_STYLE[finding.severity]}`}>{finding.severity}</span>
            <span className="text-muted">{finding.id} · {finding.area || "Tanpa area"}</span>
          </div>
          <h3 className="break-words text-xl font-semibold text-ink">{finding.title}</h3>
        </div>
      ) : <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-hover"
      >
        <span aria-hidden className="shrink-0 text-muted">{expanded ? "▾" : "▸"}</span>
        <span className="shrink-0 font-mono text-[11px] text-muted">{finding.id}</span>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${SEVERITY_STYLE[finding.severity]}`}>{finding.severity}</span>
        <span
          data-finding-badge={finding.status !== "open" ? "" : undefined}
          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${STATUS_STYLE[finding.status]}`}
        >
          {STATUS_LABEL[finding.status]}
        </span>
        {finding.status === "open" && finding.reopenedAt && (
          <span data-finding-regression className="shrink-0 rounded bg-tag-red px-1.5 py-0.5 text-[11px] text-tag-red-ink">
            regresi
          </span>
        )}
        <span className={`min-w-0 flex-1 text-sm text-ink ${expanded ? "break-words font-medium" : "truncate"}`}>{finding.title}</span>
        {finding.area && <span className="hidden shrink-0 text-[11px] text-faint sm:inline">{finding.area}</span>}
        <span className="shrink-0 text-[11px] text-faint" title="jumlah tugas yang melaporkan">
          {tasks.length}×
        </span>
      </button>}

      {expanded && (
        <div className={drawer ? "space-y-5 break-words px-6 pb-6 text-sm" : "space-y-2 px-3 pb-3 pl-8 text-sm"}>
          {finding.summary && <p className="text-ink">{finding.summary}</p>}
          {finding.resolution && !OPEN.includes(finding.status) && (
            <p className="text-xs text-muted">
              Ditutup oleh <span className="font-mono">{finding.resolution.by}</span> ({stamp(finding.resolution.at)}):{" "}
              {finding.resolution.note}
            </p>
          )}
          {finding.fix && <p>Perbaikan · {finding.fix.note}</p>}
          {finding.retest && <p>Uji ulang {finding.retest.passed ? "lolos" : "gagal"} · {finding.retest.note} · {finding.retest.evidence}</p>}
          {finding.lastVerifiedAt && <p className="text-xs text-muted">Terverifikasi uji ulang {stamp(finding.lastVerifiedAt)}</p>}

          <div>
            <p className="text-xs text-faint">Dilaporkan di:</p>
            <ul className="mt-1 space-y-0.5">
              {finding.occurrences.map((item) => (
                <li key={`${item.taskId}-${item.localId ?? ""}`} className="flex items-baseline gap-2 text-xs">
                  <TaskRef taskId={item.taskId} deleted={deleted} search={search} />
                  {item.localId && <span className="font-mono text-faint">{item.localId}</span>}
                  <span className="text-faint">{stamp(item.at)}</span>
                  {item.note && <span className="text-muted">{item.note}</span>}
                </li>
              ))}
            </ul>
          </div>

          {extra}

          <div className={drawer ? "flex flex-col gap-3 border-t border-line pt-5" : "flex flex-wrap items-center gap-2 border-t border-line pt-2 text-xs"}>
            <span className="text-muted">{drawer ? "Status saat ini · " + STATUS_LABEL[finding.status] : "Koreksi"}</span>
            {drawer && <strong>Status baru</strong>}
            <Select
              value={status}
              onChange={(value) => {
                setStatus(value as FindingStatus);
                setMergeInto("");
              }}
              ariaLabel={`Status ${finding.id}`}
              size={drawer ? "lg" : "sm"}
              options={STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))}
            />
            {drawer && <strong>{OPEN.includes(status) ? "Catatan (opsional)" : "Bukti atau alasan (wajib)"}</strong>}
            <input
              aria-label={"Catatan " + finding.id}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="bukti / alasan (wajib untuk menutup)"
              className={drawer ? "rounded-lg border border-line bg-page p-3 text-ink" : "min-w-48 flex-1 rounded border border-line bg-page px-1.5 py-0.5 text-ink"}
            />
            {mergeTargets.length > 0 && (
              <Select
                value={mergeInto}
                onChange={setMergeInto}
                ariaLabel={`Gabungkan ${finding.id} ke temuan lain`}
                title="Gabungkan sebagai duplikat dari temuan lain"
                size="sm"
                options={[
                  { value: "", label: "— gabung ke…" },
                  ...mergeTargets.map((other) => ({ value: other.id, label: `${other.id} · ${other.title.slice(0, 40)}`, description: other.title.length > 40 ? other.title : undefined })),
                ]}
              />
            )}
            <Button
              size={drawer ? "md" : "xs"}
              variant={drawer ? "primary" : "secondary"}
              onClick={save}
              disabled={saving || (!mergeInto && (status === finding.status || (!OPEN.includes(status) && !note.trim())))}
            >
              Simpan
            </Button>
            {error && <span className="text-tag-red-ink">{error}</span>}
          </div>
        </div>
      )}
    </li>
  );
});
