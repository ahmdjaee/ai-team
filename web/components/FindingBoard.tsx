import { useAppContext } from "../context.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api, type Finding, type FindingStatus } from "../api.ts";
import { workTargets } from "../lib/finding-actions.ts";
import { formatRelativeAge } from "../lib/sidebar.ts";
import { taskPath } from "../lib/paths.ts";
import { Button } from "./Button.tsx";
import { FindingPanel, FindingTask, WorkTarget } from "./FindingActions.tsx";
import { Select } from "./Select.tsx";
import { ArrowUpRightIcon, FolderIcon, SearchIcon } from "./SidebarIcons.tsx";

const lanes = [
  { status: "open", title: "Terbuka", color: "text-tag-red-ink", icon: "○" },
  { status: "needs_retest", title: "Perlu uji ulang", color: "text-tag-yellow-ink", icon: "↻" },
  { status: "fixed", title: "Diperbaiki", color: "text-tag-green-ink", icon: "✓" },
  { status: "wontfix", title: "Ditutup", color: "text-muted", icon: "⊖" },
] as const;
const severityStyle = {
  blocker: "bg-tag-red text-tag-red-ink",
  major: "bg-tag-orange text-tag-orange-ink",
  minor: "bg-tag-blue text-tag-blue-ink",
};
const levels = Object.keys(severityStyle);
const laneOf = (item: Finding) => (item.status === "invalid" ? "wontfix" : item.status);
const actionable = (item: Finding) => item.status === "open" || item.status === "needs_retest";
const idsOf = (items: Finding[]) => items.map((item) => item.id);
const command = (items: Finding[]) => (items[0]?.status === "needs_retest" ? "Uji ulang temuan " : "Fix temuan ") + idsOf(items).join(", ");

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
};

