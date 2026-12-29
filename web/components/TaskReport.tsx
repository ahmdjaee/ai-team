import {
  EvidenceHeader,
  EvidenceGallery,
  UntracedEvidence,
  useEvidenceView,
  CameraIcon,
  type EvidenceMode,
} from "./report/EvidenceGallery.tsx";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  api,
  type EvidenceItem,
  type Finding,
  type FindingSeverity,
  type RecapTone,
  type ReportRound,
  type TaskFinding,
  type TaskReportView,
  type TaskUnlinkedFinding,
} from "../api.ts";
import { renderMarkdown } from "../markdown.ts";
import { subscribe } from "../realtime.ts";
import { FindingBoard } from "./FindingBoard.tsx";
import { ExportMenu } from "./report/ExportMenu.tsx";
import { taskExportItems } from "../lib/report-export.ts";
import { FindingRow } from "./report/FindingRow.tsx";
import { Segmented } from "./report/Segmented.tsx";
import { SEVERITY_STYLE, STATUS_LABEL } from "../lib/finding-presentation.ts";
import { openFindingsText, reportSectionLabel, roundBodyWithoutTitle, settledFindingsText } from "../lib/report-summary.ts";
import { ChevronDownIcon, ChevronRightIcon } from "./SidebarIcons.tsx";
import { Select } from "./Select.tsx";
import { TabTools } from "./TabTools.tsx";

const SEVERITIES: FindingSeverity[] = ["blocker", "major", "minor"];

type Section = "main" | "findings";
type ListFilter = "open" | "resolved" | "all";

const TONE_STYLE: Record<RecapTone, string> = {
  good: "bg-tag-green text-tag-green-ink",
  warn: "bg-tag-yellow text-tag-yellow-ink",
  bad: "bg-tag-red text-tag-red-ink",
};

const BOX = "rounded-lg border border-line bg-panel p-3 text-sm text-muted";
const TAG = "shrink-0 rounded px-1.5 py-0.5 text-[11px]";
/** Isi laporan 15 px; heading di dalamnya diperkecil karena judul putaran sudah tampil di atasnya. */
const REPORT_BODY = "text-[15px] [&_h1]:text-base! [&_h2]:text-base! [&_h3]:text-[15px]!";

function ReportBlocks({ blocks, taskId }: { blocks: TaskFinding["blocks"]; taskId: string }) {
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-2.5">
      {blocks.map((block, index) => (
        <div key={`${block.heading}-${index}`} className="rounded-lg border border-line bg-raised/50 p-3.5">
          <p className="mb-1.5 text-xs font-medium leading-snug text-muted">Dari laporan: {block.heading}</p>
          {block.body && <Markdown text={block.body} taskId={taskId} className="text-sm" />}
        </div>
      ))}
    </div>
  );
}

