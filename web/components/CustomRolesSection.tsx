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
import {
  ERROR_NOTE,
  FIELD,
  FIELD_LABEL,
  LINE_LIST,
  ROW_ACTIONS,
  SECTION_TITLE,
  SUCCESS_NOTE,
  TEXTAREA,
  TEXT_BUTTON,
} from "../lib/settings-ui.ts";
import { Button } from "./Button.tsx";
import { MarkdownEditor, type EditorView } from "./MarkdownEditor.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";
import { TabToolsProvider } from "./TabTools.tsx";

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
  const [overrideView, setOverrideView] = useState<EditorView>("editor");
  const [overrideTools, setOverrideTools] = useState<HTMLDivElement | null>(null);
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
    <div data-custom-roles-section className="space-y-10">
      <section>
        <div className="flex items-start justify-between gap-6">
          <div>
            <h2 className={SECTION_TITLE}>Peran khusus</h2>
            <p className="mt-0.5 text-xs leading-5 text-muted">
              Bot tambahan di luar bot bawaan, mis. Security Auditor atau Technical Writer, tanpa mengubah kode server.
            </p>
          </div>
          {!editing && (
            <Button size="sm" variant="secondary" onClick={() => startEdit()}>
              Peran baru
            </Button>
          )}
        </div>

        {/* Preset cepat */}
        {!editing && presets.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-faint">Preset cepat:</span>
            {presets.map((preset) => {
              const exists = customRoles.some((r) => r.id === preset.id);
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => startFromPreset(preset)}
                  className="rounded-md bg-hover px-2 py-1 text-[11.5px] text-muted transition-colors hover:text-ink"
                >
                  + {preset.title}
                  {exists ? " (terpasang)" : ""}
                </button>
              );
            })}
          </div>
        )}

        {roleError && <p className={`mt-4 ${ERROR_NOTE}`}>{roleError}</p>}

        {editing && (
          <form
            onSubmit={(e) => void submitRole(e)}
            className="mt-4 space-y-4 border-t border-line pb-1 pt-5"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block">
                <span className={FIELD_LABEL}>ID slug (dipakai @mention)</span>
                <input
                  value={editing.id}
                  disabled={editing.isEdit}
                  onChange={(e) => setEditing({ ...editing, id: e.target.value })}
                  placeholder="mis. sec-auditor"
                  spellCheck={false}
                  maxLength={24}
                  className={`mt-1.5 ${FIELD} font-mono`}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className={FIELD_LABEL}>Nama peran</span>
                <input
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  placeholder="mis. Security Auditor"
                  maxLength={60}
                  className={`mt-1.5 ${FIELD}`}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="block">
                <span className={FIELD_LABEL}>Label pendek</span>
                <input
                  value={editing.shortLabel}
                  onChange={(e) => setEditing({ ...editing, shortLabel: e.target.value })}
                  placeholder="SecAudit"
                  maxLength={14}
                  className={`mt-1.5 ${FIELD}`}
                />
              </label>
              <label className="block">
                <span className={FIELD_LABEL}>Kode avatar (2–3 huruf)</span>
                <input
                  value={editing.code}
                  onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                  placeholder="SA"
                  maxLength={3}
                  className={`mt-1.5 ${FIELD} font-mono`}
                />
              </label>
              <div>
                <span className={FIELD_LABEL}>Warna badge</span>
                <div className="mt-1.5">
                  <Select
                    value={editing.tone}
                    onChange={(val) => setEditing({ ...editing, tone: val as RoleTone })}
                    ariaLabel="Warna badge role"
                    size="lg"
                    className="w-full !text-[11px] !font-normal"
                    options={TONE_OPTIONS}
                  />
                </div>
              </div>
              <div>
                <span className={FIELD_LABEL}>Penalaran bawaan</span>
                <div className="mt-1.5">
                  <Select
                    value={editing.defaultEffort}
                    onChange={(val) => setEditing({ ...editing, defaultEffort: val as Effort })}
                    ariaLabel="Penalaran bawaan role"
                    size="lg"
                    className="w-full !text-[11px] !font-normal"
                    options={EFFORT_OPTIONS}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <span className={FIELD_LABEL}>Preset kapabilitas &amp; pagar izin</span>
                <div className="mt-1.5">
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
                    size="lg"
                    className="w-full !text-[11px] !font-normal"
                    options={CAPABILITY_OPTIONS}
                  />
                </div>
              </div>
              <label className="block">
                <span className={FIELD_LABEL}>Ringkasan tugas (blurb)</span>
                <input
                  value={editing.blurb}
                  onChange={(e) => setEditing({ ...editing, blurb: e.target.value })}
                  placeholder="Penjelasan singkat peran bot ini"
                  maxLength={200}
                  className={`mt-1.5 ${FIELD}`}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                <Switch
                  id="custom-role-browser"
                  checked={editing.capability === "browser_audit" ? true : editing.usesBrowser}
                  disabled={editing.capability === "browser_audit"}
                  onChange={(checked) => setEditing({ ...editing, usesBrowser: checked })}
                />
                <span>Pasang tool browser (`mcp__browser__*`)</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
                <Switch
                  id="custom-role-report"
                  checked={editing.producesReport}
                  onChange={(checked) => setEditing({ ...editing, producesReport: checked })}
                />
                <span>Tulis laporan `report.md`</span>
              </label>
            </div>

            <label className="block">
              <span className={FIELD_LABEL}>Instruksi persona (system prompt)</span>
              <textarea
                rows={6}
                value={editing.persona}
                onChange={(e) => setEditing({ ...editing, persona: e.target.value })}
                placeholder="# Peran Anda: ...\n\nTuliskan tugas, standar kualitas, dan aturan kerja bot ini..."
                className={`mt-1.5 ${TEXTAREA} font-mono`}
              />
            </label>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" disabled={savingRole} onClick={() => setEditing(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={savingRole || !editing.id.trim() || !editing.title.trim() || !editing.persona.trim()}
              >
                {savingRole ? "Menyimpan…" : "Simpan role"}
              </Button>
            </div>
          </form>
        )}

        {/* Daftar custom role yang aktif */}
        {customRoles.length > 0 && (
          <div className={`mt-4 ${LINE_LIST}`}>
            {customRoles.map((role) => {
              const tone = TONE_CLASSES[role.tone] ?? TONE_CLASSES.gray;
              return (
                <div key={role.id} data-custom-role-row={role.id} className="flex items-center gap-3 py-3">
                  <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${tone.surface} ${tone.ink}`}>
                    {role.code}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium text-ink">{role.title}</span>
                      <span className="font-mono text-[10.5px] text-faint">@{role.id}</span>
                      <span className="text-[11px] text-faint">
                        {[CAPABILITY_LABEL[role.capability], role.usesBrowser && "browser"].filter(Boolean).join(" · ")}
                      </span>
                    </div>
                    {role.blurb && <p className="mt-0.5 truncate text-xs text-muted" title={role.blurb}>{role.blurb}</p>}
                  </div>
                  <div className={ROW_ACTIONS}>
                    {confirmDelete === role.id ? (
                      <>
                        <Button size="xs" variant="danger" onClick={() => void removeRole(role.id)}>
                          Ya, hapus
                        </Button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(undefined)}
                          className={TEXT_BUTTON}
                        >
                          Batal
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => startEdit(role)}
                          className={TEXT_BUTTON}
                        >
                          Sunting
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(role.id)}
                          className={TEXT_BUTTON}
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
      </section>

      {/* Override prompt global per bot */}
      <section>
        <h2 className={SECTION_TITLE}>Aturan tambahan per bot</h2>
        <p className="mt-0.5 text-[11px] leading-5 text-muted">
          Ditambahkan ke prompt bot yang dipilih di semua project. Aturan khusus satu project diatur di Hub Project → Setelan.
        </p>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="w-60 max-w-full">
            <Select
              value={overrideRole}
              onChange={onSelectOverrideRole}
              ariaLabel="Pilih bot untuk aturan prompt global"
              size="lg"
              className="w-full !text-[11px] !font-normal"
              options={roles.map((r) => ({
                value: r.id,
                label: `${r.title}${overrides[r.id]?.trim() ? " •" : ""}`,
                description: r.blurb,
              }))}
            />
          </div>
          {/* Saklar Editor | Raw milik editor di bawah muncul di sini. */}
          <div ref={setOverrideTools} className="flex shrink-0 items-center gap-2" />
        </div>

        <div className="mt-3">
          <TabToolsProvider target={overrideTools}>
            <MarkdownEditor
              // Ganti bot: editor dipasang ulang dengan aturan bot itu.
              key={overrideRole}
              variant="box"
              ariaLabel="Aturan tambahan untuk bot terpilih"
              value={overrideDraft}
              view={overrideView}
              onView={setOverrideView}
              onDraft={(next) => {
                setOverrideDraft(next);
                setOverrideNote(undefined);
              }}
              placeholder="Contoh: Selalu tulis penjelasan ringkas dalam Bahasa Indonesia. Ketik / untuk menyisipkan blok."
            />
          </TabToolsProvider>
        </div>

        {overrideError && <p className={`mt-3 ${ERROR_NOTE}`}>{overrideError}</p>}
        {overrideNote && <p className={`mt-3 ${SUCCESS_NOTE}`}>{overrideNote}</p>}

        <div className="mt-3 flex items-center gap-5">
          <Button type="button" size="sm" disabled={savingOverride || !overrideDirty} onClick={() => void saveOverride(overrideDraft)}>
            {savingOverride ? "Menyimpan…" : "Simpan aturan global"}
          </Button>
          {Boolean(overrides[overrideRole]?.trim()) && (
            <button
              type="button"
              disabled={savingOverride}
              onClick={() => void saveOverride("")}
              className={TEXT_BUTTON}
            >
              Reset
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
