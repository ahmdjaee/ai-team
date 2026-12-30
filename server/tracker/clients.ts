/**
 * Klien komunikasi eksternal untuk GitHub (REST API + fallback `gh` CLI) dan Promag (MCP Streamable HTTP).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GitHubTrackerStored, PromagTrackerStored } from "./config.ts";
import type { ImportedTrackerItem, ParsedTrackerRef } from "./format.ts";

const exec = promisify(execFile);

// ============================================================
// GitHub Client (REST API dengan PAT, atau fallback `gh` CLI lokal)
// ============================================================

async function ghFetch<T>(
  cfg: Pick<GitHubTrackerStored, "token" | "apiBaseUrl">,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const base = (cfg.apiBaseUrl || "https://api.github.com").replace(/\/+$/, "");
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ai-team-local",
    ...(init?.body ? { "Content-Type": "application/json" } : {}),
    ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
  };
  const res = await fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`GitHub API ${res.status}: ${errBody.message ?? res.statusText}`);
  }
  return (await res.json()) as T;
}

async function ghCli(args: string[], input?: string): Promise<string> {
  try {
    const { stdout } = await exec("gh", args, {
      timeout: 20_000,
      maxBuffer: 8 * 1024 * 1024,
      ...(input ? {} : {}),
    });
    return stdout;
  } catch (error) {
    const err = error as { stderr?: string; message?: string };
    throw new Error(`gh CLI gagal: ${(err.stderr || err.message || "").trim() || "pastikan `gh auth login` aktif atau isi GitHub token"}`);
  }
}

export async function testGitHubConnection(
  cfg: Pick<GitHubTrackerStored, "repo" | "token" | "apiBaseUrl">,
): Promise<{ ok: true; via: "token" | "gh"; repo: string; fullName: string; private: boolean }> {
  if (!cfg.repo) throw new Error("nama repositori GitHub (`owner/repo`) wajib diisi");
  if (cfg.token) {
    const data = await ghFetch<{ full_name: string; private: boolean }>(cfg, `/repos/${cfg.repo}`);
    return { ok: true, via: "token", repo: cfg.repo, fullName: data.full_name, private: Boolean(data.private) };
  }
  const raw = await ghCli(["api", `repos/${cfg.repo}`]);
  const data = JSON.parse(raw) as { full_name: string; private: boolean };
  return { ok: true, via: "gh", repo: cfg.repo, fullName: data.full_name, private: Boolean(data.private) };
}

export async function createGitHubIssue(
  cfg: Pick<GitHubTrackerStored, "repo" | "token" | "apiBaseUrl">,
  input: { title: string; body: string; labels: string[] },
): Promise<{ id: string; url: string; title: string }> {
  if (!cfg.repo) throw new Error("repositori GitHub belum dikonfigurasi pada project ini");
  if (cfg.token) {
    const created = await ghFetch<{ number: number; html_url: string; title: string }>(cfg, `/repos/${cfg.repo}/issues`, {
      method: "POST",
      body: JSON.stringify({ title: input.title, body: input.body, labels: input.labels }),
    });
    return { id: `#${created.number}`, url: created.html_url, title: created.title };
  }
  // Fallback via `gh api --method POST` agar aman tanpa masalah quoting argumen body panjang.
  const args = [
    "api",
    "--method",
    "POST",
    `repos/${cfg.repo}/issues`,
    "-f",
    `title=${input.title}`,
    "-f",
    `body=${input.body}`,
    ...input.labels.flatMap((label) => ["-f", `labels[]=${label}`]),
  ];
  const raw = await ghCli(args);
  const created = JSON.parse(raw) as { number: number; html_url: string; title: string };
  return { id: `#${created.number}`, url: created.html_url, title: created.title };
}

export async function fetchGitHubItem(
  ref: Extract<ParsedTrackerRef, { tracker: "github" }>,
  cfg?: Pick<GitHubTrackerStored, "token" | "apiBaseUrl">,
): Promise<ImportedTrackerItem> {
  const repoPath = `${ref.owner}/${ref.repo}`;
  const getJson = async <T>(endpoint: string): Promise<T> => {
    if (cfg?.token) return await ghFetch<T>(cfg, endpoint);
    try {
      const raw = await ghCli(["api", endpoint.replace(/^\//, "")]);
      return JSON.parse(raw) as T;
    } catch {
      // Coba fetch publik tanpa token untuk repo publik jika `gh` belum login.
      return await ghFetch<T>({ apiBaseUrl: cfg?.apiBaseUrl }, endpoint);
    }
  };

  if (ref.kind === "pr") {
    const [pr, files] = await Promise.all([
      getJson<{
        number: number;
        title: string;
        body?: string | null;
        html_url: string;
        state: string;
        user?: { login?: string };
        labels?: Array<{ name?: string }>;
        base?: { ref?: string };
        head?: { ref?: string };
      }>(`/repos/${repoPath}/pulls/${ref.number}`),
      getJson<Array<{ filename: string; additions: number; deletions: number }>>(
        `/repos/${repoPath}/pulls/${ref.number}/files?per_page=50`,
      ).catch(() => []),
    ]);
    return {
      tracker: "github",
      kind: "pr",
      id: `#${pr.number}`,
      title: pr.title,
      url: pr.html_url,
      body: pr.body ?? "",
      author: pr.user?.login,
      state: pr.state,
      labels: (pr.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
      baseBranch: pr.base?.ref,
      headBranch: pr.head?.ref,
      changedFiles: files.map((f) => ({ path: f.filename, additions: f.additions, deletions: f.deletions })),
    };
  }

  const issue = await getJson<{
    number: number;
    title: string;
    body?: string | null;
    html_url: string;
    state: string;
    user?: { login?: string };
    labels?: Array<{ name?: string }>;
  }>(`/repos/${repoPath}/issues/${ref.number}`);
  return {
    tracker: "github",
    kind: "issue",
    id: `#${issue.number}`,
    title: issue.title,
    url: issue.html_url,
    body: issue.body ?? "",
    author: issue.user?.login,
    state: issue.state,
    labels: (issue.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
  };
}

// ============================================================
// Promag Client (Streamable HTTP MCP JSON-RPC)
// ============================================================

function parseMcpResponseBody(contentType: string, rawText: string): Record<string, unknown> {
  if (contentType.includes("text/event-stream")) {
    const lines = rawText.split("\n");
    let lastJson: Record<string, unknown> | undefined;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        lastJson = JSON.parse(payload) as Record<string, unknown>;
      } catch {
        // lewati frame SSE non-JSON
      }
    }
    if (!lastJson) throw new Error("Respons SSE MCP Promag kosong atau tidak valid");
    return lastJson;
  }
  return JSON.parse(rawText) as Record<string, unknown>;
}

/** Panggil satu tool MCP Promag lewat Streamable HTTP (initialize → tools/call). */
export async function callPromagMcpTool(
  cfg: Pick<PromagTrackerStored, "mcpUrl" | "apiKey">,
  toolName: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  if (!cfg.mcpUrl) throw new Error("URL MCP Promag belum dikonfigurasi");
  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
  };

  // 1. Initialize session
  const initRes = await fetch(cfg.mcpUrl, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "ai-team", version: "0.1.0" },
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!initRes.ok) {
    throw new Error(`Promag MCP initialize gagal (${initRes.status}): ${(await initRes.text()).slice(0, 200)}`);
  }
  const sessionId = initRes.headers.get("mcp-session-id");

  // 2. Call tool
  const callHeaders: Record<string, string> = {
    ...baseHeaders,
    ...(sessionId ? { "mcp-session-id": sessionId } : {}),
  };
  const callRes = await fetch(cfg.mcpUrl, {
    method: "POST",
    headers: callHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: toolName, arguments: args },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!callRes.ok) {
    throw new Error(`Promag MCP ${toolName} gagal (${callRes.status}): ${(await callRes.text()).slice(0, 200)}`);
  }
  const parsed = parseMcpResponseBody(callRes.headers.get("content-type") ?? "", await callRes.text());
  if (parsed.error && typeof parsed.error === "object") {
    const msg = (parsed.error as { message?: string }).message ?? JSON.stringify(parsed.error);
    throw new Error(`Promag error: ${msg}`);
  }
  const result = parsed.result as { content?: Array<{ type?: string; text?: string }>; isError?: boolean } | undefined;
  const textContent = (result?.content ?? [])
    .filter((c) => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text!)
    .join("\n")
    .trim();
  if (result?.isError) throw new Error(`Promag ${toolName}: ${textContent || "gagal"}`);
  try {
    return JSON.parse(textContent);
  } catch {
    return textContent;
  }
}

