import { Router } from "express";
import { accountViews, checkAccount, effectiveAccount, engineUsable } from "../accounts/index.ts";
import { scheduler } from "../agent/scheduler.ts";
import { PROVIDER_IDS, type EngineId } from "../types.ts";
import { AcpTaskRunner } from "./antigravity/runner.ts";
import { OPENCODE_DIALECT } from "./opencode/dialect.ts";

export { engineUsable } from "../accounts/index.ts";

/**
 * Mesin agen di luar Claude didaftarkan di sini, supaya scheduler tidak perlu mengimpor kodenya.
 * Dipanggil sekali dari main.ts.
 */
export function registerEngines(): void {
  scheduler.registerEngine(
    "antigravity",
    ({ taskId, role, hooks, sessionId, mode, model }) => new AcpTaskRunner(taskId, role, hooks, sessionId, mode, model),
  );
  scheduler.registerEngine(
    "opencode",
    ({ taskId, role, hooks, sessionId, mode, model }) =>
      new AcpTaskRunner(taskId, role, hooks, sessionId, mode, model, undefined, undefined, OPENCODE_DIALECT),
  );
}

export const ENGINE_LABEL: Record<EngineId, string> = { claude: "Claude", antigravity: "Gemini (Antigravity)", opencode: "OpenCode" };

export const enginesRouter = Router();

/** Mesin mengikuti akun di app: tersedia hanya kalau akun penyedianya siap. */
enginesRouter.get("/engines", async (req, res) => {
  if (req.query.refresh === "1") await Promise.all(PROVIDER_IDS.map((provider) => checkAccount(provider, true)));
  res.json({
    // Claude dengan gateway aktif: model dan waktu periksa milik gateway.
    engines: accountViews().map(effectiveAccount).map((account) => {
      const usable = engineUsable(account.engine);
      return {
        id: account.engine,
        label: ENGINE_LABEL[account.engine],
        available: usable.ok,
        reason: usable.reason,
        models: account.models,
        defaultModel: account.defaultModel,
        checkedAt: account.checkedAt,
      };
    }),
  });
});
