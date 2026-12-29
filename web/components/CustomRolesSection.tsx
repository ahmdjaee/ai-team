import { useCallback, useEffect, useState } from "react";
import {
  EFFORT_LABEL,
  api,
  type CustomRole,
  type CustomRolePreset,
  type Effort,
  type RoleCapability,
  type RoleId,
  type RoleInfo,
  type RoleTone,
} from "../api.ts";
import { TONE_CLASSES } from "../lib/role-presentation.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";

const CAPABILITY_OPTIONS: Array<{ value: RoleCapability; label: string; description: string }> = [
  {
    value: "readonly_code",
    label: "Audit / Baca kode saja",
    description: "Boleh membaca kode, git read-only, DB read-only; tidak boleh menyunting workspace.",
  },
  {
    value: "write_code",
    label: "Tulis & sunting workspace",
    description: "Boleh mengedit kode/dokumen di workspace & menjalankan test (seperti Engineer).",
  },
  {
    value: "browser_audit",
    label: "Audit lewat browser",
    description: "Membawa tool browser & DB read-only; tidak menyunting workspace (seperti UI/UX & QA).",
  },
  {
    value: "ops_readonly",
    label: "Analisis data & ops read-only",
    description: "Fokus verifikasi DB read-only & inspeksi kode tanpa mengubah working tree.",
  },
];

const CAPABILITY_LABEL: Record<RoleCapability, string> = {
  readonly_code: "Baca kode",
  write_code: "Tulis workspace",
  browser_audit: "Audit browser",
  ops_readonly: "Data / Ops baca",
};

const TONE_OPTIONS: Array<{ value: RoleTone; label: string }> = [
  { value: "purple", label: "Ungu" },
  { value: "blue", label: "Biru" },
  { value: "green", label: "Hijau" },
  { value: "orange", label: "Oranye" },
  { value: "yellow", label: "Kuning" },
  { value: "gray", label: "Abu-abu" },
];

const EFFORT_OPTIONS: Array<{ value: Effort; label: string }> = (
  ["low", "medium", "high", "xhigh", "max"] as Effort[]
).map((value) => ({ value, label: EFFORT_LABEL[value] }));

type RoleForm = {
  id: string;
  title: string;
  shortLabel: string;
  code: string;
  blurb: string;
  capability: RoleCapability;
  tone: RoleTone;
  usesBrowser: boolean;
  producesReport: boolean;
  defaultEffort: Effort;
  persona: string;
  isEdit: boolean;
};

const EMPTY_ROLE: RoleForm = {
  id: "",
  title: "",
  shortLabel: "",
  code: "",
  blurb: "",
  capability: "readonly_code",
  tone: "purple",
  usesBrowser: false,
  producesReport: true,
  defaultEffort: "high",
  persona: "",
  isEdit: false,
};

/**
 * Manajemen Custom Role (Security Auditor, Technical Writer, SQL/Data Analyst, atau role bebas)
 * serta aturan tambahan prompt global per bot di halaman Pengaturan.
 */
