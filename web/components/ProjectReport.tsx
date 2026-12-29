import { STATUS_LABEL, OPEN, stamp } from "../lib/finding-presentation.ts";
import { FindingRow } from "./report/FindingRow.tsx";
import { TaskRef, type DeletedTasks } from "./report/TaskRef.tsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  api,
  type CoverageCell,
  type CoverageState,
  type Finding,
  type FindingSeverity,
  type ProjectReport as ReportData,
} from "../api.ts";
import { renderMarkdown } from "../markdown.ts";
import { subscribe } from "../realtime.ts";
import { taskPath } from "../lib/paths.ts";
import {
  VERDICT_LABEL,
  areaRows,
  curatorDetails,
  curatorStamp,
  openCountsText,
  reportVerdict,
  resolveReportSection,
  summaryFindings,
  withReportSection,
  type ReportSection,
  type ReportVerdict,
} from "../lib/project-report.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";
import { FindingBoard } from "./FindingBoard.tsx";
import { ProjectRecap } from "./ProjectRecap.tsx";
import { TabTools } from "./TabTools.tsx";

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

const SEVERITY_RANK: FindingSeverity[] = ["blocker", "major", "minor"];

const BOX = "mx-auto max-w-[720px] text-sm text-muted";
const TITLE = "text-base font-semibold text-ink";
const TOGGLE = "flex w-full items-center gap-2 py-3 text-left text-sm font-medium text-ink hover:text-muted";
const TH = "py-2.5 text-xs font-medium text-muted";

const VERDICT_STYLE: Record<ReportVerdict, string> = {
  SIAP: "bg-tag-green text-tag-green-ink",
  "SIAP DENGAN CATATAN": "bg-tag-yellow text-tag-yellow-ink",
  "BELUM SIAP": "bg-tag-red text-tag-red-ink",
};

