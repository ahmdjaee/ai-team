import { useCallback, useEffect, useState } from "react";
import { api, type ProjectTrackerView } from "../api.ts";
import { Button } from "./Button.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";

const PROMAG_STATUS_OPTIONS = [
  { value: "backlog", label: "Backlog" },
  { value: "todo", label: "To Do" },
  { value: "progress", label: "In Progress" },
];

/**
 * Konfigurasi Issue Tracker Sync (GitHub Issues/PR & Promag) per project.
 * Dipakai untuk tombol ekspor temuan `F-nnn` di Kanban dan impor PR/Issue di Tugas Baru.
 */
export function ProjectTrackerSection({ projectId }: { projectId: string }) {
  const [tracker, setTracker] = useState<ProjectTrackerView>({});
  const [detectedRepo, setDetectedRepo] = useState<string | null>(null);

  // GitHub form state
  const [ghEnabled, setGhEnabled] = useState(false);
  const [ghRepo, setGhRepo] = useState("");
  const [ghToken, setGhToken] = useState("");
  const [ghLabels, setGhLabels] = useState("ai-team");
  const [ghBusy, setGhBusy] = useState(false);
  const [ghStatus, setGhStatus] = useState<{ tone: "ok" | "err"; text: string }>();

  // Promag form state
  const [pmEnabled, setPmEnabled] = useState(false);
  const [pmUrl, setPmUrl] = useState("");
  const [pmKey, setPmKey] = useState("");
  const [pmProjectId, setPmProjectId] = useState("");
  const [pmProjectName, setPmProjectName] = useState("");
  const [pmDefaultStatus, setPmDefaultStatus] = useState<"backlog" | "todo" | "progress">("backlog");
  const [pmProjects, setPmProjects] = useState<Array<{ id: string; name: string; key?: string }>>([]);
  const [pmBusy, setPmBusy] = useState(false);
  const [pmStatus, setPmStatus] = useState<{ tone: "ok" | "err"; text: string }>();

  const load = useCallback(() => {
    void api
      .projectTracker(projectId)
      .then((res) => {
        setTracker(res.tracker);
        setDetectedRepo(res.detectedRepo);
        setGhEnabled(Boolean(res.tracker.github?.enabled));
        setGhRepo(res.tracker.github?.repo || res.detectedRepo || "");
        setGhToken("");
        setGhLabels((res.tracker.github?.defaultLabels ?? ["ai-team"]).join(", "));

        setPmEnabled(Boolean(res.tracker.promag?.enabled));
        setPmUrl(res.tracker.promag?.mcpUrl || "");
        setPmKey("");
        setPmProjectId(res.tracker.promag?.projectId || "");
        setPmProjectName(res.tracker.promag?.projectName || "");
        setPmDefaultStatus(res.tracker.promag?.defaultStatus ?? "backlog");
      })
      .catch(() => undefined);
  }, [projectId]);

  useEffect(() => {
    setGhStatus(undefined);
    setPmStatus(undefined);
    setPmProjects([]);
    load();
  }, [load]);

  const testGitHub = async () => {
    setGhBusy(true);
    setGhStatus(undefined);
    try {
      const res = await api.testProjectTracker(projectId, {
        provider: "github",
        repo: ghRepo.trim(),
        ...(ghToken.trim() ? { token: ghToken.trim() } : {}),
      });
      if ("fullName" in res) {
        setGhStatus({
          tone: "ok",
          text: `Terhubung ke ${res.fullName} (${res.private ? "privat" : "publik"}) via ${res.via === "token" ? "Personal Access Token" : "gh CLI"}.`,
        });
      }
    } catch (cause) {
      setGhStatus({ tone: "err", text: (cause as Error).message });
    } finally {
      setGhBusy(false);
    }
  };

  const saveGitHub = async () => {
    setGhBusy(true);
    setGhStatus(undefined);
    try {
      const labels = ghLabels
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.saveProjectTracker(projectId, {
        github: {
          enabled: ghEnabled,
          repo: ghRepo.trim(),
          ...(ghToken.trim() ? { token: ghToken.trim() } : {}),
          defaultLabels: labels.length > 0 ? labels : ["ai-team"],
        },
      });
      setTracker(res.tracker);
      setGhToken("");
      setGhStatus({ tone: "ok", text: "Konfigurasi GitHub Issues/PR disimpan." });
    } catch (cause) {
      setGhStatus({ tone: "err", text: (cause as Error).message });
    } finally {
      setGhBusy(false);
    }
  };

  const testPromag = async () => {
    setPmBusy(true);
    setPmStatus(undefined);
    try {
      const res = await api.testProjectTracker(projectId, {
        provider: "promag",
        mcpUrl: pmUrl.trim(),
        ...(pmKey.trim() ? { apiKey: pmKey.trim() } : {}),
      });
      if ("projects" in res) {
        setPmProjects(res.projects);
        if (!pmProjectId && res.projects[0]) {
          setPmProjectId(res.projects[0].id);
          setPmProjectName(res.projects[0].name);
        }
        setPmStatus({
          tone: "ok",
          text: `Terhubung ke Promag${res.user ? ` sebagai ${res.user}` : ""} · ${res.projects.length} project ditemukan.`,
        });
      }
    } catch (cause) {
      setPmStatus({ tone: "err", text: (cause as Error).message });
    } finally {
      setPmBusy(false);
    }
  };

  const savePromag = async () => {
    setPmBusy(true);
    setPmStatus(undefined);
    try {
      const picked = pmProjects.find((p) => p.id === pmProjectId);
      const res = await api.saveProjectTracker(projectId, {
        promag: {
          enabled: pmEnabled,
          mcpUrl: pmUrl.trim(),
          ...(pmKey.trim() ? { apiKey: pmKey.trim() } : {}),
          projectId: pmProjectId.trim(),
          projectName: picked?.name || pmProjectName || undefined,
          defaultStatus: pmDefaultStatus,
        },
      });
      setTracker(res.tracker);
      setPmKey("");
      setPmStatus({ tone: "ok", text: "Konfigurasi Promag disimpan." });
    } catch (cause) {
      setPmStatus({ tone: "err", text: (cause as Error).message });
    } finally {
      setPmBusy(false);
    }
  };

  return (
    <section data-project-tracker-section className="mt-8 border-t border-line pt-6">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Sinkronisasi Issue Tracker</h3>
      <p className="mt-1 text-xs text-faint">
        Ekspor temuan Kanban (<code className="font-mono">F-nnn</code>) langsung ke GitHub Issues atau Promag, dan impor
        konteks PR / Issue saat membuat tugas baru.
      </p>

      <div className="mt-3 space-y-4">
        {/* GitHub Issues & PR */}
        <div className="space-y-3 rounded-lg border border-line bg-panel p-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="tracker-gh-enabled" className="cursor-pointer">
              <span className="block font-medium text-ink">GitHub Issues &amp; Pull Requests</span>
              <span className="mt-0.5 block text-[11px] text-faint">
                Bisa memakai <code className="font-mono">gh</code> CLI lokal atau Personal Access Token.
              </span>
            </label>
            <Switch id="tracker-gh-enabled" checked={ghEnabled} disabled={ghBusy} onChange={setGhEnabled} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="flex items-center justify-between text-muted">
                <span>Repositori (owner/repo)</span>
                {detectedRepo && detectedRepo !== ghRepo && (
                  <button
                    type="button"
                    onClick={() => setGhRepo(detectedRepo)}
                    className="text-[11px] text-accent hover:underline"
                  >
                    Pakai {detectedRepo}
                  </button>
                )}
              </span>
              <input
                value={ghRepo}
                onChange={(e) => setGhRepo(e.target.value)}
                placeholder="mis. acme/webapp"
                spellCheck={false}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>

            <label className="block">
              <span className="text-muted">
                GitHub Token (opsional){tracker.github?.hasToken ? ` · tersimpan (${tracker.github.tokenHint ?? "••••"})` : ""}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                placeholder={tracker.github?.hasToken ? "Kosongkan untuk token lama" : "Kosong = pakai gh CLI lokal"}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <label className="block sm:max-w-sm">
            <span className="text-muted">Label bawaan (pisahkan koma)</span>
            <input
              value={ghLabels}
              onChange={(e) => setGhLabels(e.target.value)}
              placeholder="ai-team, qa"
              className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
            />
          </label>

          {ghStatus && (
            <p
              className={`rounded-md px-2.5 py-1.5 text-xs ${
                ghStatus.tone === "ok" ? "bg-tag-green text-tag-green-ink" : "bg-tag-red text-tag-red-ink"
              }`}
            >
              {ghStatus.text}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="xs" disabled={ghBusy} onClick={() => void saveGitHub()}>
              {ghBusy ? "Menyimpan…" : "Simpan GitHub"}
            </Button>
            <Button type="button" size="xs" variant="secondary" disabled={ghBusy || !ghRepo.trim()} onClick={() => void testGitHub()}>
              Tes koneksi
            </Button>
          </div>
        </div>

        {/* Promag MCP */}
        <div className="space-y-3 rounded-lg border border-line bg-panel p-4 text-xs">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="tracker-pm-enabled" className="cursor-pointer">
              <span className="block font-medium text-ink">Promag (MCP Streamable HTTP)</span>
              <span className="mt-0.5 block text-[11px] text-faint">
                Kirim temuan sebagai task Promag atau impor task key (mis. <code className="font-mono">WEB-103</code>).
              </span>
            </label>
            <Switch id="tracker-pm-enabled" checked={pmEnabled} disabled={pmBusy} onChange={setPmEnabled} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="text-muted">URL Endpoint MCP Promag</span>
              <input
                value={pmUrl}
                onChange={(e) => setPmUrl(e.target.value)}
                placeholder="https://hub.vesperia.id/api/mcp"
                spellCheck={false}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block">
              <span className="text-muted">
                API Key / Bearer Token{tracker.promag?.hasApiKey ? ` · tersimpan (${tracker.promag.apiKeyHint ?? "••••"})` : ""}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={pmKey}
                onChange={(e) => setPmKey(e.target.value)}
                placeholder={tracker.promag?.hasApiKey ? "Kosongkan untuk key lama" : "Bearer token Promag"}
                className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <span className="block text-muted">Project tujuan di Promag</span>
              {pmProjects.length > 0 ? (
                <div className="mt-1">
                  <Select
                    value={pmProjectId}
                    onChange={(val) => {
                      setPmProjectId(val);
                      const found = pmProjects.find((p) => p.id === val);
                      if (found) setPmProjectName(found.name);
                    }}
                    ariaLabel="Project tujuan Promag"
                    size="sm"
                    className="w-full"
                    options={pmProjects.map((p) => ({
                      value: p.id,
                      label: p.key ? `${p.key} · ${p.name}` : p.name,
                    }))}
                  />
                </div>
              ) : (
                <input
                  value={pmProjectId}
                  onChange={(e) => setPmProjectId(e.target.value)}
                  placeholder="Klik “Tes & muat project” atau isi ID project"
                  spellCheck={false}
                  className="mt-1 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              )}
            </div>

            <div>
              <span className="block text-muted">Status awal task</span>
              <div className="mt-1">
                <Select
                  value={pmDefaultStatus}
                  onChange={(val) => setPmDefaultStatus(val as "backlog" | "todo" | "progress")}
                  ariaLabel="Status awal Promag"
                  size="sm"
                  className="w-full"
                  options={PROMAG_STATUS_OPTIONS}
                />
              </div>
            </div>
          </div>

          {pmStatus && (
            <p
              className={`rounded-md px-2.5 py-1.5 text-xs ${
                pmStatus.tone === "ok" ? "bg-tag-green text-tag-green-ink" : "bg-tag-red text-tag-red-ink"
              }`}
            >
              {pmStatus.text}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="xs" disabled={pmBusy} onClick={() => void savePromag()}>
              {pmBusy ? "Menyimpan…" : "Simpan Promag"}
            </Button>
            <Button type="button" size="xs" variant="secondary" disabled={pmBusy || !pmUrl.trim()} onClick={() => void testPromag()}>
              Tes &amp; muat project
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