export async function testPromagConnection(
  cfg: Pick<PromagTrackerStored, "mcpUrl" | "apiKey">,
): Promise<{ ok: true; user?: string; projects: Array<{ id: string; name: string; key?: string }> }> {
  const [who, rawProjects] = await Promise.all([
    callPromagMcpTool(cfg, "whoami", {}).catch(() => undefined),
    callPromagMcpTool(cfg, "list_projects", {}),
  ]);
  const list = Array.isArray(rawProjects)
    ? rawProjects
    : Array.isArray((rawProjects as { projects?: unknown[] })?.projects)
      ? ((rawProjects as { projects: unknown[] }).projects)
      : [];
  const projects = list
    .map((item): { id: string; name: string; key?: string } | undefined => {
      if (!item || typeof item !== "object") return undefined;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? rec._id ?? "").trim();
      const name = String(rec.name ?? rec.title ?? id).trim();
      const key = typeof rec.key === "string" ? rec.key : undefined;
      return id ? { id, name, ...(key ? { key } : {}) } : undefined;
    })
    .filter((item): item is { id: string; name: string; key?: string } => item !== undefined);

  const user =
    who && typeof who === "object"
      ? String((who as Record<string, unknown>).name ?? (who as Record<string, unknown>).email ?? "")
      : undefined;
  return { ok: true, user: user || undefined, projects };
}

