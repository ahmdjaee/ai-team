import { useAppContext } from "../context.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate, Link } from "react-router-dom";
import { findingPrompt } from "../../server/finding-prompt.ts";
import { api, type Finding, type ProjectTrackerView, type TaskListItem } from "../api.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { taskPath } from "../lib/paths.ts";
import { Button } from "./Button.tsx";
import { ModelChip, RoleChip, UrlStrip } from "./composer/BotSelectors.tsx";
import { useBotChoice } from "../hooks/useBotChoice.ts";
import { Combobox } from "./Combobox.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";

export function FindingPanel({ title, close, children, busy }: { title: string; close: () => void; children: ReactNode; busy?: boolean }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    if (!panel.current?.contains(previous)) panel.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return createPortal(
    <div
      className="fixed inset-0 z-40 flex justify-end bg-scrim"
      onMouseDown={(event) => {
        if (!busy && event.target === event.currentTarget) close();
      }}
    >
      <aside
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(event) => {
          if (!busy && event.key === "Escape" && !event.defaultPrevented) close();
          if (event.key !== "Tab" || !event.currentTarget.contains(event.target as Node)) return;
          const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled,textarea:enabled,a[href]")];
          const first = controls[0],
            last = controls.at(-1);
          if (event.shiftKey ? event.target === first || event.target === panel.current : event.target === last) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }}
        className="h-full w-full max-w-xl overflow-y-auto border-l border-line bg-panel text-ink shadow-2xl outline-none"
      >
        <header className="mb-5 flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <Button variant="ghost" disabled={busy} aria-label="Tutup panel" onClick={close}>
            ✕
          </Button>
        </header>
        {children}
      </aside>
    </div>,
    document.body,
  );
}

export function WorkTarget({ tasks, onPick, close }: { tasks: TaskListItem[]; onPick: (id: string) => void; close: () => void }) {
  const [id, setId] = useState("");
  return (
    <FindingPanel title="Kirim ke Kerja" close={close}>
      <div className="space-y-4 px-6">
        <p className="text-sm text-muted">
          Pilih tugas di project ini. Instruksi ditambahkan ke draf dan bisa Anda periksa sebelum mengirim.
        </p>
        <Combobox
          value={id}
          onChange={setId}
          ariaLabel="Tugas tujuan"
          placeholder="Pilih tugas…"
          searchPlaceholder="Cari ID atau judul tugas"
          options={tasks.map((t) => ({ value: t.id, label: t.id + " · " + t.title, badge: roleShortOf(t.role) }))}
        />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close}>
            Batal
          </Button>
          <Button disabled={!tasks.some((t) => t.id === id)} onClick={() => onPick(id)}>
            Buka draf
          </Button>
        </div>
      </div>
    </FindingPanel>
  );
}

