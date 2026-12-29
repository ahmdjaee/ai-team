import { useAppContext } from "../context.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, type Finding, type FindingSeverity, type FindingStatus } from "../api.ts";
import { workTargets } from "../lib/finding-actions.ts";
import {
  actionable,
  filterAndSortFindings,
  findingCommand,
  laneOf,
  SEVERITY_ORDER,
  statusMetaLabel,
  summarizeBoard,
  type BoardOrder,
  type LaneStatus,
} from "../lib/finding-board.ts";
import { formatRelativeAge } from "../lib/sidebar.ts";
import { taskPath } from "../lib/paths.ts";
import { ExportFindingPanel, FindingPanel, FindingTask, WorkTarget } from "./FindingActions.tsx";
import { Select } from "./Select.tsx";
import { ArrowUpRightIcon, FolderIcon, SearchIcon } from "./SidebarIcons.tsx";

const lanes: readonly { status: LaneStatus; title: string; color: string }[] = [
  { status: "open", title: "Terbuka", color: "text-tag-red-ink" },
  { status: "needs_retest", title: "Perlu uji ulang", color: "text-tag-yellow-ink" },
  { status: "fixed", title: "Diperbaiki", color: "text-tag-green-ink" },
  { status: "wontfix", title: "Ditutup", color: "text-faint" },
];

const severityMeta: Record<FindingSeverity, { ink: string; dot: string }> = {
  blocker: { ink: "text-tag-red-ink", dot: "bg-tag-red-ink" },
  major: { ink: "text-tag-orange-ink", dot: "bg-tag-orange-ink" },
  minor: { ink: "text-tag-blue-ink", dot: "bg-tag-blue-ink" },
};

const idsOf = (items: Finding[]) => items.map((item) => item.id);

function LaneStatusIcon({ status, className }: { status: LaneStatus; className: string }) {
  return (
    <svg
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`size-3 shrink-0 ${className}`}
    >
      {status === "open" && <circle cx="6" cy="6" r="4.2" />}
      {status === "needs_retest" && (
        <>
          <path d="M10 6a4 4 0 1 1-1.2-2.8" />
          <path d="M10 2v2.2H7.8" />
        </>
      )}
      {status === "fixed" && (
        <>
          <circle cx="6" cy="6" r="4.5" />
          <path d="M4 6.1 5.3 7.4 8.1 4.6" />
        </>
      )}
      {status === "wontfix" && (
        <>
          <circle cx="6" cy="6" r="4.5" />
          <path d="M4 6h4" />
        </>
      )}
    </svg>
  );
}

function CopyGlyph({ className = "size-3" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect x="5" y="5" width="9" height="10" rx="1.5" />
      <path d="M2 11V2h9" />
    </svg>
  );
}

function details(f: Finding) {
  return [
    f.id + " · " + f.title,
    [f.severity, f.status, f.area].filter(Boolean).join(" · "),
    f.summary,
    ...f.occurrences.map((o) => [o.taskId, o.localId, o.note].filter(Boolean).join(" · ")),
    f.fix?.note,
    f.retest?.note,
    f.retest?.evidence,
    f.resolution?.note,
  ]
    .filter(Boolean)
    .join("\n");
}

type Actions = {
  copy: (value: string) => void;
  detail: (item: Finding, proposed?: FindingStatus) => void;
  work: (items: Finding[], choose?: boolean) => void;
  create: (items: Finding[]) => void;
  exportItem: (item: Finding) => void;
};

