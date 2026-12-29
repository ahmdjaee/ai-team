import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  STATUS_LABEL,
  STATUS_STYLE,
  api,
  type ProjectDetail,
  type ProjectInfo,
  type RoleInfo,
  type TaskSummary,
} from "../api.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { formatProjectHeaderMeta, nextProjectSettingsTab, type ProjectPageTab } from "../lib/task-header.ts";
import { taskPath } from "../lib/paths.ts";
import { Button } from "./Button.tsx";
import { MarkdownEditor, isEditorView, type EditorView } from "./MarkdownEditor.tsx";
import { PlaybooksSection } from "./PlaybooksSection.tsx";
import { ProjectDbSection } from "./ProjectDbSection.tsx";
import { ProjectPromptsSection } from "./ProjectPromptsSection.tsx";
import { ProjectReport } from "./ProjectReport.tsx";
import { ProjectSessionsSection } from "./ProjectSessionsSection.tsx";
import { ProjectTrackerSection } from "./ProjectTrackerSection.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";

const HEADER_TABS = [
  ["context", "Konteks", "Konteks project"],
  ["memory", "Memori", "Memori project"],
  ["tasks", "Tugas", "Daftar tugas project"],
  ["recap", "Report", "Laporan & rekap project"],
] as const;
const VALID_TABS: readonly ProjectPageTab[] = ["context", "memory", "tasks", "recap", "settings"];

function FolderIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted">
      <path
        d="M2.2 4.4A1.2 1.2 0 0 1 3.4 3.2h2.7l1.3 1.4h5.2a1.2 1.2 0 0 1 1.2 1.2v5.8a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2V4.4Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DotsHorizontalIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className="h-4 w-4">
      <circle cx="3.25" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="12.75" cy="8" r="1.25" />
    </svg>
  );
}

function Settings({
  project,
  projects,
  roles,
  onChanged,
}: {
  project: ProjectInfo;
  projects: ProjectInfo[];
  roles: RoleInfo[];
  onChanged: () => void;
}) {
  const [targetUrl, setTargetUrl] = useState(project.targetUrl ?? "");
  const [workspaceDir, setWorkspaceDir] = useState(project.ownWorkspaceDir ?? "");
  const [useWorktree, setUseWorktree] = useState(Boolean(project.useWorktree));
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTargetUrl(project.targetUrl ?? "");
    setWorkspaceDir(project.ownWorkspaceDir ?? "");
    setUseWorktree(Boolean(project.useWorktree));
    setError(undefined);
  }, [project.id, project.targetUrl, project.ownWorkspaceDir, project.useWorktree]);

  const dirty =
    targetUrl !== (project.targetUrl ?? "") ||
    workspaceDir !== (project.ownWorkspaceDir ?? "") ||
    useWorktree !== Boolean(project.useWorktree);

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await api.patchProject(project.id, { targetUrl, workspaceDir, useWorktree });
      onChanged();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!confirm(`Hapus project ${project.name}?`)) return;
    try {
      await api.deleteProject(project.id);
      onChanged();
    } catch (cause) {
      alert((cause as Error).message);
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <label className="block">
        <span className="text-xs text-muted">URL target bawaan</span>
        <input
          value={targetUrl}
          onChange={(e) => setTargetUrl(e.target.value)}
          placeholder="http://localhost:3000"
          className="mt-1 w-full rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink outline-none focus:border-accent"
        />
        <span className="mt-1 block text-[11px] text-faint">Mengisi sendiri kolom target saat Anda membuat tugas QA atau UI/UX di project ini.</span>
      </label>

      <label className="block">
        <span className="text-xs text-muted">Folder workspace</span>
        <input
          value={workspaceDir}
          onChange={(e) => setWorkspaceDir(e.target.value)}
          placeholder={`kosong = ${project.workspaceDir}`}
          spellCheck={false}
          className="mt-1 w-full rounded-lg border border-line bg-page px-3 py-2 font-mono text-[13px] text-ink outline-none focus:border-accent"
        />
        <span className="mt-1 block text-[11px] text-faint">
          Folder yang dipegang Engineer & DevOps di project ini. Yang berlaku sekarang:{" "}
          <span className="font-mono text-muted">{project.workspaceDir}</span>. Folder sistem, folder data aplikasi, dan
          folder sesi login Claude ditolak.
        </span>
      </label>

      <div className="flex items-center justify-between gap-4 rounded-lg border border-line bg-panel px-3.5 py-2.5">
        <label htmlFor="project-use-worktree" className="min-w-0 flex-1 cursor-pointer">
          <span className="block text-xs font-medium text-ink">Bawaan Git Worktree untuk Engineer &amp; DevOps</span>
          <span className="mt-0.5 block text-[11px] text-faint">
            Tiap tugas kode baru mendapat branch &amp; folder worktree terpisah sehingga dapat berjalan paralel tanpa
            mengubah working tree utama.
          </span>
        </label>
        <Switch id="project-use-worktree" checked={useWorktree} disabled={saving} onChange={setUseWorktree} />
      </div>

      {error && <p className="rounded-lg border border-line bg-tag-red p-3 text-xs text-tag-red-ink">{error}</p>}

      <div className="flex items-center gap-2">
        <Button onClick={() => void save()} disabled={saving || !dirty}>
          {saving ? "Menyimpan…" : "Simpan setelan"}
        </Button>
        <button
          onClick={() => void api.patchProject(project.id, { archived: !project.archived }).then(onChanged)}
          className="rounded-lg border border-line-strong px-3 py-1.5 text-sm text-ink hover:bg-hover"
        >
          {project.archived ? "Keluarkan dari arsip" : "Arsipkan project"}
        </button>
        {project.taskCount === 0 && projects.length > 1 && (
          <button onClick={() => void remove()} className="ml-auto text-sm text-muted hover:text-tag-red-ink">
            Hapus project
          </button>
        )}
      </div>

      <ProjectSessionsSection project={project} />

      <ProjectDbSection projectId={project.id} roles={roles} />

      <ProjectPromptsSection projectId={project.id} roles={roles} />

      <ProjectTrackerSection projectId={project.id} />

      <PlaybooksSection scope="project" projectId={project.id} roles={roles} />
    </div>
  );
}

