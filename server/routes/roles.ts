import { Router } from "express";
import {
  CUSTOM_ROLE_PRESETS,
  deleteCustomRole,
  getCustomRole,
  listCustomRoles,
  saveCustomRole,
  type RoleCapability,
  type RoleTone,
} from "../custom-roles.ts";
import { readGlobalPromptOverrides, writeGlobalPromptOverride } from "../prompt-overrides.ts";
import { isRoleId } from "../roles.ts";
import { forgetRoleSettings } from "../settings.ts";
import { ACTIVE_STATUSES, listTasks } from "../tasks.ts";
import type { Effort } from "../types.ts";

export const rolesRouter = Router();

rolesRouter.get("/custom-roles", (_req, res) => {
  res.json({
    roles: listCustomRoles(),
    presets: CUSTOM_ROLE_PRESETS,
  });
});

rolesRouter.post("/custom-roles", (req, res) => {
  try {
    const body = req.body ?? {};
    const role = saveCustomRole({
      id: typeof body.id === "string" ? body.id : "",
      title: typeof body.title === "string" ? body.title : "",
      shortLabel: typeof body.shortLabel === "string" ? body.shortLabel : undefined,
      code: typeof body.code === "string" ? body.code : undefined,
      blurb: typeof body.blurb === "string" ? body.blurb : undefined,
      capability: (typeof body.capability === "string" ? body.capability : "readonly_code") as RoleCapability,
      persona: typeof body.persona === "string" ? body.persona : "",
      tone: (typeof body.tone === "string" ? body.tone : undefined) as RoleTone | undefined,
      usesBrowser: typeof body.usesBrowser === "boolean" ? body.usesBrowser : undefined,
      producesReport: typeof body.producesReport === "boolean" ? body.producesReport : undefined,
      defaultEffort: (typeof body.defaultEffort === "string" ? body.defaultEffort : undefined) as Effort | undefined,
    });
    res.json({ ok: true, role });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

rolesRouter.delete("/custom-roles/:id", (req, res) => {
  const id = req.params.id;
  if (!getCustomRole(id)) {
    res.status(404).json({ error: "custom role tidak ditemukan" });
    return;
  }
  // Tugas yang sedang jalan akan kehilangan persona dan izinnya di tengah pekerjaan.
  const busy = listTasks().filter(
    (task) => ACTIVE_STATUSES.includes(task.status) && (task.role === id || task.pipeline?.steps.slice(task.pipeline.current).some((step) => step.role === id)),
  );
  if (busy.length > 0) {
    res.status(409).json({ error: `Role ini masih dipakai tugas yang belum selesai: ${busy.map((task) => task.id).join(", ")}. Selesaikan atau batalkan dulu.` });
    return;
  }
  deleteCustomRole(id);
  forgetRoleSettings(id);
  writeGlobalPromptOverride(id, "");
  res.json({ ok: true });
});

rolesRouter.get("/prompt-overrides", (_req, res) => {
  res.json({ overrides: readGlobalPromptOverrides() });
});

rolesRouter.put("/prompt-overrides", (req, res) => {
  const role = typeof req.body?.role === "string" ? req.body.role.trim() : "";
  if (!role || !isRoleId(role)) {
    res.status(400).json({ error: "role bot tidak dikenal" });
    return;
  }
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  const overrides = writeGlobalPromptOverride(role, text);
  res.json({ ok: true, overrides });
});
