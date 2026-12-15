import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  api,
  type CoverageCell,
  type CoverageState,
  type DeletedRef,
  type Finding,
  type FindingSeverity,
  type FindingStatus,
  type ProjectReport as ReportData,
} from "../api.ts";
import { renderMarkdown } from "../markdown.ts";
import { subscribe } from "../realtime.ts";
import { taskPath } from "../routes.tsx";
import { ENGINE_SHORT } from "./EnginePicker.tsx";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";
import { FindingBoard } from "./FindingBoard.tsx";
import { ProjectRecap } from "./ProjectRecap.tsx";

export const SEVERITY_STYLE: Record<FindingSeverity, string> = {
  blocker: "bg-tag-red text-tag-red-ink",
  major: "bg-tag-orange text-tag-orange-ink",
  minor: "bg-tag-gray text-tag-gray-ink",
};

export const STATUS_STYLE: Record<FindingStatus, string> = {
  open: "bg-tag-red text-tag-red-ink",
  needs_retest: "bg-tag-yellow text-tag-yellow-ink",
  fixed: "bg-tag-green text-tag-green-ink",
  wontfix: "bg-tag-gray text-tag-gray-ink",
  invalid: "bg-hover text-muted",
};

export const STATUS_LABEL: Record<FindingStatus, string> = {
  open: "terbuka",
  needs_retest: "perlu uji ulang",
  fixed: "diperbaiki",
  wontfix: "tidak diperbaiki",
  invalid: "bukan masalah",
};

const COVERAGE_STYLE: Record<CoverageState, string> = {
  tested: "bg-tag-green text-tag-green-ink",
  partial: "bg-tag-yellow text-tag-yellow-ink",
  blocked: "bg-tag-red text-tag-red-ink",
  untested: "bg-tag-gray text-tag-gray-ink",
};

const COVERAGE_LABEL: Record<CoverageState, string> = {
  tested: "teruji",
  partial: "sebagian",
  blocked: "terblokir",
  untested: "belum",
};

const OPEN: FindingStatus[] = ["open", "needs_retest"];
const SEVERITY_RANK: FindingSeverity[] = ["blocker", "major", "minor"];
const STATUSES: FindingStatus[] = ["open", "needs_retest", "fixed", "wontfix", "invalid"];

const BOX = "rounded-lg border border-line bg-panel p-3 text-sm text-muted";
const SECTION = "rounded-lg border border-line bg-panel";
const H = "flex items-center gap-2 border-b border-line px-3 py-2 text-sm font-semibold text-ink";