function Tasks({
  tasks,
  projects,
  projectId,
  search,
  onChanged,
}: {
  tasks: TaskSummary[];
  projects: ProjectInfo[];
  projectId: string;
  search: URLSearchParams;
  onChanged: () => void;
}) {
  if (tasks.length === 0) {
    return <p className="rounded-lg border border-line bg-panel p-3 text-sm text-muted">Belum ada tugas di project ini.</p>;
  }
  const others = projects.filter((project) => project.id !== projectId);

  return (
    <div className="space-y-1.5">
      {tasks.map((task) => (
        <div key={task.id} className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2">
          <Link to={taskPath(task.id, undefined, search)} className="min-w-0 flex-1">
            <span className="font-mono text-[11px] text-muted">{task.id}</span>
            <span className="ml-2 text-sm text-ink hover:underline">{task.title}</span>
          </Link>
          <span className="shrink-0 text-[11px] text-faint">{roleShortOf(task.role)}</span>
          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${STATUS_STYLE[task.status]}`}>
            {STATUS_LABEL[task.status]}
          </span>
          {task.costUsd > 0 && <span className="shrink-0 text-[11px] text-faint">${task.costUsd.toFixed(4)}</span>}
          {others.length > 0 && (
            <Select
              value=""
              onChange={(value) => void api.moveTask(task.id, value).then(onChanged)}
              ariaLabel={`Pindahkan ${task.id} ke project lain`}
              title="Pindahkan tugas ini ke project lain"
              placeholder="pindah ke…"
              size="sm"
              className="shrink-0"
              options={others.map((project) => ({ value: project.id, label: project.name }))}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function ProjectPage({
  projectId,
  projects,
  roles = [],
  onChanged,
}: {
  projectId: string;
  projects: ProjectInfo[];
  roles?: RoleInfo[];
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<ProjectDetail>();
  const [error, setError] = useState<string>();
  const [search, setSearch] = useSearchParams();
  const [nameDraft, setNameDraft] = useState<string | undefined>(undefined);
  const tabFromUrl = search.get("tab");
  const tab: ProjectPageTab = (VALID_TABS.find((value) => value === tabFromUrl) ?? "context") as ProjectPageTab;
  // Mode baca/tulis dipakai bersama kedua editor, jadi berpindah tab tidak mengubahnya.
  const viewFromUrl = search.get("view");
  const view: EditorView = isEditorView(viewFromUrl) ? viewFromUrl : "write";

  const currentProject = useRef(projectId);
  currentProject.current = projectId;

  const load = () => {
    void api
      .project(projectId)
      .then((data) => {
        if (currentProject.current !== projectId) return;
        setDetail(data);
        setError(undefined);
      })
      .catch((cause: Error) => currentProject.current === projectId && setError(cause.message));
  };

  useEffect(() => {
    setDetail(undefined);
    setNameDraft(undefined);
    load();
  }, [projectId]);

  const setTab = (next: ProjectPageTab) => {
    const params = new URLSearchParams(search);
    params.set("tab", next);
    setSearch(params, { replace: true });
  };

  const setView = (next: EditorView) => {
    const params = new URLSearchParams(search);
    params.set("view", next);
    setSearch(params, { replace: true });
  };

  const refresh = () => {
    load();
    onChanged();
  };

  if (error) {
    return (
      <div className="p-6">
        <p className="rounded-lg border border-line bg-panel p-3 text-sm text-muted">
          Project <span className="font-mono text-ink">{projectId}</span> tidak ditemukan — {error}
        </p>
        <Link to="/" className="mt-3 inline-block text-sm text-accent underline underline-offset-2">
          Kembali ke daftar tugas
        </Link>
      </div>
    );
  }
  if (!detail) return <p className="p-6 text-sm text-faint">Memuat project…</p>;
  const { project } = detail;
  // Angka di label tab Rekap datang dari data yang sudah ada — tanpa request tambahan.
  const reportCount = detail.tasks.filter((task) => task.hasReport).length;

  const saveName = () => {
    const next = nameDraft?.trim() ?? "";
    setNameDraft(undefined);
    if (!next || next === project.name) return;
    void api
      .patchProject(project.id, { name: next })
      .then(refresh)
      .catch((cause: Error) => alert(cause.message));
  };

  const meta = formatProjectHeaderMeta(project);

  return (
    <div className="flex h-full flex-col">
      <header data-project-header className="border-b border-line px-4">
        <div className="flex h-12 min-w-0 items-center gap-3">
          {/* Kiri: ikon folder + nama project (klik untuk ganti nama) + path workspace halus */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <FolderIcon />
            {nameDraft === undefined ? (
              <h2
                onClick={() => setNameDraft(project.name)}
                title={`${project.id} · ${project.workspaceDir} — klik untuk mengganti nama`}
                className="min-w-0 cursor-text truncate rounded px-1 py-0.5 text-[13px] font-semibold text-ink hover:bg-hover"
              >
                {project.name}
              </h2>
            ) : (
              <input
                autoFocus
                value={nameDraft}
                maxLength={80}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") saveName();
                  if (e.key === "Escape") setNameDraft(undefined);
                }}
                className="min-w-0 max-w-xs flex-1 rounded border border-accent bg-page px-1.5 py-0.5 text-[13px] font-semibold text-ink outline-none"
              />
            )}
            {project.archived && (
              <span className="shrink-0 rounded bg-hover px-1.5 py-0.5 text-[10.5px] font-medium text-muted">arsip</span>
            )}
            <span
              title={project.workspaceDir}
              className="hidden min-w-0 truncate font-mono text-[11px] text-faint lg:inline"
            >
              {project.workspaceDir}
            </span>
          </div>

          {/* Tengah-kanan: segmented switcher selaras dengan Task Header */}
          <nav
            aria-label="Tampilan project"
            className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-xs"
          >
            {HEADER_TABS.map(([value, label, hint]) => (
              <button
                key={value}
                type="button"
                title={hint}
                onClick={() => setTab(value)}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                  tab === value ? "bg-hover font-medium text-ink" : "text-muted hover:bg-hover/70 hover:text-ink"
                }`}
              >
                <span>{label}</span>
                {value === "tasks" && project.taskCount > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-faint">{project.taskCount}</span>
                )}
                {value === "recap" && reportCount > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-faint">{reportCount}</span>
                )}
              </button>
            ))}
          </nav>

          {/* Kanan: ringkasan senyap + tombol ⋯ langsung ke Setelan project */}
          <div className="flex shrink-0 items-center gap-2">
            {(meta.waiting || meta.cost) && (
              <div
                data-project-meta
                title={meta.title}
                className="hidden items-center gap-2 text-[11px] sm:flex"
              >
                {meta.waiting && (
                  <span className="flex items-center gap-1 text-tag-yellow-ink">
                    <span className="h-1.5 w-1.5 rounded-full bg-tag-yellow-ink" />
                    <span>{meta.waiting}</span>
                  </span>
                )}
                {meta.cost && <span className="font-mono tabular-nums text-faint">{meta.cost}</span>}
              </div>
            )}

            <button
              type="button"
              data-project-settings-trigger
              onClick={() => setTab(nextProjectSettingsTab(tab))}
              title="Setelan project"
              aria-label="Setelan project"
              aria-pressed={tab === "settings"}
              className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                tab === "settings" ? "bg-hover text-ink" : "text-muted hover:bg-hover hover:text-ink"
              }`}
            >
              <DotsHorizontalIcon />
            </button>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {tab === "context" && (
          <div className="h-full">
            <MarkdownEditor
              value={detail.context}
              view={view}
              onView={setView}
              note="Ditulis Anda. Semua bot di project ini membacanya di setiap tugas, sebelum instruksi tugas."
              onSave={async (text) => (await api.saveProjectContext(project.id, text)).text}
            />
          </div>
        )}
        {tab === "memory" && (
          <div className="h-full">
            <MarkdownEditor
              value={detail.memory}
              view={view}
              onView={setView}
              note="Bagian Catatan tim dirapikan otomatis oleh kurator dari catatan `remember` bot; bagian lain milik Anda. Isinya ikut dibaca setiap tugas di project ini."
              onSave={async (text) => (await api.saveProjectMemory(project.id, text)).text}
            />
          </div>
        )}
        {tab === "tasks" && (
          <Tasks
            tasks={detail.tasks}
            projects={projects}
            projectId={project.id}
            search={search}
            onChanged={refresh}
          />
        )}
        {tab === "recap" && <ProjectReport key={project.id} projectId={project.id} search={search} />}
        {tab === "settings" && <Settings project={project} projects={projects} roles={roles} onChanged={refresh} />}
      </div>
    </div>
  );
}
