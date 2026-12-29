import { useCallback, useEffect, useState } from "react";
import { api, type RoleId, type RoleInfo } from "../api.ts";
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
    <section data-project-prompts-section className="mt-8 border-t border-line pt-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Aturan tambahan prompt per bot</h3>
          <p className="mt-1 text-xs text-faint">
            Instruksi khusus project yang ditempel ke system prompt bot tertentu (mis. konvensi framework, larangan menyentuh
            tabel tertentu, atau format pengujian khusus) tanpa mengubah kode server.
          </p>
        </div>
      </div>

      {activeRoles.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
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

      <div className="mt-3 space-y-3 rounded-lg border border-line bg-panel p-4 text-xs">
        <div className="max-w-xs">
          <span className="block text-muted">Pilih bot</span>
          <div className="mt-1">
            <Select
              value={selectedRole}
              onChange={onChangeRole}
              ariaLabel="Bot untuk aturan tambahan prompt"
              size="sm"
              className="w-full"
              options={roles.map((r) => ({
                value: r.id,
                label: `${r.title}${overrides[r.id]?.trim() ? " •" : ""}`,
                description: r.blurb,
              }))}
            />
          </div>
        </div>

        <label className="block">
          <span className="text-muted">Aturan tambahan untuk {roles.find((r) => r.id === selectedRole)?.title ?? selectedRole}</span>
          <textarea
            rows={4}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSavedNote(undefined);
            }}
            placeholder="Contoh: Selalu jalankan `php artisan test --filter=...` sebelum menutup tugas. Hindari mengubah migrasi lama."
            className="mt-1 w-full resize-y rounded-md border border-line bg-page px-2.5 py-2 text-xs leading-relaxed text-ink outline-none focus:border-accent"
          />
        </label>

        {error && <p className="rounded-md bg-tag-red px-2.5 py-1.5 text-xs text-tag-red-ink">{error}</p>}
        {savedNote && <p className="rounded-md bg-tag-green px-2.5 py-1.5 text-xs text-tag-green-ink">{savedNote}</p>}

        <div className="flex items-center gap-2">
          <Button type="button" size="xs" disabled={saving || !dirty} onClick={() => void save(draft)}>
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
