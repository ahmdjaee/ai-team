import { execFile } from "node:child_process";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { Router } from "express";
import { splitDiff, type DiffFileEntry, type DiffFileMeta, type DiffFileStatus, type DiffSource } from "../../web/lib/splitDiff.ts";
import { workspaceForTask } from "../context.ts";
import { workspaceForProject } from "../projects.ts";

const run = promisify(execFile);

/** Batas file untracked untuk endpoint lama `/workspace/diff`. */
const UNTRACKED_LIMIT = 50;
/** Batas daftar file untracked di ringkasan ringan (`/workspace/diff/summary`). */
const UNTRACKED_SUMMARY_LIMIT = 200;
/** Batas ukuran file untracked yang dihitung barisnya langsung saat ringkasan (256 KB). */
const UNTRACKED_STAT_READ_MAX = 256 * 1024;
/** Batas ukuran file untracked yang boleh di-diff per file (2 MB). */
const FILE_DIFF_MAX_BYTES = 2 * 1024 * 1024;

/** Hash empty tree git standar untuk diff commit pertama (root commit). */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/** Maksimal branch yang dikirim ke pemilih ref UI agar daftar tetap ringkas. */
const REFS_LIMIT = 60;
/** Maksimal commit terakhir yang ditawarkan di pemilih ref UI. */
const COMMITS_LIMIT = 20;

export const workspaceRouter = Router();

/** Validasi nama branch/tag/commit agar tidak pernah bisa menyisipkan flag git (`-…`), range, atau spasi. */
export function isSafeGitRef(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const value = raw.trim();
  if (!value || value.length > 120) return false;
  if (value.startsWith("-") || value.includes("..") || value.includes("@{") || value.endsWith(".lock")) return false;
  if (value.startsWith("/") || value.endsWith("/") || value.includes("//")) return false;
  return /^[A-Za-z0-9._/@^~-]+$/.test(value);
}

async function gitStrict(
  dir: string,
  args: string[],
  maxBuffer = 8 * 1024 * 1024,
): Promise<{ ok: boolean; stdout: string; stderr: string; code?: string }> {
  try {
    const { stdout, stderr } = await run("git", ["-C", dir, ...args], {
      maxBuffer,
      timeout: 15_000,
    });
    return { ok: true, stdout, stderr };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string; code?: string };
    return { ok: false, stdout: err.stdout ?? "", stderr: err.stderr ?? err.message ?? "", code: err.code };
  }
}

async function git(dir: string, args: string[], maxBuffer = 8 * 1024 * 1024): Promise<string> {
  const res = await gitStrict(dir, args, maxBuffer);
  return res.ok ? res.stdout : res.stdout || res.stderr || "";
}

type DiffSpec =
  | { mode: "worktree" }
  | { mode: "compare"; base: string; head?: string; rangeArgs: string[]; label: string; includeUntracked: boolean }
  | { mode: "commit"; commit: string; rangeArgs: string[]; label: string };

