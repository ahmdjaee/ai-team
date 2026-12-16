import type { TaskListItem } from "../api.ts";

/** Gunakan tugas terakhir hanya jika masih bisa menerima pesan di project ini. */
export function workTargets(allTasks: TaskListItem[], projectId: string, lastTaskId?: string) {
  const tasks = allTasks.filter((task) => task.projectId === projectId && task.status !== "cancelled");
  const target = tasks.length === 1 ? tasks[0] : tasks.find((task) => task.id === lastTaskId);
  return { tasks, target };
}
