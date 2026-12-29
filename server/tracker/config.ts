/**
 * Penyimpanan konfigurasi Issue Tracker (GitHub & Promag) per project di folder terlindung
 * `data/tracker-configs/<projectId>.json` (chmod 0600).
 *
 * Token/API key tidak pernah dikirim utuh ke UI maupun ke bot.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { CONFIG } from "../config.ts";

const exec = promisify(execFile);

export type GitHubTrackerStored = {
  enabled: boolean;
  /** Format `owner/repo`, mis. `ahmdjaee/ai-team`. */
  repo: string;
  /** Kosong = gunakan autentikasi `gh` CLI lokal. */
  token?: string;
  /** Bawaan `https://api.github.com`. */
  apiBaseUrl?: string;
  defaultLabels?: string[];
};

export type PromagTrackerStored = {
  enabled: boolean;
  /** URL endpoint MCP Streamable HTTP Promag, mis. `https://hub.vesperia.id/api/mcp`. */
  mcpUrl: string;
  apiKey?: string;
  projectId: string;
  projectName?: string;
  defaultStatus?: "backlog" | "todo" | "progress";
};

export type ProjectTrackerStored = {
  github?: GitHubTrackerStored;
  promag?: PromagTrackerStored;
  updatedAt: string;
};

export type ProjectTrackerView = {
  github?: {
    enabled: boolean;
    repo: string;
    hasToken: boolean;
    tokenHint?: string;
    apiBaseUrl?: string;
    defaultLabels: string[];
  };
  promag?: {
    enabled: boolean;
    mcpUrl: string;
    hasApiKey: boolean;
    apiKeyHint?: string;
    projectId: string;
    projectName?: string;
    defaultStatus: "backlog" | "todo" | "progress";
  };
  updatedAt?: string;
};

const SAFE_PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function hintOf(secret?: string): string | undefined {
  if (!secret || secret.length < 6) return undefined;
  return `…${secret.slice(-4)}`;
}

function configPath(projectId: string): string {
  if (!SAFE_PROJECT_ID.test(projectId)) throw new Error("ID project tidak valid");
  const root = resolve(CONFIG.trackerConfigsDir);
  const file = resolve(root, `${projectId}.json`);
  if (!file.startsWith(`${root}/`)) throw new Error("path konfigurasi tracker di luar folder yang diizinkan");
  return file;
}

export function parseGitHubRemoteUrl(remoteUrl: string): string | undefined {
  const trimmed = remoteUrl.trim();
  const match = /github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(trimmed);
  return match?.[1];
}

export async function detectGitHubRepo(workspaceDir: string): Promise<string | undefined> {
  if (!workspaceDir || !existsSync(workspaceDir)) return undefined;
  try {
    const { stdout } = await exec("git", ["-C", workspaceDir, "remote", "get-url", "origin"], { timeout: 5_000 });
    return parseGitHubRemoteUrl(stdout);
  } catch {
    return undefined;
  }
}

export function readProjectTracker(projectId: string | undefined): ProjectTrackerStored | undefined {
  if (!projectId || !SAFE_PROJECT_ID.test(projectId)) return undefined;
  const file = configPath(projectId);
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ProjectTrackerStored;
  } catch {
    return undefined;
  }
}

export function toProjectTrackerView(stored: ProjectTrackerStored | undefined): ProjectTrackerView {
  if (!stored) return {};
  return {
    ...(stored.github
      ? {
          github: {
            enabled: stored.github.enabled,
            repo: stored.github.repo,
            hasToken: Boolean(stored.github.token),
            tokenHint: hintOf(stored.github.token),
            apiBaseUrl: stored.github.apiBaseUrl,
            defaultLabels: stored.github.defaultLabels ?? ["ai-team"],
          },
        }
      : {}),
    ...(stored.promag
      ? {
          promag: {
            enabled: stored.promag.enabled,
            mcpUrl: stored.promag.mcpUrl,
            hasApiKey: Boolean(stored.promag.apiKey),
            apiKeyHint: hintOf(stored.promag.apiKey),
            projectId: stored.promag.projectId,
            projectName: stored.promag.projectName,
            defaultStatus: stored.promag.defaultStatus ?? "backlog",
          },
        }
      : {}),
    updatedAt: stored.updatedAt,
  };
}

export type SaveTrackerInput = {
  github?: {
    enabled?: boolean;
    repo?: string;
    token?: string | null;
    apiBaseUrl?: string;
    defaultLabels?: string[];
  } | null;
  promag?: {
    enabled?: boolean;
    mcpUrl?: string;
    apiKey?: string | null;
    projectId?: string;
    projectName?: string;
    defaultStatus?: "backlog" | "todo" | "progress";
  } | null;
};

export function saveProjectTracker(projectId: string, input: SaveTrackerInput): ProjectTrackerView {
  const existing = readProjectTracker(projectId);
  let github = existing?.github;
  let promag = existing?.promag;

  if (input.github === null) {
    github = undefined;
  } else if (input.github) {
    const repo = (input.github.repo ?? existing?.github?.repo ?? "").trim();
    if (input.github.enabled && !GITHUB_REPO_RE.test(repo)) {
      throw new Error("format repositori GitHub harus `owner/repo` (mis. acme/webapp)");
    }
    const token =
      input.github.token === null
        ? undefined
        : typeof input.github.token === "string" && input.github.token.trim()
          ? input.github.token.trim()
          : existing?.github?.token;
    const labels = Array.isArray(input.github.defaultLabels)
      ? input.github.defaultLabels.map((l) => String(l).trim()).filter(Boolean).slice(0, 10)
      : (existing?.github?.defaultLabels ?? ["ai-team"]);
    github = {
      enabled: input.github.enabled ?? existing?.github?.enabled ?? Boolean(repo),
      repo,
      token,
      apiBaseUrl: input.github.apiBaseUrl?.trim() || existing?.github?.apiBaseUrl || undefined,
      defaultLabels: labels,
    };
  }

  if (input.promag === null) {
    promag = undefined;
  } else if (input.promag) {
    const mcpUrl = (input.promag.mcpUrl ?? existing?.promag?.mcpUrl ?? "").trim();
    const pmProject = (input.promag.projectId ?? existing?.promag?.projectId ?? "").trim();
    if (input.promag.enabled) {
      if (!/^https?:\/\//i.test(mcpUrl)) throw new Error("URL MCP Promag harus diawali http:// atau https://");
      if (!pmProject) throw new Error("Project ID Promag wajib dipilih");
    }
    const apiKey =
      input.promag.apiKey === null
        ? undefined
        : typeof input.promag.apiKey === "string" && input.promag.apiKey.trim()
          ? input.promag.apiKey.trim()
          : existing?.promag?.apiKey;
    const st = input.promag.defaultStatus;
    promag = {
      enabled: input.promag.enabled ?? existing?.promag?.enabled ?? Boolean(mcpUrl && pmProject),
      mcpUrl,
      apiKey,
      projectId: pmProject,
      projectName: input.promag.projectName?.trim() || existing?.promag?.projectName || undefined,
      defaultStatus: st === "todo" || st === "progress" ? st : (existing?.promag?.defaultStatus ?? "backlog"),
    };
  }

  const stored: ProjectTrackerStored = {
    ...(github ? { github } : {}),
    ...(promag ? { promag } : {}),
    updatedAt: new Date().toISOString(),
  };

  mkdirSync(CONFIG.trackerConfigsDir, { recursive: true, mode: 0o700 });
  const file = configPath(projectId);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
  return toProjectTrackerView(stored);
}
