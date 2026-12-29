import { useCallback, useEffect, useState } from "react";
import { api, type PipelineStep, type Playbook, type RoleId, type RoleInfo } from "../api.ts";
import { formatPipelineChain } from "../lib/playbooks.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";

const FALLBACK_ROLE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "Ikuti bot aktif" },
  { value: "qa", label: "QA Engineer" },
  { value: "engineer", label: "Software Engineer" },
  { value: "devops", label: "DevOps Engineer" },
  { value: "uiux", label: "UI/UX Designer" },
  { value: "reviewer", label: "Code Reviewer" },
];

const FALLBACK_STEP_ROLE_OPTIONS: Array<{ value: RoleId; label: string }> = [
  { value: "qa", label: "QA" },
  { value: "engineer", label: "Engineer" },
  { value: "devops", label: "DevOps" },
  { value: "uiux", label: "UI/UX" },
  { value: "reviewer", label: "Reviewer" },
];

type DraftForm = {
  id?: string;
  slug: string;
  title: string;
  description: string;
  role: RoleId | "";
  prompt: string;
  pipeline: PipelineStep[];
};

const EMPTY_FORM: DraftForm = {
  slug: "",
  title: "",
  description: "",
  role: "",
  prompt: "",
  pipeline: [],
};

/**
 * Manajemen Playbook (/slash template) & Pipeline handoff semi-otomatis.
 * Bisa dipasang di Pengaturan (global) maupun Setelan project (khusus project).
 */
