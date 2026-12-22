import { execFile } from "node:child_process";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { Router } from "express";
import { splitDiff, type DiffFileEntry, type DiffFileMeta, type DiffFileStatus, type DiffSource } from "../../web/lib/splitDiff.ts";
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

export const workspaceRouter = Router();

async function git(dir: string, args: string[], maxBuffer = 8 * 1024 * 1024): Promise<string> {
  try {
    const { stdout } = await run("git", ["-C", dir, ...args], {
      maxBuffer,
      timeout: 15_000,
    });
    return stdout;
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return err.stdout || err.stderr || err.message || "";
  }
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

/** Ringkasan ringan daftar file berubah — ~100x lebih kecil dari `/workspace/diff` penuh. */
workspaceRouter.get("/workspace/diff/summary", async (req, res) => {
  const dir = workspaceForProject(typeof req.query.project === "string" ? req.query.project : undefined);
  const isRepo = (await git(dir, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  if (!isRepo) {
    res.json({ isRepo: false, dir, branch: "", files: [] });
    return;
  }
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
    files,
    ...(truncatedUntracked > 0 ? { truncatedUntracked } : {}),
  });
});

/** Ambil patch satu file saja saat kartu dibuka/terlihat di viewport. */
workspaceRouter.get("/workspace/diff/file", async (req, res) => {
  const dir = workspaceForProject(typeof req.query.project === "string" ? req.query.project : undefined);
  const source = typeof req.query.source === "string" ? (req.query.source as DiffSource) : undefined;
  const path = typeof req.query.path === "string" ? req.query.path : "";
  const oldPath = typeof req.query.oldPath === "string" && req.query.oldPath ? req.query.oldPath : undefined;

  if (source !== "staged" && source !== "unstaged" && source !== "untracked") {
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

  const args = source === "staged" ? ["diff", "--staged", "-M", "--"] : ["diff", "-M", "--"];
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
  // Workspace mengikuti project; tanpa parameter dipakai workspace bawaan.
  const dir = workspaceForProject(typeof req.query.project === "string" ? req.query.project : undefined);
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
