import { useCallback, useEffect, useState } from "react";
import { api, type RoleId, type RoleInfo } from "../api.ts";
import { FIELD_LABEL, FIELD_TEXTAREA, FORM_NOTE, FORM_SECTION, FORM_TITLE, noticeClass } from "../lib/project-form.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";

/**
 * Editor aturan tambahan (override prompt) per bot khusus project.
 * Ditambahkan sesudah persona bawaan bot pada setiap tugas baru di project ini.
 */
export function ProjectPromptsSection({ projectId, roles }: { projectId: string; roles: RoleInfo[] }) {
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [selectedRole, setSelectedRole] = useState<RoleId>(roles[0]?.id ?? "engineer");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState<string>();
  const [error, setError] = useState<string>();

  const load = useCallback(() => {
    void api
      .projectPromptOverrides(projectId)
      .then(({ overrides: map }) => {
        setOverrides(map);
        setDraft(map[selectedRole] ?? "");
        setError(undefined);
      })
      .catch((cause: Error) => setError(cause.message));
  }, [projectId, selectedRole]);

  useEffect(() => {
    setSavedNote(undefined);
    load();
  }, [load]);

  const onChangeRole = (next: string) => {
    setSelectedRole(next);
    setDraft(overrides[next] ?? "");
    setSavedNote(undefined);
    setError(undefined);
  };

  const dirty = draft.trim() !== (overrides[selectedRole] ?? "").trim();

  const save = async (text: string) => {
    setSaving(true);
    setError(undefined);
    setSavedNote(undefined);
    try {
      const { overrides: next } = await api.saveProjectPromptOverride(projectId, selectedRole, text);
      setOverrides(next);
      setDraft(next[selectedRole] ?? "");
      setSavedNote(text.trim() ? "Aturan bot khusus project disimpan." : "Aturan khusus untuk bot ini dikosongkan.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const activeRoles = roles.filter((r) => Boolean(overrides[r.id]?.trim()));

  return (
    <section data-project-prompts-section className={FORM_SECTION}>
      <h3 className={FORM_TITLE}>Aturan tambahan prompt per bot</h3>
      <p className={FORM_NOTE}>
        Instruksi khusus project yang ditempel ke system prompt satu bot, mis. konvensi framework atau tabel yang tidak
        boleh disentuh.
      </p>

      {activeRoles.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-faint">Aktif di:</span>
          {activeRoles.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => onChangeRole(r.id)}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                r.id === selectedRole ? "bg-accent-soft text-accent-ink" : "bg-hover text-ink hover:bg-hover/80"
              }`}
            >
              {r.shortLabel || r.title}
            </button>
          ))}
        </div>
      )}

      <div className="mt-4 space-y-5">
        <div className="max-w-xs">
          <span className={FIELD_LABEL}>Pilih bot</span>
          <div className="mt-1.5">
            <Select
              value={selectedRole}
              onChange={onChangeRole}
              ariaLabel="Bot untuk aturan tambahan prompt"
              size="lg"
              className="w-full !text-[11px] !font-normal"
              options={roles.map((r) => ({
                value: r.id,
                label: `${r.title}${overrides[r.id]?.trim() ? " •" : ""}`,
                description: r.blurb,
              }))}
            />
          </div>
        </div>

        <label className="block">
          <span className={FIELD_LABEL}>Aturan tambahan untuk {roles.find((r) => r.id === selectedRole)?.title ?? selectedRole}</span>
          <textarea
            rows={4}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSavedNote(undefined);
            }}
            placeholder="Contoh: Selalu jalankan `php artisan test --filter=...` sebelum menutup tugas. Hindari mengubah migrasi lama."
            className={FIELD_TEXTAREA}
          />
        </label>

        {error && <p className={noticeClass("err")}>{error}</p>}
        {savedNote && <p className={noticeClass("ok")}>{savedNote}</p>}

        <div className="flex items-center gap-3">
          <Button size="sm" type="button" disabled={saving || !dirty} onClick={() => void save(draft)}>
            {saving ? "Menyimpan…" : "Simpan aturan"}
          </Button>
          {Boolean(overrides[selectedRole]?.trim()) && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void save("")}
              className="text-xs text-muted hover:text-tag-red-ink"
            >
              Reset ke bawaan
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