async function resolveDiffSpec(
  dir: string,
  params: { base?: unknown; head?: unknown; commit?: unknown },
): Promise<{ spec?: DiffSpec; error?: string }> {
  const rawCommit = typeof params.commit === "string" ? params.commit.trim() : "";
  const rawBase = typeof params.base === "string" ? params.base.trim() : "";
  const rawHead = typeof params.head === "string" ? params.head.trim() : "";

  if (rawCommit) {
    if (!isSafeGitRef(rawCommit)) return { error: "commit tidak valid" };
    const verified = await gitStrict(dir, ["rev-parse", "--verify", `${rawCommit}^{commit}`]);
    if (!verified.ok) return { error: `commit “${rawCommit}” tidak ditemukan` };
    const sha = verified.stdout.trim();
    const parent = await gitStrict(dir, ["rev-parse", "--verify", `${sha}^`]);
    const from = parent.ok ? parent.stdout.trim() : EMPTY_TREE;
    return {
      spec: { mode: "commit", commit: rawCommit, rangeArgs: [from, sha], label: `commit ${sha.slice(0, 7)}` },
    };
  }

  if (rawBase) {
    if (!isSafeGitRef(rawBase)) return { error: "ref basis tidak valid" };
    const baseOk = await gitStrict(dir, ["rev-parse", "--verify", `${rawBase}^{commit}`]);
    if (!baseOk.ok) return { error: `ref basis “${rawBase}” tidak ditemukan` };

    if (rawHead) {
      if (!isSafeGitRef(rawHead)) return { error: "ref target tidak valid" };
      const headOk = await gitStrict(dir, ["rev-parse", "--verify", `${rawHead}^{commit}`]);
      if (!headOk.ok) return { error: `ref target “${rawHead}” tidak ditemukan` };
      const mb = await gitStrict(dir, ["merge-base", rawBase, rawHead]);
      const from = mb.ok && mb.stdout.trim() ? mb.stdout.trim() : rawBase;
      return {
        spec: {
          mode: "compare",
          base: rawBase,
          head: rawHead,
          rangeArgs: [from, rawHead],
          label: `${rawBase} … ${rawHead}`,
          includeUntracked: false,
        },
      };
    }

    const mb = await gitStrict(dir, ["merge-base", rawBase, "HEAD"]);
    const from = mb.ok && mb.stdout.trim() ? mb.stdout.trim() : rawBase;
    return {
      spec: {
        mode: "compare",
        base: rawBase,
        rangeArgs: [from],
        label: `vs ${rawBase}`,
        includeUntracked: true,
      },
    };
  }

  return { spec: { mode: "worktree" } };
}

/**
 * Gabungkan keluaran `git diff --name-status -M -z` dan `git diff --numstat -M -z`
 * menjadi daftar metadata file tanpa membaca isi patch sama sekali.
 */
export function parseGitSummary(nameStatusRaw: string, numstatRaw: string, source: DiffSource): DiffFileMeta[] {
  const statusByPath = new Map<string, { status: DiffFileStatus; oldPath?: string }>();
  if (nameStatusRaw) {
    const tokens = nameStatusRaw.split("\0");
    for (let i = 0; i < tokens.length; ) {
      const code = tokens[i++];
      if (!code) break;
      const letter = code[0];
      if (letter === "R" || letter === "C") {
        const oldPath = tokens[i++] ?? "";
        const newPath = tokens[i++] ?? "";
        if (newPath) statusByPath.set(newPath, { status: letter === "R" ? "R" : "A", oldPath });
      } else {
        const path = tokens[i++] ?? "";
        if (!path) continue;
        const status: DiffFileStatus = letter === "A" ? "A" : letter === "D" ? "D" : "M";
        statusByPath.set(path, { status });
      }
    }
  }

  const files: DiffFileMeta[] = [];
  if (numstatRaw) {
    const tokens = numstatRaw.split("\0");
    for (let i = 0; i < tokens.length; ) {
      const record = tokens[i++];
      if (!record) break;
      const firstTab = record.indexOf("\t");
      const secondTab = firstTab >= 0 ? record.indexOf("\t", firstTab + 1) : -1;
      if (firstTab < 0 || secondTab < 0) continue;
      const addStr = record.slice(0, firstTab);
      const delStr = record.slice(firstTab + 1, secondTab);
      const rest = record.slice(secondTab + 1);
      let path = rest;
      let oldPath: string | undefined;
      // Pada rename `-M -z`, path kosong setelah tab kedua dan diikuti `\0oldPath\0newPath\0`.
      if (rest === "") {
        oldPath = tokens[i++] ?? "";
        path = tokens[i++] ?? "";
      }
      if (!path) continue;
      const info = statusByPath.get(path);
      const binary = addStr === "-" || delStr === "-";
      const additions = binary ? 0 : Number.parseInt(addStr, 10) || 0;
      const deletions = binary ? 0 : Number.parseInt(delStr, 10) || 0;
      files.push({
        key: `${source}:${path}`,
        path,
        oldPath: info?.oldPath ?? oldPath,
        status: info?.status ?? (oldPath ? "R" : "M"),
        source,
        additions,
        deletions,
        binary,
      });
    }
  }
  return files;
}