export function PlaybooksSection({
  scope,
  projectId,
  roles,
}: {
  scope: "global" | "project";
  projectId?: string;
  roles?: RoleInfo[];
}) {
  const roleOptions =
    roles && roles.length > 0
      ? [{ value: "", label: "Ikuti bot aktif" }, ...roles.map((r) => ({ value: r.id, label: r.title }))]
      : FALLBACK_ROLE_OPTIONS;
  const stepRoleOptions =
    roles && roles.length > 0
      ? roles.map((r) => ({ value: r.id, label: r.shortLabel || r.title }))
      : FALLBACK_STEP_ROLE_OPTIONS;
  const [items, setItems] = useState<Playbook[]>();
  const [effective, setEffective] = useState<Playbook[]>([]);
  const [editing, setEditing] = useState<DraftForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();

  const load = useCallback(() => {
    void Promise.all([
      api.playbooks({ scope, projectId }),
      scope === "global" ? api.playbooks() : Promise.resolve({ playbooks: [] }),
    ])
      .then(([scopedRes, allRes]) => {
        setItems(scopedRes.playbooks);
        setEffective(allRes.playbooks);
        setError(undefined);
      })
      .catch((cause: Error) => setError(cause.message));
  }, [scope, projectId]);

  useEffect(() => {
    setEditing(null);
    setConfirmDelete(undefined);
    load();
  }, [load]);

  const startEdit = (pb?: Playbook) => {
    setError(undefined);
    if (!pb) {
      setEditing({ ...EMPTY_FORM, pipeline: [] });
      return;
    }
    setEditing({
      id: pb.scope === scope ? pb.id : undefined,
      slug: pb.slug,
      title: pb.title,
      description: pb.description ?? "",
      role: pb.role ?? "",
      prompt: pb.prompt,
      pipeline: pb.pipeline ? pb.pipeline.map((s) => ({ ...s })) : [],
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await api.savePlaybook({
        id: editing.id,
        scope,
        projectId,
        slug: editing.slug,
        title: editing.title,
        description: editing.description || undefined,
        role: editing.role || undefined,
        prompt: editing.prompt,
        pipeline: editing.pipeline.length >= 2 ? editing.pipeline : undefined,
      });
      setEditing(null);
      load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setError(undefined);
    try {
      await api.deletePlaybook(id, { scope, projectId });
      setConfirmDelete(undefined);
      load();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const builtins = scope === "global" ? effective.filter((item) => item.scope === "builtin") : [];

  return (
    <section data-playbooks-section={scope} className="mt-8 border-t border-line pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            {scope === "global" ? "Playbook & pipeline global" : "Playbook khusus project"}
          </h3>
          <p className="mt-1 text-xs text-faint">
            Ketik <span className="font-mono text-muted">/slug</span> di kotak chat untuk mengisi template prompt dan
            (opsional) rantai tahapan handoff semi-otomatis.
          </p>
        </div>
        {!editing && (
          <Button type="button" size="sm" variant="secondary" onClick={() => startEdit()}>
            + Playbook baru
          </Button>
        )}
      </div>

      {error && (
        <p className="mt-3 rounded-lg border border-line bg-tag-red px-3 py-2 text-xs text-tag-red-ink">{error}</p>
      )}

      {editing && (
        <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-3 rounded-lg border border-line-strong bg-panel p-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-muted">Pemicu slash</span>
              <input
                value={editing.slug}
                onChange={(e) => setEditing({ ...editing, slug: e.target.value })}
                placeholder="mis. smoke-api"
                spellCheck={false}
                maxLength={32}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-muted">Judul playbook</span>
              <input
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="mis. Uji regresi checkout"
                maxLength={80}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <span className="block text-muted">Bot awal</span>
              <div className="mt-1">
                <Select
                  value={editing.role}
                  onChange={(value) => setEditing({ ...editing, role: value as RoleId | "" })}
                  ariaLabel="Bot awal playbook"
                  size="sm"
                  className="w-full"
                  options={roleOptions}
                />
              </div>
            </div>
            <label className="block sm:col-span-2">
              <span className="text-muted">Deskripsi singkat (opsional)</span>
              <input
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="Penjelasan singkat kapan playbook dipakai"
                maxLength={200}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-muted">Template instruksi (prompt)</span>
            <textarea
              rows={3}
              value={editing.prompt}
              onChange={(e) => setEditing({ ...editing, prompt: e.target.value })}
              placeholder="Instruksi yang otomatis dimasukkan saat /slug dipilih…"
              className="mt-1 w-full resize-y rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
            />
          </label>

          {/* Rantai tahapan pipeline opsional */}
          <div className="rounded-md border border-line bg-sunken/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-ink">Rantai tahapan handoff (opsional)</span>
              <button
                type="button"
                disabled={editing.pipeline.length >= 6}
                onClick={() =>
                  setEditing({
                    ...editing,
                    pipeline:
                      editing.pipeline.length === 0
                        ? [
                            { role: (editing.role || "engineer") as RoleId, note: "" },
                            { role: "reviewer", note: "Review perubahan dari tahap sebelumnya." },
                          ]
                        : [...editing.pipeline, { role: "qa", note: "" }],
                  })
                }
                className="rounded border border-line bg-page px-2 py-0.5 text-[11px] text-ink hover:bg-hover disabled:opacity-40"
              >
                + Tambah tahap
              </button>
            </div>
            {editing.pipeline.length === 0 ? (
              <p className="mt-1 text-[11px] text-faint">
                Kosongkan untuk template satu tahap, atau tambahkan minimal 2 tahap (mis. Engineer → Reviewer → QA).
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {editing.pipeline.map((step, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2">
                    <span className="w-5 shrink-0 font-mono text-[11px] text-faint">{idx + 1}.</span>
                    <Select
                      value={step.role}
                      onChange={(value) => {
                        const next = editing.pipeline.map((s, i) => (i === idx ? { ...s, role: value as RoleId } : s));
                        setEditing({ ...editing, pipeline: next });
                      }}
                      ariaLabel={`Peran tahap ${idx + 1}`}
                      size="sm"
                      options={stepRoleOptions}
                    />
                    <input
                      value={step.note ?? ""}
                      onChange={(e) => {
                        const next = editing.pipeline.map((s, i) => (i === idx ? { ...s, note: e.target.value } : s));
                        setEditing({ ...editing, pipeline: next });
                      }}
                      placeholder="Catatan operan bawaan untuk tahap ini…"
                      className="min-w-[10rem] flex-1 rounded-md border border-line bg-page px-2 py-1 text-xs text-ink outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({
                          ...editing,
                          pipeline: editing.pipeline.filter((_, i) => i !== idx),
                        })
                      }
                      aria-label={`Hapus tahap ${idx + 1}`}
                      className="rounded px-1.5 py-0.5 text-faint hover:bg-hover hover:text-tag-red-ink"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="xs" onClick={() => setEditing(null)} disabled={saving}>
              Batal
            </Button>
            <Button type="submit" size="xs" disabled={saving || !editing.slug.trim() || !editing.title.trim() || !editing.prompt.trim()}>
              {saving ? "Menyimpan…" : "Simpan playbook"}
            </Button>
          </div>
        </form>
      )}

      <div className="mt-3 space-y-3">
        {items && items.length > 0 && (
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
            {items.map((pb) => (
              <div key={pb.id} data-playbook-row={pb.slug} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-hover px-1.5 py-0.5 font-mono text-[11.5px] font-semibold text-ink">
                      /{pb.slug}
                    </span>
                    <span className="font-medium text-ink">{pb.title}</span>
                    {pb.role && (
                      <span className="rounded bg-tag-blue px-1.5 py-0.5 text-[10.5px] text-tag-blue-ink">
                        {roleShortOf(pb.role)}
                      </span>
                    )}
                    {pb.pipeline && pb.pipeline.length >= 2 && (
                      <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-medium text-accent-ink">
                        {formatPipelineChain(pb.pipeline)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-faint">{pb.description || pb.prompt}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {confirmDelete === pb.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void remove(pb.id)}
                        className="rounded-md bg-tag-red px-2 py-1 text-xs font-medium text-tag-red-ink"
                      >
                        Ya, hapus
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(undefined)}
                        className="rounded-md px-2 py-1 text-xs text-muted hover:bg-hover"
                      >
                        Batal
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startEdit(pb)}
                        className="rounded-md border border-line bg-page px-2 py-1 text-xs text-ink hover:bg-hover"
                      >
                        Sunting
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(pb.id)}
                        className="rounded-md px-2 py-1 text-xs text-muted hover:bg-hover hover:text-tag-red-ink"
                      >
                        Hapus
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {items && items.length === 0 && !editing && scope === "project" && (
          <p className="rounded-lg border border-dashed border-line bg-panel/60 px-4 py-4 text-xs text-muted">
            Belum ada playbook khusus project ini. Playbook bawaan &amp; global tetap tersedia lewat <span className="font-mono">/</span> di chat.
          </p>
        )}

        {builtins.length > 0 && (
          <details className="rounded-lg border border-line bg-panel/60 text-xs">
            <summary className="cursor-pointer select-none px-3.5 py-2 font-medium text-muted hover:text-ink">
              Playbook bawaan ({builtins.length}) — klik untuk melihat atau sesuaikan
            </summary>
            <div className="divide-y divide-line border-t border-line">
              {builtins.map((pb) => (
                <div key={pb.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-ink">/{pb.slug}</span>
                      <span className="text-ink">{pb.title}</span>
                      {pb.pipeline && (
                        <span className="rounded bg-hover px-1.5 py-0.5 text-[10.5px] text-muted">
                          {formatPipelineChain(pb.pipeline)}
                        </span>
                      )}
                    </div>
                    {pb.description && <p className="mt-0.5 truncate text-[11px] text-faint">{pb.description}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => startEdit(pb)}
                    className="shrink-0 rounded-md border border-line bg-page px-2 py-1 text-[11px] text-muted hover:bg-hover hover:text-ink"
                  >
                    Sesuaikan
                  </button>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