function FindingCard({
  item,
  checked,
  disabled,
  selectionActive,
  toggle,
  actions,
}: {
  item: Finding;
  checked: boolean;
  disabled: boolean;
  selectionActive: boolean;
  toggle: () => void;
  actions: Actions;
}) {
  const retest = item.status === "needs_retest";
  const canAct = actionable(item);
  const verified = item.status === "fixed" && Boolean(item.lastVerifiedAt);
  const label = statusMetaLabel(item, formatRelativeAge(item.updatedAt));
  const sev = severityMeta[item.severity];
  const options = [
    { value: "id", label: "Salin ID", run: () => actions.copy(item.id) },
    ...(canAct
      ? [{ value: "command", label: "Salin perintah", description: findingCommand([item]), run: () => actions.copy(findingCommand([item])) }]
      : []),
    { value: "detail", label: "Salin detail temuan", run: () => actions.copy(details(item)) },
    ...(canAct ? [{ value: "work", label: "Pilih tugas tujuan…", run: () => actions.work([item], true) }] : []),
    { value: "export", label: "Kirim ke Issue Tracker…", run: () => actions.exportItem(item) },
    { value: "status", label: "Detail dan status", run: () => actions.detail(item) },
  ];

  const showCheckbox = checked || (selectionActive && !disabled);

  return (
    <article
      data-finding-card={item.id}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("application/x-ai-team-finding", item.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className={`group relative rounded-[10px] border px-3.5 py-3 transition-all duration-150 ${
        checked
          ? "border-tag-yellow-ink/70 bg-tag-yellow/35 hover:border-tag-yellow-ink hover:bg-tag-yellow/45"
          : `border-line bg-raised hover:border-line-strong hover:bg-hover/40 hover:shadow-md hover:shadow-black/20 ${
              canAct ? "" : "opacity-75 hover:opacity-100"
            }`
      }`}
    >
      {/* Top row (identik di semua 4 kolom): checkbox + ID di kiri, tingkat + ••• selalu di kanan atas */}
      <div className="flex h-5 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center">
          {canAct && (
            <span
              className={`inline-flex shrink-0 items-center overflow-hidden transition-all duration-150 ${
                showCheckbox
                  ? "mr-1.5 w-3.5 opacity-100"
                  : "w-0 opacity-0 group-hover:mr-1.5 group-hover:w-3.5 group-hover:opacity-100 group-focus-within:mr-1.5 group-focus-within:w-3.5 group-focus-within:opacity-100"
              }`}
            >
              <input
                type="checkbox"
                aria-label={"Pilih " + item.id}
                className="size-3.5 cursor-pointer rounded accent-tag-yellow-ink disabled:cursor-not-allowed"
                checked={checked}
                disabled={disabled}
                onChange={toggle}
              />
            </span>
          )}
          <button
            type="button"
            className={`group/id inline-flex items-center gap-1 font-mono text-[11.5px] transition-colors ${
              checked ? "font-medium text-tag-yellow-ink" : "text-muted hover:text-ink"
            }`}
            title={"Salin ID " + item.id}
            aria-label={"Salin ID " + item.id}
            onClick={() => actions.copy(item.id)}
          >
            {item.id}
            <CopyGlyph className="size-3 opacity-0 transition-opacity group-hover/id:opacity-100 group-focus-visible/id:opacity-100" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium capitalize ${sev.ink}`}>
            <span className={`size-1.5 rounded-full ${sev.dot}`} aria-hidden="true" />
            {item.severity}
          </span>
          <Select
            variant="chip"
            trigger={<span aria-hidden="true">•••</span>}
            className="h-5 w-5 justify-center rounded-md px-0 text-[11px] text-faint/60 transition-colors hover:bg-hover hover:text-ink group-hover:text-muted group-focus-within:text-muted [&>svg]:hidden"
            listWidth={224}
            value=""
            ariaLabel={"Aksi " + item.id}
            options={options}
            onChange={(value) => options.find((o) => o.value === value)?.run()}
          />
        </div>
      </div>

      {/* Middle: breathable title + optional external issue badges */}
      <button
        type="button"
        onClick={() => actions.detail(item)}
        className="my-2.5 block min-h-9 w-full text-left text-[13px] font-medium leading-[1.48] text-ink transition-colors"
      >
        <span className="line-clamp-3 break-words" title={item.title}>
          {item.title}
        </span>
      </button>
      {item.externalRefs && item.externalRefs.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {item.externalRefs.map((ref) =>
            ref.url ? (
              <a
                key={`${ref.tracker}-${ref.id}`}
                href={ref.url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-0.5 rounded bg-hover px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-ink hover:underline"
              >
                {ref.tracker === "github" ? "GH" : "PM"} {ref.id} ↗
              </a>
            ) : (
              <span
                key={`${ref.tracker}-${ref.id}`}
                className="inline-flex items-center rounded bg-hover px-1.5 py-0.5 font-mono text-[10px] text-muted"
              >
                {ref.tracker === "github" ? "GH" : "PM"} {ref.id}
              </span>
            ),
          )}
        </div>
      )}

      {/* Bottom row: fixed 24px height — metadata swaps cleanly to 2 primary actions on hover (0px shift) */}
      <div className="relative h-6">
        <div
          className={`flex h-full items-center gap-1.5 text-[11.5px] text-muted transition-opacity duration-150 ${
            canAct ? "group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:none)]:opacity-0" : ""
          }`}
        >
          <FolderIcon className="size-3 text-faint" />
          <span className="min-w-0 flex-1 truncate">{item.area || "Tanpa area"}</span>
          <span
            className={`shrink-0 ${
              verified ? "font-medium text-tag-green-ink" : "font-mono text-[11px] text-faint"
            }`}
            title={new Date(item.updatedAt).toLocaleString("id-ID")}
          >
            {verified ? `✓ ${label}` : label}
          </span>
        </div>

        {canAct && (
          <div className="absolute inset-0 flex items-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
            <button
              type="button"
              onClick={() => actions.work([item])}
              className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded-md border border-line bg-raised px-2 text-[11px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-hover"
            >
              <ArrowUpRightIcon className="size-2.5 text-muted" />
              <span className="truncate">Kirim ke Kerja</span>
            </button>
            <button
              type="button"
              onClick={() => actions.create([item])}
              className={`inline-flex h-6 flex-1 items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-all hover:brightness-110 ${
                retest
                  ? "border-tag-green-ink/30 bg-tag-green text-tag-green-ink hover:border-tag-green-ink/60"
                  : "border-tag-yellow-ink/30 bg-tag-yellow text-tag-yellow-ink hover:border-tag-yellow-ink/60"
              }`}
            >
              <span aria-hidden="true">{retest ? "↻" : "✧"}</span>
              {retest ? "Uji ulang" : "Perbaiki"}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

type Panel =
  | { kind: "detail"; item: Finding; proposed?: FindingStatus }
  | { kind: "work" | "create"; items: Finding[] }
  | { kind: "export"; item: Finding };

export function FindingBoard({
  findings,
  projectId,
  areas,
  search,
  defaultTaskId,
  onChanged,
  renderDetail,
}: {
  findings: Finding[];
  projectId: string;
  areas: string[];
  search: URLSearchParams;
  defaultTaskId?: string;
  onChanged?: () => void;
  renderDetail: (item: Finding, status: FindingStatus | undefined, close: () => void) => ReactNode;
}) {
  const navigate = useNavigate();
  const { allTasks, lastTaskId, tasksLoaded } = useAppContext();
  const { tasks, target } = workTargets(allTasks, projectId, defaultTaskId ?? lastTaskId);
  const [panel, setPanel] = useState<Panel | undefined>(() => {
    const item = findings.find((f) => f.id === search.get("finding"));
    return item ? { kind: "detail", item } : undefined;
  });
  const [query, setQuery] = useState(search.get("finding") ?? "");
  const [area, setArea] = useState("");
  const [level, setLevel] = useState("");
  const [order, setOrder] = useState<BoardOrder>("severity");
  const [selection, setSelection] = useState<Finding[]>([]);
  const [notice, setNotice] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const pending = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState("");
  const close = () => setPanel(undefined);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  // Pintasan "/" memfokuskan kotak pencarian temuan jika tidak sedang mengetik.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Jangan jalankan tindakan lama jika kurator memindahkan temuan saat panel terbuka.
  useEffect(() => {
    const current = new Map(findings.map((f) => [f.id, f]));
    const valid = (f: Finding) => current.get(f.id)?.status === f.status;
    setSelection((prev) => (prev.every(valid) ? prev : prev.filter(valid)));
    if (panel) setNotice("");
    if (
      panel &&
      !(panel.kind === "detail" || panel.kind === "export" ? valid(panel.item) : panel.items.every(valid))
    ) {
      close();
      setNotice("Status temuan berubah. Periksa kembali papan.");
    }
  }, [findings, panel]);

  const visible = filterAndSortFindings(findings, { query, area, level, order });
  const selected = new Set(idsOf(selection));
  const selectedStatus = selection[0]?.status;
  const summaryText = summarizeBoard(visible, selection.length);

  const append = async (items: Finding[], id: string) => {
    if (pending.current || !items[0]) return;
    pending.current = true;
    close();
    try {
      await api.appendFindings(id, projectId, idsOf(items), items[0].status);
      navigate(taskPath(id, "work", search));
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      pending.current = false;
    }
  };

  const actions: Actions = {
    copy: async (value) => {
      try {
        await navigator.clipboard.writeText(value);
        setNotice(value.length > 65 ? "Detail temuan disalin" : value + " disalin");
      } catch {
        setManualCopy(value);
      }
    },
    detail: (item, proposed) => setPanel({ kind: "detail", item, proposed }),
    create: (items) => setPanel({ kind: "create", items }),
    exportItem: (item) => setPanel({ kind: "export", item }),
    work: (items, choose) => {
      if (!tasksLoaded) {
        setNotice("Daftar tugas masih dimuat. Coba lagi sebentar.");
        return;
      }
      if (!choose && target) void append(items, target.id);
      else if (tasks.length) setPanel({ kind: "work", items });
      else setPanel({ kind: "create", items });
    },
  };

  return (
    <>
      {/* Streamlined, quiet filter toolbar (tetap di tempat saat pilih massal) */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-8 w-full items-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-muted transition-colors focus-within:border-line-strong sm:w-64">
          <SearchIcon className="size-3.5 text-faint" />
          <input
            ref={searchRef}
            type="search"
            className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-faint outline-none"
            placeholder="Cari judul atau ID temuan"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!query && (
            <kbd
              aria-hidden="true"
              className="hidden h-4 w-4 items-center justify-center rounded bg-hover font-mono text-[10px] text-faint sm:inline-flex"
            >
              /
            </kbd>
          )}
        </label>

        <span className="hidden h-4 w-px bg-line sm:inline-block" aria-hidden="true" />

        <Select
          variant="chip"
          value={area}
          ariaLabel="Saring menurut area"
          onChange={setArea}
          className={`h-8 max-w-48 rounded-lg px-2.5 text-xs font-medium transition-colors ${
            area ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
          }`}
          options={[{ value: "", label: "Semua area" }, ...areas.map((value) => ({ value, label: value }))]}
        />
        <Select
          variant="chip"
          value={level}
          ariaLabel="Tingkat temuan"
          onChange={setLevel}
          className={`h-8 rounded-lg px-2.5 text-xs font-medium transition-colors ${
            level ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
          }`}
          options={[
            { value: "", label: "Semua tingkat" },
            ...SEVERITY_ORDER.map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) })),
          ]}
        />

        <div className="flex items-center gap-2.5 sm:ml-auto">
          <span className={`hidden text-[11.5px] lg:inline ${selection.length ? "text-tag-yellow-ink" : "text-faint"}`}>
            {summaryText}
          </span>
          <span className="hidden h-3.5 w-px bg-line lg:inline-block" aria-hidden="true" />
          <Select
            variant="chip"
            value={order}
            ariaLabel="Urutan temuan"
            onChange={(next) => setOrder(next as BoardOrder)}
            className="h-8 rounded-lg px-2.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-ink"
            options={[
              { value: "severity", label: "Tingkat tertinggi dulu" },
              { value: "recent", label: "Terbaru diubah" },
            ]}
          />
        </div>
      </div>

      {/* Borderless, airy 4-column Kanban grid */}
      <div className="grid grid-cols-[repeat(4,minmax(264px,1fr))] items-stretch gap-3.5 overflow-x-auto pb-4">
        {lanes.map(({ status, title, color }) => {
          const items = visible.filter((item) => laneOf(item) === status);
          const disabled = Boolean(selectedStatus && status !== selectedStatus);
          const selectedInLane = items.filter((f) => selected.has(f.id)).length;
          const allSelected = items.length > 0 && selectedInLane === items.length;
          return (
            <section
              key={status}
              data-lane={status}
              aria-label={title}
              className={`group/lane min-h-64 rounded-xl border p-2.5 transition-colors ${
                drag === status ? "border-accent bg-accent-soft/20" : "border-transparent bg-panel"
              }`}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("application/x-ai-team-finding")) {
                  e.preventDefault();
                  setDrag(status);
                }
              }}
              onDragLeave={(e) => {
                if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrag("");
              }}
              onDragEnd={() => setDrag("")}
              onDrop={(e) => {
                e.preventDefault();
                setDrag("");
                const id = e.dataTransfer.getData("application/x-ai-team-finding");
                const item = findings.find((f) => f.id === id);
                if (item && laneOf(item) !== status) actions.detail(item, status);
              }}
            >
              <header className="mb-2.5 flex h-6 items-center gap-2 px-1.5">
                <LaneStatusIcon status={status} className={color} />
                <h3 className="text-[12.5px] font-medium text-ink">{title}</h3>
                <span className="font-mono text-[11.5px] text-faint">{items.length}</span>
                {items[0] && actionable(items[0]) && (
                  <label
                    className={`ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium transition-colors ${
                      disabled
                        ? "cursor-not-allowed opacity-35"
                        : selectedInLane > 0
                          ? "text-tag-yellow-ink"
                          : "text-faint hover:text-muted"
                    }`}
                  >
                    <input
                      type="checkbox"
                      className={`size-3.5 cursor-pointer rounded accent-tag-yellow-ink transition-opacity disabled:cursor-not-allowed ${
                        selectedInLane > 0
                          ? "opacity-100"
                          : "opacity-0 group-hover/lane:opacity-100 focus-visible:opacity-100"
                      }`}
                      aria-label={"Pilih semua " + title}
                      disabled={disabled}
                      checked={allSelected}
                      onChange={(e) => setSelection(e.target.checked ? items : [])}
                    />
                    <span>{selectedInLane > 0 ? `${selectedInLane} dipilih` : "Pilih semua"}</span>
                  </label>
                )}
              </header>

              <div className="space-y-2">
                {!items.length && (
                  <p className="py-12 text-center text-xs text-faint/75">Belum ada temuan</p>
                )}
                {items.map((item) => (
                  <FindingCard
                    key={item.id}
                    item={item}
                    actions={actions}
                    checked={selected.has(item.id)}
                    disabled={disabled}
                    selectionActive={selection.length > 0}
                    toggle={() =>
                      setSelection(
                        selected.has(item.id) ? selection.filter((f) => f.id !== item.id) : [...selection, item],
                      )
                    }
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {/* Floating Bulk Action Dock — tidak menggeser toolbar filter di atas */}
      {selection.length > 0 && (
        <div
          role="region"
          aria-label="Aksi pilihan massal"
          className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-xl border border-line-strong bg-raised/95 px-3 py-2 text-xs text-ink shadow-2xl shadow-black/45 backdrop-blur-md"
        >
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-tag-yellow-ink px-1.5 font-mono text-[11px] font-semibold text-page">
            {selection.length}
          </span>
          <strong className="font-medium text-ink">temuan dipilih</strong>
          <span className="hidden max-w-44 truncate font-mono text-[11px] text-muted sm:inline">
            {idsOf(selection).join(", ")}
          </span>
          <span className="hidden h-4 w-px bg-line sm:inline-block" aria-hidden="true" />
          <button
            type="button"
            onClick={() => actions.copy(findingCommand(selection))}
            className="h-7 rounded-lg px-2.5 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            Salin perintah
          </button>
          <button
            type="button"
            onClick={() => actions.work(selection)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-raised px-2.5 text-xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-hover"
          >
            <ArrowUpRightIcon className="size-3 text-muted" />
            Kirim ke Kerja
          </button>
          <button
            type="button"
            onClick={() => actions.create(selection)}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-all hover:brightness-110 ${
              selectedStatus === "needs_retest"
                ? "border-tag-green-ink/30 bg-tag-green text-tag-green-ink hover:border-tag-green-ink/60"
                : "border-tag-yellow-ink/30 bg-tag-yellow text-tag-yellow-ink hover:border-tag-yellow-ink/60"
            }`}
          >
            <span aria-hidden="true">{selectedStatus === "needs_retest" ? "↻" : "✧"}</span>
            {selectedStatus === "open" ? "Perbaiki semua" : "Uji ulang semua"}
          </button>
          <button
            type="button"
            aria-label="Batalkan pilihan"
            onClick={() => setSelection([])}
            className="inline-flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink"
          >
            ✕
          </button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className={`fixed left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-lg border border-line-strong bg-raised px-4 py-2.5 text-xs font-medium text-ink shadow-lg ${
            selection.length > 0 ? "bottom-20" : "bottom-6"
          }`}
        >
          {notice}
        </div>
      )}
      {manualCopy && (
        <FindingPanel title="Salin secara manual" close={() => setManualCopy("")}>
          <div className="px-6">
            <p>Clipboard tidak tersedia. Tekan Ctrl+C untuk menyalin.</p>
            <textarea
              autoFocus
              readOnly
              onFocus={(e) => e.target.select()}
              className="mt-3 h-52 w-full rounded-lg bg-page p-3"
              value={manualCopy}
            />
          </div>
        </FindingPanel>
      )}
      {panel?.kind === "detail" && (
        <FindingPanel title={panel.proposed ? "Pindahkan temuan" : "Detail temuan"} close={close}>
          {renderDetail(findings.find((f) => f.id === panel.item.id) ?? panel.item, panel.proposed, close)}
        </FindingPanel>
      )}
      {panel?.kind === "work" && <WorkTarget tasks={tasks} close={close} onPick={(id) => void append(panel.items, id)} />}
      {panel?.kind === "create" && <FindingTask items={panel.items} projectId={projectId} search={search} close={close} />}
      {panel?.kind === "export" && (
        <ExportFindingPanel
          finding={findings.find((f) => f.id === panel.item.id) ?? panel.item}
          projectId={projectId}
          close={close}
          onExported={(updated) => {
            onChanged?.();
            setNotice(`${updated.id} dikirim ke tracker eksternal`);
          }}
        />
      )}
    </>
  );
}