/** Inspeksi ringan file untracked: cek biner & hitung baris cepat tanpa spawn proses git. */
function inspectUntracked(dir: string, relPath: string): DiffFileMeta {
  const base: DiffFileMeta = {
    key: `untracked:${relPath}`,
    path: relPath,
    status: "U",
    source: "untracked",
    additions: 0,
    deletions: 0,
    binary: false,
  };
  try {
    const full = safeRepoFile(dir, relPath);
    if (!full) return base;
    const st = statSync(full);
    if (!st.isFile()) return base;
    if (st.size === 0) return base;
    const sampleSize = Math.min(st.size, st.size <= UNTRACKED_STAT_READ_MAX ? st.size : 8192);
    const buf = Buffer.allocUnsafe(sampleSize);
    const fd = openSync(full, "r");
    let read = 0;
    try {
      read = readSync(fd, buf, 0, sampleSize, 0);
    } finally {
      closeSync(fd);
    }
    const slice = buf.subarray(0, read);
    const probeLen = Math.min(read, 8192);
    if (slice.subarray(0, probeLen).includes(0)) {
      return { ...base, binary: true };
    }
    if (st.size <= UNTRACKED_STAT_READ_MAX) {
      let lines = 0;
      for (let i = 0; i < read; i++) {
        if (slice[i] === 10) lines++;
      }
      if (read > 0 && slice[read - 1] !== 10) lines++;
      return { ...base, additions: lines };
    }
    return { ...base, tooLargeBytes: st.size };
  } catch {
    return base;
  }
}

