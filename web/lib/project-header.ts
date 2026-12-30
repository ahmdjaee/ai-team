/** Aturan murni kepala dan baris tab halaman Project (`web/components/ProjectPage.tsx`). Diuji `scripts/check-project-page.ts`. */
import { keepFilters } from "./paths.ts";
import type { TabItem } from "./tabs.ts";
import { formatProjectHeaderMeta, type ProjectPageTab } from "./task-header.ts";

/** Lima tab project beserta hitungannya; hitungan 0 disembunyikan `TabBar`. */
export function projectTabs(counts: { tasks: number; reports: number }): TabItem<ProjectPageTab>[] {
  return [
    { id: "context", label: "Konteks" },
    { id: "memory", label: "Memori" },
    { id: "tasks", label: "Tugas", count: counts.tasks },
    { id: "recap", label: "Report", count: counts.reports },
    { id: "settings", label: "Setelan" },
  ];
}

/** Nilai `?tab=` yang tidak dikenal jatuh ke Konteks. */
export function resolveProjectTab(raw: string | null): ProjectPageTab {
  return projectTabs({ tasks: 0, reports: 0 }).find((tab) => tab.id === raw)?.id ?? "context";
}

/** Teks redup di kanan judul. `cost` dan `waiting` kosong kalau tidak ada yang perlu ditampilkan. */
export function projectHeaderText(project: { costUsd: number; taskCount: number; waitingCount: number }): {
  cost: string;
  waiting: string;
  title: string;
} {
  const meta = formatProjectHeaderMeta(project);
  return { ...meta, cost: meta.cost ? `${meta.cost} total` : "" };
}

/** Chat tugas baru untuk project ini, apa pun project yang sedang disaring di sidebar. */
export function projectNewTaskPath(projectId: string, search: URLSearchParams | string): string {
  const params = new URLSearchParams(search);
  params.set("project", projectId);
  return `/tasks/new${keepFilters(params)}`;
}
