import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, type PipelineStep, type Playbook, type RoleId, type RoleInfo } from "../api.ts";
import { ERROR_NOTE, FIELD, FIELD_LABEL, LEAD, LINE_LIST, ROW_ACTIONS, SECTION_TITLE, TEXTAREA, TEXT_BUTTON } from "../lib/settings-ui.ts";
import { formatPipelineChain } from "../lib/playbooks.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";
import { Tooltip } from "./Tooltip.tsx";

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

/** Satu playbook: slug, judul, rantai operan (atau bot awalnya), dan aksi di kanan. */
function PlaybookRow({ playbook, children }: { playbook: Playbook; children: ReactNode }) {
  const chain =
    playbook.pipeline && playbook.pipeline.length >= 2
      ? formatPipelineChain(playbook.pipeline)
      : playbook.role
        ? roleShortOf(playbook.role)
        : undefined;
  const about = playbook.description || playbook.prompt;
  return (
    <div
      data-playbook-row={playbook.scope === "builtin" ? undefined : playbook.slug}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"
    >
      <span className="w-40 shrink-0 truncate font-mono text-xs text-ink" title={`/${playbook.slug}`}>
        /{playbook.slug}
      </span>
      <div className="min-w-40 flex-1">
        <span className="block truncate text-xs text-ink">{playbook.title}</span>
        {about && (
          <span className="mt-0.5 block truncate text-[11px] text-faint" title={about}>
            {about}
          </span>
        )}
      </div>
      {chain && <span className="shrink-0 text-[10.5px] text-muted">{chain}</span>}
      <div className={ROW_ACTIONS}>{children}</div>
    </div>
  );
}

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
    <section data-playbooks-section={scope} className={scope === "project" ? "mt-8 border-t border-line pt-6" : undefined}>
      <div className="flex items-start justify-between gap-6">
        <div>
          {/* Di Pengaturan judulnya sudah ada di tabnya. */}
          {scope === "project" && <h3 className={`mb-1 ${SECTION_TITLE}`}>Playbook khusus project</h3>}
          <p className={LEAD}>
            Ketik <span className="font-mono text-xs">/slug</span> di kotak chat untuk mengisi template prompt dan rantai operan antarbot.
          </p>
        </div>
        {!editing && (
          <Button size="sm" variant="secondary" onClick={() => startEdit()}>
            Playbook baru
          </Button>
        )}
      </div>

      {error && (
        <p className={`mt-4 ${ERROR_NOTE}`}>{error}</p>
      )}

      {editing && (
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-4 border-t border-line pb-1 pt-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block">
              <span className={FIELD_LABEL}>Pemicu slash</span>
              <input
                value={editing.slug}
                onChange={(e) => setEditing({ ...editing, slug: e.target.value })}
                placeholder="mis. smoke-api"
                spellCheck={false}
                maxLength={32}
                className={`mt-1.5 ${FIELD} font-mono`}
              />
            </label>
            <label className="block sm:col-span-2">
              <span className={FIELD_LABEL}>Judul playbook</span>
              <input
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="mis. Uji regresi checkout"
                maxLength={80}
                className={`mt-1.5 ${FIELD}`}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <span className={FIELD_LABEL}>Bot awal</span>
              <div className="mt-1.5">
                <Select
                  value={editing.role}
                  onChange={(value) => setEditing({ ...editing, role: value as RoleId | "" })}
                  ariaLabel="Bot awal playbook"
                  size="lg"
                  className="w-full !text-[11px] !font-normal"
                  options={roleOptions}
                />
              </div>
            </div>
            <label className="block sm:col-span-2">
              <span className={FIELD_LABEL}>Deskripsi singkat (opsional)</span>
              <input
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="Penjelasan singkat kapan playbook dipakai"
                maxLength={200}
                className={`mt-1.5 ${FIELD}`}
              />
            </label>
          </div>

          <label className="block">
            <span className={FIELD_LABEL}>Template instruksi (prompt)</span>
            <textarea
              rows={3}
              value={editing.prompt}
              onChange={(e) => setEditing({ ...editing, prompt: e.target.value })}
              placeholder="Instruksi yang otomatis dimasukkan saat /slug dipilih…"
              className={`mt-1.5 ${TEXTAREA}`}
            />
          </label>

          {/* Rantai tahapan pipeline opsional */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className={FIELD_LABEL}>Rantai tahapan handoff (opsional)</span>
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
                className={TEXT_BUTTON}
              >
                + Tambah tahap
              </button>
            </div>
            {editing.pipeline.length === 0 ? (
              <p className="mt-1 text-[11px] leading-5 text-faint">
                Kosongkan untuk template satu tahap, atau tambahkan minimal 2 tahap (mis. Engineer → Reviewer → QA).
              </p>
            ) : (
              <div className="mt-2 space-y-2">
                {editing.pipeline.map((step, idx) => (
                  <div key={idx} className="flex flex-wrap items-center gap-2">
                    <span className="w-5 shrink-0 text-xs tabular-nums text-faint">{idx + 1}.</span>
                    <Select
                      value={step.role}
                      onChange={(value) => {
                        const next = editing.pipeline.map((s, i) => (i === idx ? { ...s, role: value as RoleId } : s));
                        setEditing({ ...editing, pipeline: next });
                      }}
                      ariaLabel={`Peran tahap ${idx + 1}`}
                      size="lg"
                      className="!text-[11px] !font-normal"
                      options={stepRoleOptions}
                    />
                    <input
                      value={step.note ?? ""}
                      onChange={(e) => {
                        const next = editing.pipeline.map((s, i) => (i === idx ? { ...s, note: e.target.value } : s));
                        setEditing({ ...editing, pipeline: next });
                      }}
                      placeholder="Catatan operan bawaan untuk tahap ini…"
                      aria-label={`Catatan tahap ${idx + 1}`}
                      className={`min-w-40 flex-1 ${FIELD}`}
                    />
                    <Tooltip label={`Hapus tahap ${idx + 1}`}>
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({
                            ...editing,
                            pipeline: editing.pipeline.filter((_, i) => i !== idx),
                          })
                        }
                        className="grid h-7 w-7 place-items-center rounded-md text-[11px] text-faint hover:bg-hover hover:text-tag-red-ink"
                      >
                        ✕
                      </button>
                    </Tooltip>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(null)} disabled={saving}>
              Batal
            </Button>
            <Button type="submit" size="sm" disabled={saving || !editing.slug.trim() || !editing.title.trim() || !editing.prompt.trim()}>
              {saving ? "Menyimpan…" : "Simpan playbook"}
            </Button>
          </div>
        </form>
      )}

      {items && items.length > 0 && (
        <div className={`mt-4 ${LINE_LIST}`}>
          {items.map((pb) => (
            <PlaybookRow key={pb.id} playbook={pb}>
              {confirmDelete === pb.id ? (
                <>
                  <Button size="xs" variant="danger" onClick={() => void remove(pb.id)}>
                    Ya, hapus
                  </Button>
                  <button type="button" onClick={() => setConfirmDelete(undefined)} className={TEXT_BUTTON}>
                    Batal
                  </button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => startEdit(pb)} className={TEXT_BUTTON}>
                    Sunting
                  </button>
                  <button type="button" onClick={() => setConfirmDelete(pb.id)} className={TEXT_BUTTON}>
                    Hapus
                  </button>
                </>
              )}
            </PlaybookRow>
          ))}
        </div>
      )}

      {items && items.length === 0 && !editing && scope === "project" && (
        <p className="mt-4 border-y border-line py-4 text-xs leading-5 text-muted">
          Belum ada playbook khusus project ini. Playbook bawaan &amp; global tetap tersedia lewat <span className="font-mono">/</span> di chat.
        </p>
      )}

      {builtins.length > 0 && (
        <>
          <h3 className="mt-8 text-xs font-medium text-muted">Playbook bawaan</h3>
          <div className={`mt-2.5 ${LINE_LIST}`}>
            {builtins.map((pb) => (
              <PlaybookRow key={pb.id} playbook={pb}>
                <button type="button" onClick={() => startEdit(pb)} className={`${TEXT_BUTTON} !text-[11px]`}>
                  Sesuaikan
                </button>
              </PlaybookRow>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
