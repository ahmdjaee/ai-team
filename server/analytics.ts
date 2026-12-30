/**
 * Analitik pemakaian & biaya, evaluasi guardrail biaya/turn, serta saran fallback mesin saat kuota hampir habis.
 * Fungsi inti bersifat murni agar mudah diuji deterministik tanpa disk.
 */
import type { AgentUsage } from "./accounts/usage.ts";
import type { DeletedTask } from "./deleted-tasks.ts";
import type { CurationState } from "./findings.ts";
import type { Project } from "./projects.ts";
import { allRoleIds } from "./roles.ts";
import type { GuardrailSettings } from "./settings.ts";
import { ACTIVE_STATUSES, engineOf, type Task } from "./tasks.ts";
import { ENGINE_IDS, PROVIDER_ENGINE, type EngineId, type ProviderId, type RoleId } from "./types.ts";

export type QuotaAlert = {
  provider: ProviderId;
  engine: EngineId;
  percent: number;
  label: string;
  resetsAt?: string;
  /** Mesin alternatif yang akunnya siap dipakai untuk fallback. */
  fallbackEngine?: EngineId;
};

/** Evaluasi jendela kuota terkini dari cache agen: munculkan peringatan bila ≥ `warnPercent` atau severity kritis. */
export function computeQuotaAlerts(
  usages: AgentUsage[],
  readyEngines: ReadonlySet<EngineId>,
  warnPercent = 90,
): QuotaAlert[] {
  const alerts: QuotaAlert[] = [];
  for (const usage of usages) {
    const engine = PROVIDER_ENGINE[usage.provider];
    let hottest: { percent: number; label: string; resetsAt?: string } | undefined;
    for (const win of usage.windows) {
      const pct = win.usedPercent ?? 0;
      const sev = win.severity?.toLowerCase() ?? "";
      const critical = /crit|exceed|block|reject|error/.test(sev);
      if (pct >= warnPercent || critical) {
        const effectivePct = critical && pct < warnPercent ? warnPercent : pct;
        if (!hottest || effectivePct > hottest.percent) {
          hottest = {
            percent: effectivePct,
            label: win.group ? `${win.group} · ${win.label}` : win.label,
            resetsAt: win.resetsAt,
          };
        }
      }
    }
    if (!hottest) continue;
    // Saran pindah mesin hanya di antara Claude dan Gemini, dua mesin yang kuotanya terbaca.
    const other: EngineId | undefined = engine === "claude" ? "antigravity" : engine === "antigravity" ? "claude" : undefined;
    alerts.push({
      provider: usage.provider,
      engine,
      percent: hottest.percent,
      label: hottest.label,
      resetsAt: hottest.resetsAt,
      ...(other && readyEngines.has(other) ? { fallbackEngine: other } : {}),
    });
  }
  return alerts;
}

/** Ambang biaya efektif untuk satu tugas (override per tugas menang atas setelan global). */
export function effectiveCostCap(
  task: Pick<Task, "costCapOverrideUsd">,
  guardrails: Pick<GuardrailSettings, "maxTaskCostUsd">,
): number {
  if (typeof task.costCapOverrideUsd === "number" && task.costCapOverrideUsd > 0) return task.costCapOverrideUsd;
  return guardrails.maxTaskCostUsd > 0 ? guardrails.maxTaskCostUsd : 0;
}

export function evaluateCostGuardrail(
  task: Pick<Task, "costUsd" | "costCapOverrideUsd">,
  guardrails: Pick<GuardrailSettings, "maxTaskCostUsd">,
): { triggered: boolean; limit: number; actual: number } {
  const limit = effectiveCostCap(task, guardrails);
  const actual = Number(task.costUsd.toFixed(6));
  return { triggered: limit > 0 && actual >= limit, limit, actual };
}

/**
 * Biaya kurator satu project dalam N hari terakhir (0 = seluruh riwayat). Biaya dari sebelum catatan harian ada hanya
 * masuk ke seluruh riwayat, karena tanggalnya tidak diketahui.
 */
export function curatorCostWithin(state: Pick<CurationState, "costUsd" | "costByDay">, days: number, now = Date.now()): number {
  if (days <= 0) return state.costUsd || 0;
  const from = isoDay(now - days * DAY_MS);
  return roundUsd(Object.entries(state.costByDay ?? {}).reduce((sum, [day, cost]) => (day > from ? sum + cost : sum), 0));
}

