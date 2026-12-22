import { useAppContext } from "../context.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { findingPrompt } from "../../server/finding-prompt.ts";
import { api, ROLE_SHORT, type Finding, type TaskListItem } from "../api.ts";
import { taskPath } from "../lib/paths.ts";
import { Button } from "./Button.tsx";
import { ModelChip, RoleChip, UrlStrip } from "./composer/BotSelectors.tsx";
import { useBotChoice } from "../hooks/useBotChoice.ts";
import { Combobox } from "./Combobox.tsx";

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
          <h2 className="text-lg font-semibold">{title}</h2>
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
          options={tasks.map((t) => ({ value: t.id, label: t.id + " · " + t.title, badge: ROLE_SHORT[t.role] }))}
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
          <h3 className="text-xl font-semibold">
            {retest ? "Uji ulang" : "Perbaiki"} {items.length} temuan
          </h3>
          <p className="mt-1 text-sm text-muted">
            {project?.name ?? projectId} · 1 tugas untuk {ROLE_SHORT[choice.role]}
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
            {busy ? "Membuat tugas…" : "Buat tugas " + ROLE_SHORT[choice.role]}
          </Button>
        </div>
      </div>
    </FindingPanel>
  );
}