function stamp(iso?: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

type DeletedTasks = Record<string, DeletedRef>;

/**
 * Rujukan ke tugas: tautan biasa, atau — kalau tugasnya sudah dihapus — ID yang dicoret dengan
 * label "dihapus". Tidak ada tautan ke halaman yang sudah tidak ada.
 */
function TaskRef({ taskId, deleted, search }: { taskId: string; deleted: DeletedTasks; search: URLSearchParams }) {
  const gone = deleted[taskId];
  if (!gone) {
    return (
      <Link to={taskPath(taskId, "report", search)} className="shrink-0 font-mono text-accent hover:underline">
        {taskId}
      </Link>
    );
  }
  return (
    <span data-task-ref-deleted={taskId} title={`${gone.title} — dihapus ${stamp(gone.deletedAt)}`} className="inline-flex shrink-0 items-baseline gap-1">
      <span className="font-mono text-faint line-through">{taskId}</span>
      <span className="rounded bg-hover px-1 text-[10px] text-muted">dihapus</span>
    </span>
  );
}

/** Kesimpulan diambil dari baris "**Kesimpulan:**" yang ditulis kurator. */
function verdictOf(state: string): string | undefined {
  const match = /\*\*Kesimpulan:?\*\*:?\s*(SIAP DENGAN CATATAN|BELUM SIAP|SIAP)/i.exec(state);
  return match?.[1]?.toUpperCase();
}

const VERDICT_STYLE: Record<string, string> = {
  SIAP: "bg-tag-green text-tag-green-ink",
  "SIAP DENGAN CATATAN": "bg-tag-yellow text-tag-yellow-ink",
  "BELUM SIAP": "bg-tag-red text-tag-red-ink",
};

type Filter = "open" | "closed" | "all";

export function ProjectReport({ projectId, search }: { projectId: string; search: URLSearchParams }) {
  const [report, setReport] = useState<ReportData>();
  const [error, setError] = useState<string>();
  const [moved, setMoved] = useState<Finding>();
  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(undefined), 6000);
    return () => clearTimeout(timer);
  }, [moved]);
  const [board, setBoard] = useState(true);
  const [filter, setFilter] = useState<Filter>("open");
  const [area, setArea] = useState<string>("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [showLog, setShowLog] = useState(false);
  const [showTasks, setShowTasks] = useState(false);
  const [showUnlinked, setShowUnlinked] = useState(false);

  // Polling 4 detik saat kurator jalan: payload yang sama tidak boleh merender ulang register.
  const lastJson = useRef("");
  const currentProject = useRef(projectId);
  currentProject.current = projectId;

  const load = (): Promise<void> =>
    api
      .projectReport(projectId)
      .then((data) => {
        if (currentProject.current !== projectId) return;
        const json = JSON.stringify({ ...data, generatedAt: "" });
        if (json !== lastJson.current) {
          lastJson.current = json;
          setReport(data);
        }
        setError(undefined);
      })
      .catch((cause: Error) => {
        if (currentProject.current === projectId) setError(cause.message);
      });

  useEffect(() => {
    setReport(undefined);
    setOpen(new Set());
    lastJson.current = "";
    void load();
  }, [projectId]);

  // Temuan, kurator (jalan/terjadwal/selesai), dan status tugas project ini didorong server lewat
  // WebSocket — pengganti polling 4 detik yang hanya aktif kalau kurator sudah sibuk saat halaman dibuka.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ready = false;
    const soon = (): void => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void load();
      }, 300);
    };
    const off = subscribe(`project:${projectId}`, soon, {
      // Tersambung ulang: perubahan selama terputus tidak terlewat.
      onReady: () => (ready ? soon() : (ready = true)),
    });
    return () => {
      if (timer) clearTimeout(timer);
      off();
    };
  }, [projectId]);

  const findings = report?.findings;
  const areas = useMemo(
    () => [...new Set((findings ?? []).map((finding) => finding.area).filter(Boolean) as string[])].sort(),
    [findings],
  );
  /** Temuan yang masih berdiri sendiri (duplikat yang sudah digabung disembunyikan). */
  const active = useMemo(() => (findings ?? []).filter((finding) => !finding.mergedInto), [findings]);
  const visible = useMemo(
    () =>
      active
        .filter((finding) =>
          filter === "all" ? true : filter === "open" ? OPEN.includes(finding.status) : !OPEN.includes(finding.status),
        )
        .filter((finding) => !area || finding.area === area)
        .sort(
          (a, b) =>
            Number(!OPEN.includes(a.status)) - Number(!OPEN.includes(b.status)) ||
            SEVERITY_RANK.indexOf(a.severity) - SEVERITY_RANK.indexOf(b.severity) ||
            a.id.localeCompare(b.id),
        ),
    [active, filter, area],
  );
  const stateHtml = useMemo(() => (report?.state.trim() ? renderMarkdown(report.state) : ""), [report?.state]);

  if (error) return <p className={BOX}>{error}</p>;
  if (!report) return <p className={BOX}>Membaca report project…</p>;

  const { curator, counts } = report;
  const undo = moved && active.some(f => f.id === moved.id && f.updatedAt === moved.updatedAt)
    ? report.log.find(e => e.target === moved.id && e.action === "status" && e.by === "owner" && e.revertible)
    : undefined;
  const verdict = verdictOf(report.state);
  const sync = (): void => {
    void api
      .curate(projectId)
      .then(() => load())
      .catch((cause: Error) => setError(cause.message));
  };
  const toggle = (id: string): void =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="space-y-4">
      {/* ---------- kesimpulan ---------- */}
      <section data-report-summary className={SECTION}>
        <div className="flex flex-wrap items-start gap-3 px-3 py-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-report-verdict={verdict ?? ""}
                className={`rounded px-2 py-0.5 text-xs font-semibold ${verdict ? VERDICT_STYLE[verdict] : "bg-hover text-muted"}`}
              >
                {verdict ?? "belum ada kesimpulan"}
              </span>
              <span className="text-sm text-ink">
                {counts.blocker ?? 0} blocker · {counts.major ?? 0} major · {counts.minor ?? 0} minor terbuka
              </span>
              <span className="text-xs text-faint">
                · {counts.needs_retest ?? 0} perlu uji ulang · {counts.fixed ?? 0} diperbaiki · {active.length} total
              </span>
            </div>
            <p className="text-[11px] text-faint">
              {curator.running
                ? "Kurator sedang merapikan report…"
                : curator.scheduledAt
                  ? `Kurasi otomatis dijadwalkan ${stamp(curator.scheduledAt)}`
                  : `Dikurasi ${stamp(curator.lastRunAt)}`}
              {curator.engine ? ` · kurator di ${ENGINE_SHORT[curator.engine]}` : " · belum ada akun AI untuk kurator"}
              {curator.pending > 0 ? ` · ${curator.pending} laporan belum dikurasi` : ""}
              {curator.inbox > 0 ? ` · ${curator.inbox} catatan memori menunggu` : ""}
              {curator.costUsd > 0 ? ` · biaya kurator $${curator.costUsd.toFixed(4)}` : ""}
              {curator.engine === "antigravity" ? " (Gemini tidak melaporkan biaya)" : ""}
            </p>
            {curator.inProgress.length > 0 && (
              <p data-report-in-progress className="text-xs text-muted">
                {curator.inProgress.join(", ")} masih dikerjakan — laporannya masuk register setelah selesai.
              </p>
            )}
            {curator.lastError && <p className="text-xs text-tag-red-ink">Kurasi terakhir gagal: {curator.lastError}</p>}
          </div>
          <a
            href={api.projectFindingsMarkdownUrl(projectId)}
            download
            data-findings-download
            title="Unduh ringkasan dan semua temuan sebagai berkas Markdown (tanpa saringan)"
            className="shrink-0 rounded-lg border border-line-strong px-3 py-1.5 text-sm text-ink hover:bg-hover"
          >
            Download temuan
          </a>
          <a
            href={api.projectReportMarkdownUrl(projectId)}
            download
            data-report-download
            title="Unduh report lengkap sebagai berkas Markdown: kesimpulan, semua temuan, cakupan uji, dan lampiran"
            className="shrink-0 rounded-lg border border-line-strong px-3 py-1.5 text-sm text-ink hover:bg-hover"
          >
            Download report lengkap
          </a>
          <button
            onClick={sync}
            disabled={curator.running || !curator.engine}
            title={
              curator.engine
                ? "Jalankan kurator sekarang: tautkan laporan baru ke register, perbarui status, rapikan memori"
                : "Kurator butuh akun Claude atau Gemini — tambahkan di Pengaturan → Akun AI"
            }
            className="shrink-0 rounded-lg border border-line-strong px-3 py-1.5 text-sm text-ink hover:bg-hover disabled:opacity-40"
          >
            {curator.running ? "Mengurasi…" : "Sync"}
            {!curator.running && curator.pending > 0 ? ` (${curator.pending})` : ""}
          </button>
        </div>
        {report.state.trim() ? (
          <div className="markdown border-t border-line px-3 py-2" dangerouslySetInnerHTML={{ __html: stateHtml }} />
        ) : (
          <p className="border-t border-line px-3 py-2 text-sm text-muted">
            Kesimpulan ditulis kurator setelah laporan pertama dikurasi. Tekan Sync untuk memulai.
          </p>
        )}
      </section>

      {/* ---------- register ---------- */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-ink">Register temuan <span className="ml-1 rounded-md bg-hover px-2 py-0.5 text-xs">{active.length}</span></h2>
          <div className="flex rounded-lg border border-line bg-panel p-0.5 text-sm">
            {["Papan", "Daftar"].map(label => (
              <button key={label} aria-pressed={board === (label === "Papan")}
                onClick={() => setBoard(label === "Papan")}
                className="rounded-md px-3 py-1 text-muted hover:text-ink aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink">{label}</button>
            ))}
          </div>
        </div>
        {board ? (
          <FindingBoard findings={active} projectId={projectId} areas={areas} search={search}
            renderDetail={(item, status, close) => (
              <ul>
                <FindingRow key={item.id} finding={item} expanded onToggle={close} projectId={projectId}
                  others={active} search={search} deleted={report.deletedTasks} proposed={status}
                  drawer
                  onChanged={updated => {
                    close();
                    if (updated.id === item.id && !updated.mergedInto) setMoved(updated);
                    void load();
                  }} />
              </ul>
            )} />
        ) : (
          <div className={SECTION}>
            <div className={H}>
              <span className="flex flex-wrap items-center gap-1 text-xs font-normal">
                {(["open", "closed", "all"] as Filter[]).map((value) => (
                  <button
                    key={value}
                    onClick={() => setFilter(value)}
                    className={`rounded px-2 py-0.5 ${filter === value ? "bg-hover text-ink" : "text-muted hover:bg-hover"}`}
                  >
                    {value === "open" ? "terbuka" : value === "closed" ? "ditutup" : "semua"}
                  </button>
                ))}
                {areas.length > 0 && (
                  <Select
                    value={area}
                    onChange={setArea}
                    ariaLabel="Saring menurut area"
                    size="sm"
                    className="ml-1"
                    options={[{ value: "", label: "semua area" }, ...areas.map((name) => ({ value: name, label: name }))]}
                  />
                )}
              </span>
            </div>
            {visible.length === 0 ? (
              <p className="px-3 py-3 text-sm text-muted">
                {active.length === 0 ? "Register masih kosong — terisi setelah kurator membaca laporan." : "Tidak ada temuan di saringan ini."}
              </p>
            ) : (
              <ul>
                {visible.map((finding) => (
                  <FindingRow
                    key={finding.id}
                    finding={finding}
                    expanded={open.has(finding.id)}
                    onToggle={() => toggle(finding.id)}
                    projectId={projectId}
                    others={active}
                    search={search}
                    onChanged={() => void load()}
                    deleted={report.deletedTasks}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {moved && undo && (
        <div role="status" className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-4 rounded-xl border border-line-strong bg-raised px-5 py-3 text-sm text-ink shadow-xl">
          {moved.id} · {STATUS_LABEL[moved.status]}
          <button className="font-medium text-accent-ink hover:underline" onClick={() => {
            setMoved(undefined);
            void api.revertCuration(projectId, { at: undo.at, target: moved.id, action: "status", updatedAt: moved.updatedAt })
              .then(load).catch((cause: Error) => alert(cause.message));
          }}>Urungkan</button>
        </div>
      )}

      {/* ---------- temuan laporan yang tidak tertaut ---------- */}
      {report.unlinked.length > 0 && (
        <section data-report-unlinked className={SECTION}>
          <button type="button" onClick={() => setShowUnlinked((value) => !value)} className={`${H} w-full text-left`} aria-expanded={showUnlinked}>
            <span aria-hidden className="text-muted">{showUnlinked ? "▾" : "▸"}</span>
            <span>Temuan laporan yang tidak masuk register ({report.unlinked.length})</span>
          </button>
          {showUnlinked && (
            <ul className="divide-y divide-line">
              {report.unlinked.map((item) => (
                <li key={`${item.taskId}-${item.id}`} data-unlinked-row className="flex items-baseline gap-2 px-3 py-1.5 text-xs">
                  <TaskRef taskId={item.taskId} deleted={report.deletedTasks} search={search} />
                  <span className="shrink-0 font-mono text-faint">{item.id}</span>
                  <span className="shrink-0 rounded bg-hover px-1 text-muted">{item.severity}</span>
                  <span className="min-w-0 flex-1 text-ink">{item.title}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ---------- cakupan ---------- */}
      <CoverageMatrix cells={report.coverage} deleted={report.deletedTasks} search={search} />

      {/* ---------- log kurasi ---------- */}
      <section className={SECTION}>
        <button type="button" onClick={() => setShowLog((value) => !value)} className={`${H} w-full text-left`} aria-expanded={showLog}>
          <span aria-hidden className="text-muted">{showLog ? "▾" : "▸"}</span>
          <span>Log kurasi</span>
          <span className="text-xs font-normal text-faint">{report.log.length} perubahan terakhir</span>
        </button>
        {showLog && (
          <ul className="divide-y divide-line">
            {report.log.map((entry, index) => (
              <li key={`${entry.at}-${index}`} data-log-row className="flex items-start gap-2 px-3 py-1.5 text-xs">
                <span className="shrink-0 text-faint">{stamp(entry.at)}</span>
                <span className="shrink-0 rounded bg-hover px-1 text-muted">{entry.by}</span>
                <span className="min-w-0 flex-1 text-ink">
                  {entry.target ? <span className="mr-1 font-mono">{entry.target}</span> : null}
                  {entry.detail}
                </span>
                {entry.revertible && (
                  <button
                    onClick={() => {
                      if (!confirm(`Batalkan perubahan ini?\n${entry.target ?? ""} ${entry.detail}`)) return;
                      void api.revertCuration(projectId, { at: entry.at, action: entry.action, target: entry.target }).then(() => load()).catch((cause: Error) => alert(cause.message));
                    }}
                    className="shrink-0 rounded border border-line-strong px-1.5 text-muted hover:bg-hover"
                  >
                    batalkan
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---------- lampiran: laporan per tugas ---------- */}
      <section className={SECTION}>
        <button type="button" onClick={() => setShowTasks((value) => !value)} className={`${H} w-full text-left`} aria-expanded={showTasks}>
          <span aria-hidden className="text-muted">{showTasks ? "▾" : "▸"}</span>
          <span>Lampiran: laporan per tugas</span>
          <span className="text-xs font-normal text-faint">
            {report.recap.entries.length + report.recap.deleted.length} tugas
            {report.recap.deleted.length > 0 ? ` · ${report.recap.deleted.length} dihapus` : ""}
          </span>
        </button>
        {showTasks && (
          <div data-recap-root className="p-3">
            <ProjectRecap projectId={projectId} search={search} />
          </div>
        )}
      </section>
    </div>
  );
}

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

function CoverageMatrix({
  cells,
  deleted,
  search,
}: {
  cells: CoverageCell[];
  deleted: DeletedTasks;
  search: URLSearchParams;
}) {
  const areas = [...new Set(cells.map((cell) => cell.area))].sort();
  const subjects = [...new Set(cells.map((cell) => cell.subject))].sort();
  const byKey = new Map(cells.map((cell) => [`${cell.area}\u0000${cell.subject}`, cell]));
  const at = (area: string, subject: string): CoverageCell | undefined => byKey.get(`${area}\u0000${subject}`);

  return (
    <section data-report-coverage className={SECTION}>
      <div className={H}>
        <span>Cakupan uji</span>
        <span className="text-xs font-normal text-faint">
          {areas.length} area × {subjects.length} persona/lingkungan
        </span>
      </div>
      {cells.length === 0 ? (
        <p className="px-3 py-3 text-sm text-muted">Belum ada data cakupan — diisi kurator dari tabel `## Cakupan uji` di laporan QA.</p>
      ) : (
        <div className="overflow-x-auto p-3">
          <table className="text-xs">
            <thead>
              <tr>
                <th className="px-2 py-1 text-left font-normal text-faint">area</th>
                {subjects.map((subject) => (
                  <th key={subject} className="whitespace-nowrap px-2 py-1 text-left font-normal text-faint">
                    {subject}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {areas.map((area) => (
                <tr key={area} className="border-t border-line">
                  <td className="whitespace-nowrap px-2 py-1 text-ink">{area}</td>
                  {subjects.map((subject) => {
                    const cell = at(area, subject);
                    return (
                      <td key={subject} className="px-2 py-1">
                        {cell ? (
                          cell.taskId && !deleted[cell.taskId] ? (
                            <Link
                              to={taskPath(cell.taskId, "report", search)}
                              title={`${cell.taskId}${cell.note ? ` — ${cell.note}` : ""}`}
                              className={`inline-block rounded px-1.5 py-0.5 ${COVERAGE_STYLE[cell.state]}`}
                            >
                              {COVERAGE_LABEL[cell.state]}
                            </Link>
                          ) : (
                            // Tugas sumbernya sudah dihapus: hasil ujinya tetap, tautannya tidak.
                            <span
                              data-coverage-deleted={cell.taskId ? cell.taskId : undefined}
                              title={[cell.taskId ? `${cell.taskId} (dihapus)` : "", cell.note ?? ""].filter(Boolean).join(" — ") || undefined}
                              className={`inline-block rounded px-1.5 py-0.5 ${COVERAGE_STYLE[cell.state]}`}
                            >
                              {COVERAGE_LABEL[cell.state]}
                            </span>
                          )
                        ) : (
                          <span className="text-faint">·</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