/** Tambahkan biaya satu putaran kurator ke catatan harian; yang lebih tua dari setahun dibuang. */
export function addCuratorCost(costByDay: Record<string, number> | undefined, costUsd: number, now = Date.now()): Record<string, number> {
  const oldest = isoDay(now - 366 * DAY_MS);
  const next = Object.fromEntries(Object.entries(costByDay ?? {}).filter(([day]) => day >= oldest));
  const today = isoDay(now);
  if (costUsd > 0) next[today] = roundUsd((next[today] ?? 0) + costUsd);
  return next;
}

export type ProjectUsageRow = {
  projectId: string;
  projectName: string;
  tasks: number;
  botCostUsd: number;
  askCostUsd: number;
  curatorCostUsd: number;
  totalCostUsd: number;
};

export type RoleUsageRow = {
  role: RoleId;
  tasks: number;
  costUsd: number;
  sharePercent: number;
};

export type EngineUsageRow = {
  engine: EngineId;
  assignments: number;
  costUsd: number;
};

export type DailyTrendPoint = {
  date: string;
  costUsd: number;
  tasks: number;
};

export type TopTaskRow = {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  role: RoleId;
  status: Task["status"];
  costUsd: number;
  askCostUsd: number;
  totalCostUsd: number;
};

export type UsageAnalytics = {
  days: number;
  generatedAt: string;
  totals: {
    botCostUsd: number;
    askCostUsd: number;
    curatorCostUsd: number;
    deletedCostUsd: number;
    totalCostUsd: number;
    totalTasks: number;
    activeTasks: number;
    doneTasks: number;
    failedTasks: number;
  };
  byProject: ProjectUsageRow[];
  byRole: RoleUsageRow[];
  byEngine: EngineUsageRow[];
  daily: DailyTrendPoint[];
  topTasks: TopTaskRow[];
};

const DAY_MS = 24 * 60 * 60 * 1_000;
const roundUsd = (value: number): number => Number(value.toFixed(6));

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Rangkum analitik biaya & aktivitas lintas project, bot, mesin, dan tren harian.
 * `days = 0` berarti seluruh riwayat; selain itu menyaring tugas dalam N hari terakhir.
 */
export type AnalyticsTaskInput = Pick<
  Task,
  "id" | "title" | "projectId" | "role" | "status" | "createdAt" | "updatedAt" | "costUsd" | "askCostUsd" | "assignments"
>;