/** Pastikan path relatif berada di dalam folder repo (mencegah path traversal). */
export function safeRepoFile(dir: string, rawPath: string): string | undefined {
  if (!rawPath || rawPath.includes("\0")) return undefined;
  const full = resolve(dir, rawPath);
  const rel = relative(dir, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return undefined;
  return full;
}

/** Tentukan folder git yang diinspeksi: worktree/workspace tugas bila `?task=` diisi, selain itu workspace project. */
function resolveDiffDir(query: Record<string, unknown>): string {
  const taskId = typeof query.task === "string" ? query.task.trim() : "";
  if (taskId) return workspaceForTask(taskId);
  return workspaceForProject(typeof query.project === "string" ? query.project : undefined);
}

/** Daftar branch lokal/remote & commit terakhir untuk pemilih perbandingan tab Diff (read-only). */
workspaceRouter.get("/workspace/refs", async (req, res) => {
  const dir = resolveDiffDir(req.query as Record<string, unknown>);
  const isRepo = (await git(dir, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  if (!isRepo) {
    res.json({ isRepo: false, dir, branch: "", branches: [], commits: [] });
    return;
  }
  const [branchRaw, refsRaw, logRaw] = await Promise.all([
    git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]),
    git(dir, [
      "for-each-ref",
      "--sort=-committerdate",
      "--format=%(refname:short)%09%(refname)%09%(objectname:short)%09%(subject)",
      "refs/heads",
      "refs/remotes",
    ]),
    git(dir, ["log", "-n", String(COMMITS_LIMIT), "--format=%h%x09%s%x09%cr"]),
  ]);

  const branches: Array<{ name: string; kind: "local" | "remote"; hash: string; subject: string }> = [];
  for (const line of refsRaw.split("\n")) {
    if (!line.trim()) continue;
    const [name = "", fullRef = "", hash = "", subject = ""] = line.split("\t");
    if (!name || name.endsWith("/HEAD") || fullRef.endsWith("/HEAD")) continue;
    branches.push({
      name,
      kind: fullRef.startsWith("refs/remotes/") ? "remote" : "local",
      hash,
      subject,
    });
    if (branches.length >= REFS_LIMIT) break;
  }

  const commits: Array<{ hash: string; subject: string; age: string }> = [];
  for (const line of logRaw.split("\n")) {
    if (!line.trim()) continue;
    const [hash = "", subject = "", age = ""] = line.split("\t");
    if (!hash) continue;
    commits.push({ hash, subject, age });
  }

  res.json({
    isRepo: true,
    dir,
    branch: branchRaw.trim(),
    branches,
    commits,
  });
});

/** Ringkasan ringan daftar file berubah — mendukung working tree, perbandingan ref/branch, atau satu commit. */
workspaceRouter.get("/workspace/diff/summary", async (req, res) => {
  const dir = resolveDiffDir(req.query as Record<string, unknown>);
  const isRepo = (await git(dir, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  if (!isRepo) {
    res.json({ isRepo: false, dir, branch: "", mode: "worktree", files: [] });
    return;
  }
  const resolved = await resolveDiffSpec(dir, {
    base: req.query.base,
    head: req.query.head,
    commit: req.query.commit,
  });
  if (resolved.error || !resolved.spec) {
    res.status(400).json({ error: resolved.error ?? "parameter diff tidak valid" });
    return;
  }
  const { spec } = resolved;

  if (spec.mode === "worktree") {
    const [branch, stagedNs, stagedNum, unstagedNs, unstagedNum, untrackedRaw] = await Promise.all([
      git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]),
      git(dir, ["diff", "--staged", "--name-status", "-M", "-z"]),
      git(dir, ["diff", "--staged", "--numstat", "-M", "-z"]),
      git(dir, ["diff", "--name-status", "-M", "-z"]),
      git(dir, ["diff", "--numstat", "-M", "-z"]),
      git(dir, ["ls-files", "--others", "--exclude-standard", "-z"]),
    ]);
    const allUntracked = untrackedRaw ? untrackedRaw.split("\0").filter(Boolean) : [];
    const untrackedShown = allUntracked.slice(0, UNTRACKED_SUMMARY_LIMIT).map((file) => inspectUntracked(dir, file));
    const files: DiffFileMeta[] = [
      ...parseGitSummary(stagedNs, stagedNum, "staged"),
      ...parseGitSummary(unstagedNs, unstagedNum, "unstaged"),
      ...untrackedShown,
    ];
    const truncatedUntracked = Math.max(0, allUntracked.length - untrackedShown.length);
    res.json({
      isRepo: true,
      dir,
      branch: branch.trim(),
      mode: "worktree",
      files,
      ...(truncatedUntracked > 0 ? { truncatedUntracked } : {}),
    });
    return;
  }

  const source: DiffSource = spec.mode === "commit" ? "commit" : "compare";
  const includeUntracked = spec.mode === "compare" && spec.includeUntracked;
  const [branch, ns, num, untrackedRaw] = await Promise.all([
    git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]),
    git(dir, ["diff", "--name-status", "-M", "-z", ...spec.rangeArgs]),
    git(dir, ["diff", "--numstat", "-M", "-z", ...spec.rangeArgs]),
    includeUntracked ? git(dir, ["ls-files", "--others", "--exclude-standard", "-z"]) : Promise.resolve(""),
  ]);
  const allUntracked = untrackedRaw ? untrackedRaw.split("\0").filter(Boolean) : [];
  const untrackedShown = allUntracked.slice(0, UNTRACKED_SUMMARY_LIMIT).map((file) => inspectUntracked(dir, file));
  const files: DiffFileMeta[] = [...parseGitSummary(ns, num, source), ...untrackedShown];
  const truncatedUntracked = Math.max(0, allUntracked.length - untrackedShown.length);
  res.json({
    isRepo: true,
    dir,
    branch: branch.trim(),
    mode: spec.mode,
    compareLabel: spec.label,
    files,
    ...(truncatedUntracked > 0 ? { truncatedUntracked } : {}),
  });
});

