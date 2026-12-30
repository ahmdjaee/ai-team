import { Router } from "express";
import { deletePlaybook, listScopedPlaybooks, resolvePlaybooks, savePlaybook, type PlaybookScope } from "../playbooks.ts";
import { getProject } from "../projects.ts";
import { isRoleId } from "../roles.ts";

export const playbooksRouter = Router();

/** Daftar playbook efektif (builtin + global + project bila `?project=` diisi), atau per cakupan bila `?scope=`. */
playbooksRouter.get("/playbooks", (req, res) => {
  const projectId = typeof req.query.project === "string" && req.query.project.trim() ? req.query.project.trim() : undefined;
  if (projectId && !getProject(projectId)) {
    res.status(404).json({ error: "project tidak ditemukan" });
    return;
  }
  const scope = typeof req.query.scope === "string" ? (req.query.scope as PlaybookScope) : undefined;
  if (scope === "global") {
    res.json({ playbooks: listScopedPlaybooks("global") });
    return;
  }
  if (scope === "project") {
    if (!projectId) {
      res.status(400).json({ error: "project wajib diisi untuk scope project" });
      return;
    }
    res.json({ playbooks: listScopedPlaybooks("project", projectId) });
    return;
  }
  res.json({ playbooks: resolvePlaybooks(projectId) });
});

playbooksRouter.post("/playbooks", (req, res) => {
  const scope = req.body?.scope === "project" ? "project" : "global";
  const projectId = scope === "project" && typeof req.body?.projectId === "string" ? req.body.projectId.trim() : undefined;
  if (scope === "project" && (!projectId || !getProject(projectId))) {
    res.status(400).json({ error: "project tidak ditemukan" });
    return;
  }
  try {
    const role = typeof req.body?.role === "string" && isRoleId(req.body.role) ? req.body.role : undefined;
    const playbook = savePlaybook(
      scope,
      {
        id: typeof req.body?.id === "string" ? req.body.id : undefined,
        slug: typeof req.body?.slug === "string" ? req.body.slug : "",
        title: typeof req.body?.title === "string" ? req.body.title : "",
        description: typeof req.body?.description === "string" ? req.body.description : undefined,
        role,
        prompt: typeof req.body?.prompt === "string" ? req.body.prompt : "",
        pipeline: req.body?.pipeline,
      },
      projectId,
    );
    res.json({ playbook });
  } catch (error) {
    res.status(400).json({ error: (error as Error).message });
  }
});

playbooksRouter.delete("/playbooks/:id", (req, res) => {
  const scope = req.query.scope === "project" ? "project" : "global";
  const rawProject = typeof req.query.project === "string" ? req.query.project : typeof req.query.projectId === "string" ? req.query.projectId : "";
  const projectId = scope === "project" && rawProject.trim() ? rawProject.trim() : undefined;
  if (scope === "project" && (!projectId || !getProject(projectId))) {
    res.status(400).json({ error: "project tidak ditemukan" });
    return;
  }
  const removed = deletePlaybook(scope, req.params.id, projectId);
  if (!removed) {
    res.status(404).json({ error: "playbook tidak ditemukan" });
    return;
  }
  res.json({ ok: true });
});