export function CustomRolesSection({
  roles,
  onRolesChanged,
}: {
  roles: RoleInfo[];
  onRolesChanged: () => void;
}) {
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]);
  const [presets, setPresets] = useState<CustomRolePreset[]>([]);
  const [editing, setEditing] = useState<RoleForm | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const [roleError, setRoleError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();

  // Global prompt override per bot
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [overrideRole, setOverrideRole] = useState<RoleId>(roles[0]?.id ?? "qa");
  const [overrideDraft, setOverrideDraft] = useState("");
  const [savingOverride, setSavingOverride] = useState(false);
  const [overrideNote, setOverrideNote] = useState<string>();
  const [overrideError, setOverrideError] = useState<string>();

  const loadCustomRoles = useCallback(() => {
    void api
      .customRoles()
      .then((res) => {
        setCustomRoles(res.roles);
        setPresets(res.presets);
        setRoleError(undefined);
      })
      .catch((cause: Error) => setRoleError(cause.message));
  }, []);

  const loadOverrides = useCallback(() => {
    void api
      .globalPromptOverrides()
      .then(({ overrides: map }) => {
        setOverrides(map);
        setOverrideDraft(map[overrideRole] ?? "");
      })
      .catch(() => undefined);
  }, [overrideRole]);

  useEffect(() => {
    loadCustomRoles();
    loadOverrides();
  }, [loadCustomRoles, loadOverrides]);

  const startFromPreset = (preset: CustomRolePreset) => {
    setRoleError(undefined);
    setEditing({
      ...preset,
      isEdit: customRoles.some((r) => r.id === preset.id),
    });
  };

  const startEdit = (role?: CustomRole) => {
    setRoleError(undefined);
    if (!role) {
      setEditing({ ...EMPTY_ROLE });
      return;
    }
    setEditing({
      id: role.id,
      title: role.title,
      shortLabel: role.shortLabel,
      code: role.code,
      blurb: role.blurb,
      capability: role.capability,
      tone: role.tone,
      usesBrowser: role.usesBrowser,
      producesReport: role.producesReport,
      defaultEffort: role.defaultEffort,
      persona: role.persona,
      isEdit: true,
    });
  };

  const submitRole = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editing || savingRole) return;
    setSavingRole(true);
    setRoleError(undefined);
    try {
      await api.saveCustomRole({
        id: editing.id,
        title: editing.title,
        shortLabel: editing.shortLabel || undefined,
        code: editing.code || undefined,
        blurb: editing.blurb || undefined,
        capability: editing.capability,
        persona: editing.persona,
        tone: editing.tone,
        usesBrowser: editing.usesBrowser,
        producesReport: editing.producesReport,
        defaultEffort: editing.defaultEffort,
      });
      setEditing(null);
      loadCustomRoles();
      onRolesChanged();
    } catch (cause) {
      setRoleError((cause as Error).message);
    } finally {
      setSavingRole(false);
    }
  };

  const removeRole = async (id: string) => {
    setRoleError(undefined);
    try {
      await api.deleteCustomRole(id);
      setConfirmDelete(undefined);
      loadCustomRoles();
      onRolesChanged();
    } catch (cause) {
      setRoleError((cause as Error).message);
    }
  };

  const onSelectOverrideRole = (next: string) => {
    setOverrideRole(next);
    setOverrideDraft(overrides[next] ?? "");
    setOverrideNote(undefined);
    setOverrideError(undefined);
  };

  const saveOverride = async (text: string) => {
    setSavingOverride(true);
    setOverrideError(undefined);
    setOverrideNote(undefined);
    try {
      const { overrides: next } = await api.saveGlobalPromptOverride(overrideRole, text);
      setOverrides(next);
      setOverrideDraft(next[overrideRole] ?? "");
      setOverrideNote(text.trim() ? "Aturan global untuk bot ini disimpan." : "Aturan global untuk bot ini dikosongkan.");
    } catch (cause) {
      setOverrideError((cause as Error).message);
    } finally {
      setSavingOverride(false);
    }
  };

  const overrideDirty = overrideDraft.trim() !== (overrides[overrideRole] ?? "").trim();

  return (
    <section data-custom-roles-section className="mt-7 border-t border-line pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Custom Role &amp; Persona Bot</h3>
          <p className="mt-1 text-xs text-faint">
            Tambahkan peran bot khusus (mis. Security Auditor, Technical Writer, SQL/Data Analyst) atau tambahkan aturan prompt
            global per bot tanpa mengubah kode server.
          </p>
        </div>
        {!editing && (
          <Button type="button" size="sm" variant="secondary" onClick={() => startEdit()}>
            + Role baru
          </Button>
        )}
      </div>

      {/* Preset cepat */}
      {!editing && presets.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[11px] text-faint">Preset cepat:</span>
          {presets.map((preset) => {
            const exists = customRoles.some((r) => r.id === preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => startFromPreset(preset)}
                className="rounded-md border border-line bg-panel px-2.5 py-1 text-[11.5px] text-ink transition-colors hover:border-line-strong hover:bg-hover"
              >
                + {preset.title}
                {exists ? " (terpasang)" : ""}
              </button>
            );
          })}
        </div>
      )}

      {roleError && (
        <p className="mt-3 rounded-lg border border-line bg-tag-red px-3 py-2 text-xs text-tag-red-ink">{roleError}</p>
      )}

      {editing && (
        <form
          onSubmit={(e) => void submitRole(e)}
          className="mt-3 space-y-3 rounded-lg border border-line-strong bg-panel p-4 text-xs"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-muted">ID slug (dipakai @mention)</span>
              <input
                value={editing.id}
                disabled={editing.isEdit}
                onChange={(e) => setEditing({ ...editing, id: e.target.value })}
                placeholder="mis. sec-auditor"
                spellCheck={false}
                maxLength={24}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent disabled:opacity-60"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-muted">Nama peran</span>
              <input
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="mis. Security Auditor"
                maxLength={60}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="text-muted">Label pendek</span>
              <input
                value={editing.shortLabel}
                onChange={(e) => setEditing({ ...editing, shortLabel: e.target.value })}
                placeholder="SecAudit"
                maxLength={14}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block">
              <span className="text-muted">Kode avatar (2–3 huruf)</span>
              <input
                value={editing.code}
                onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                placeholder="SA"
                maxLength={3}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div>
              <span className="block text-muted">Warna badge</span>
              <div className="mt-1">
                <Select
                  value={editing.tone}
                  onChange={(val) => setEditing({ ...editing, tone: val as RoleTone })}
                  ariaLabel="Warna badge role"
                  size="sm"
                  className="w-full"
                  options={TONE_OPTIONS}
                />
              </div>
            </div>
            <div>
              <span className="block text-muted">Penalaran bawaan</span>
              <div className="mt-1">
                <Select
                  value={editing.defaultEffort}
                  onChange={(val) => setEditing({ ...editing, defaultEffort: val as Effort })}
                  ariaLabel="Penalaran bawaan role"
                  size="sm"
                  className="w-full"
                  options={EFFORT_OPTIONS}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <span className="block text-muted">Preset kapabilitas &amp; pagar izin</span>
              <div className="mt-1">
                <Select
                  value={editing.capability}
                  onChange={(val) => {
                    const cap = val as RoleCapability;
                    setEditing({
                      ...editing,
                      capability: cap,
                      usesBrowser: cap === "browser_audit" ? true : editing.usesBrowser,
                    });
                  }}
                  ariaLabel="Kapabilitas role"
                  size="sm"
                  className="w-full"
                  options={CAPABILITY_OPTIONS}
                />
              </div>
            </div>
            <label className="block">
              <span className="text-muted">Ringkasan tugas (blurb)</span>
              <input
                value={editing.blurb}
                onChange={(e) => setEditing({ ...editing, blurb: e.target.value })}
                placeholder="Penjelasan singkat peran bot ini"
                maxLength={200}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-ink">
              <Switch
                id="custom-role-browser"
                checked={editing.capability === "browser_audit" ? true : editing.usesBrowser}
                disabled={editing.capability === "browser_audit"}
                onChange={(checked) => setEditing({ ...editing, usesBrowser: checked })}
              />
              <span>Pasang tool browser (`mcp__browser__*`)</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 text-ink">
              <Switch
                id="custom-role-report"
                checked={editing.producesReport}
                onChange={(checked) => setEditing({ ...editing, producesReport: checked })}
              />
              <span>Tulis laporan `report.md`</span>
            </label>
          </div>

          <label className="block">
            <span className="text-muted">Instruksi persona (system prompt)</span>
            <textarea
              rows={6}
              value={editing.persona}
              onChange={(e) => setEditing({ ...editing, persona: e.target.value })}
              placeholder="# Peran Anda: ...\n\nTuliskan tugas, standar kualitas, dan aturan kerja bot ini..."
              className="mt-1 w-full resize-y rounded-md border border-line bg-page px-2.5 py-2 font-mono text-xs leading-relaxed text-ink outline-none focus:border-accent"
            />
          </label>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="xs" disabled={savingRole} onClick={() => setEditing(null)}>
              Batal
            </Button>
            <Button
              type="submit"
              size="xs"
              disabled={savingRole || !editing.id.trim() || !editing.title.trim() || !editing.persona.trim()}
            >
              {savingRole ? "Menyimpan…" : "Simpan role"}
            </Button>
          </div>
        </form>
      )}

      {/* Daftar custom role yang aktif */}
      {customRoles.length > 0 && (
        <div className="mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
          {customRoles.map((role) => {
            const tone = TONE_CLASSES[role.tone] ?? TONE_CLASSES.gray;
            return (
              <div key={role.id} data-custom-role-row={role.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-xs">
                <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${tone.surface} ${tone.ink}`}>
                  {role.code}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{role.title}</span>
                    <span className="rounded bg-hover px-1.5 py-0.5 font-mono text-[10.5px] text-muted">@{role.id}</span>
                    <span className="rounded bg-hover px-1.5 py-0.5 text-[10.5px] text-muted">
                      {CAPABILITY_LABEL[role.capability]}
                    </span>
                    {role.usesBrowser && (
                      <span className="rounded bg-tag-blue px-1.5 py-0.5 text-[10.5px] text-tag-blue-ink">browser</span>
                    )}
                  </div>
                  {role.blurb && <p className="mt-0.5 truncate text-[11px] text-faint">{role.blurb}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {confirmDelete === role.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void removeRole(role.id)}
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
                        onClick={() => startEdit(role)}
                        className="rounded-md border border-line bg-page px-2 py-1 text-xs text-ink hover:bg-hover"
                      >
                        Sunting
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(role.id)}
                        className="rounded-md px-2 py-1 text-xs text-muted hover:bg-hover hover:text-tag-red-ink"
                      >
                        Hapus
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Override prompt global per bot */}
      <div className="mt-5 space-y-3 rounded-lg border border-line bg-panel p-4 text-xs">
        <div>
          <h4 className="font-medium text-ink">Aturan tambahan prompt global per bot</h4>
          <p className="mt-0.5 text-[11px] text-faint">
            Berlaku di semua project untuk bot yang dipilih. Aturan khusus satu project bisa diatur di{" "}
            <span className="text-muted">Hub Project → Setelan</span>.
          </p>
        </div>

        <div className="max-w-xs">
          <Select
            value={overrideRole}
            onChange={onSelectOverrideRole}
            ariaLabel="Pilih bot untuk aturan prompt global"
            size="sm"
            className="w-full"
            options={roles.map((r) => ({
              value: r.id,
              label: `${r.title}${overrides[r.id]?.trim() ? " •" : ""}`,
              description: r.blurb,
            }))}
          />
        </div>

        <textarea
          rows={3}
          value={overrideDraft}
          onChange={(e) => {
            setOverrideDraft(e.target.value);
            setOverrideNote(undefined);
          }}
          placeholder="Contoh: Selalu tulis penjelasan ringkas dalam Bahasa Indonesia, dan sertakan langkah verifikasi manual bila relevan."
          className="w-full resize-y rounded-md border border-line bg-page px-2.5 py-2 text-xs leading-relaxed text-ink outline-none focus:border-accent"
        />

        {overrideError && <p className="rounded-md bg-tag-red px-2.5 py-1.5 text-xs text-tag-red-ink">{overrideError}</p>}
        {overrideNote && <p className="rounded-md bg-tag-green px-2.5 py-1.5 text-xs text-tag-green-ink">{overrideNote}</p>}

        <div className="flex items-center gap-2">
          <Button type="button" size="xs" disabled={savingOverride || !overrideDirty} onClick={() => void saveOverride(overrideDraft)}>
            {savingOverride ? "Menyimpan…" : "Simpan aturan global"}
          </Button>
          {Boolean(overrides[overrideRole]?.trim()) && (
            <button
              type="button"
              disabled={savingOverride}
              onClick={() => void saveOverride("")}
              className="text-xs text-muted hover:text-tag-red-ink"
            >
              Reset
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