/** Ambil patch satu file saja saat kartu dibuka/terlihat di viewport. */
workspaceRouter.get("/workspace/diff/file", async (req, res) => {
  const dir = resolveDiffDir(req.query as Record<string, unknown>);
  const source = typeof req.query.source === "string" ? (req.query.source as DiffSource) : undefined;
  const path = typeof req.query.path === "string" ? req.query.path : "";
  const oldPath = typeof req.query.oldPath === "string" && req.query.oldPath ? req.query.oldPath : undefined;

  if (
    source !== "staged" &&
    source !== "unstaged" &&
    source !== "untracked" &&
    source !== "compare" &&
    source !== "commit"
  ) {
    res.status(400).json({ error: "source tidak valid" });
    return;
  }
  const fullPath = safeRepoFile(dir, path);
  if (!fullPath || (oldPath && !safeRepoFile(dir, oldPath))) {
    res.status(400).json({ error: "path tidak valid" });
    return;
  }
  const isRepo = (await git(dir, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  if (!isRepo) {
    res.status(404).json({ error: "bukan repositori git" });
    return;
  }

  if (source === "untracked") {
    try {
      const st = statSync(fullPath);
      if (st.size > FILE_DIFF_MAX_BYTES) {
        const entry: DiffFileEntry = {
          key: `untracked:${path}`,
          path,
          status: "U",
          source: "untracked",
          additions: 0,
          deletions: 0,
          binary: false,
          hunks: [],
          lineCount: 0,
          tooLargeBytes: st.size,
        };
        res.json({ entry });
        return;
      }
    } catch {
      res.status(404).json({ error: "file tidak ditemukan" });
      return;
    }
    const raw = await git(dir, ["diff", "--no-index", "--", "/dev/null", path], FILE_DIFF_MAX_BYTES * 2);
    const entry = splitDiff(raw, "untracked")[0] ?? null;
    res.json({ entry });
    return;
  }

  let args: string[];
  if (source === "compare" || source === "commit") {
    const resolved = await resolveDiffSpec(dir, {
      base: req.query.base,
      head: req.query.head,
      commit: req.query.commit,
    });
    if (resolved.error || !resolved.spec || resolved.spec.mode === "worktree") {
      res.status(400).json({ error: resolved.error ?? "parameter perbandingan diff wajib diisi" });
      return;
    }
    args = ["diff", "-M", ...resolved.spec.rangeArgs, "--"];
  } else {
    args = source === "staged" ? ["diff", "--staged", "-M", "--"] : ["diff", "-M", "--"];
  }
  if (oldPath) args.push(`:(top,literal)${oldPath}`);
  args.push(`:(top,literal)${path}`);
  try {
    const { stdout } = await run("git", ["-C", dir, ...args], {
      maxBuffer: FILE_DIFF_MAX_BYTES * 2,
      timeout: 15_000,
    });
    const entry = splitDiff(stdout, source)[0] ?? null;
    res.json({ entry });
  } catch (error) {
    const err = error as { code?: string; stdout?: string };
    if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      const entry: DiffFileEntry = {
        key: `${source}:${path}`,
        path,
        oldPath,
        status: oldPath ? "R" : "M",
        source,
        additions: 0,
        deletions: 0,
        binary: false,
        hunks: [],
        lineCount: 0,
        tooLargeBytes: FILE_DIFF_MAX_BYTES * 2,
      };
      res.json({ entry });
      return;
    }
    const entry = splitDiff(err.stdout ?? "", source)[0] ?? null;
    res.json({ entry });
  }
});

/** Endpoint penuh lama — tetap dipertahankan untuk kompatibilitas. */
workspaceRouter.get("/workspace/diff", async (req, res) => {
  // Workspace mengikuti tugas (worktree bila aktif) atau project; tanpa parameter dipakai workspace bawaan.
  const dir = resolveDiffDir(req.query as Record<string, unknown>);
  const isRepo = (await git(dir, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  if (!isRepo) {
    res.json({ isRepo: false, dir, status: "", diff: "", staged: "", unstaged: "", untracked: "", branch: "" });
    return;
  }
  const [status, diff, staged, branch, untrackedList] = await Promise.all([
    git(dir, ["status", "--porcelain=v1"]),
    git(dir, ["diff"]),
    git(dir, ["diff", "--staged"]),
    git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]),
    git(dir, ["ls-files", "--others", "--exclude-standard"]),
  ]);
  // `git diff` tidak menyertakan file baru yang belum dilacak; buat diff-nya satu per satu.
  const untrackedFiles = untrackedList.split("\n").filter(Boolean).slice(0, UNTRACKED_LIMIT);
  const untracked = (
    await Promise.all(untrackedFiles.map((file) => git(dir, ["diff", "--no-index", "--", "/dev/null", file])))
  ).join("");
  res.json({
    isRepo: true,
    dir,
    status,
    // `diff` (gabungan) dipertahankan agar klien lama tetap jalan.
    diff: `${staged}${diff}`,
    staged,
    unstaged: diff,
    untracked,
    branch: branch.trim(),
  });
});
