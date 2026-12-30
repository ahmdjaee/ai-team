/** Aturan murni halaman Sedang berjalan: isi tab, bagian "Berikutnya", dan indikator slot. Diuji `check-active.tsx`. */
import type { Slots, TaskListItem } from "../api.ts";
import { needsOwner } from "./inbox.ts";

export type ActiveTab = "running" | "attention" | "queued";

export type ActiveGroups = Record<ActiveTab, TaskListItem[]>;

export function groupActiveTasks(tasks: TaskListItem[]): ActiveGroups {
  return {
    running: tasks.filter((task) => task.status === "running"),
    attention: tasks.filter(needsOwner),
    queued: tasks.filter((task) => task.status === "queued"),
  };
}

/** `next` = bagian "Berikutnya" di bawah daftar; hanya ada di tab Berjalan. */
export function activeTabContent(groups: ActiveGroups, tab: ActiveTab): { main: TaskListItem[]; next: TaskListItem[] } {
  return { main: groups[tab], next: tab === "running" ? [...groups.attention, ...groups.queued] : [] };
}

/** Satu `true` per batang slot yang terpakai, dan kalimat di sampingnya. */
export function slotIndicator(slots: Pick<Slots, "inUse" | "max">): { bars: boolean[]; label: string } {
  const max = Math.max(1, slots.max);
  return {
    bars: Array.from({ length: max }, (_, index) => index < slots.inUse),
    label: `${slots.inUse} dari ${max} slot terpakai`,
  };
}
