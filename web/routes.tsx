import { lazy } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { LazyView } from "./components/LazyView.tsx";
import { NewTaskChat } from "./components/NewTaskChat.tsx";
import { TaskDetail } from "./components/TaskDetail.tsx";

const ActivePage = lazy(() => import("./components/ActivePage.tsx").then((m) => ({ default: m.ActivePage })));
const AnalyticsPage = lazy(() => import("./components/AnalyticsPage.tsx").then((m) => ({ default: m.AnalyticsPage })));
const InboxPage = lazy(() => import("./components/InboxPage.tsx").then((m) => ({ default: m.InboxPage })));
const Memory = lazy(() => import("./components/Memory.tsx").then((m) => ({ default: m.Memory })));
const ProjectPage = lazy(() => import("./components/ProjectPage.tsx").then((m) => ({ default: m.ProjectPage })));
const Settings = lazy(() => import("./components/Settings.tsx").then((m) => ({ default: m.Settings })));

const routeFallback = <p className="p-6 text-xs text-faint">Memuat halaman…</p>;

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
  const { projects, roles, refresh } = useAppContext();
  if (!projectId) return <Navigate to="/" replace />;
  return (
    <LazyView fallback={routeFallback}>
      <ProjectPage projectId={projectId} projects={projects} roles={roles} onChanged={refresh} />
    </LazyView>
  );
}

export function InboxRoute() {
  const { allTasks, projects, seenTasks, markRead } = useAppContext();
  return (
    <LazyView fallback={routeFallback}>
      <InboxPage
        tasks={allTasks}
        projects={projects}
        seenTasks={seenTasks}
        onMarkRead={(ids) => ids.forEach(markRead)}
      />
    </LazyView>
  );
}

export function ActiveRoute() {
  const { allTasks, projects, slots, refresh } = useAppContext();
  return (
    <LazyView fallback={routeFallback}>
      <ActivePage tasks={allTasks} projects={projects} slots={slots} onChanged={refresh} />
    </LazyView>
  );
}

export function AnalyticsRoute() {
  return (
    <LazyView fallback={routeFallback}>
      <AnalyticsPage />
    </LazyView>
  );
}

export function MemoryRoute() {
  return (
    <LazyView fallback={routeFallback}>
      <Memory />
    </LazyView>
  );
}

export function SettingsRoute() {
  const { roles, tasks, onSettingsSaved, reloadRoles } = useAppContext();
  return (
    <LazyView fallback={routeFallback}>
      <Settings roles={roles} tasks={tasks} onSaved={onSettingsSaved} onRolesChanged={reloadRoles} />
    </LazyView>
  );
}
