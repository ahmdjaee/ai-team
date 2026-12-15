import { useCallback, useEffect, useMemo, useState } from "react";
import type { TaskListItem } from "../api.ts";
import { markTaskSeen, pruneTaskSeen, readTaskSeen, writeTaskSeen, type TaskSeenState } from "../lib/sidebar.ts";

/** Satu sumber status baca untuk daftar chat, inbox, dan badge navigasi. */
export function useTaskReadState(allTasks: TaskListItem[], selected: string | undefined, tasksLoaded: boolean) {
  const [seenTasks, setSeenTasks] = useState<TaskSeenState>(() => readTaskSeen());
  // Tandai sesi chat yang sedang dibuka sebagai sudah terbaca (termasuk saat pembaruan masuk selagi tab aktif).
  const selectedTaskUpdatedAt = useMemo(
    () => (selected && selected !== "new" ? allTasks.find((task) => task.id === selected)?.updatedAt : undefined),
    [allTasks, selected],
  );
  useEffect(() => {
    if (!selected || selected === "new") return;
    const markOpenTask = () => {
      if (document.hidden) return;
      setSeenTasks((current) => {
        const next = markTaskSeen(current, selected, selectedTaskUpdatedAt);
        if (next !== current) writeTaskSeen(next);
        return next;
      });
    };
    markOpenTask();
    document.addEventListener("visibilitychange", markOpenTask);
    return () => document.removeEventListener("visibilitychange", markOpenTask);
  }, [selected, selectedTaskUpdatedAt]);

  // Bersihkan ID tugas yang sudah terhapus dari penyimpanan baca setelah daftar dimuat.
  useEffect(() => {
    if (!tasksLoaded) return;
    const liveIds = new Set(allTasks.map((task) => task.id));
    setSeenTasks((current) => {
      const next = pruneTaskSeen(current, liveIds);
      if (next !== current) writeTaskSeen(next);
      return next;
    });
  }, [tasksLoaded, allTasks]);

  const markRead = useCallback((id: string) => {
    const updatedAt = allTasks.find(task => task.id === id)?.updatedAt;
    setSeenTasks(current => {
      const next = markTaskSeen(current, id, updatedAt);
      if (next !== current) writeTaskSeen(next);
      return next;
    });
  }, [allTasks]);
  return { seenTasks, markRead };
}