export async function createPromagTask(
  cfg: Pick<PromagTrackerStored, "mcpUrl" | "apiKey" | "projectId" | "defaultStatus">,
  input: { title: string; description: string; priority: "urgent" | "high" | "medium"; labels: string[]; status?: string },
): Promise<{ id: string; url?: string; title: string }> {
  if (!cfg.projectId) throw new Error("Project ID Promag belum dipilih");
  const created = (await callPromagMcpTool(cfg, "create_task", {
    project: cfg.projectId,
    title: input.title,
    description: input.description,
    priority: input.priority,
    status: input.status || cfg.defaultStatus || "backlog",
    labels: input.labels,
  })) as Record<string, unknown> | string;

  if (created && typeof created === "object") {
    const id = String(created.key ?? created.id ?? created._id ?? "TASK");
    const url = typeof created.url === "string" ? created.url : undefined;
    const title = typeof created.title === "string" ? created.title : input.title;
    return { id, url, title };
  }
  const keyMatch = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/.exec(String(created));
  return { id: keyMatch?.[1] ?? "PROMAG", title: input.title };
}

export async function fetchPromagTask(
  taskRef: string,
  cfg: Pick<PromagTrackerStored, "mcpUrl" | "apiKey">,
): Promise<ImportedTrackerItem> {
  const data = (await callPromagMcpTool(cfg, "get_task", { task: taskRef })) as Record<string, unknown> | string;
  if (data && typeof data === "object") {
    const id = String(data.key ?? data.id ?? taskRef);
    const title = String(data.title ?? id);
    const body = String(data.description ?? "");
    const state = typeof data.status === "string" ? data.status : undefined;
    const url = typeof data.url === "string" ? data.url : undefined;
    const labels = Array.isArray(data.labels) ? data.labels.map(String) : undefined;
    return { tracker: "promag", kind: "task", id, title, url, body, state, labels };
  }
  return { tracker: "promag", kind: "task", id: taskRef, title: taskRef, body: String(data ?? "") };
}
