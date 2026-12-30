import { formatTokens } from "../activity.ts";
import { STATUS_LABEL, STATUS_STYLE, type ContextUsage, type TaskStatus } from "../api.ts";
import type { Tab } from "./paths.ts";
import type { TabItem } from "./tabs.ts";

/** Mulai dari sini bot sudah dekat dengan batas tempat konteksnya diringkas otomatis. */
export const CONTEXT_WARN_PERCENT = 80;

/** Klik ikon `⋯` langsung menuju Setelan (atau kembali ke Kerja bila Setelan sedang aktif). */
export function nextSettingsTab(current: Tab): Tab {
  return current === "settings" ? "work" : "settings";
}

/** Tab di kepala tugas. Setelan sengaja tidak ada: dibuka lewat menu `⋯`. */
export function taskTabs(state: {
  live: boolean;
  assets: number;
  docs: number;
  /** Catatan tugas sudah ada isinya. */
  notes?: boolean;
  diffFiles?: number;
}): TabItem<Tab>[] {
  return [
    { id: "work", label: "Kerja" },
    { id: "live", label: "Live", dot: state.live },
    { id: "report", label: "Laporan", count: state.assets },
    { id: "docs", label: "Lampiran", count: state.docs },
    { id: "notes", label: "Catatan", dot: state.notes ? "mark" : false },
    { id: "diff", label: "Diff", count: state.diffFiles },
  ];
}

/** Tag status di samping judul. "Perlu dibaca" tidak ditampilkan: tugasnya sedang Anda buka. */
export function taskStatusTag(status: TaskStatus): { label: string; className: string } | undefined {
  if (status === "needs_review") return undefined;
  return { label: STATUS_LABEL[status], className: STATUS_STYLE[status] };
}

export type ProjectPageTab = "context" | "memory" | "tasks" | "recap" | "settings";

/** Klik ikon `⋯` di header project langsung menuju Setelan (atau kembali ke Konteks). */
export function nextProjectSettingsTab(current: ProjectPageTab): ProjectPageTab {
  return current === "settings" ? "context" : "settings";
}

export type ProjectHeaderMeta = {
  cost: string;
  waiting: string;
  title: string;
};

/** Ringkasan senyap biaya & tugas yang butuh perhatian di header project. */
export function formatProjectHeaderMeta(project: {
  costUsd: number;
  taskCount: number;
  waitingCount: number;
}): ProjectHeaderMeta {
  const cost = formatCompactCost(project.costUsd);
  const waiting = project.waitingCount > 0 ? `${project.waitingCount} butuh Anda` : "";
  const titleParts = [`${project.taskCount} tugas`];
  if (waiting) titleParts.push(waiting);
  if (cost) titleParts.push(`Biaya $${project.costUsd.toFixed(4)}`);
  return { cost, waiting, title: titleParts.join(" · ") };
}

/** Biaya ringkas untuk toolbar kotak chat (tooltip tetap menampilkan 4 desimal penuh). */
export function formatCompactCost(costUsd: number): string {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return "";
  if (costUsd >= 1) return `$${costUsd.toFixed(2)}`;
  if (costUsd >= 0.01) return `$${costUsd.toFixed(3)}`;
  return `$${costUsd.toFixed(4)}`;
}

export type ComposerTelemetry = {
  label: string;
  title: string;
  warn: boolean;
};

/** Telemetri senyap (pemakaian konteks + biaya) untuk sisi kanan baris di bawah kotak chat. */
export function formatComposerTelemetry(usage?: ContextUsage, costUsd?: number): ComposerTelemetry | undefined {
  const cost = costUsd !== undefined ? formatCompactCost(costUsd) : "";
  if (!usage && !cost) return undefined;

  const warn = Boolean(usage && usage.percentage >= CONTEXT_WARN_PERCENT);
  const labelParts: string[] = [];
  const titleParts: string[] = [];

  if (usage) {
    labelParts.push(`${usage.percentage}% konteks`);
    titleParts.push(
      `Konteks ${usage.percentage}% (${formatTokens(usage.usedTokens)} / ${formatTokens(usage.maxTokens)})${
        warn ? " — mendekati batas ringkas otomatis" : ""
      }`,
    );
  }
  if (cost && costUsd !== undefined) {
    labelParts.push(cost);
    titleParts.push(`Biaya $${costUsd.toFixed(4)}`);
  }

  return {
    label: labelParts.join(" · "),
    title: titleParts.join(" · "),
    warn,
  };
}
