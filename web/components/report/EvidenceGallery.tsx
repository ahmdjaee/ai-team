import { useEffect, useState, type ReactNode } from "react";
import { ROLE_SHORT, type EvidenceItem, type EvidenceRun } from "../../api.ts";
import { CopyImageButton } from "../CopyImageButton.tsx";
const TAG = "shrink-0 rounded px-1.5 py-0.5 text-[11px]";
function stamp(iso: string): string {
  return new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export type EvidenceView = "grid" | "list";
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
export type EvidenceMode = { mode: EvidenceView; setMode: (mode: EvidenceView) => void };

function runLabel(run: EvidenceRun): string {
  return `${ROLE_SHORT[run.role] ?? run.role} · ${stamp(run.startedAt)}`;
}

export function EvidenceHeader({ title, view }: { title: string; view: EvidenceMode }) {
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

/** Gambar bukti: grid ringkas, atau list penuh seperti gambar di dalam temuan. */
export function EvidenceGallery({ items, taskId, mode }: { items: EvidenceItem[]; taskId: string; mode: EvidenceView }) {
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
            <CopyImageButton src={url(item.name)} />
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
          <CopyImageButton src={url(item.name)} />
        </div>
      ))}
    </div>
  );
}

export function CameraIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-3.5 w-3.5">
      <path d="M2.5 5.5a1 1 0 0 1 1-1h1.75l1-1.5h3.5l1 1.5h1.75a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z" />
      <circle cx="8" cy="8.25" r="2" />
    </svg>
  );
}

/** Bukti yang namanya tidak disebut di putaran mana pun, dikelompokkan per run bot yang mengambilnya (terbaru dulu). */
export function UntracedEvidence({ items, taskId, view }: { items: EvidenceItem[]; taskId: string; view: EvidenceMode }) {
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

export function useEvidenceView(): EvidenceMode {
  const [mode, setMode] = useState<EvidenceView>(readEvidenceView);
  useEffect(() => {
    try { localStorage.setItem(EVIDENCE_VIEW_KEY, mode); } catch { /* Storage bisa diblokir. */ }
  }, [mode]);
  return { mode, setMode };
}