export function buildUsageAnalytics(input: {
  tasks: AnalyticsTaskInput[];
  projects: Project[];
  /** Biaya kurator tiap project di periode yang sama (`curatorCostWithin`). */
  curatorCosts: Record<string, number>;
  deletedTasks?: DeletedTask[];
  days?: number;
  now?: number;
}): UsageAnalytics {
  const now = input.now ?? Date.now();
  const days = input.days === undefined ? 30 : Math.max(0, Math.min(365, Math.round(input.days)));
  const cutoffMs = days > 0 ? now - days * DAY_MS : 0;

  const projectNames = new Map(input.projects.map((p) => [p.id, p.name]));
  const inWindow = (iso: string): boolean => {
    if (cutoffMs === 0) return true;
    const ts = Date.parse(iso);
    return Number.isFinite(ts) && ts >= cutoffMs;
  };

  const tasks = input.tasks.filter((task) => inWindow(task.updatedAt || task.createdAt));
  const deleted = (input.deletedTasks ?? []).filter((entry) => inWindow(entry.deletedAt || entry.createdAt));

  let botCostUsd = 0;
  let askCostUsd = 0;
  let deletedCostUsd = 0;
  let activeTasks = 0;
  let doneTasks = 0;
  let failedTasks = 0;

  const projectMap = new Map<string, ProjectUsageRow>();
  const ensureProject = (projectId: string): ProjectUsageRow => {
    let row = projectMap.get(projectId);
    if (!row) {
      row = {
        projectId,
        projectName: projectNames.get(projectId) ?? projectId,
        tasks: 0,
        botCostUsd: 0,
        askCostUsd: 0,
        curatorCostUsd: 0,
        totalCostUsd: 0,
      };
      projectMap.set(projectId, row);
    }
    return row;
  };

  for (const project of input.projects) {
    const row = ensureProject(project.id);
    const curatorCost = input.curatorCosts[project.id] ?? 0;
    row.curatorCostUsd = roundUsd(curatorCost);
  }

  const knownRoles = [...new Set([...allRoleIds(), ...tasks.map((task) => task.role)])];
  const roleMap = new Map<RoleId, { tasks: number; costUsd: number }>(
    knownRoles.map((role) => [role, { tasks: 0, costUsd: 0 }]),
  );
  const engineMap = new Map<EngineId, { assignments: number; costUsd: number }>(ENGINE_IDS.map((engine) => [engine, { assignments: 0, costUsd: 0 }]));

  const trendDays = days > 0 ? Math.min(days, 90) : 30;
  const dailyMap = new Map<string, DailyTrendPoint>();
  for (let i = trendDays - 1; i >= 0; i -= 1) {
    const key = isoDay(now - i * DAY_MS);
    dailyMap.set(key, { date: key, costUsd: 0, tasks: 0 });
  }

  for (const task of tasks) {
    const taskBotCost = task.costUsd || 0;
    const taskAskCost = task.askCostUsd || 0;
    botCostUsd += taskBotCost;
    askCostUsd += taskAskCost;
    if (ACTIVE_STATUSES.includes(task.status)) activeTasks += 1;
    else if (task.status === "done") doneTasks += 1;
    else if (task.status === "failed") failedTasks += 1;

    const proj = ensureProject(task.projectId);
    proj.tasks += 1;
    proj.botCostUsd = roundUsd(proj.botCostUsd + taskBotCost);
    proj.askCostUsd = roundUsd(proj.askCostUsd + taskAskCost);

    const roleRow = roleMap.get(task.role);
    if (roleRow) {
      roleRow.tasks += 1;
      roleRow.costUsd = roundUsd(roleRow.costUsd + taskBotCost);
    }

    for (const assignment of task.assignments) {
      const eng = engineOf(assignment);
      const engRow = engineMap.get(eng);
      if (engRow) {
        engRow.assignments += 1;
        engRow.costUsd = roundUsd(engRow.costUsd + (assignment.costUsd || 0));
      }
    }

    const dayKey = (task.updatedAt || task.createdAt).slice(0, 10);
    const point = dailyMap.get(dayKey);
    if (point) {
      point.tasks += 1;
      point.costUsd = roundUsd(point.costUsd + taskBotCost + taskAskCost);
    }
  }

  for (const entry of deleted) {
    deletedCostUsd += entry.costUsd || 0;
    const proj = ensureProject(entry.projectId);
    proj.botCostUsd = roundUsd(proj.botCostUsd + (entry.costUsd || 0));
    const dayKey = (entry.deletedAt || entry.createdAt).slice(0, 10);
    const point = dailyMap.get(dayKey);
    if (point) point.costUsd = roundUsd(point.costUsd + (entry.costUsd || 0));
  }

  let curatorCostUsd = 0;
  for (const row of projectMap.values()) {
    curatorCostUsd += row.curatorCostUsd;
    row.totalCostUsd = roundUsd(row.botCostUsd + row.askCostUsd + row.curatorCostUsd);
  }

  const totalCostUsd = roundUsd(botCostUsd + askCostUsd + curatorCostUsd + deletedCostUsd);
  const byProject = [...projectMap.values()]
    .filter((row) => row.tasks > 0 || row.totalCostUsd > 0)
    .sort((a, b) => b.totalCostUsd - a.totalCostUsd || b.tasks - a.tasks);

  const roleTotal = [...roleMap.values()].reduce((sum, item) => sum + item.costUsd, 0);
  const byRole: RoleUsageRow[] = knownRoles
    .map((role) => {
      const item = roleMap.get(role)!;
      return {
        role,
        tasks: item.tasks,
        costUsd: item.costUsd,
        sharePercent: roleTotal > 0 ? Math.round((item.costUsd / roleTotal) * 100) : 0,
      };
    })
    .sort((a, b) => b.costUsd - a.costUsd || b.tasks - a.tasks);

  const byEngine: EngineUsageRow[] = ENGINE_IDS.map((engine) => ({
    engine,
    ...engineMap.get(engine)!,
  }));

  const topTasks: TopTaskRow[] = tasks
    .map((task) => ({
      id: task.id,
      title: task.title,
      projectId: task.projectId,
      projectName: projectNames.get(task.projectId) ?? task.projectId,
      role: task.role,
      status: task.status,
      costUsd: roundUsd(task.costUsd || 0),
      askCostUsd: roundUsd(task.askCostUsd || 0),
      totalCostUsd: roundUsd((task.costUsd || 0) + (task.askCostUsd || 0)),
    }))
    .filter((row) => row.totalCostUsd > 0)
    .sort((a, b) => b.totalCostUsd - a.totalCostUsd)
    .slice(0, 8);

  return {
    days,
    generatedAt: new Date(now).toISOString(),
    totals: {
      botCostUsd: roundUsd(botCostUsd),
      askCostUsd: roundUsd(askCostUsd),
      curatorCostUsd: roundUsd(curatorCostUsd),
      deletedCostUsd: roundUsd(deletedCostUsd),
      totalCostUsd,
      totalTasks: tasks.length,
      activeTasks,
      doneTasks,
      failedTasks,
    },
    byProject,
    byRole,
    byEngine,
    daily: [...dailyMap.values()],
    topTasks,
  };
}
