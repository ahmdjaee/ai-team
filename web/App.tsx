import { useTaskReadState } from "./hooks/useTaskReadState.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Outlet, useLocation, useMatch, useNavigate, useSearchParams } from "react-router-dom";
import {
  api,
  type ProjectInfo,
  type RoleId,
  type RoleInfo,
  type Settings as SettingsData,
  type Slots,
  type TaskListItem,
} from "./api.ts";
import { accountReady, useAccounts } from "./accounts.ts";
import { Button } from "./components/Button.tsx";
import { CommandPalette } from "./components/CommandPalette.tsx";
import { NewProjectDialog } from "./components/NewProjectDialog.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import {
  countGlobalActive,
  filterSidebarTasks,
  isTaskUnread,
  resolveHubProject,
  resolveStatusFilter,
  type SidebarStatusTab,
} from "./lib/sidebar.ts";
import { maybeNotify, setTitleBadge, startAttentionStream } from "./notifications.ts";
import type { AppContext } from "./context.ts";
import { ROLE_IDS, keepFilters, newTaskPath, taskPath } from "./lib/paths.ts";
import { syncRolePresentation } from "./lib/role-presentation.ts";
import { settingsPath } from "./lib/settings-tabs.ts";
import { applyTheme, nextTheme, readTheme, type Theme } from "./theme.ts";
import { watchForUpdate } from "./version.ts";

const SIDEBAR_KEY = "ai-team-sidebar";