export function FindingTask({
  items,
  projectId,
  search,
  close,
}: {
  items: Finding[];
  projectId: string;
  search: URLSearchParams;
  close: () => void;
}) {
  const { roles, projects, targetUrl, refresh } = useAppContext();
  const project = projects.find((p) => p.id === projectId);
  const navigate = useNavigate();
  const retest = items[0]?.status === "needs_retest";
  const choice = useBotChoice(undefined, projectId, retest ? "qa" : "engineer");
  const browser = roles.find((r) => r.id === choice.role)?.usesBrowser;
  const [url, setUrl] = useState(project?.targetUrl || targetUrl);
  const [instructions, setInstructions] = useState(() =>
    findingPrompt(
      items.map((f) => f.id),
      retest,
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    const description = instructions.trim();
    if (!description || busy || !choice.engineReady) return;
    setBusy(true);
    setError("");
    try {
      const { task } = await api.createTask({
        projectId,
        description,
        role: choice.role,
        engine: choice.engine,
        model: choice.model,
        targetUrl: browser ? url.trim() || undefined : undefined,
      });
      navigate(taskPath(task.id, "work", search), { state: { pending: description } });
      refresh();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };
  return (
    <FindingPanel title="Tugas baru" close={close} busy={busy}>
      <div className="space-y-5 px-6 pb-6">
        <div>
          <h3 className="text-base font-semibold">
            {retest ? "Uji ulang" : "Perbaiki"} {items.length} temuan
          </h3>
          <p className="mt-1 text-sm text-muted">
            {project?.name ?? projectId} · 1 tugas untuk {roleShortOf(choice.role)}
          </p>
        </div>
        <ul className="max-h-56 space-y-2 overflow-y-auto">
          {items.map((f) => (
            <li key={f.id} className="rounded-lg border border-line bg-raised p-3 text-sm">
              <span className="mr-2 font-mono text-xs text-muted">{f.id}</span>
              {f.title}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-raised p-2">
          <RoleChip roles={roles} choice={choice} disabled={busy} />
          <ModelChip roles={roles} choice={choice} disabled={busy} />
        </div>
        {browser && <UrlStrip value={url} onChange={setUrl} disabled={busy} />}
        <label className="block text-sm font-medium">
          Instruksi
          <textarea
            className="mt-2 block min-h-36 w-full rounded-lg border border-line-strong bg-page p-3 font-normal leading-relaxed"
            value={instructions}
            disabled={busy}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </label>
        {!choice.engineReady && (
          <p className="text-sm text-muted">Pilih mesin dengan akun aktif atau tambahkan akun di Pengaturan → Akun AI.</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-tag-red-ink">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="secondary" onClick={close} disabled={busy}>
            Batal
          </Button>
          <Button disabled={busy || !choice.engineReady || !instructions.trim()} onClick={submit}>
            {busy ? "Membuat tugas…" : "Buat tugas " + roleShortOf(choice.role)}
          </Button>
        </div>
      </div>
    </FindingPanel>
  );
}

/** Panel samping untuk mengekspor temuan `F-nnn` (beserta cuplikan laporan & bukti) ke GitHub Issues atau Promag. */
export function ExportFindingPanel({
  finding,
  projectId,
  onExported,
  close,
}: {
  finding: Finding;
  projectId: string;
  onExported: (updated: Finding) => void;
  close: () => void;
}) {
  const [trackerCfg, setTrackerCfg] = useState<ProjectTrackerView>();
  const [loading, setLoading] = useState(true);
  const [provider, setProvider] = useState<"github" | "promag">("github");
  const [labels, setLabels] = useState("");
  const [status, setStatus] = useState("backlog");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ tracker: "github" | "promag"; id: string; url?: string }>();
  const [includeReport, setIncludeReport] = useState(true);
  const [preview, setPreview] = useState<{ title: string; body: string }>();

  useEffect(() => {
    setLoading(true);
    void api
      .projectTracker(projectId)
      .then(({ tracker }) => {
        setTrackerCfg(tracker);
        if (tracker.github?.enabled) {
          setProvider("github");
          setLabels((tracker.github.defaultLabels ?? ["ai-team"]).join(", "));
        } else if (tracker.promag?.enabled) {
          setProvider("promag");
          setStatus(tracker.promag.defaultStatus ?? "backlog");
        }
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setLoading(false));
  }, [projectId]);

  const ghReady = Boolean(trackerCfg?.github?.enabled && trackerCfg.github.repo);
  const pmReady = Boolean(trackerCfg?.promag?.enabled && trackerCfg.promag.mcpUrl && trackerCfg.promag.projectId);
  const ready = provider === "github" ? ghReady : pmReady;
  const sentBefore = Boolean(finding.externalRefs?.some((ref) => ref.tracker === provider));

  // Yang ditampilkan adalah hasil server yang sama dengan yang dikirim, bukan susunan ulang di sini.
  useEffect(() => {
    if (loading || !ready) return;
    let active = true;
    setPreview(undefined);
    api.previewFindingExport(projectId, finding.id, { tracker: provider, includeReport }).then(
      (res) => active && setPreview(res.preview),
      (cause: Error) => active && setError(cause.message),
    );
    return () => {
      active = false;
    };
  }, [projectId, finding.id, provider, includeReport, loading, ready]);

  const submit = async () => {
    if (!ready || busy || created?.tracker === provider) return;
    setBusy(true);
    setError("");
    try {
      const labelList = labels
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.exportFinding(projectId, finding.id, {
        tracker: provider,
        includeReport,
        ...(sentBefore ? { again: true } : {}),
        ...(provider === "github" && labelList.length > 0 ? { labels: labelList } : {}),
        ...(provider === "promag" ? { status } : {}),
      });
      setCreated(res.ref);
      onExported(res.finding);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FindingPanel title={`Kirim ${finding.id} ke Issue Tracker`} close={close} busy={busy}>
      <div className="space-y-5 px-6 pb-6 text-sm">
        <div className="rounded-lg border border-line bg-raised p-3">
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="font-mono font-medium text-ink">{finding.id}</span>
            <span>·</span>
            <span className="capitalize">{finding.severity}</span>
            {finding.area && (
              <>
                <span>·</span>
                <span>{finding.area}</span>
              </>
            )}
          </div>
          <p className="mt-1 font-medium text-ink">{finding.title}</p>
          {finding.summary && <p className="mt-1 text-xs leading-relaxed text-muted">{finding.summary}</p>}
        </div>

        {loading ? (
          <p className="text-xs text-faint">Memuat konfigurasi Issue Tracker project…</p>
        ) : !ghReady && !pmReady ? (
          <div className="space-y-2 rounded-lg border border-line bg-sunken p-4 text-xs text-muted">
            <p className="font-medium text-ink">Belum ada Issue Tracker yang aktif di project ini.</p>
            <p>
              Aktifkan GitHub Issues atau Promag terlebih dahulu di{" "}
              <Link
                to={`/projects/${encodeURIComponent(projectId)}?tab=settings`}
                onClick={close}
                className="font-medium text-accent hover:underline"
              >
                Hub Project → Setelan → Sinkronisasi Issue Tracker
              </Link>
              .
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <span className="block text-xs font-medium text-muted">Tracker tujuan</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!ghReady || busy}
                  onClick={() => setProvider("github")}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors disabled:opacity-40 ${
                    provider === "github" && ghReady
                      ? "border-accent bg-accent-soft text-accent-ink"
                      : "border-line bg-page text-ink hover:bg-hover"
                  }`}
                >
                  <span className="block font-semibold">GitHub Issues</span>
                  <span className="mt-0.5 block truncate font-mono text-[11px] opacity-80">
                    {ghReady ? trackerCfg?.github?.repo : "Belum aktif"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!pmReady || busy}
                  onClick={() => setProvider("promag")}
                  className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors disabled:opacity-40 ${
                    provider === "promag" && pmReady
                      ? "border-accent bg-accent-soft text-accent-ink"
                      : "border-line bg-page text-ink hover:bg-hover"
                  }`}
                >
                  <span className="block font-semibold">Promag</span>
                  <span className="mt-0.5 block truncate font-mono text-[11px] opacity-80">
                    {pmReady ? trackerCfg?.promag?.projectName || trackerCfg?.promag?.projectId : "Belum aktif"}
                  </span>
                </button>
              </div>
            </div>

            {provider === "github" && ghReady && (
              <label className="block text-xs">
                <span className="font-medium text-muted">Label GitHub (pisahkan koma)</span>
                <input
                  value={labels}
                  disabled={busy}
                  onChange={(e) => setLabels(e.target.value)}
                  placeholder="ai-team, bug"
                  className="mt-1 w-full rounded-lg border border-line bg-page px-3 py-2 text-xs text-ink outline-none focus:border-accent"
                />
                <span className="mt-1 block text-[11px] text-faint">
                  Label severity (<span className="font-mono">{finding.severity}</span>) ditambahkan otomatis.
                </span>
              </label>
            )}

            {provider === "promag" && pmReady && (
              <div className="space-y-1 text-xs">
                <span className="block font-medium text-muted">Status awal task Promag</span>
                <Select
                  value={status}
                  disabled={busy}
                  onChange={setStatus}
                  ariaLabel="Status awal task Promag"
                  size="sm"
                  className="w-full"
                  options={[
                    { value: "backlog", label: "Backlog" },
                    { value: "todo", label: "To Do" },
                    { value: "progress", label: "In Progress" },
                  ]}
                />
              </div>
            )}

            {ready && created?.tracker !== provider && (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted">Sertakan cuplikan laporan dan nama berkas bukti</span>
                  <Switch
                    checked={includeReport}
                    disabled={busy}
                    onChange={setIncludeReport}
                    ariaLabel="Sertakan cuplikan laporan dan nama berkas bukti"
                  />
                </div>
                <span className="block font-medium text-muted">Isi yang akan dikirim</span>
                <pre
                  data-export-preview
                  tabIndex={0}
                  aria-label="Isi yang akan dikirim"
                  className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-page p-3 font-mono text-[11px] leading-5 text-ink outline-none focus-visible:border-accent"
                >
                  {preview ? `${preview.title}\n\n${preview.body}` : "Menyiapkan isi…"}
                </pre>
              </div>
            )}
          </>
        )}

        {finding.externalRefs && finding.externalRefs.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-line bg-sunken/60 p-3 text-xs">
            <span className="block font-medium text-muted">Sudah pernah diekspor:</span>
            <div className="flex flex-wrap gap-1.5">
              {finding.externalRefs.map((ref) =>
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
                    className="inline-flex items-center gap-1 rounded bg-hover px-2 py-0.5 font-mono text-[11px] text-ink"
                  >
                    {ref.tracker === "github" ? "GH" : "PM"} {ref.id}
                  </span>
                ),
              )}
            </div>
          </div>
        )}

        {created && (
          <div className="rounded-lg border border-line bg-tag-green p-3 text-xs text-tag-green-ink">
            Berhasil dikirim ke {created.tracker === "github" ? "GitHub" : "Promag"}:{" "}
            {created.url ? (
              <a href={created.url} target="_blank" rel="noreferrer" className="font-mono font-semibold underline">
                {created.id} ↗
              </a>
            ) : (
              <span className="font-mono font-semibold">{created.id}</span>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg bg-tag-red p-3 text-xs text-tag-red-ink">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="secondary" onClick={close} disabled={busy}>
            {created ? "Tutup" : "Batal"}
          </Button>
          {ready && created?.tracker !== provider && (
            <Button disabled={busy || !preview} variant={sentBefore ? "secondary" : "primary"} onClick={() => void submit()}>
              {busy ? "Mengirim…" : sentBefore ? "Kirim lagi" : provider === "github" ? "Buat GitHub Issue" : "Buat Task Promag"}
            </Button>
          )}
        </div>
      </div>
    </FindingPanel>
  );
}
