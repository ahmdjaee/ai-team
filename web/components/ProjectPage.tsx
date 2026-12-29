import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { taskPath } from "../lib/paths.ts";
import { FIELD_HELP, FIELD_INPUT, FIELD_INPUT_MONO, FIELD_LABEL, FORM_NOTE, FORM_TITLE, SWITCH_ROW, noticeClass } from "../lib/project-form.ts";
import { projectHeaderText, projectNewTaskPath, projectTabs, resolveProjectTab } from "../lib/project-header.ts";
import { TASK_FILTER_KEYS, projectTaskRows, readTaskFilter, taskFilterOptions } from "../lib/project-tasks.ts";
import { roleToneOf } from "../lib/role-presentation.ts";
import type { ProjectPageTab } from "../lib/task-header.ts";
import { Button, buttonClass } from "./Button.tsx";
import { MarkdownEditor, isEditorView, type EditorView } from "./MarkdownEditor.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { PlaybooksSection } from "./PlaybooksSection.tsx";
import { ProjectDbSection } from "./ProjectDbSection.tsx";
import { ProjectPromptsSection } from "./ProjectPromptsSection.tsx";
import { ProjectReport } from "./ProjectReport.tsx";
import { ProjectSessionsSection } from "./ProjectSessionsSection.tsx";
import { ProjectTrackerSection } from "./ProjectTrackerSection.tsx";
import { RelativeTime } from "./RelativeTime.tsx";
import { Select } from "./Select.tsx";
import { Switch } from "./Switch.tsx";
import { TabBar } from "./TabBar.tsx";
import { TabTools, TabToolsProvider } from "./TabTools.tsx";
import { Tooltip } from "./Tooltip.tsx";

