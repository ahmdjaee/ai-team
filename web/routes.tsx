import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ActivePage } from "./components/ActivePage.tsx";
import { InboxPage } from "./components/InboxPage.tsx";
import { Memory } from "./components/Memory.tsx";
import { NewTaskChat } from "./components/NewTaskChat.tsx";
import { ProjectPage } from "./components/ProjectPage.tsx";
import { Settings } from "./components/Settings.tsx";
import { TaskDetail } from "./components/TaskDetail.tsx";

export { TABS, ROLE_IDS, STATUSES, isTab, keepFilters, projectPath, taskPath, newTaskPath } from "./lib/paths.ts";
export type { Tab } from "./lib/paths.ts";
import { isTab, taskPath } from "./lib/paths.ts";

export { useAppContext, type AppContext } from "./context.ts";
import { useAppContext } from "./context.ts";

/**
 * `/` → tugas teratas, dengan replace supaya Back tidak memantul ke sini lagi. Belum ada tugas: chat
 * utama yang masih kosong langsung terbuka, pesan pertama membuat tugasnya.
 */
export function TasksIndex() {
  const { tasks, tasksLoaded } = useAppContext();
  const [search] = useSearchParams();
  const project = search.get("project");
  // Saat project tertentu dipilih, jangan pernah melompat ke tugas project lain.
  const first = project ? tasks.find((task) => task.projectId === project) : tasks[0];

  if (first) return <Navigate to={taskPath(first.id, undefined, search)} replace />;
  if (!tasksLoaded) return <p className="p-6 text-sm text-faint">Memuat daftar tugas…</p>;
  return <NewTaskRoute />;
}

export function NewTaskRoute() {
  const { roles, projects, targetUrl, refresh } = useAppContext();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const project = search.get("project");
  return (
    <NewTaskChat
      roles={roles}
      projects={projects}
      defaultProjectId={(project && projects.some((item) => item.id === project) ? project : projects[0]?.id) ?? ""}
      defaultTargetUrl={targetUrl}
      onCreated={(id, opening) => {
        navigate(taskPath(id, undefined, search), { state: { pending: opening } });
        refresh();
      }}
    />
  );
}

export function TaskRoute() {
  const { id, tab } = useParams();
  const { roles, projects, targetUrl, refreshKey, refresh } = useAppContext();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const targetUrlFor = (projectId: string) => projects.find((item) => item.id === projectId)?.targetUrl || targetUrl;

  if (!id) return <Navigate to="/" replace />;
  // Tab yang tidak dikenal dikembalikan ke tab bawaan tugas itu, bukan ke daftar.
  if (tab !== undefined && !isTab(tab)) return <Navigate to={taskPath(id, undefined, search)} replace />;

  return (
    <TaskDetail
      taskId={id}
      tab={tab ?? "work"}
      onTab={(next, replace) => navigate(taskPath(id, next, search), { replace })}
      roles={roles}
      targetUrlFor={targetUrlFor}
      refreshKey={refreshKey}
      onChanged={refresh}
    />
  );
}

export function ProjectRoute() {
  const { projectId } = useParams();
  const { projects, refresh } = useAppContext();
  if (!projectId) return <Navigate to="/" replace />;
  return <ProjectPage projectId={projectId} projects={projects} onChanged={refresh} />;
}

export function InboxRoute() {
  const { allTasks, projects, seenTasks } = useAppContext();
  return <InboxPage tasks={allTasks} projects={projects} seenTasks={seenTasks} />;
}

export function ActiveRoute() {
  const { allTasks, projects, slots, refresh } = useAppContext();
  return <ActivePage tasks={allTasks} projects={projects} slots={slots} onChanged={refresh} />;
}

export function MemoryRoute() {
  return <Memory />;
}

export function SettingsRoute() {
  const { roles, tasks, onSettingsSaved } = useAppContext();
  return <Settings roles={roles} tasks={tasks} onSaved={onSettingsSaved} />;
}
