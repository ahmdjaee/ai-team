import { useOutletContext } from "react-router-dom";
import type { ProjectInfo, RoleInfo, Settings as SettingsData, Slots, TaskListItem } from "./api.ts";
import type { TaskSeenState } from "./lib/sidebar.ts";

export type AppContext = {
  tasks: TaskListItem[];
  /** Semua tugas lintas project (tidak tersaring) untuk Kotak Masuk & Sedang Berjalan. */
  allTasks: TaskListItem[];
  seenTasks: TaskSeenState;
  /** Tandai satu tugas sudah dibaca (dipakai Kotak Masuk untuk "Tandai semua dibaca"). */
  markRead: (id: string) => void;
  lastTaskId?: string;
  slots?: Slots;
  tasksLoaded: boolean;
  roles: RoleInfo[];
  projects: ProjectInfo[];
  /** URL uji bawaan dari `.env`; project boleh punya sendiri. */
  targetUrl: string;
  refreshKey: number;
  refresh: () => void;
  reloadRoles: () => void;
  onSettingsSaved: (next: SettingsData) => void;
};

export function useAppContext(): AppContext {
  return useOutletContext<AppContext>();
}
