import { useCallback, useEffect, useState } from "react";
import { api, type DbEngine, type ProjectDbView, type RoleId, type RoleInfo } from "../api.ts";
import { FIELD_INPUT_MONO, FIELD_LABEL, FORM_NOTE, FORM_SECTION, FORM_TITLE, SWITCH_ROW, noticeClass } from "../lib/project-form.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";

const ENGINE_OPTIONS: Array<{ value: DbEngine; label: string; description: string }> = [
  { value: "postgres", label: "PostgreSQL", description: "Transaksi READ ONLY via Bun.SQL" },
  { value: "mysql", label: "MySQL / MariaDB", description: "Transaksi READ ONLY via Bun.SQL" },
  { value: "sqlite", label: "SQLite", description: "Mode readonly file lokal (bun:sqlite)" },
];

const DSN_PLACEHOLDER: Record<DbEngine, string> = {
  postgres: "postgres://readonly_user:password@localhost:5432/staging_db",
  mysql: "mysql://readonly_user:password@127.0.0.1:3306/staging_db",
  sqlite: "/path/ke/database.sqlite",
};

/**
 * Pengaturan Database Read-Only MCP (`mcp__db__*`) per project.
 * DSN mentah tidak pernah dikirim balik dari server; UI hanya menampilkan bentuk tersamarkan.
 */