function Markdown({ text, taskId, className = "" }: { text: string; taskId: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(text, taskId), [text, taskId]);
  return <div className={`markdown ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * Satu putaran laporan. `latest` tampil sebagai isi utama dengan judul besar; putaran lama berupa baris bergaris tipis
 * yang bisa dibuka.
 */
function Round({
  round,
  taskId,
  latest,
  label,
  evidence,
  view,
}: {
  round: ReportRound;
  taskId: string;
  latest: boolean;
  label: string;
  evidence: EvidenceItem[];
  view: EvidenceMode;
}) {
  const [open, setOpen] = useState(latest);
  const body = useMemo(() => roundBodyWithoutTitle(round.body, round.title), [round.body, round.title]);
  const verdict = round.verdict && <span className={`${TAG} ${TONE_STYLE[round.verdict.tone]}`}>{round.verdict.text}</span>;
  const count = evidence.length > 0 && (
    <span
      data-round-evidence-count={evidence.length}
      title={`${evidence.length} bukti di putaran ini`}
      className="flex shrink-0 items-center gap-1"
    >
      <CameraIcon />
      {evidence.length}
    </span>
  );
  return (
    <section data-report-round className={latest ? "" : "border-b border-line"}>
      {latest ? (
        <>
          <h2>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
              className="group flex w-full items-start gap-2 text-left text-2xl font-semibold text-ink"
            >
              <span className="min-w-0 break-words">{round.title}</span>
              <span className="mt-2.5 shrink-0 text-faint group-hover:text-ink">
                {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
              </span>
            </button>
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-faint">
            <span>{label}</span>
            {count}
          </div>
        </>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-center gap-2.5 px-1 py-3 text-left text-xs text-faint hover:bg-hover"
        >
          <span className="shrink-0">{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</span>
          <span className="shrink-0">{label}</span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{round.title}</span>
          {count}
          {verdict}
        </button>
      )}
      {open && (
        <div className={latest ? "mt-5" : "pb-6 pl-6 pt-1"}>
          <Markdown text={body} taskId={taskId} className={REPORT_BODY} />
          {evidence.length > 0 && (
            <div data-round-evidence className="mt-8">
              <EvidenceHeader title={`Bukti putaran ini (${evidence.length})`} view={view} />
              <EvidenceGallery items={evidence} taskId={taskId} mode={view.mode} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function UnlinkedCard({ item, taskId }: { item: TaskUnlinkedFinding; taskId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <li data-task-unlinked className="border-b border-line last:border-b-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover">
        <span aria-hidden className="shrink-0 text-muted">{open ? "▾" : "▸"}</span>
        {item.id && <span className="shrink-0 font-mono text-[11px] text-muted">{item.id}</span>}
        <span className={`${TAG} ${SEVERITY_STYLE[item.severity]}`}>{item.severity}</span>
        <span className={`${TAG} bg-hover text-muted`}>belum masuk register</span>
        <span className="min-w-0 flex-1 truncate text-sm text-ink">{item.title}</span>
      </button>
      {open && item.body && (
        <div className="px-3 pb-3 pl-8">
          <Markdown text={item.body} taskId={taskId} className="text-sm" />
        </div>
      )}
    </li>
  );
}

function TaskFindingsSection({
  view,
  taskId,
  projectId,
  search,
  board,
  initialResolved,
  onClearResolvedParam,
  onReload,
}: {
  view: TaskReportView;
  taskId: string;
  projectId: string;
  search: URLSearchParams;
  board: boolean;
  initialResolved: boolean;
  onClearResolvedParam: () => void;
  onReload: () => void;
}) {
  const [listFilter, setListFilter] = useState<ListFilter>(initialResolved ? "resolved" : "open");
  useEffect(() => {
    if (initialResolved) setListFilter("resolved");
  }, [initialResolved]);
  const [severity, setSeverity] = useState<FindingSeverity | "">("");
  const [area, setArea] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<{ finding: Finding; logAt: string }>();

  useEffect(() => {
    if (!moved) return;
    const timer = setTimeout(() => setMoved(undefined), 6000);
    return () => clearTimeout(timer);
  }, [moved]);

  const linkedItems = useMemo(() => [...view.opened, ...view.resolved], [view.opened, view.resolved]);
  const linked = useMemo(() => linkedItems.map((item) => item.finding), [linkedItems]);
  const blocksById = useMemo(() => new Map(linkedItems.map((item) => [item.finding.id, item.blocks])), [linkedItems]);
  const areas = useMemo(
    () => [...new Set(linked.map((finding) => finding.area).filter(Boolean) as string[])].sort(),
    [linked],
  );
  const deletedTasks = view.deletedTasks ?? {};
  const openCount = view.opened.length + view.unlinked.length;
  const totalCount = linked.length + view.unlinked.length;

  const visibleLinked = useMemo(
    () =>
      linked
        .filter((finding) =>
          listFilter === "all" ? true : listFilter === "open" ? finding.status === "open" : finding.status !== "open",
        )
        .filter((finding) => !severity || finding.severity === severity)
        .filter((finding) => !area || finding.area === area)
        .sort(
          (a, b) =>
            Number(a.status !== "open") - Number(b.status !== "open") ||
            SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
            a.id.localeCompare(b.id),
        ),
    [linked, listFilter, severity, area],
  );

  const visibleUnlinked = useMemo(
    () =>
      listFilter === "resolved" || area
        ? []
        : view.unlinked.filter((item) => !severity || item.severity === severity),
    [view.unlinked, listFilter, severity, area],
  );

  const toggle = (id: string): void =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const undo =
    moved && linked.some((finding) => finding.id === moved.finding.id && finding.updatedAt === moved.finding.updatedAt)
      ? moved
      : undefined;

  if (totalCount === 0) return <p className={BOX}>Tidak ada temuan di tugas ini.</p>;

  return (
    <div className="space-y-3">
      {board ? (
        <div className="space-y-3">
          {linked.length > 0 && (
            <FindingBoard
              findings={linked}
              projectId={projectId}
              areas={areas}
              search={search}
              defaultTaskId={taskId}
              renderDetail={(item, status, close) => (
                <ul>
                  <FindingRow
                    key={item.id}
                    finding={item}
                    expanded
                    onToggle={close}
                    projectId={projectId}
                    others={linked}
                    search={search}
                    deleted={deletedTasks}
                    proposed={status}
                    drawer
                    extra={<ReportBlocks blocks={blocksById.get(item.id) ?? []} taskId={taskId} />}
                    onChanged={(updated, logAt) => {
                      close();
                      if (updated.id === item.id && !updated.mergedInto && logAt) {
                        setMoved({ finding: updated, logAt });
                      }
                      onReload();
                    }}
                  />
                </ul>
              )}
            />
          )}
          {view.unlinked.length > 0 && (
            <section data-task-unlinked-section className="rounded-lg border border-line">
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-sm font-semibold text-ink">
                <span>Belum masuk register</span>
                <span className="rounded-md bg-hover px-1.5 py-0.5 text-xs font-normal text-muted">{view.unlinked.length}</span>
                {linked.length === 0 && (
                  <span className="text-xs font-normal text-muted">
                    — jalankan Sync di Report project agar masuk papan Kanban
                  </span>
                )}
              </div>
              <ul>
                {view.unlinked.map((item, index) => (
                  <UnlinkedCard key={`${item.id ?? item.title}-${index}`} item={item} taskId={taskId} />
                ))}
              </ul>
            </section>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-line">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-xs">
            <span className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["open", `terbuka (${openCount})`],
                  ["resolved", `selesai (${view.resolved.length})`],
                  ["all", `semua (${totalCount})`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setListFilter(value);
                    if (value !== "resolved") onClearResolvedParam();
                  }}
                  className={`rounded px-2 py-0.5 ${listFilter === value ? "bg-hover text-ink" : "text-muted hover:bg-hover"}`}
                >
                  {label}
                </button>
              ))}
            </span>
            <Select
              value={severity}
              onChange={(value) => setSeverity(value as FindingSeverity | "")}
              ariaLabel="Saring menurut tingkat"
              size="sm"
              options={[{ value: "", label: "semua tingkat" }, ...SEVERITIES.map((value) => ({ value, label: value }))]}
            />
            {areas.length > 0 && (
              <Select
                value={area}
                onChange={setArea}
                ariaLabel="Saring menurut area"
                size="sm"
                options={[{ value: "", label: "semua area" }, ...areas.map((name) => ({ value: name, label: name }))]}
              />
            )}
          </div>
          {visibleLinked.length + visibleUnlinked.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted">Tidak ada temuan di saringan ini.</p>
          ) : (
            <ul>
              {visibleLinked.map((finding) => (
                <FindingRow
                  key={finding.id}
                  finding={finding}
                  taskFinding
                  expanded={open.has(finding.id)}
                  onToggle={() => toggle(finding.id)}
                  projectId={projectId}
                  others={linked}
                  search={search}
                  deleted={deletedTasks}
                  extra={<ReportBlocks blocks={blocksById.get(finding.id) ?? []} taskId={taskId} />}
                  onChanged={(updated, logAt) => {
                    if (updated.id === finding.id && !updated.mergedInto && logAt) {
                      setMoved({ finding: updated, logAt });
                    }
                    onReload();
                  }}
                />
              ))}
              {visibleUnlinked.map((item, index) => (
                <UnlinkedCard key={`${item.id ?? item.title}-${index}`} item={item} taskId={taskId} />
              ))}
            </ul>
          )}
        </div>
      )}

      {undo && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-4 rounded-xl border border-line-strong bg-raised px-5 py-3 text-sm text-ink shadow-xl"
        >
          {undo.finding.id} · {STATUS_LABEL[undo.finding.status]}
          <button
            type="button"
            className="font-medium text-accent-ink hover:underline"
            onClick={() => {
              setMoved(undefined);
              void api
                .revertCuration(projectId, {
                  at: undo.logAt,
                  target: undo.finding.id,
                  action: "status",
                  updatedAt: undo.finding.updatedAt,
                })
                .then(onReload)
                .catch((cause: Error) => alert(cause.message));
            }}
          >
            Urungkan
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * `revision` naik saat report.md ditulis atau turn selesai (dari thread tugas). Status temuan bisa
 * diubah kurator atau retest dari tugas lain — itu datang lewat topik `project:<id>`.
 */
export const TaskReport = memo(function TaskReport({
  taskId,
  projectId,
  revision,
}: {
  taskId: string;
  projectId: string;
  revision: number;
}) {
  const [view, setView] = useState<TaskReportView>();
  const [error, setError] = useState<string>();
  const [search, setSearch] = useSearchParams();
  const lastJson = useRef("");
  const evidenceView = useEvidenceView();

  const rawSection = search.get("section");
  const section: Section = rawSection === "findings" || rawSection === "resolved" ? "findings" : "main";
  const [board, setBoard] = useState(rawSection !== "resolved");
  useEffect(() => {
    if (rawSection === "resolved") setBoard(false);
  }, [rawSection]);
  const choose = (next: Section): void => {
    const params = new URLSearchParams(search);
    if (next === "main") params.delete("section");
    else params.set("section", next);
    setSearch(params, { replace: true });
  };

  // Register temuan project berubah → minta muat ulang (digabung kalau beruntun).
  const [projectTick, setProjectTick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ready = false;
    const soon = (): void => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        setProjectTick((value) => value + 1);
      }, 300);
    };
    const off = subscribe<{ type: string }>(
      `project:${projectId}`,
      (event) => {
        if (event.type === "project_changed") soon();
      },
      // Tersambung ulang: perubahan selama terputus tidak terlewat.
      { onReady: () => (ready ? soon() : (ready = true)) },
    );
    return () => {
      if (timer) clearTimeout(timer);
      off();
    };
  }, [projectId]);

  useEffect(() => {
    let active = true;
    const load = (): void => {
      void api
        .taskReportView(taskId)
        .then((data) => {
          if (!active) return;
          setError(undefined);
          const json = JSON.stringify(data);
          if (json === lastJson.current) return;
          lastJson.current = json;
          setView(data);
        })
        .catch((cause: Error) => active && setError(cause.message));
    };
    const onVisible = (): void => {
      if (document.visibilityState === "visible") load();
    };
    load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [taskId, revision, projectTick]);

  if (error && !view) return <div className="mx-auto max-w-[768px] px-6 py-8"><p className={BOX}>{error}</p></div>;
  if (!view) return <div className="mx-auto max-w-[768px] px-6 py-8"><p className="text-sm text-faint">Membaca laporan…</p></div>;

  const totalFindings = view.opened.length + view.resolved.length + view.unlinked.length;
  const waiting = view.resolved.filter(({ finding }) => finding.status === "needs_retest").length;
  const openText = totalFindings === 0
    ? "Belum ada temuan"
    : openFindingsText([...view.opened.map(({ finding }) => finding.severity), ...view.unlinked.map((item) => item.severity)]);
  const settledText = settledFindingsText(waiting, view.resolved.length - waiting);
  const newestFirst = view.rounds.map((round, index) => ({ round, index })).reverse();
  const evidenceOf = (index: number): EvidenceItem[] => view.evidence.filter((item) => item.round === index);
  const untraced = view.evidence.filter((item) => item.round === undefined);
  const renderRound = ({ round, index }: { round: ReportRound; index: number }, latest: boolean) => (
    <Round
      key={index}
      round={round}
      taskId={taskId}
      latest={latest}
      label={latest ? (view.rounds.length > 1 ? `Terbaru · putaran ${index + 1} dari ${view.rounds.length}` : "Terbaru") : `Putaran ${index + 1}`}
      evidence={evidenceOf(index)}
      view={evidenceView}
    />
  );

  return (
    <div className="h-full overflow-y-auto">
      <TabTools>
        <div className="flex items-center gap-2">
          <Segmented
            ariaLabel="Bagian laporan"
            value={section}
            onChange={choose}
            options={(["main", "findings"] as const).map((value) => ({
              value,
              label: reportSectionLabel(value, totalFindings),
              data: { "data-report-section": value },
            }))}
          />
          {section === "findings" && totalFindings > 0 && (
            <Segmented
              ariaLabel="Tampilan temuan"
              value={board ? "board" : "list"}
              onChange={(next) => {
                setBoard(next === "board");
                if (next === "board" && rawSection === "resolved") choose("findings");
              }}
              options={[
                { value: "board", label: "Papan" },
                { value: "list", label: "Daftar" },
              ]}
            />
          )}
          <ExportMenu
            ariaLabel="Ekspor laporan"
            items={taskExportItems({ html: api.taskReportHtmlUrl(taskId), findings: api.taskFindingsMarkdownUrl(taskId) })}
          />
        </div>
      </TabTools>

      {section === "main" && (
        <div className="mx-auto max-w-[768px] px-6 pb-12 pt-8">
          {error && <p className="mb-3 text-xs text-tag-red-ink">Gagal memuat ulang: {error}</p>}
          <div data-report-now className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
            {view.verdict && (
              <span data-report-now-verdict className={`rounded-md px-2 py-0.5 text-xs font-medium ${TONE_STYLE[view.verdict.tone]}`}>
                {view.verdict.text}
              </span>
            )}
            <span>{openText}</span>
            {settledText && <span className="text-faint">· {settledText}</span>}
            <Link
              to={`/projects/${encodeURIComponent(projectId)}?tab=recap`}
              className="ml-auto font-medium text-accent-ink hover:underline"
            >
              Report project
            </Link>
          </div>
          {!view.hasReport && <p className="py-4 text-sm text-muted">Belum ada `report.md` untuk tugas ini.</p>}
          {newestFirst.slice(0, 1).map((item) => renderRound(item, true))}
          {newestFirst.length > 1 && (
            <div className="mt-10">
              <h2 className="border-b border-line pb-2 text-base font-semibold text-ink">Putaran sebelumnya</h2>
              {newestFirst.slice(1).map((item) => renderRound(item, false))}
            </div>
          )}
          {untraced.length > 0 && <UntracedEvidence items={untraced} taskId={taskId} view={evidenceView} />}
        </div>
      )}
      {section === "findings" && (
        <div className="px-6 py-4">
          {error && <p className="mb-3 text-xs text-tag-red-ink">Gagal memuat ulang: {error}</p>}
          <TaskFindingsSection
            view={view}
            taskId={taskId}
            projectId={projectId}
            search={search}
            board={board}
            initialResolved={rawSection === "resolved"}
            onClearResolvedParam={() => {
              if (rawSection === "resolved") choose("findings");
            }}
            onReload={() => setProjectTick((value) => value + 1)}
          />
        </div>
      )}
    </div>
  );
});
