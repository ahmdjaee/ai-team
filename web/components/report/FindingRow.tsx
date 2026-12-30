import { memo, useMemo, useEffect, useState, type ReactNode } from "react";
import { api, type Finding, type FindingStatus } from "../../api.ts";
import { SEVERITY_STYLE, STATUS_STYLE, STATUS_LABEL, OPEN, STATUSES, stamp } from "../../lib/finding-presentation.ts";
import { TaskRef, type DeletedTasks } from "./TaskRef.tsx";
import { Button } from "../Button.tsx";
import { ExportFindingPanel } from "../FindingActions.tsx";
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
  const [exportOpen, setExportOpen] = useState(false);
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
        <div className="space-y-2.5 px-6 pb-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-muted">{finding.id}</span>
            <span className="text-faint" aria-hidden="true">·</span>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium capitalize ${SEVERITY_STYLE[finding.severity]}`}>
              {finding.severity}
            </span>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[finding.status]}`}>
              {STATUS_LABEL[finding.status]}
            </span>
            <span className="text-faint" aria-hidden="true">·</span>
            <span className="text-muted">{finding.area || "Tanpa area"}</span>
          </div>
          <h3 className="break-words text-base font-semibold leading-snug text-ink">{finding.title}</h3>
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
        <div className={drawer ? "space-y-5 break-words px-6 pb-6 text-sm" : "space-y-2.5 px-3 pb-3 pl-8 text-sm"}>
          {finding.summary && <p className="leading-relaxed text-ink">{finding.summary}</p>}
          {finding.resolution && !OPEN.includes(finding.status) && (
            <p className="text-xs leading-relaxed text-muted">
              Ditutup oleh <span className="font-mono text-ink">{finding.resolution.by}</span> ({stamp(finding.resolution.at)}):{" "}
              {finding.resolution.note}
            </p>
          )}
          {finding.fix && <p className="text-xs leading-relaxed text-muted"><span className="font-medium text-ink">Perbaikan</span> · {finding.fix.note}</p>}
          {finding.retest && (
            <p className="text-xs leading-relaxed text-muted">
              <span className="font-medium text-ink">Uji ulang {finding.retest.passed ? "lolos" : "gagal"}</span> · {finding.retest.note}
              {finding.retest.evidence ? ` · ${finding.retest.evidence}` : ""}
            </p>
          )}
          {finding.lastVerifiedAt && <p className="text-xs text-muted">Terverifikasi uji ulang {stamp(finding.lastVerifiedAt)}</p>}

          <div className="space-y-2">
            <p className="text-xs font-medium text-faint">Dilaporkan di:</p>
            <ul className={drawer ? "space-y-2" : "space-y-1.5"}>
              {finding.occurrences.map((item) => (
                <li
                  key={`${item.taskId}-${item.localId ?? ""}`}
                  className={
                    drawer
                      ? "rounded-lg border border-line bg-raised/50 px-3 py-2 text-xs"
                      : "rounded-md bg-raised/40 px-2.5 py-1.5 text-xs"
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <TaskRef taskId={item.taskId} deleted={deleted} search={search} />
                      {item.localId && (
                        <span className="shrink-0 whitespace-nowrap rounded bg-hover px-1.5 py-0.5 font-mono text-[11px] text-muted">
                          {item.localId}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-faint">{stamp(item.at)}</span>
                  </div>
                  {item.note && <p className="mt-1.5 leading-relaxed text-muted">{item.note}</p>}
                </li>
              ))}
            </ul>
          </div>

          {extra}

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
            <Button type="button" size="xs" variant="secondary" onClick={() => setExportOpen(true)}>
              Kirim ke Issue Tracker
            </Button>
            {finding.externalRefs?.map((ref) =>
              ref.url ? (
                <a
                  key={`${ref.tracker}-${ref.id}`}
                  href={ref.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-hover px-2 py-0.5 font-mono text-[11px] text-accent-ink hover:underline"
                >
                  {ref.tracker === "github" ? "GH" : "PM"} {ref.id} ↗
                </a>
              ) : (
                <span
                  key={`${ref.tracker}-${ref.id}`}
                  className="inline-flex items-center rounded bg-hover px-2 py-0.5 font-mono text-[11px] text-muted"
                >
                  {ref.tracker === "github" ? "GH" : "PM"} {ref.id}
                </span>
              ),
            )}
          </div>
          {exportOpen && (
            <ExportFindingPanel
              finding={finding}
              projectId={projectId}
              close={() => setExportOpen(false)}
              onExported={(updated) => onChanged(updated)}
            />
          )}

          <div className={drawer ? "space-y-3.5 border-t border-line pt-5" : "flex flex-wrap items-center gap-2 border-t border-line pt-2 text-xs"}>
            {drawer ? (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink">Ubah status</span>
                  <span className="text-muted">Saat ini · {STATUS_LABEL[finding.status]}</span>
                </div>
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-muted">Status baru</span>
                  <Select
                    value={status}
                    onChange={(value) => {
                      setStatus(value as FindingStatus);
                      setMergeInto("");
                    }}
                    ariaLabel={`Status ${finding.id}`}
                    size="md"
                    className="w-full"
                    options={STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-muted">
                    {OPEN.includes(status) ? "Catatan (opsional)" : "Bukti atau alasan (wajib)"}
                  </span>
                  <input
                    aria-label={"Catatan " + finding.id}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="bukti / alasan (wajib untuk menutup)"
                    className="w-full rounded-lg border border-line bg-page px-3 py-2 text-xs text-ink placeholder:text-faint outline-none transition-colors focus:border-line-strong"
                  />
                </div>
                {mergeTargets.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-muted">Gabung duplikat (opsional)</span>
                    <Select
                      value={mergeInto}
                      onChange={setMergeInto}
                      ariaLabel={`Gabungkan ${finding.id} ke temuan lain`}
                      title="Gabungkan sebagai duplikat dari temuan lain"
                      size="md"
                      className="w-full"
                      options={[
                        { value: "", label: "— gabung ke…" },
                        ...mergeTargets.map((other) => ({
                          value: other.id,
                          label: `${other.id} · ${other.title.slice(0, 40)}`,
                          description: other.title.length > 40 ? other.title : undefined,
                        })),
                      ]}
                    />
                  </div>
                )}
                {error && <p className="text-xs text-tag-red-ink">{error}</p>}
                <div className="flex justify-end pt-1">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={save}
                    disabled={saving || (!mergeInto && (status === finding.status || (!OPEN.includes(status) && !note.trim())))}
                  >
                    Simpan
                  </Button>
                </div>
              </>
            ) : (
              <>
                <span className="text-muted">Koreksi</span>
                <Select
                  value={status}
                  onChange={(value) => {
                    setStatus(value as FindingStatus);
                    setMergeInto("");
                  }}
                  ariaLabel={`Status ${finding.id}`}
                  size="sm"
                  options={STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))}
                />
                <input
                  aria-label={"Catatan " + finding.id}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="bukti / alasan (wajib untuk menutup)"
                  className="min-w-48 flex-1 rounded border border-line bg-page px-1.5 py-0.5 text-ink placeholder:text-faint outline-none focus:border-line-strong"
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
                      ...mergeTargets.map((other) => ({
                        value: other.id,
                        label: `${other.id} · ${other.title.slice(0, 40)}`,
                        description: other.title.length > 40 ? other.title : undefined,
                      })),
                    ]}
                  />
                )}
                <Button
                  size="xs"
                  variant="secondary"
                  onClick={save}
                  disabled={saving || (!mergeInto && (status === finding.status || (!OPEN.includes(status) && !note.trim())))}
                >
                  Simpan
                </Button>
                {error && <span className="text-tag-red-ink">{error}</span>}
              </>
            )}
          </div>
        </div>
      )}
    </li>
  );
});