function PlusIcon() {
  return (
    <svg viewBox="0 0 12 12" fill="none" aria-hidden="true" className="h-3 w-3">
      <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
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
    <div className="mx-auto max-w-[720px] pb-10">
      <section>
        <h3 className={FORM_TITLE}>Umum</h3>
        <p className={FORM_NOTE}>Alamat dan folder yang dipakai bersama semua tugas di project ini.</p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className={FIELD_LABEL}>URL target bawaan</span>
            <input
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder="http://localhost:3000"
              className={FIELD_INPUT}
            />
            <span className={FIELD_HELP}>Terisi sendiri saat Anda membuat tugas QA atau UI/UX.</span>
          </label>

          <label className="block min-w-0">
            <span className={FIELD_LABEL}>Folder workspace</span>
            <input
              value={workspaceDir}
              onChange={(e) => setWorkspaceDir(e.target.value)}
              placeholder={`kosong = ${project.workspaceDir}`}
              spellCheck={false}
              className={FIELD_INPUT_MONO}
            />
            <span className={FIELD_HELP}>
              Dipegang Engineer &amp; DevOps. Yang berlaku sekarang:{" "}
              <span className="font-mono text-muted [overflow-wrap:anywhere]">{project.workspaceDir}</span>. Folder sistem, folder data
              aplikasi, dan folder sesi login Claude ditolak.
            </span>
          </label>
        </div>

        <div className={`mt-5 ${SWITCH_ROW}`}>
          <label htmlFor="project-use-worktree" className="min-w-0 flex-1 cursor-pointer">
            <span className={FIELD_LABEL}>Bawaan Git Worktree untuk Engineer &amp; DevOps</span>
            <span className="mt-0.5 block text-xs text-faint">
              Tiap tugas kode baru mendapat branch dan folder sendiri, jadi bisa berjalan paralel tanpa mengubah working
              tree utama.
            </span>
          </label>
          <Switch id="project-use-worktree" checked={useWorktree} disabled={saving} onChange={setUseWorktree} />
        </div>

        {error && <p className={`mt-4 ${noticeClass("err")}`}>{error}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-4">
          <Button onClick={() => void save()} disabled={saving || !dirty}>
            {saving ? "Menyimpan…" : "Simpan setelan"}
          </Button>
          <div className="ml-auto flex items-center gap-4 text-[13px] font-medium">
            {project.taskCount === 0 && projects.length > 1 && (
              <button type="button" onClick={() => void remove()} className="text-muted hover:text-tag-red-ink">
                Hapus project
              </button>
            )}
            <button
              type="button"
              onClick={() => void api.patchProject(project.id, { archived: !project.archived }).then(onChanged)}
              className={project.archived ? "text-muted hover:text-ink" : "text-tag-red-ink hover:underline"}
            >
              {project.archived ? "Keluarkan dari arsip" : "Arsipkan project"}
            </button>
          </div>
        </div>
      </section>

      <ProjectSessionsSection project={project} />

      <ProjectDbSection projectId={project.id} roles={roles} />

      <ProjectPromptsSection projectId={project.id} roles={roles} />

      <ProjectTrackerSection projectId={project.id} />

      <PlaybooksSection scope="project" projectId={project.id} roles={roles} />
    </div>
  );
}

const TH = "px-3 py-2.5 text-xs font-medium text-muted first:pl-0 last:pr-0";
const TD = "px-3 py-3 first:pl-0 last:pr-0";
const FILTER = "h-7 px-2.5 font-medium text-muted hover:bg-hover hover:text-ink";

function Tasks({
  tasks,
  projects,
  projectId,
  search,
  onFilter,
  onChanged,
}: {
  tasks: TaskSummary[];
  projects: ProjectInfo[];
  projectId: string;
  search: URLSearchParams;
  onFilter: (key: string, value: string) => void;
  onChanged: () => void;
}) {
  if (tasks.length === 0) return <p className="text-sm text-muted">Belum ada tugas di project ini.</p>;
  const others = projects.filter((project) => project.id !== projectId);
  const filter = readTaskFilter(search);
  const options = taskFilterOptions(tasks, filter);
  const rows = projectTaskRows(tasks, filter);

  return (
    <>
      <TabTools>
        <Select
          variant="chip"
          className={FILTER}
          ariaLabel="Saring tugas project menurut status"
          value={filter.status}
          onChange={(value) => onFilter(TASK_FILTER_KEYS.status, value)}
          options={options.status}
        />
        <Select
          variant="chip"
          className={FILTER}
          ariaLabel="Saring tugas project menurut bot"
          value={filter.role}
          onChange={(value) => onFilter(TASK_FILTER_KEYS.role, value)}
          options={options.role}
        />
      </TabTools>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">Tidak ada tugas di saringan ini.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] table-fixed text-left text-[13px]">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className={`${TH} w-20`}>ID</th>
                <th scope="col" className={TH}>Tugas</th>
                <th scope="col" className={`${TH} w-32`}>Bot</th>
                <th scope="col" className={`${TH} w-32`}>Status</th>
                <th scope="col" className={`${TH} w-20 text-right`}>Biaya</th>
                <th scope="col" className={`${TH} w-24 text-right`}>Terakhir</th>
                {others.length > 0 && (
                  <th scope="col" className={`${TH} w-12`}>
                    <span className="sr-only">Aksi</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} data-project-task={row.id} className="border-b border-line hover:bg-hover/40">
                  <td className={`${TD} font-mono text-xs text-muted`}>{row.id}</td>
                  <td className={TD}>
                    <Link
                      to={taskPath(row.id, undefined, search)}
                      title={row.title}
                      className={`block truncate text-sm text-ink hover:underline ${row.strong ? "font-medium" : ""}`}
                    >
                      {row.title}
                    </Link>
                  </td>
                  <td className={TD}>
                    <span className="flex min-w-0 items-center gap-2 text-muted">
                      <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full bg-current ${roleToneOf(row.role).ink}`} />
                      <span className="truncate">{row.roleLabel}</span>
                    </span>
                  </td>
                  <td className={TD}>
                    <span className={`inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[row.status]}`}>
                      {STATUS_LABEL[row.status]}
                    </span>
                  </td>
                  <td title={row.costTitle} className={`${TD} text-right tabular-nums text-muted`}>{row.cost}</td>
                  <td
                    title={new Date(row.updatedAt).toLocaleString("id-ID")}
                    className={`${TD} whitespace-nowrap text-right text-xs text-faint`}
                  >
                    <RelativeTime value={row.updatedAt} />
                  </td>
                  {others.length > 0 && (
                    <td className={`${TD} text-right`}>
                      <Tooltip label="Pindahkan tugas ini ke project lain">
                        <Select
                          variant="chip"
                          trigger={<span aria-hidden="true">•••</span>}
                          className="h-6 w-7 justify-center rounded-md text-[11px] text-faint hover:bg-hover hover:text-ink [&>svg]:hidden"
                          value=""
                          onChange={(value) => void api.moveTask(row.id, value).then(onChanged)}
                          ariaLabel={`Pindahkan ${row.id} ke project lain`}
                          renderGroup={() => "pindah ke…"}
                          options={others.map((project) => ({ value: project.id, label: project.name, group: "move" }))}
                        />
                      </Tooltip>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Kerangka tab Konteks dan Memori: catatan redup di atas, editor mengisi sisa tinggi. */
function EditorFrame({ note, children }: { note: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex h-full max-w-[720px] flex-col">
      <p className="mb-4 shrink-0 text-xs leading-5 text-faint">{note}</p>
      <div className="min-h-0 flex-1">{children}</div>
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
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const tab = resolveProjectTab(search.get("tab"));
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

  /** Nilai kosong menghapus parameternya. */
  const setParam = (key: string, value: string) => {
    const params = new URLSearchParams(search);
    if (value) params.set(key, value);
    else params.delete(key);
    setSearch(params, { replace: true });
  };
  const setTab = (next: ProjectPageTab) => setParam("tab", next);
  const setView = (next: EditorView) => setParam("view", next);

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
  // Angka di label tab Report datang dari data yang sudah ada — tanpa request tambahan.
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

  const text = projectHeaderText(project);

  return (
    <div data-project-page className="flex h-full flex-col">
      <PageHeader
        breadcrumb="Project"
        title={
          nameDraft === undefined ? (
            <button
              type="button"
              onClick={() => setNameDraft(project.name)}
              title={`${project.name} (${project.id}) — klik untuk mengganti nama`}
              className="-mx-1 min-w-0 cursor-text truncate rounded px-1 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              {project.name}
            </button>
          ) : (
            <input
              autoFocus
              aria-label="Nama project"
              value={nameDraft}
              maxLength={80}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveName();
                if (e.key === "Escape") setNameDraft(undefined);
              }}
              className="-mx-1 w-64 min-w-0 rounded border border-accent bg-page px-1 outline-none"
            />
          )
        }
        meta={
          <>
            {project.archived && <span className="rounded-md bg-hover px-1.5 py-0.5 text-[11px] font-medium text-muted">arsip</span>}
            <span title={project.workspaceDir} className="hidden max-w-80 truncate font-mono lg:block">
              {project.workspaceDir}
            </span>
          </>
        }
        actions={
          <>
            {(text.waiting || text.cost) && (
              <div data-project-meta title={text.title} className="mr-1 hidden items-center gap-3 text-xs text-faint sm:flex">
                {text.waiting && (
                  <span className="flex items-center gap-1.5 text-tag-yellow-ink">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                    {text.waiting}
                  </span>
                )}
                {text.cost && <span className="tabular-nums">{text.cost}</span>}
              </div>
            )}
            <Link to={projectNewTaskPath(project.id, search)} className={buttonClass({ variant: "secondary", size: "xs" })}>
              <PlusIcon />
              Tugas baru
            </Link>
          </>
        }
      />

      <TabToolsProvider target={tools}>
        <TabBar
          ariaLabel="Tampilan project"
          tabs={projectTabs({ tasks: project.taskCount, reports: reportCount })}
          value={tab}
          onChange={setTab}
          right={<div ref={setTools} className="flex items-center gap-2" />}
        />

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          {tab === "context" && (
            <EditorFrame note="Ditulis Anda. Semua bot di project ini membacanya di setiap tugas, sebelum instruksi tugas.">
              <MarkdownEditor
                value={detail.context}
                view={view}
                onView={setView}
                note=""
                onSave={async (text) => (await api.saveProjectContext(project.id, text)).text}
              />
            </EditorFrame>
          )}
          {tab === "memory" && (
            <EditorFrame note="Ikut dibaca setiap tugas di project ini. Bagian Catatan tim dirapikan otomatis oleh kurator dari catatan remember bot; bagian lain milik Anda.">
              <MarkdownEditor
                value={detail.memory}
                view={view}
                onView={setView}
                note=""
                onSave={async (text) => (await api.saveProjectMemory(project.id, text)).text}
              />
            </EditorFrame>
          )}
          {tab === "tasks" && (
            <Tasks
              tasks={detail.tasks}
              projects={projects}
              projectId={project.id}
              search={search}
              onFilter={setParam}
              onChanged={refresh}
            />
          )}
          {tab === "recap" && (
            <ProjectReport key={project.id} projectId={project.id} projectName={project.name} search={search} />
          )}
          {tab === "settings" && <Settings project={project} projects={projects} roles={roles} onChanged={refresh} />}
        </div>
      </TabToolsProvider>
    </div>
  );
}
