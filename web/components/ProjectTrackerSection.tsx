import { useCallback, useEffect, useState } from "react";
import { api, type ProjectTrackerView } from "../api.ts";
import { FIELD_INPUT, FIELD_INPUT_MONO, FIELD_LABEL, FORM_NOTE, FORM_SECTION, FORM_TITLE, SWITCH_ROW, noticeClass } from "../lib/project-form.ts";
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
    <section data-project-tracker-section className={FORM_SECTION}>
      <h3 className={FORM_TITLE}>Sinkronisasi Issue Tracker</h3>
      <p className={FORM_NOTE}>
        Ekspor temuan Kanban (<code className="font-mono text-xs">F-nnn</code>) langsung ke GitHub Issues atau Promag, dan impor
        konteks PR / Issue saat membuat tugas baru.
      </p>

      <div className="mt-4 space-y-8">
        {/* GitHub Issues & PR */}
        <div className="space-y-5">
          <div className={SWITCH_ROW}>
            <label htmlFor="tracker-gh-enabled" className="min-w-0 flex-1 cursor-pointer">
              <span className={FIELD_LABEL}>GitHub Issues &amp; Pull Requests</span>
              <span className="mt-0.5 block text-[11px] text-faint">
                Bisa memakai <code className="font-mono">gh</code> CLI lokal atau Personal Access Token.
              </span>
            </label>
            <Switch id="tracker-gh-enabled" checked={ghEnabled} disabled={ghBusy} onChange={setGhEnabled} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-ink">
                <span>Repositori (owner/repo)</span>
                {detectedRepo && detectedRepo !== ghRepo && (
                  <button
                    type="button"
                    onClick={() => setGhRepo(detectedRepo)}
                    className="truncate text-[11px] font-normal text-accent-ink hover:underline"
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
                className={FIELD_INPUT_MONO}
              />
            </label>

            <label className="block">
              <span className={FIELD_LABEL}>
                GitHub Token (opsional){tracker.github?.hasToken ? ` · tersimpan (${tracker.github.tokenHint ?? "••••"})` : ""}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={ghToken}
                onChange={(e) => setGhToken(e.target.value)}
                placeholder={tracker.github?.hasToken ? "Kosongkan untuk token lama" : "Kosong = pakai gh CLI lokal"}
                className={FIELD_INPUT_MONO}
              />
            </label>
          </div>

          <label className="block sm:max-w-sm">
            <span className={FIELD_LABEL}>Label bawaan (pisahkan koma)</span>
            <input
              value={ghLabels}
              onChange={(e) => setGhLabels(e.target.value)}
              placeholder="ai-team, qa"
              className={`${FIELD_INPUT} !text-xs`}
            />
          </label>

          {ghStatus && (
            <p
              className={noticeClass(ghStatus.tone)}
            >
              {ghStatus.text}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" type="button" disabled={ghBusy} onClick={() => void saveGitHub()}>
              {ghBusy ? "Menyimpan…" : "Simpan GitHub"}
            </Button>
            <Button size="sm" type="button" variant="secondary" disabled={ghBusy || !ghRepo.trim()} onClick={() => void testGitHub()}>
              Tes koneksi
            </Button>
          </div>
        </div>

        {/* Promag MCP */}
        <div className="space-y-5">
          <div className={SWITCH_ROW}>
            <label htmlFor="tracker-pm-enabled" className="min-w-0 flex-1 cursor-pointer">
              <span className={FIELD_LABEL}>Promag (MCP Streamable HTTP)</span>
              <span className="mt-0.5 block text-[11px] text-faint">
                Kirim temuan sebagai task Promag atau impor task key (mis. <code className="font-mono">WEB-103</code>).
              </span>
            </label>
            <Switch id="tracker-pm-enabled" checked={pmEnabled} disabled={pmBusy} onChange={setPmEnabled} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block">
              <span className={FIELD_LABEL}>URL Endpoint MCP Promag</span>
              <input
                value={pmUrl}
                onChange={(e) => setPmUrl(e.target.value)}
                placeholder="https://hub.vesperia.id/api/mcp"
                spellCheck={false}
                className={FIELD_INPUT_MONO}
              />
            </label>
            <label className="block">
              <span className={FIELD_LABEL}>
                API Key / Bearer Token{tracker.promag?.hasApiKey ? ` · tersimpan (${tracker.promag.apiKeyHint ?? "••••"})` : ""}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={pmKey}
                onChange={(e) => setPmKey(e.target.value)}
                placeholder={tracker.promag?.hasApiKey ? "Kosongkan untuk key lama" : "Bearer token Promag"}
                className={FIELD_INPUT_MONO}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className={FIELD_LABEL}>Project tujuan di Promag</span>
              {pmProjects.length > 0 ? (
                <div className="mt-1.5">
                  <Select
                    value={pmProjectId}
                    onChange={(val) => {
                      setPmProjectId(val);
                      const found = pmProjects.find((p) => p.id === val);
                      if (found) setPmProjectName(found.name);
                    }}
                    ariaLabel="Project tujuan Promag"
                    size="lg"
                    className="w-full !text-[11px] !font-normal"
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
                  className={FIELD_INPUT_MONO}
                />
              )}
            </div>

            <div>
              <span className={FIELD_LABEL}>Status awal task</span>
              <div className="mt-1.5">
                <Select
                  value={pmDefaultStatus}
                  onChange={(val) => setPmDefaultStatus(val as "backlog" | "todo" | "progress")}
                  ariaLabel="Status awal Promag"
                  size="lg"
                  className="w-full !text-[11px] !font-normal"
                  options={PROMAG_STATUS_OPTIONS}
                />
              </div>
            </div>
          </div>

          {pmStatus && (
            <p
              className={noticeClass(pmStatus.tone)}
            >
              {pmStatus.text}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" type="button" disabled={pmBusy} onClick={() => void savePromag()}>
              {pmBusy ? "Menyimpan…" : "Simpan Promag"}
            </Button>
            <Button size="sm" type="button" variant="secondary" disabled={pmBusy || !pmUrl.trim()} onClick={() => void testPromag()}>
              Tes &amp; muat project
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