export function App() {
  const [allTasks, setAllTasks] = useState<TaskListItem[]>([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [slots, setSlots] = useState<Slots>();
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [workspaceDir, setWorkspaceDir] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [settings, setSettings] = useState<SettingsData>();
  const settingsRef = useRef<SettingsData | undefined>(undefined);
  const [creatingProject, setCreatingProject] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [theme, setTheme] = useState<Theme>(() => readTheme());
  // Rilis UI baru saat halaman ini sedang dipakai (lihat version.ts).
  const [updateReady, setUpdateReady] = useState(false);
  useEffect(() => watchForUpdate(() => setUpdateReady(true)), []);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });

  // Posisi Anda dibaca dari alamat, bukan dari state — supaya refresh tidak menghapusnya.
  const navigate = useNavigate();
  const location = useLocation();
  const taskMatch = useMatch("/tasks/:id/*");
  const selected = taskMatch?.params.id;
  const { seenTasks, markRead } = useTaskReadState(allTasks, selected, tasksLoaded);
  const [search, setSearch] = useSearchParams();
  const roleParam = search.get("role") as RoleId | null;
  const statusFilter = resolveStatusFilter(search.get("status"));
  const projectParam = search.get("project");
  const filterRole: RoleId | "" =
    roleParam && (ROLE_IDS.includes(roleParam) || roles.some((role) => role.id === roleParam)) ? roleParam : "";
  // Project yang sudah tidak ada (mis. bookmark lama) dianggap "semua project".
  const filterProject = projectParam && projects.some((project) => project.id === projectParam) ? projectParam : "";
  const activeProject = projects.find((project) => project.id === filterProject);
  const selectedTaskProjectId = useMemo(
    () => (selected ? allTasks.find((task) => task.id === selected)?.projectId : undefined),
    [allTasks, selected],
  );
  const hubProject = useMemo(
    () => resolveHubProject(projects, filterProject, selectedTaskProjectId),
    [projects, filterProject, selectedTaskProjectId],
  );

  const tasks = useMemo(
    () =>
      filterSidebarTasks(allTasks, {
        project: filterProject,
        role: filterRole,
        tab: statusFilter.tab,
        exactStatus: statusFilter.exact,
      }),
    [allTasks, filterProject, filterRole, statusFilter.tab, statusFilter.exact],
  );

  const inboxUnreadCount = useMemo(
    () => allTasks.filter(task => isTaskUnread(task, seenTasks, selected)).length,
    [allTasks, seenTasks, selected],
  );
  const activeCount = useMemo(() => countGlobalActive(allTasks), [allTasks]);

  const setFilter = useCallback(
    (key: "project" | "role" | "status", value: string) => {
      const next = new URLSearchParams(search);
      if (value) next.set(key, value);
      else next.delete(key);
      // Pindah project: tugas yang sedang terbuka bisa milik project lain, jadi
      // kembali ke halaman utama supaya tugas pertama project baru yang dibuka.
      if (key === "project" && location.pathname.startsWith("/tasks/")) {
        navigate(`/${next.toString() ? `?${next.toString()}` : ""}`, { replace: true });
        return;
      }
      // Mengganti filter bukan perpindahan tempat, jadi jangan menumpuk riwayat.
      setSearch(next, { replace: true });
    },
    [search, location.pathname, navigate, setSearch],
  );

  // Tombol navigasi (Kotak Masuk / Sedang Berjalan / Memori / Pengaturan) bisa diklik lagi untuk kembali ke tugas terakhir.
  const lastTaskPath = useRef("/");
  const lastTask = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (selected && selected !== "new") lastTask.current = selected;
    if (location.pathname.startsWith("/tasks/")) lastTaskPath.current = `${location.pathname}${location.search}`;
  }, [location, selected]);
  const togglePage = useCallback(
    (path: string) => navigate(location.pathname === path ? lastTaskPath.current : `${path}${keepFilters(search)}`),
    [location.pathname, navigate, search],
  );

  // Ctrl+B / Cmd+B melipat sidebar; Ctrl+P / Cmd+P membuka Command Palette (Ctrl+K tetap milik panel Tanya).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "b") {
        event.preventDefault();
        setCollapsed((value) => !value);
      } else if (key === "p") {
        event.preventDefault();
        setPaletteOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Pilihan lipat sidebar ikut tersimpan di browser, sama seperti tema.
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
    } catch {
      // localStorage bisa diblokir; abaikan
    }
  }, [collapsed]);

  // Payload yang sama tidak boleh memicu render ulang seluruh aplikasi — daftar dibandingkan dulu.
  const lastTasksJson = useRef("");
  const lastSlotsJson = useRef("");
  const lastProjectsJson = useRef("");
  const tasksRequest = useRef(0);

  const loadTasks = useCallback(() => {
    const requestId = (tasksRequest.current += 1);
    void api
      .tasks({})
      .then((data) => {
        if (requestId !== tasksRequest.current) return;
        const tasksJson = JSON.stringify(data.tasks);
        if (tasksJson !== lastTasksJson.current) {
          lastTasksJson.current = tasksJson;
          setAllTasks(data.tasks);
        }
        const slotsJson = JSON.stringify(data.slots);
        if (slotsJson !== lastSlotsJson.current) {
          lastSlotsJson.current = slotsJson;
          setSlots(data.slots);
        }
        setTasksLoaded(true);
      })
      .catch(() => undefined);
  }, []);

  const loadProjects = useCallback(() => {
    void api
      .projects()
      .then((data) => {
        const json = JSON.stringify(data.projects);
        if (json === lastProjectsJson.current) return;
        lastProjectsJson.current = json;
        setProjects(data.projects);
      })
      .catch(() => undefined);
  }, []);

  // Pembaruan daftar datang dari event `tasks_changed` (WebSocket, di bawah) — termasuk saat
  // sambungan pulih. Tab yang terlihat lagi tetap memuat ulang, kalau-kalau sambungannya sedang putus.
  useEffect(() => {
    loadTasks();
    const onVisible = () => {
      if (!document.hidden) loadTasks();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadTasks]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const loadRoles = useCallback(() => {
    void api
      .roles()
      .then((data) => {
        syncRolePresentation(data.roles);
        setRoles(data.roles);
        setWorkspaceDir(data.workspaceDir);
        setTargetUrl(data.targetUrl);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadRoles();
    void api.settings().then((data) => {
      setSettings(data);
      settingsRef.current = data;
    });
  }, [loadRoles]);

  // Satu aliran untuk seluruh aplikasi: notifikasi tetap muncul walau Anda
  // sedang membuka tugas lain atau halaman Pengaturan.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const loadTasksRef = useRef(loadTasks);
  loadTasksRef.current = loadTasks;
  useEffect(() => {
    return startAttentionStream(
      (event) => {
        const prefs = settingsRef.current?.notifications;
        if (!prefs) return;
        maybeNotify(event, prefs, (taskId) => navigateRef.current(taskPath(taskId)));
      },
      () => {
        loadTasksRef.current();
        loadProjects();
      },
    );
  }, [loadProjects]);

  // Penanda jumlah tugas yang menunggu keputusan di judul tab.
  useEffect(() => {
    setTitleBadge(allTasks.filter((task) => task.status === "waiting").length);
  }, [allTasks]);

  const refresh = useCallback(() => {
    loadTasks();
    loadProjects();
    setRefreshKey((value) => value + 1);
  }, [loadTasks, loadProjects]);

  const onSettingsSaved = useCallback((next: SettingsData) => {
    setSettings(next);
    settingsRef.current = next;
  }, []);

  // Objek yang stabil: konsumen useOutletContext hanya render ulang kalau isinya memang berubah.
  const lastTaskId = lastTask.current;
  const context = useMemo<AppContext>(
    () => ({
      tasks,
      allTasks,
      seenTasks,
      markRead,
      lastTaskId,
      slots,
      tasksLoaded,
      roles,
      projects,
      targetUrl,
      refreshKey,
      refresh,
      reloadRoles: loadRoles,
      onSettingsSaved,
    }),
    [tasks, allTasks, seenTasks, markRead, lastTaskId, slots, tasksLoaded, roles, projects, targetUrl, refreshKey, refresh, loadRoles, onSettingsSaved],
  );

  // Mesin mengikuti akun: tanpa satu pun akun siap, tugas baru tidak bisa dibuat.
  const accounts = useAccounts();
  const noAccount = accounts !== undefined && !accounts.some(accountReady);
  const newTaskBlocked = noAccount ? "Tambahkan akun Claude atau Gemini dulu di Pengaturan → Akun AI" : undefined;
  const openSettings = () => navigate(settingsPath("accounts", search));

  const onSelectTask = useCallback(
    (id: string) => {
      markRead(id);
      navigate(taskPath(id, undefined, search));
    },
    [markRead, navigate, search],
  );
  const onSelectProject = useCallback((value: string) => setFilter("project", value), [setFilter]);
  const onFilterRole = useCallback((value: RoleId | "") => setFilter("role", value), [setFilter]);
  const onSelectStatusTab = useCallback(
    (tab: SidebarStatusTab) => setFilter("status", tab === "all" ? "" : tab),
    [setFilter],
  );
  const onCycleTheme = useCallback(() => {
    setTheme((current) => {
      const next = nextTheme(current);
      applyTheme(next);
      return next;
    });
  }, []);

  return (
    <div className="flex h-full">
      <Sidebar
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((value) => !value)}
        pathname={location.pathname}
        selectedTaskId={selected}
        seenTasks={seenTasks}
        tasks={tasks}
        roles={roles}
        projects={projects}
        activeProject={activeProject}
        hubProject={hubProject}
        filterProject={filterProject}
        filterRole={filterRole}
        statusTab={statusFilter.tab}
        exactStatus={statusFilter.exact}
        slots={slots}
        workspaceDir={workspaceDir}
        theme={theme}
        inboxUnreadCount={inboxUnreadCount}
        activeCount={activeCount}
        newTaskBlocked={newTaskBlocked}
        onNewTask={() => navigate(newTaskPath(search))}
        onOpenPalette={() => setPaletteOpen(true)}
        onNavigatePage={togglePage}
        onSelectProject={onSelectProject}
        onCreateProject={() => setCreatingProject(true)}
        onSelectTask={onSelectTask}
        onFilterRole={onFilterRole}
        onSelectStatusTab={onSelectStatusTab}
        onCycleTheme={onCycleTheme}
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {updateReady && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-accent-soft px-4 py-2 text-sm text-accent-ink"
          >
            <span className="min-w-0 flex-1">
              Versi baru AI Team sudah dirilis. Muat ulang untuk memakainya; draf Anda tetap tersimpan.
            </span>
            <Button size="sm" onClick={() => window.location.reload()}>
              Muat ulang
            </Button>
          </div>
        )}
        {noAccount && location.pathname !== "/settings" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-tag-yellow px-4 py-2 text-sm text-tag-yellow-ink">
            <span className="min-w-0 flex-1">
              Belum ada akun AI. Tambahkan akun Claude atau Gemini untuk mulai menugaskan bot.
            </span>
            <Button size="sm" onClick={openSettings}>
              Tambah akun
            </Button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          <Outlet context={context} />
        </div>
      </main>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        tasks={allTasks}
        projects={projects}
        activeProjectId={filterProject}
        inboxUnreadCount={inboxUnreadCount}
        activeCount={activeCount}
        canCreateTask={!newTaskBlocked}
        onSelectTask={onSelectTask}
        onSelectProject={onSelectProject}
        onNavigatePath={(path) => navigate(path)}
        onNewTask={() => navigate(newTaskPath(search))}
        onCreateProject={() => setCreatingProject(true)}
        onOpenInbox={() => navigate(`/inbox${keepFilters(search)}`)}
        onOpenActive={() => navigate(`/active${keepFilters(search)}`)}
        onToggleCollapse={() => setCollapsed((value) => !value)}
      />

      {creatingProject && (
        <NewProjectDialog
          onClose={() => setCreatingProject(false)}
          onCreated={(projectId) => {
            loadProjects();
            setFilter("project", projectId);
            navigate(`/projects/${encodeURIComponent(projectId)}`);
          }}
        />
      )}
    </div>
  );
}
