import { useCallback, useEffect, useState } from "react";
import { api, type DbEngine, type ProjectDbView, type RoleId, type RoleInfo } from "../api.ts";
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
    <section data-project-db-section className="mt-8 border-t border-line pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Database Read-Only MCP</h3>
          <p className="mt-1 text-xs text-faint">
            Izinkan bot memverifikasi state data staging/lokal via tool <code className="font-mono text-muted">mcp__db__*</code>{" "}
            (<code className="font-mono">list_tables</code>, <code className="font-mono">describe_table</code>,{" "}
            <code className="font-mono">sample_rows</code>, <code className="font-mono">query</code>). Semua mutasi SQL ditolak
            otomatis dan kolom sensitif disamarkan.
          </p>
        </div>
        {saved && (
          <div className="flex items-center gap-2 text-xs">
            <span className={`rounded px-2 py-0.5 font-medium ${saved.enabled ? "bg-tag-green text-tag-green-ink" : "bg-hover text-muted"}`}>
              {saved.enabled ? "Aktif" : "Nonaktif"}
            </span>
          </div>
        )}
      </div>

      <div className="mt-3 space-y-3 rounded-lg border border-line bg-panel p-4 text-xs">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="project-db-enabled" className="cursor-pointer">
            <span className="block font-medium text-ink">Aktifkan akses DB read-only untuk tugas project ini</span>
            {saved?.hasDsn && (
              <span className="mt-0.5 block font-mono text-[11px] text-faint">Tersimpan: {saved.maskedDsn}</span>
            )}
          </label>
          <Switch id="project-db-enabled" checked={enabled} disabled={saving} onChange={setEnabled} />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <span className="block text-muted">Engine database</span>
            <div className="mt-1">
              <Select
                value={engine}
                onChange={(val) => setEngine(val as DbEngine)}
                ariaLabel="Engine database"
                size="sm"
                className="w-full"
                options={ENGINE_OPTIONS}
              />
            </div>
          </div>
          <label className="block sm:col-span-2">
            <span className="text-muted">
              Connection string (DSN) {saved?.hasDsn ? "— kosongkan untuk mempertahankan DSN lama" : ""}
            </span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={dsn}
              onChange={(e) => setDsn(e.target.value)}
              placeholder={saved?.hasDsn ? saved.maskedDsn : DSN_PLACEHOLDER[engine]}
              className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
          </label>
        </div>

        <div>
          <span className="block text-muted">Bot yang diizinkan memakai DB MCP</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {roles.map((role) => {
              const active = allowedRoles.includes(role.id);
              return (
                <button
                  key={role.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleRole(role.id)}
                  className={`rounded-md border px-2 py-1 text-[11.5px] font-medium transition-colors ${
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

        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
          <label className="block">
            <span className="text-muted">Batas baris (10–500)</span>
            <input
              type="number"
              min={10}
              max={500}
              value={maxRows}
              onChange={(e) => setMaxRows(Number(e.target.value) || 100)}
              className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
          </label>
          <label className="block">
            <span className="text-muted">Timeout query (ms)</span>
            <input
              type="number"
              min={1000}
              max={30000}
              step={1000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number(e.target.value) || 10_000)}
              className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
          </label>
        </div>

        {error && <p className="rounded-md bg-tag-red px-2.5 py-1.5 text-xs text-tag-red-ink">{error}</p>}
        {testResult && <p className="rounded-md bg-tag-green px-2.5 py-1.5 text-xs text-tag-green-ink">{testResult}</p>}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            size="xs"
            disabled={saving || (!saved?.hasDsn && !dsn.trim()) || allowedRoles.length === 0}
            onClick={() => void handleSave()}
          >
            {saving ? "Menyimpan…" : "Simpan konfigurasi DB"}
          </Button>
          <Button
            type="button"
            size="xs"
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