export function ProjectDbSection({ projectId, roles }: { projectId: string; roles: RoleInfo[] }) {
  const [saved, setSaved] = useState<ProjectDbView | null | undefined>(undefined);
  const [enabled, setEnabled] = useState(true);
  const [engine, setEngine] = useState<DbEngine>("postgres");
  const [dsn, setDsn] = useState("");
  const [allowedRoles, setAllowedRoles] = useState<RoleId[]>(["qa", "devops"]);
  const [maxRows, setMaxRows] = useState(100);
  const [timeoutMs, setTimeoutMs] = useState(10_000);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string>();
  const [error, setError] = useState<string>();

  const load = useCallback(() => {
    void api
      .projectDb(projectId)
      .then(({ db }) => {
        setSaved(db);
        if (db) {
          setEnabled(db.enabled);
          setEngine(db.engine);
          setAllowedRoles(db.allowedRoles);
          setMaxRows(db.maxRows);
          setTimeoutMs(db.timeoutMs);
        } else {
          setEnabled(true);
          setEngine("postgres");
          setAllowedRoles(["qa", "devops"]);
          setMaxRows(100);
          setTimeoutMs(10_000);
        }
        setDsn("");
        setError(undefined);
      })
      .catch((cause: Error) => setError(cause.message));
  }, [projectId]);

  useEffect(() => {
    setTestResult(undefined);
    load();
  }, [load]);

  const toggleRole = (roleId: RoleId) => {
    setAllowedRoles((prev) => (prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId]));
  };

  const handleTest = async () => {
    setTesting(true);
    setError(undefined);
    setTestResult(undefined);
    try {
      const res = await api.testProjectDb(projectId, {
        engine,
        ...(dsn.trim() ? { dsn: dsn.trim() } : {}),
        maxRows,
        timeoutMs,
      });
      setTestResult(`Koneksi berhasil (${res.latencyMs} ms · ${res.tablesCount} tabel terbaca di ${res.maskedDsn})`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(undefined);
    try {
      const res = await api.saveProjectDb(projectId, {
        enabled,
        engine,
        ...(dsn.trim() ? { dsn: dsn.trim() } : {}),
        allowedRoles,
        maxRows,
        timeoutMs,
      });
      setSaved(res.db);
      setDsn("");
      setTestResult("Konfigurasi Database Read-Only disimpan.");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm("Hapus konfigurasi Database Read-Only untuk project ini?")) return;
    setSaving(true);
    setError(undefined);
    try {
      await api.deleteProjectDb(projectId);
      setSaved(null);
      setDsn("");
      setTestResult(undefined);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section data-project-db-section className={FORM_SECTION}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className={FORM_TITLE}>Database Read-Only MCP</h3>
          <p className={FORM_NOTE}>
            Bot memeriksa data staging atau lokal lewat <code className="font-mono text-xs">mcp__db__*</code>; semua mutasi
            SQL ditolak otomatis dan kolom sensitif disamarkan.
          </p>
        </div>
        {saved && (
          <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${saved.enabled ? "bg-tag-green text-tag-green-ink" : "bg-hover text-muted"}`}>
            {saved.enabled ? "Aktif" : "Nonaktif"}
          </span>
        )}
      </div>

      <div className="mt-4 space-y-5">
        <div className={SWITCH_ROW}>
          <label htmlFor="project-db-enabled" className="min-w-0 flex-1 cursor-pointer">
            <span className={FIELD_LABEL}>Aktifkan akses DB read-only untuk tugas project ini</span>
            {saved?.hasDsn && (
              <span className="mt-0.5 block break-all font-mono text-[11px] text-faint">Tersimpan: {saved.maskedDsn}</span>
            )}
          </label>
          <Switch id="project-db-enabled" checked={enabled} disabled={saving} onChange={setEnabled} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <span className={FIELD_LABEL}>Engine database</span>
            <div className="mt-1.5">
              <Select
                value={engine}
                onChange={(val) => setEngine(val as DbEngine)}
                ariaLabel="Engine database"
                size="lg"
                className="w-full !text-[11px] !font-normal"
                options={ENGINE_OPTIONS}
              />
            </div>
          </div>
          <label className="block sm:col-span-2">
            <span className={FIELD_LABEL}>
              Connection string (DSN) {saved?.hasDsn && <span className="font-normal text-faint">— kosongkan untuk mempertahankan DSN lama</span>}
            </span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={dsn}
              onChange={(e) => setDsn(e.target.value)}
              placeholder={saved?.hasDsn ? saved.maskedDsn : DSN_PLACEHOLDER[engine]}
              className={FIELD_INPUT_MONO}
            />
          </label>
        </div>

        <div>
          <span className={FIELD_LABEL}>Bot yang diizinkan memakai DB MCP</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {roles.map((role) => {
              const active = allowedRoles.includes(role.id);
              return (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleRole(role.id)}
                  className={`rounded-md border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    active
                      ? "border-accent/60 bg-accent-soft text-accent-ink"
                      : "border-line bg-page text-muted hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {role.shortLabel || role.title}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:max-w-sm">
          <label className="block">
            <span className={FIELD_LABEL}>Batas baris (10–500)</span>
            <input
              type="number"
              min={10}
              max={500}
              value={maxRows}
              onChange={(e) => setMaxRows(Number(e.target.value) || 100)}
              className={FIELD_INPUT_MONO}
            />
          </label>
          <label className="block">
            <span className={FIELD_LABEL}>Timeout query (ms)</span>
            <input
              type="number"
              min={1000}
              max={30000}
              step={1000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value) || 10_000)}
              className={FIELD_INPUT_MONO}
            />
          </label>
        </div>

        {error && <p className={noticeClass("err")}>{error}</p>}
        {testResult && <p className={noticeClass("ok")}>{testResult}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm"
            type="button"
            disabled={saving || (!saved?.hasDsn && !dsn.trim()) || allowedRoles.length === 0}
            onClick={() => void handleSave()}
          >
            {saving ? "Menyimpan…" : "Simpan konfigurasi DB"}
          </Button>
          <Button size="sm"
            type="button"
            variant="secondary"
            disabled={testing || (!saved?.hasDsn && !dsn.trim())}
            onClick={() => void handleTest()}
          >
            {testing ? "Menguji…" : "Tes koneksi"}
          </Button>
          {saved && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDelete()}
              className="ml-auto text-xs text-muted hover:text-tag-red-ink"
            >
              Hapus konfigurasi DB
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
