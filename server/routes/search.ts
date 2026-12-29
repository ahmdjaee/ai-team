import { Router } from "express";
import { searchWorkspaceContent } from "../search.ts";

export const searchRouter = Router();

/** Pencarian full-text lokal lintas temuan, laporan tugas, catatan, konteks & memori. */
searchRouter.get("/search", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q.length < 2) {
    res.json({ query: q, hits: [] });
    return;
  }
  const projectId = typeof req.query.project === "string" && req.query.project.trim() ? req.query.project.trim() : undefined;
  const rawLimit = typeof req.query.limit === "string" ? Number.parseInt(req.query.limit, 10) : 15;
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(rawLimit, 40)) : 15;
  const hits = searchWorkspaceContent(q, { projectId, limit });
  res.json({ query: q, hits });
});
