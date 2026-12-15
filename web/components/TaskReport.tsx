import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  api,
  ROLE_SHORT,
  type EvidenceItem,
  type EvidenceRun,
  type Finding,
  type FindingSeverity,
  type RecapTone,
  type ReportRound,
  type TaskFinding,
  type TaskReportView,
  type TaskUnlinkedFinding,
} from "../api.ts";
import { renderMarkdown } from "../markdown.ts";
import { copyImageFromUrl } from "../lib/clipboard.ts";
import { subscribe } from "../realtime.ts";
import { FindingBoard } from "./FindingBoard.tsx";
import { FindingRow, SEVERITY_STYLE, STATUS_LABEL } from "./ProjectReport.tsx";
import { Select } from "./Select.tsx";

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

function stamp(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function ReportBlocks({ blocks, taskId }: { blocks: TaskFinding["blocks"]; taskId: string }) {
  if (blocks.length === 0) return null;
  return (
    <div className="space-y-2">
      {blocks.map((block, index) => (
        <div key={`${block.heading}-${index}`} className="rounded-lg border border-line bg-page/60 p-2.5">
          <p className="mb-1 text-xs font-medium text-faint">Dari laporan: {block.heading}</p>
          {block.body && <Markdown text={block.body} taskId={taskId} />}
        </div>
      ))}
    </div>
  );
}

function Markdown({ text, taskId }: { text: string; taskId: string }) {
  const html = useMemo(() => renderMarkdown(text, taskId), [text, taskId]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Round({
  round,
  taskId,
  defaultOpen,
  label,
  evidence,
  view,
}: {
  round: ReportRound;
  taskId: string;
  defaultOpen: boolean;
  label: string;
  evidence: EvidenceItem[];
  view: EvidenceMode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section data-report-round className="rounded-lg border border-line bg-panel">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover"
      >
        <span aria-hidden className="shrink-0 text-muted">{open ? "▾" : "▸"}</span>
        <span className="shrink-0 text-[11px] text-faint">{label}</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{round.title}</span>
        {evidence.length > 0 && (
          <span
            data-round-evidence-count={evidence.length}
            title={`${evidence.length} bukti di putaran ini`}
            className={`${TAG} flex items-center gap-1 bg-hover text-muted`}
          >
            <CameraIcon />
            {evidence.length}
          </span>
        )}
        {round.verdict && <span className={`${TAG} ${TONE_STYLE[round.verdict.tone]}`}>{round.verdict.text}</span>}
      </button>
      {open && (
        <div className="border-t border-line px-4 py-3">
          <Markdown text={round.body} taskId={taskId} />
          {evidence.length > 0 && (
            <div data-round-evidence className="mt-4 border-t border-line pt-3">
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
          <Markdown text={item.body} taskId={taskId} />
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
            <section data-task-unlinked-section className="rounded-lg border border-line bg-panel">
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
        <div className="rounded-lg border border-line bg-panel">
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
          className="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-4 rounded-xl border border-line-strong bg-raised px-5 py-3 text-sm text-ink shadow-xl"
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

type EvidenceView = "grid" | "list";
const EVIDENCE_VIEW_KEY = "ai-team.evidence-view";

function readEvidenceView(): EvidenceView {
  try {
    return localStorage.getItem(EVIDENCE_VIEW_KEY) === "list" ? "list" : "grid";
  } catch {
    // localStorage bisa diblokir; pakai bawaan
    return "grid";
  }
}

const EVIDENCE_VIEWS: Array<{ value: EvidenceView; label: string; icon: ReactNode }> = [
  {
    value: "grid",
    label: "Tampilan grid",
    icon: (
      <>
        <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1.25" />
        <rect x="9" y="2.5" width="4.5" height="4.5" rx="1.25" />
        <rect x="2.5" y="9" width="4.5" height="4.5" rx="1.25" />
        <rect x="9" y="9" width="4.5" height="4.5" rx="1.25" />
      </>
    ),
  },
  {
    value: "list",
    label: "Tampilan list",
    icon: (
      <>
        <path d="M6 4h8M6 8h8M6 12h8" />
        <path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" strokeWidth="2.25" />
      </>
    ),
  },
];

/** Pilihan grid/list berlaku untuk semua galeri bukti di halaman, dan diingat. */
type EvidenceMode = { mode: EvidenceView; setMode: (mode: EvidenceView) => void };

function runLabel(run: EvidenceRun): string {
  return `${ROLE_SHORT[run.role] ?? run.role} · ${stamp(run.startedAt)}`;
}

function EvidenceHeader({ title, view }: { title: string; view: EvidenceMode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-xs uppercase tracking-wide text-muted">{title}</h3>
      <div role="group" aria-label="Tampilan bukti" className="flex items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5">
        {EVIDENCE_VIEWS.map(({ value, label, icon }) => (
          <button
            key={value}
            type="button"
            data-evidence-view={value}
            aria-label={label}
            aria-pressed={view.mode === value}
            title={label}
            onClick={() => view.setMode(value)}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
              view.mode === value ? "bg-hover text-ink" : "text-muted hover:text-ink"
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              {icon}
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Nama berkas, temuan yang menyebutnya, dan tanda kalau asalnya hanya ditebak dari run bot. */
function EvidenceCaption({ item, className }: { item: EvidenceItem; className: string }) {
  return (
    <div className={`flex min-w-0 items-center gap-1.5 ${className}`}>
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">{item.name}</span>
      {item.findings.map((finding) => (
        <span key={finding} data-evidence-finding={finding} className={`${TAG} bg-hover font-mono text-muted`}>
          {finding}
        </span>
      ))}
      {item.via === "run" && (
        <span
          data-evidence-guess
          title={`Nama berkas tidak disebut di laporan. Putaran ini ditebak dari run ${item.run ? runLabel(item.run) : "bot"} yang juga mengambil gambar lain di putaran ini.`}
          className={`${TAG} bg-tag-yellow text-tag-yellow-ink`}
        >
          perkiraan
        </span>
      )}
    </div>
  );
}

function CopyEvidenceButton({ src }: { src: string }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void copyImageFromUrl(src).then((ok) => {
          setState(ok ? "done" : "error");
          setTimeout(() => setState("idle"), 1600);
        });
      }}
      title="Salin gambar ke clipboard"
      className="absolute top-1.5 right-1.5 rounded-md border border-line-strong bg-raised/90 px-2 py-0.5 text-[10.5px] font-medium text-ink opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-hover"
    >
      {state === "done" ? "Tersalin" : state === "error" ? "Gagal" : "Salin gambar"}
    </button>
  );
}

/** Gambar bukti: grid ringkas, atau list penuh seperti gambar di dalam temuan. */
function EvidenceGallery({ items, taskId, mode }: { items: EvidenceItem[]; taskId: string; mode: EvidenceView }) {
  const url = (name: string): string => `/api/tasks/${encodeURIComponent(taskId)}/assets/${encodeURIComponent(name)}`;
  if (mode === "grid") {
    return (
      <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-3">
        {items.map((item) => (
          <div key={item.name} className="group relative overflow-hidden rounded-lg border border-line">
            <a href={url(item.name)} target="_blank" rel="noreferrer" data-evidence-item={item.name} className="block">
              <img src={url(item.name)} alt={item.name} loading="lazy" className="h-32 w-full object-cover object-top" />
              <EvidenceCaption item={item} className="px-2 py-1" />
            </a>
            <CopyEvidenceButton src={url(item.name)} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-4">
      {items.map((item) => (
        <div key={item.name} className="group relative inline-block max-w-full">
          <a href={url(item.name)} target="_blank" rel="noreferrer" data-evidence-item={item.name} className="block">
            <img
              src={url(item.name)}
              alt={item.name}
              loading="lazy"
              className="block h-auto max-w-full cursor-zoom-in rounded-lg border border-line"
            />
            <EvidenceCaption item={item} className="mt-1" />
          </a>
          <CopyEvidenceButton src={url(item.name)} />
        </div>
      ))}
    </div>
  );
}

function CameraIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-3.5 w-3.5">
      <path d="M2.5 5.5a1 1 0 0 1 1-1h1.75l1-1.5h3.5l1 1.5h1.75a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />
      <circle cx="8" cy="8.25" r="2" />
    </svg>
  );
}

/** Bukti yang namanya tidak disebut di putaran mana pun, dikelompokkan per run bot yang mengambilnya (terbaru dulu). */
function UntracedEvidence({ items, taskId, view }: { items: EvidenceItem[]; taskId: string; view: EvidenceMode }) {
  const groups = new Map<string, { run?: EvidenceRun; items: EvidenceItem[] }>();
  for (const item of items) {
    const key = item.run?.startedAt ?? "";
    const group = groups.get(key) ?? { run: item.run, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a && b ? b.localeCompare(a) : a ? -1 : 1)).map(([, group]) => group);
  return (
    <section data-evidence-untraced className="pt-3">
      <EvidenceHeader title={`Bukti belum disebut di laporan (${items.length})`} view={view} />
      <p className="mt-1 text-xs text-faint">Nama berkasnya tidak muncul di putaran mana pun. Dikelompokkan menurut run bot yang mengambilnya.</p>
      {ordered.map((group) => (
        <div key={group.run?.startedAt ?? "lainnya"} data-evidence-run={group.run?.startedAt ?? ""} className="mt-3">
          <h4 className="text-xs font-medium text-muted">
            {group.run ? `Diambil saat run ${runLabel(group.run)}` : "Lainnya"} ({group.items.length})
          </h4>
          <EvidenceGallery items={group.items} taskId={taskId} mode={view.mode} />
        </div>
      ))}
    </section>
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
  const [evidenceMode, setEvidenceMode] = useState<EvidenceView>(readEvidenceView);
  useEffect(() => {
    try {
      localStorage.setItem(EVIDENCE_VIEW_KEY, evidenceMode);
    } catch {
      // localStorage bisa diblokir; abaikan
    }
  }, [evidenceMode]);
  const evidenceView: EvidenceMode = { mode: evidenceMode, setMode: setEvidenceMode };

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

  if (error && !view) return <div className="px-6 py-5"><p className={BOX}>{error}</p></div>;
  if (!view) return <div className="px-6 py-5"><p className={BOX}>Membaca laporan…</p></div>;

  const totalFindings = view.opened.length + view.resolved.length + view.unlinked.length;
  const count = (severity: FindingSeverity): number =>
    view.opened.filter(({ finding }) => finding.severity === severity).length + view.unlinked.filter((item) => item.severity === severity).length;
  const waiting = view.resolved.filter(({ finding }) => finding.status === "needs_retest").length;
  const tabs: Array<[Section, string]> = [
    ["main", "Report utama"],
    ["findings", `Temuan (${totalFindings})`],
  ];
  const newestFirst = view.rounds.map((round, index) => ({ round, index })).reverse();
  const evidenceOf = (index: number): EvidenceItem[] => view.evidence.filter((item) => item.round === index);
  const untraced = view.evidence.filter((item) => item.round === undefined);

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 text-sm">
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              data-report-section={value}
              onClick={() => choose(value)}
              className={`rounded-lg px-3 py-1.5 ${section === value ? "bg-hover text-ink" : "text-muted hover:bg-hover"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {section === "findings" && totalFindings > 0 && (
            <div className="flex rounded-lg border border-line bg-panel p-0.5 text-sm">
              {["Papan", "Daftar"].map((label) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={board === (label === "Papan")}
                  onClick={() => {
                    const nextBoard = label === "Papan";
                    setBoard(nextBoard);
                    if (nextBoard && rawSection === "resolved") choose("findings");
                  }}
                  className="rounded-md px-3 py-1 text-muted hover:text-ink aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <a
            href={api.taskFindingsMarkdownUrl(taskId)}
            download
            data-task-findings-download
            title="Unduh temuan tugas ini sebagai berkas Markdown, dibagi Temuan dan Resolved"
            className="shrink-0 rounded-lg border border-line-strong px-3 py-1.5 text-sm text-ink hover:bg-hover"
          >
            Download temuan
          </a>
        </div>
      </div>
      {error && <p className="mb-3 text-xs text-tag-red-ink">Gagal memuat ulang: {error}</p>}

      {section === "main" && (
        <div className="space-y-3">
          <div data-report-now className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm">
            {view.verdict && (
              <span data-report-now-verdict className={`rounded px-2 py-0.5 text-xs font-semibold ${TONE_STYLE[view.verdict.tone]}`}>
                {view.verdict.text}
              </span>
            )}
            <span className="text-ink">
              {count("blocker")} blocker · {count("major")} major · {count("minor")} minor terbuka
            </span>
            <span className="text-xs text-faint">
              · {waiting} menunggu uji ulang · {view.resolved.length - waiting} selesai
            </span>
            <Link to={`/projects/${encodeURIComponent(projectId)}?tab=recap`} className="ml-auto text-xs text-accent hover:underline">
              Report project
            </Link>
          </div>
          {!view.hasReport && <p className={BOX}>Belum ada `report.md` untuk tugas ini.</p>}
          {newestFirst.map(({ round, index }, position) => (
            <Round
              key={index}
              round={round}
              taskId={taskId}
              defaultOpen={position === 0}
              label={position === 0 ? "Terbaru" : `Putaran ${index + 1}`}
              evidence={evidenceOf(index)}
              view={evidenceView}
            />
          ))}
          {untraced.length > 0 && <UntracedEvidence items={untraced} taskId={taskId} view={evidenceView} />}
        </div>
      )}
      {section === "findings" && (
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
      )}
    </div>
  );
});