function FindingCard({
  item,
  checked,
  disabled,
  toggle,
  actions,
}: {
  item: Finding;
  checked: boolean;
  disabled: boolean;
  toggle: () => void;
  actions: Actions;
}) {
  const retest = item.status === "needs_retest";
  const canAct = actionable(item);
  const taskCount = new Set(item.occurrences.map((o) => o.taskId)).size;
  const label =
    item.status === "invalid"
      ? "Bukan masalah"
      : item.status === "wontfix"
        ? "Tidak diperbaiki"
        : item.status === "fixed" && item.lastVerifiedAt
          ? "Lolos uji ulang"
          : item.reopenedAt && item.status === "open"
            ? "Regresi"
            : taskCount + " tugas · " + formatRelativeAge(item.updatedAt);
  const options = [
    { value: "id", label: "Salin ID", run: () => actions.copy(item.id) },
    ...(canAct
      ? [{ value: "command", label: "Salin perintah", description: command([item]), run: () => actions.copy(command([item])) }]
      : []),
    { value: "detail", label: "Salin detail temuan", run: () => actions.copy(details(item)) },
    ...(canAct ? [{ value: "work", label: "Pilih tugas tujuan…", run: () => actions.work([item], true) }] : []),
    { value: "status", label: "Detail dan status", run: () => actions.detail(item) },
  ];
  return (
    <article
      data-finding-card={item.id}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData("application/x-ai-team-finding", item.id);
        event.dataTransfer.effectAllowed = "move";
      }}
      className={`rounded-xl border p-3 shadow-sm transition-colors ${checked ? "border-tag-yellow-ink bg-tag-yellow/40" : "border-line bg-raised hover:border-line-strong"}`}
    >
      <div className="flex items-center gap-2 text-xs">
        {canAct && (
          <input
            type="checkbox"
            aria-label={"Pilih " + item.id}
            className="size-4 accent-tag-yellow-ink"
            checked={checked}
            disabled={disabled}
            onChange={toggle}
          />
        )}
        <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${severityStyle[item.severity]}`}>
          {item.severity}
        </span>
        <button
          className="flex items-center gap-1.5 text-muted hover:text-ink"
          title={"Salin ID " + item.id}
          aria-label={"Salin ID " + item.id}
          onClick={() => actions.copy(item.id)}
        >
          {item.id}
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
            <rect x="5" y="5" width="9" height="10" rx="1.5" />
            <path d="M2 11V2h9" />
          </svg>
        </button>
        <Select
          variant="chip"
          trigger={<span aria-hidden>•••</span>}
          className="ml-auto h-6 rounded-md px-1.5 text-muted hover:bg-hover [&>svg]:hidden"
          listWidth={224}
          value=""
          ariaLabel={"Aksi " + item.id}
          options={options}
          onChange={(value) => options.find((o) => o.value === value)?.run()}
        />
      </div>
      <button
        onClick={() => actions.detail(item)}
        className="my-2 block min-h-10 w-full text-left text-sm font-semibold text-ink hover:underline"
      >
        <span className="line-clamp-3 break-words" title={item.title}>
          {item.title}
        </span>
      </button>
      <div className="flex items-center gap-1.5 text-xs text-muted">
        <FolderIcon />
        <span className="min-w-0 flex-1 truncate">{item.area || "Tanpa area"}</span>
        <span title={new Date(item.updatedAt).toLocaleString("id-ID")}>{label}</span>
      </div>
      {canAct && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="secondary" className="grow px-1" onClick={() => actions.work([item])}>
            <ArrowUpRightIcon /> Kirim ke Kerja
          </Button>
          <button
            onClick={() => actions.create([item])}
            className={`grow rounded-lg px-2 py-2 text-xs font-semibold hover:brightness-110 ${retest ? "bg-tag-green text-tag-green-ink" : "bg-tag-yellow text-tag-yellow-ink"}`}
          >
            <span aria-hidden>{retest ? "↻" : "✧"} </span>
            {retest ? "Uji ulang" : "Perbaiki"}
          </button>
        </div>
      )}
    </article>
  );
}

type Panel = { kind: "detail"; item: Finding; proposed?: FindingStatus } | { kind: "work" | "create"; items: Finding[] };

export function FindingBoard({
  findings,
  projectId,
  areas,
  search,
  defaultTaskId,
  renderDetail,
}: {
  findings: Finding[];
  projectId: string;
  areas: string[];
  search: URLSearchParams;
  defaultTaskId?: string;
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
  const [order, setOrder] = useState("severity");
  const [selection, setSelection] = useState<Finding[]>([]);
  const [notice, setNotice] = useState("");
  const [manualCopy, setManualCopy] = useState("");
  const pending = useRef(false);
  const [drag, setDrag] = useState("");
  const close = () => setPanel(undefined);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  // Jangan jalankan tindakan lama jika kurator memindahkan temuan saat panel terbuka.
  useEffect(() => {
    const current = new Map(findings.map((f) => [f.id, f]));
    const valid = (f: Finding) => current.get(f.id)?.status === f.status;
    setSelection((prev) => (prev.every(valid) ? prev : prev.filter(valid)));
    if (panel) setNotice("");
    if (panel && !(panel.kind === "detail" ? valid(panel.item) : panel.items.every(valid))) {
      close();
      setNotice("Status temuan berubah. Periksa kembali papan.");
    }
  }, [findings, panel]);

  const needle = query.toLowerCase().trim();
  const visible = findings
    .filter(
      (item) =>
        (!area || item.area === area) && (!level || item.severity === level) && (item.id + " " + item.title).toLowerCase().includes(needle),
    )
    .sort(
      (a, b) =>
        (order === "recent" ? b.updatedAt.localeCompare(a.updatedAt) : levels.indexOf(a.severity) - levels.indexOf(b.severity)) ||
        a.id.localeCompare(b.id),
    );
  const selected = new Set(idsOf(selection));
  const selectedStatus = selection[0]?.status;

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
      {selection.length ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-tag-yellow-ink/40 bg-tag-yellow p-2 text-sm text-ink shadow-md">
          <strong className="pl-2">{selection.length} temuan dipilih</strong>
          <span className="min-w-0 flex-1 truncate text-xs text-muted">{idsOf(selection).join(", ")}</span>
          <Button variant="secondary" size="sm" onClick={() => actions.copy(command(selection))}>
            Salin perintah
          </Button>
          <Button variant="secondary" size="sm" onClick={() => actions.work(selection)}>
            Kirim ke Kerja
          </Button>
          <Button size="sm" onClick={() => actions.create(selection)}>
            {selectedStatus === "open" ? "Perbaiki semua" : "Uji ulang semua"}
          </Button>
          <Button variant="ghost" size="sm" aria-label="Batalkan pilihan" onClick={() => setSelection([])}>
            ✕
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-9 w-full items-center gap-2 rounded-lg border border-line bg-panel px-3 text-muted focus-within:border-line-strong sm:w-72">
            <SearchIcon className="size-4" />
            <input
              type="search"
              className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none"
              placeholder="Cari judul atau ID temuan"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <Select
            value={area}
            ariaLabel="Saring menurut area"
            onChange={setArea}
            className="max-w-52"
            options={[{ value: "", label: "Semua area" }, ...areas.map((value) => ({ value, label: value }))]}
          />
          <Select
            value={level}
            ariaLabel="Tingkat temuan"
            onChange={setLevel}
            options={[{ value: "", label: "Semua tingkat" }, ...levels.map((value) => ({ value, label: value }))]}
          />
          <Select
            value={order}
            ariaLabel="Urutan temuan"
            onChange={setOrder}
            className="sm:ml-auto"
            options={[
              { value: "severity", label: "Tingkat tertinggi dulu" },
              { value: "recent", label: "Terbaru diubah" },
            ]}
          />
        </div>
      )}
      <div className="grid grid-cols-[repeat(4,minmax(264px,1fr))] items-stretch gap-3 overflow-x-auto pb-2">
        {lanes.map(({ status, title, color, icon }) => {
          const items = visible.filter((item) => laneOf(item) === status);
          const disabled = Boolean(selectedStatus && status !== selectedStatus);
          return (
            <section
              key={status}
              data-lane={status}
              aria-label={title}
              className={`min-h-48 rounded-xl border bg-panel p-2.5 ${drag === status ? "border-accent" : "border-line"}`}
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
              <header className="mb-3 flex items-center gap-2 px-1 pt-1">
                <span aria-hidden className={`text-lg ${color}`}>
                  {icon}
                </span>
                <h3 className="text-sm font-semibold text-ink">{title}</h3>
                <span className="rounded-md bg-hover px-1.5 text-xs text-muted">{items.length}</span>
                {items[0] && actionable(items[0]) && (
                  <label className="ml-auto flex items-center gap-1.5 text-xs text-muted">
                    <input
                      type="checkbox"
                      className="accent-tag-yellow-ink"
                      aria-label={"Pilih semua " + title}
                      disabled={disabled}
                      checked={items.every((f) => selected.has(f.id))}
                      onChange={(e) => setSelection(e.target.checked ? items : [])}
                    />{" "}
                    Semua
                  </label>
                )}
              </header>
              <div className="space-y-2.5">
                {!items.length && (
                  <p className="rounded-lg border border-dashed border-line-strong py-6 text-center text-xs text-muted">Tidak ada temuan</p>
                )}
                {items.map((item) => (
                  <FindingCard
                    key={item.id}
                    item={item}
                    actions={actions}
                    checked={selected.has(item.id)}
                    disabled={disabled}
                    toggle={() => setSelection(selected.has(item.id) ? selection.filter((f) => f.id !== item.id) : [...selection, item])}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
      {notice && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 max-w-[90vw] -translate-x-1/2 rounded-lg border border-line-strong bg-raised px-4 py-3 text-sm text-ink shadow-lg"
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
    </>
  );
}