/** Saklar dua pilihan: Ringkasan | Temuan di baris tab, Papan | Daftar di atas register. */
function Segments<Id extends string>({
  items,
  value,
  onChange,
  ariaLabel,
}: {
  items: readonly { id: Id; label: string; count?: number }[];
  value: Id;
  onChange: (id: Id) => void;
  ariaLabel: string;
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex rounded-lg bg-hover p-0.5 text-xs">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          data-segment={item.id}
          aria-pressed={value === item.id}
          onClick={() => onChange(item.id)}
          className="rounded-md px-2.5 py-1 font-medium text-muted outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 aria-pressed:bg-raised aria-pressed:text-ink aria-pressed:shadow-xs"
        >
          {item.label}
          {item.count ? <span className="ml-1 font-normal tabular-nums text-faint"> {item.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Unduhan lewat tautan sementara, sama dengan mengklik `<a download>`. */
function download(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}

function Disclosure({
  title,
  note,
  open,
  onToggle,
  children,
}: {
  title: string;
  note?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <button type="button" onClick={onToggle} className={TOGGLE} aria-expanded={open}>
        <span aria-hidden className="text-faint">{open ? "▾" : "▸"}</span>
        <span>{title}</span>
        {note && <span className="text-xs font-normal text-faint">{note}</span>}
      </button>
      {open && <div className="pb-4">{children}</div>}
    </>
  );
}

type Filter = "open" | "closed" | "all";

export function ProjectReport({
  projectId,
  projectName,
  search,
}: {
  projectId: string;
  projectName?: string;
  search: URLSearchParams;
}) {
  const [, setSearch] = useSearchParams();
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
  const verdict = reportVerdict(report.state);
  const section = resolveReportSection(search);
  const setSection = (next: ReportSection): void => setSearch(withReportSection(search, next), { replace: true });
  const { blocking, retest, open: openCount } = summaryFindings(active);
  const perArea = areaRows(active);
  const exports = [
    {
      value: "report",
      label: "Download report lengkap",
      description: "Markdown: kesimpulan, semua temuan, cakupan uji, dan lampiran",
      url: api.projectReportMarkdownUrl(projectId),
    },
    {
      value: "findings",
      label: "Download temuan",
      description: "Markdown: ringkasan dan semua temuan, tanpa saringan",
      url: api.projectFindingsMarkdownUrl(projectId),
    },
    {
      value: "html",
      label: "Export HTML",
      description: "Satu berkas dengan screenshot tertanam, siap dibagikan atau dicetak PDF",
      url: api.projectReportHtmlUrl(projectId),
    },
  ];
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

  const row = (finding: Finding) => (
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
  );

  return (
    <div>
      <TabTools>
        <Segments
          ariaLabel="Bagian report"
          items={[
            { id: "summary", label: "Ringkasan" },
            { id: "findings", label: "Temuan", count: openCount },
          ]}
          value={section}
          onChange={setSection}
        />
        <Button
          size="xs"
          variant="ghost"
          onClick={sync}
          disabled={curator.running || !curator.engine}
          title={
            curator.engine
              ? "Jalankan kurator sekarang: tautkan laporan baru ke register, perbarui status, rapikan memori"
              : "Kurator butuh akun Claude atau Gemini — tambahkan di Pengaturan → Akun AI"
          }
        >
          {curator.running ? "Mengurasi…" : "Sinkronkan"}
          {!curator.running && curator.pending > 0 ? ` (${curator.pending})` : ""}
        </Button>
        <Select
          variant="chip"
          className="h-7 px-2.5 font-medium text-muted hover:bg-hover hover:text-ink"
          trigger="Ekspor"
          ariaLabel="Ekspor report"
          listWidth={300}
          value=""
          options={exports}
          onChange={(value) => {
            const picked = exports.find((item) => item.value === value);
            if (picked) download(picked.url);
          }}
        />
      </TabTools>

      {section === "summary" ? (
        <div className="mx-auto max-w-[720px] space-y-9">
          {/* ---------- kesimpulan ---------- */}
          <section data-report-summary>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
              <span
                data-report-verdict={verdict ?? ""}
                className={`rounded-md px-2 py-0.5 text-xs font-medium ${verdict ? VERDICT_STYLE[verdict] : "bg-hover text-muted"}`}
              >
                {verdict ? VERDICT_LABEL[verdict] : "Belum ada kesimpulan"}
              </span>
              <span>{openCountsText(counts)}</span>
              <span className="ml-auto text-xs text-faint">{curatorStamp(curator)}</span>
            </div>
            <h2 className="mt-3 text-2xl font-semibold text-ink">{projectName ? `Status ${projectName}` : "Status project"}</h2>
            {report.state.trim() ? (
              <div className="markdown mt-3" dangerouslySetInnerHTML={{ __html: stateHtml }} />
            ) : (
              <p className="mt-3 text-sm text-muted">
                Kesimpulan ditulis kurator setelah laporan pertama dikurasi. Tekan Sinkronkan untuk memulai.
              </p>
            )}
            {curator.inProgress.length > 0 && (
              <p data-report-in-progress className="mt-3 text-xs text-muted">
                {curator.inProgress.join(", ")} masih dikerjakan — laporannya masuk register setelah selesai.
              </p>
            )}
            {curator.lastError && <p className="mt-3 text-xs text-tag-red-ink">Kurasi terakhir gagal: {curator.lastError}</p>}
            <p className="mt-3 text-xs text-faint">
              {curatorDetails(curator)} · {active.length} temuan tercatat
            </p>
          </section>

          {blocking.length > 0 && (
            <section data-report-blocking>
              <h3 className={TITLE}>Yang menghalangi rilis</h3>
              <ul className="mt-2 border-y border-line">{blocking.map(row)}</ul>
            </section>
          )}

          {retest.length > 0 && (
            <section data-report-retest>
              <h3 className={TITLE}>Menunggu uji ulang</h3>
              <ul className="mt-2 border-y border-line">{retest.map(row)}</ul>
            </section>
          )}

          {perArea.length > 0 && (
            <section data-report-areas>
              <h3 className={TITLE}>Per area</h3>
              <table className="mt-1 w-full table-fixed text-sm">
                <thead>
                  <tr className="border-b border-line">
                    <th scope="col" className={`${TH} text-left`}>Area</th>
                    <th scope="col" className={`${TH} w-24 text-right`}>Terbuka</th>
                    <th scope="col" className={`${TH} w-24 text-right`}>Uji ulang</th>
                    <th scope="col" className={`${TH} w-24 text-right`}>Diperbaiki</th>
                  </tr>
                </thead>
                <tbody>
                  {perArea.map((item) => (
                    <tr key={item.area} className="border-b border-line">
                      <td className="break-words py-2.5 pr-3 text-ink">{item.area}</td>
                      <td className={`py-2.5 text-right tabular-nums ${item.open > 0 ? "font-medium text-ink" : "text-muted"}`}>{item.open}</td>
                      <td className="py-2.5 text-right tabular-nums text-muted">{item.retest}</td>
                      <td className="py-2.5 text-right tabular-nums text-muted">{item.fixed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <CoverageMatrix cells={report.coverage} deleted={report.deletedTasks} search={search} />

          {/* ---------- bagian yang terlipat ---------- */}
          <div className="divide-y divide-line border-y border-line">
            {report.unlinked.length > 0 && (
              <section data-report-unlinked>
                <Disclosure
                  title={`Temuan laporan yang tidak masuk register (${report.unlinked.length})`}
                  open={showUnlinked}
                  onToggle={() => setShowUnlinked((value) => !value)}
                >
                  <ul className="divide-y divide-line">
                    {report.unlinked.map((item) => (
                      <li key={`${item.taskId}-${item.id}`} data-unlinked-row className="flex items-baseline gap-2 py-2 text-xs">
                        <TaskRef taskId={item.taskId} deleted={report.deletedTasks} search={search} />
                        <span className="shrink-0 font-mono text-faint">{item.id}</span>
                        <span className="shrink-0 rounded bg-hover px-1 text-muted">{item.severity}</span>
                        <span className="min-w-0 flex-1 text-ink">{item.title}</span>
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              </section>
            )}

            <section>
              <Disclosure
                title="Log kurasi"
                note={`${report.log.length} perubahan terakhir`}
                open={showLog}
                onToggle={() => setShowLog((value) => !value)}
              >
                <ul className="divide-y divide-line">
                  {report.log.map((entry, index) => (
                    <li key={`${entry.at}-${index}`} data-log-row className="flex items-start gap-2 py-2 text-xs">
                      <span className="shrink-0 text-faint">{stamp(entry.at)}</span>
                      <span className="shrink-0 rounded bg-hover px-1 text-muted">{entry.by}</span>
                      <span className="min-w-0 flex-1 break-words text-ink">
                        {entry.target ? <span className="mr-1 font-mono">{entry.target}</span> : null}
                        {entry.detail}
                      </span>
                      {entry.revertible && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!confirm(`Batalkan perubahan ini?\n${entry.target ?? ""} ${entry.detail}`)) return;
                            void api.revertCuration(projectId, { at: entry.at, action: entry.action, target: entry.target }).then(() => load()).catch((cause: Error) => alert(cause.message));
                          }}
                          className="shrink-0 text-muted hover:text-ink hover:underline"
                        >
                          batalkan
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            </section>

            <section>
              <Disclosure
                title="Lampiran: laporan per tugas"
                note={`${report.recap.entries.length + report.recap.deleted.length} tugas${
                  report.recap.deleted.length > 0 ? ` · ${report.recap.deleted.length} dihapus` : ""
                }`}
                open={showTasks}
                onToggle={() => setShowTasks((value) => !value)}
              >
                <div data-recap-root>
                  <ProjectRecap projectId={projectId} search={search} />
                </div>
              </Disclosure>
            </section>
          </div>
        </div>
      ) : (
        /* ---------- register ---------- */
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-baseline gap-2 text-base font-semibold text-ink">
              Register temuan
              <span className="text-xs font-normal tabular-nums text-faint">{active.length}</span>
            </h2>
            <Segments
              ariaLabel="Tampilan register"
              items={[
                { id: "board", label: "Papan" },
                { id: "list", label: "Daftar" },
              ]}
              value={board ? "board" : "list"}
              onChange={(next) => setBoard(next === "board")}
            />
          </div>
          {board ? (
            <FindingBoard findings={active} projectId={projectId} areas={areas} search={search} onChanged={() => void load()}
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
            <div>
              <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2 text-xs">
                {(["open", "closed", "all"] as Filter[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                    className={`rounded-md px-2 py-1 ${filter === value ? "bg-hover text-ink" : "text-muted hover:bg-hover"}`}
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
              </div>
              {visible.length === 0 ? (
                <p className="py-3 text-sm text-muted">
                  {active.length === 0 ? "Register masih kosong — terisi setelah kurator membaca laporan." : "Tidak ada temuan di saringan ini."}
                </p>
              ) : (
                <ul className="border-b border-line">{visible.map(row)}</ul>
              )}
            </div>
          )}
        </section>
      )}

      {moved && undo && (
        <div role="status" className="fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-xl border border-line-strong bg-raised px-5 py-3 text-sm text-ink shadow-xl">
          {moved.id} · {STATUS_LABEL[moved.status]}
          <button className="font-medium text-accent-ink hover:underline" onClick={() => {
            setMoved(undefined);
            void api.revertCuration(projectId, { at: undo.at, target: moved.id, action: "status", updatedAt: moved.updatedAt })
              .then(load).catch((cause: Error) => alert(cause.message));
          }}>Urungkan</button>
        </div>
      )}
    </div>
  );
}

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
    <section data-report-coverage>
      <h3 className={`${TITLE} flex items-baseline gap-2`}>
        Cakupan uji
        <span className="text-xs font-normal text-faint">
          {areas.length} area × {subjects.length} persona/lingkungan
        </span>
      </h3>
      {cells.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Belum ada data cakupan — diisi kurator dari tabel `## Cakupan uji` di laporan QA.</p>
      ) : (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr>
                <th className={`${TH} pr-3 text-left`}>area</th>
                {subjects.map((subject) => (
                  <th key={subject} className={`${TH} whitespace-nowrap px-2 text-left`}>
                    {subject}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {areas.map((area) => (
                <tr key={area} className="border-t border-line">
                  <td className="min-w-40 py-2 pr-3 text-ink">{area}</td>
                  {subjects.map((subject) => {
                    const cell = at(area, subject);
                    return (
                      <td key={subject} className="px-2 py-2 text-xs">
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
