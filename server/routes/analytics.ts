import { Router } from "express";
import { engineUsable } from "../accounts/index.ts";
import { cachedAgentUsages } from "../accounts/usage.ts";
import { buildUsageAnalytics, computeQuotaAlerts, curatorCostWithin } from "../analytics.ts";
import { listDeletedTasks } from "../deleted-tasks.ts";
import { readCuration } from "../findings.ts";
import { listProjects } from "../projects.ts";
import { guardrailsSettings } from "../settings.ts";
import { listTasks } from "../tasks.ts";
import { ENGINE_IDS, type EngineId } from "../types.ts";

export const analyticsRouter = Router();

function readyEngineSet(): Set<EngineId> {
  const ready = new Set<EngineId>();
  for (const engine of ENGINE_IDS) {
    if (engineUsable(engine).ok) ready.add(engine);
  }
  return ready;
}

analyticsRouter.get("/analytics/usage", (req, res) => {
  const rawDays = typeof req.query.days === "string" ? Number.parseInt(req.query.days, 10) : 30;
  const days = Number.isFinite(rawDays) ? rawDays : 30;
  const projects = listProjects();
  const curatorCosts: Record<string, number> = {};
  for (const project of projects) {
    try {
      curatorCosts[project.id] = curatorCostWithin(readCuration(project.id), Math.min(365, days));
    } catch {
      curatorCosts[project.id] = 0;
    }
  }
  const analytics = buildUsageAnalytics({
    tasks: listTasks(),
    projects,
    curatorCosts,
    deletedTasks: listDeletedTasks(),
    days,
  });
  const quotaAlerts = computeQuotaAlerts(cachedAgentUsages(), readyEngineSet(), guardrailsSettings().quotaWarnPercent);
  res.json({ analytics, quotaAlerts });
});

analyticsRouter.get("/analytics/quota-alerts", (_req, res) => {
  const alerts = computeQuotaAlerts(cachedAgentUsages(), readyEngineSet(), guardrailsSettings().quotaWarnPercent);
  res.json({ alerts });
});
