import { Router } from "express";
import { cleanStorage, inspectStorage, type CleanupTarget } from "../maintenance.ts";

export const maintenanceRouter = Router();

const TARGETS: CleanupTarget[] = ["dummyUploads", "cliCache", "all"];

maintenanceRouter.get("/maintenance/storage", (_req, res) => {
  try {
    res.json(inspectStorage());
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

maintenanceRouter.post("/maintenance/clean", (req, res) => {
  const raw = typeof req.body?.target === "string" ? (req.body.target as CleanupTarget) : "all";
  if (!TARGETS.includes(raw)) {
    res.status(400).json({ error: "target pembersihan tidak dikenal" });
    return;
  }
  try {
    res.json(cleanStorage(raw));
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});
