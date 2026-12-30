/**
 * Git Worktree terisolasi per tugas & Auto-Checkpoint Rollback (`git write-tree`).
 *
 * - Mode Worktree: membuat branch `ai-team/<taskId>` di `data/worktrees/<taskId>`, sehingga
 *   dua tugas Engineer/DevOps pada project yang sama dapat berjalan paralel tanpa mengotori
 *   working tree utama pemilik.
 * - Auto-Checkpoint: menangkap snapshot tracked + staged + unstaged + untracked ke dalam
 *   git tree object menggunakan `GIT_INDEX_FILE` sementara (index asli repo tidak disentuh).
 *   Restore hanya menghapus file tambahan yang tercatat di diff snapshot — file terabaikan
 *   seperti `node_modules/` dan `.env` tidak pernah tersentuh.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { CONFIG } from "./config.ts";
import type { TaskCheckpoint, TaskWorktree } from "./tasks.ts";
import type { RoleId } from "./types.ts";

const exec = promisify(execFile);

/** Batas checkpoint yang disimpan di task.json per tugas. */
export const MAX_TASK_CHECKPOINTS = 15;

async function runGit(
  dir: string,
  args: string[],
  extraEnv?: Record<string, string>,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await exec("git", ["-C", dir, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 30_000,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
    return { ok: true, stdout, stderr };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return { ok: false, stdout: err.stdout ?? "", stderr: err.stderr ?? err.message ?? "" };
  }
}

export async function isGitRepo(dir: string): Promise<boolean> {
  if (!dir || !existsSync(dir)) return false;
  const res = await runGit(dir, ["rev-parse", "--is-inside-work-tree"]);
  return res.ok && res.stdout.trim() === "true";
}

function safeBranchSlug(taskId: string): string {
  return taskId.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "task";
}

async function branchExists(repoDir: string, branch: string): Promise<boolean> {
  const res = await runGit(repoDir, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
  return res.ok;
}

/** Buat worktree & branch terpisah (`ai-team/<id>`) dari HEAD repositori saat ini. */
export async function createTaskWorktree(taskId: string, repoDir: string): Promise<TaskWorktree> {
  if (!(await isGitRepo(repoDir))) {
    throw new Error(`Folder workspace (${repoDir}) bukan repositori git — mode worktree membutuhkan repo git.`);
  }
  const headRes = await runGit(repoDir, ["rev-parse", "--verify", "HEAD"]);
  if (!headRes.ok) {
    throw new Error("Repositori git belum memiliki commit awal (HEAD tidak ditemukan).");
  }
  const baseSha = headRes.stdout.trim();
  const branchRes = await runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const baseBranch = branchRes.ok && branchRes.stdout.trim() && branchRes.stdout.trim() !== "HEAD" ? branchRes.stdout.trim() : baseSha.slice(0, 7);

  const slug = safeBranchSlug(taskId);
  let branch = `ai-team/${slug}`;
  for (let n = 2; await branchExists(repoDir, branch); n += 1) {
    branch = `ai-team/${slug}-${n}`;
  }

  mkdirSync(CONFIG.worktreesDir, { recursive: true });
  let wtPath = join(CONFIG.worktreesDir, slug);
  for (let n = 2; existsSync(wtPath); n += 1) {
    wtPath = join(CONFIG.worktreesDir, `${slug}-${n}`);
  }

  const addRes = await runGit(repoDir, ["worktree", "add", "-b", branch, wtPath, "HEAD"]);
  if (!addRes.ok) {
    throw new Error(`Gagal membuat git worktree: ${(addRes.stderr || addRes.stdout).trim()}`);
  }

  return {
    path: resolve(wtPath),
    branch,
    baseBranch,
    baseSha,
    repoDir: resolve(repoDir),
    createdAt: new Date().toISOString(),
  };
}

export type WorktreeStatus = {
  exists: boolean;
  branch: string;
  baseBranch: string;
  path: string;
  dirty: boolean;
  changedFiles: number;
  ahead: number;
  merged: boolean;
  removed: boolean;
};

/** Inspeksi status live worktree: jumlah file berubah (uncommitted) dan commit di depan basis. */
export async function inspectWorktree(wt: TaskWorktree): Promise<WorktreeStatus> {
  const exists = !wt.removedAt && existsSync(wt.path);
  if (!exists) {
    return {
      exists: false,
      branch: wt.branch,
      baseBranch: wt.baseBranch,
      path: wt.path,
      dirty: false,
      changedFiles: 0,
      ahead: 0,
      merged: Boolean(wt.mergedAt),
      removed: Boolean(wt.removedAt) || !exists,
    };
  }
  const [statusRes, aheadRes] = await Promise.all([
    runGit(wt.path, ["status", "--porcelain=v1"]),
    runGit(wt.path, ["rev-list", "--count", `${wt.baseSha}..HEAD`]),
  ]);
  const lines = statusRes.ok ? statusRes.stdout.split("\n").filter((line) => line.trim() !== "") : [];
  const ahead = aheadRes.ok ? Number.parseInt(aheadRes.stdout.trim(), 10) || 0 : 0;
  return {
    exists: true,
    branch: wt.branch,
    baseBranch: wt.baseBranch,
    path: wt.path,
    dirty: lines.length > 0,
    changedFiles: lines.length,
    ahead,
    merged: Boolean(wt.mergedAt),
    removed: false,
  };
}

/**
 * Gabungkan perubahan worktree kembali ke repositori utama dengan pagar keamanan:
 * 1. Perubahan yang belum di-commit di worktree di-commit dulu ke branch worktree agar tidak hilang.
 * 2. Working tree repo utama harus bersih (supaya pekerjaan manual owner tidak tertimpa).
 * 3. Bila terjadi merge conflict, otomatis `git merge --abort` dan mengembalikan pesan error jelas.
 */
export async function mergeTaskWorktree(
  wt: TaskWorktree,
  options: { commitMessage?: string; removeAfter?: boolean } = {},
): Promise<{
  targetBranch: string;
  autoCommitted: boolean;
  mergeCommit?: string;
  removed: boolean;
}> {
  if (wt.removedAt || !existsSync(wt.path)) {
    throw new Error("Folder worktree sudah dihapus dan tidak bisa di-merge.");
  }

  // 1. Pastikan semua perubahan di worktree tersimpan dalam commit di branch worktree.
  const wtStatus = await runGit(wt.path, ["status", "--porcelain=v1"]);
  let autoCommitted = false;
  if (wtStatus.ok && wtStatus.stdout.trim() !== "") {
    const addRes = await runGit(wt.path, ["add", "-A"]);
    if (!addRes.ok) throw new Error(`Gagal staging perubahan worktree: ${addRes.stderr.trim()}`);
    const message = options.commitMessage?.trim() || `chore: apply changes from ${wt.branch}`;
    const commitRes = await runGit(wt.path, ["commit", "-m", message]);
    if (!commitRes.ok) throw new Error(`Gagal commit perubahan worktree: ${(commitRes.stderr || commitRes.stdout).trim()}`);
    autoCommitted = true;
  }

  // Cek apakah memang ada commit yang berbeda terhadap HEAD repo utama.
  const aheadRes = await runGit(wt.repoDir, ["rev-list", "--count", `HEAD..${wt.branch}`]);
  const ahead = aheadRes.ok ? Number.parseInt(aheadRes.stdout.trim(), 10) || 0 : 0;
  if (ahead === 0) {
    throw new Error("Tidak ada perubahan baru di branch worktree untuk digabungkan.");
  }

  // 2. Pastikan working tree utama bersih.
  const mainStatus = await runGit(wt.repoDir, ["status", "--porcelain=v1"]);
  if (!mainStatus.ok) throw new Error(`Gagal memeriksa status repositori utama: ${mainStatus.stderr.trim()}`);
  if (mainStatus.stdout.trim() !== "") {
    throw new Error(
      "Working tree utama memiliki perubahan yang belum di-commit. Commit atau stash dulu di repo utama sebelum merge worktree.",
    );
  }

  const targetBranchRes = await runGit(wt.repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const targetBranch = targetBranchRes.ok ? targetBranchRes.stdout.trim() : wt.baseBranch;

  // 3. Merge branch worktree ke branch aktif repo utama.
  const mergeRes = await runGit(wt.repoDir, [
    "merge",
    "--no-ff",
    "-m",
    `Merge branch '${wt.branch}' into ${targetBranch}`,
    wt.branch,
  ]);
  if (!mergeRes.ok) {
    await runGit(wt.repoDir, ["merge", "--abort"]);
    throw new Error(
      `Terjadi konflik merge saat menggabungkan ${wt.branch} ke ${targetBranch}. Merge dibatalkan otomatis; selesaikan manual di git bila perlu.`,
    );
  }

  const shaRes = await runGit(wt.repoDir, ["rev-parse", "--short", "HEAD"]);
  const mergeCommit = shaRes.ok ? shaRes.stdout.trim() : undefined;

  let removed = false;
  if (options.removeAfter) {
    await removeTaskWorktree(wt, { deleteBranch: true, force: true });
    removed = true;
  }

  return { targetBranch, autoCommitted, mergeCommit, removed };
}

/**
 * Pekerjaan yang hilang kalau worktree dan branch-nya dihapus: berkas yang belum di-commit, dan commit yang tidak ada di
 * branch atau remote lain (jadi yang sudah di-merge atau di-push tidak dihitung).
 */
export async function unsavedWork(wt: TaskWorktree): Promise<{ files: number; commits: number }> {
  if (wt.removedAt) return { files: 0, commits: 0 };
  const [statusRes, commitsRes] = await Promise.all([
    existsSync(wt.path) ? runGit(wt.path, ["status", "--porcelain=v1"]) : Promise.resolve({ ok: false, stdout: "", stderr: "" }),
    runGit(wt.repoDir, ["rev-list", "--count", `refs/heads/${wt.branch}`, "--not", `--exclude=${wt.branch}`, "--branches", "--remotes"]),
  ]);
  return {
    files: statusRes.ok ? statusRes.stdout.split("\n").filter((line) => line.trim() !== "").length : 0,
    commits: commitsRes.ok ? Number.parseInt(commitsRes.stdout.trim(), 10) || 0 : 0,
  };
}

/** Hapus folder worktree dan (opsional) branch `ai-team/<id>`-nya. */
export async function removeTaskWorktree(
  wt: TaskWorktree,
  options: { deleteBranch?: boolean; force?: boolean } = {},
): Promise<boolean> {
  if (existsSync(wt.path)) {
    const args = ["worktree", "remove", ...(options.force ? ["--force"] : []), wt.path];
    const res = await runGit(wt.repoDir, args);
    if (!res.ok) {
      if (!options.force) {
        throw new Error(`Worktree memiliki perubahan belum di-commit (${(res.stderr || res.stdout).trim()}). Gunakan hapus paksa jika yakin.`);
      }
      rmSync(wt.path, { recursive: true, force: true });
    }
  }
  await runGit(wt.repoDir, ["worktree", "prune"]);
  if (options.deleteBranch && wt.branch.startsWith("ai-team/")) {
    await runGit(wt.repoDir, ["branch", options.force ? "-D" : "-d", wt.branch]);
  }
  return true;
}

// ============================================================
// Auto-Checkpoint Rollback (`git write-tree` lewat temp index)
// ============================================================

async function snapshotWorkingTree(dir: string): Promise<{ tree: string; headSha: string } | undefined> {
  if (!(await isGitRepo(dir))) return undefined;
  const headRes = await runGit(dir, ["rev-parse", "--verify", "HEAD"]);
  if (!headRes.ok) return undefined;
  const headSha = headRes.stdout.trim();

  const tempIndex = join(tmpdir(), `ai-team-cp-${process.pid}-${randomBytes(6).toString("hex")}`);
  const env = { GIT_INDEX_FILE: tempIndex };
  try {
    // Mulai dari HEAD ke index sementara, lalu tambahkan semua perubahan working tree (tracked + untracked non-ignored).
    const readRes = await runGit(dir, ["read-tree", headSha], env);
    if (!readRes.ok) return undefined;
    const addRes = await runGit(dir, ["add", "-A"], env);
    if (!addRes.ok) return undefined;
    const writeRes = await runGit(dir, ["write-tree"], env);
    if (!writeRes.ok) return undefined;
    const tree = writeRes.stdout.trim();
    if (!tree) return undefined;
    return { tree, headSha };
  } finally {
    try {
      if (existsSync(tempIndex)) unlinkSync(tempIndex);
    } catch {
      // abaikan
    }
  }
}

/** Tangkap snapshot kondisi folder kerja sebelum turn agen dimulai. Mengembalikan undefined jika bukan repo git. */
export async function captureCheckpoint(
  dir: string,
  meta: { role: RoleId; label: string },
): Promise<TaskCheckpoint | undefined> {
  const snap = await snapshotWorkingTree(dir);
  if (!snap) return undefined;
  return {
    id: `cp_${randomBytes(4).toString("hex")}`,
    tree: snap.tree,
    headSha: snap.headSha,
    dir: resolve(dir),
    role: meta.role,
    label: meta.label,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Kembalikan working tree ke snapshot checkpoint secara aman:
 * 1. Ambil checkpoint cadangan dari keadaan sekarang dulu (sehingga rollback pun bisa dibatalkan).
 * 2. Hapus hanya berkas yang baru muncul setelah checkpoint (mengikuti git diff antar tree, sehingga
 *    berkas terabaikan seperti `node_modules/` dan `.env` tidak pernah disentuh).
 * 3. Pulihkan seluruh berkas dari tree checkpoint, lalu sejajarkan index git ke HEAD.
 */
export async function restoreCheckpoint(
  dir: string,
  checkpoint: TaskCheckpoint,
): Promise<{ backup?: TaskCheckpoint; removedFiles: number }> {
  if (!(await isGitRepo(dir))) {
    throw new Error("Folder kerja bukan repositori git.");
  }
  const verify = await runGit(dir, ["cat-file", "-t", checkpoint.tree]);
  if (!verify.ok || verify.stdout.trim() !== "tree") {
    throw new Error("Snapshot checkpoint sudah tidak ada di penyimpanan objek git (mungkin sudah dibersihkan git gc).");
  }

  // 1. Cadangkan keadaan terkini sebelum memulihkan.
  const backup = await captureCheckpoint(dir, {
    role: checkpoint.role,
    label: `Sebelum rollback ke “${checkpoint.label}”`,
  });

  // 2. Temukan berkas yang ditambahkan sejak checkpoint (status 'A' dari checkpoint.tree → backup.tree).
  let removedFiles = 0;
  if (backup && backup.tree !== checkpoint.tree) {
    const addedRes = await runGit(dir, ["diff-tree", "-r", "--diff-filter=A", "--name-only", "-z", checkpoint.tree, backup.tree]);
    if (addedRes.ok && addedRes.stdout) {
      const root = resolve(dir);
      for (const rel of addedRes.stdout.split("\0").filter(Boolean)) {
        const abs = resolve(root, rel);
        if (!abs.startsWith(`${root}/`)) continue;
        try {
          if (existsSync(abs)) {
            rmSync(abs, { force: true });
            removedFiles += 1;
          }
        } catch {
          // lanjutkan file berikutnya
        }
      }
    }
  }

  // 3. Tulis ulang seluruh berkas dari tree checkpoint melalui index sementara agar .git/index asli tetap bersih terhadap HEAD.
  const tempIndex = join(tmpdir(), `ai-team-restore-${process.pid}-${randomBytes(6).toString("hex")}`);
  const env = { GIT_INDEX_FILE: tempIndex };
  try {
    const readRes = await runGit(dir, ["read-tree", checkpoint.tree], env);
    if (!readRes.ok) throw new Error(`Gagal membaca tree checkpoint: ${readRes.stderr.trim()}`);
    const coRes = await runGit(dir, ["checkout-index", "-a", "-f"], env);
    if (!coRes.ok) throw new Error(`Gagal memulihkan berkas checkpoint: ${coRes.stderr.trim()}`);
  } finally {
    try {
      if (existsSync(tempIndex)) unlinkSync(tempIndex);
    } catch {
      // abaikan
    }
  }

  // Sejajarkan index asli dengan HEAD supaya `git status` & Diff mencerminkan working tree hasil restore secara akurat.
  await runGit(dir, ["reset", "--mixed", "HEAD"]);
  return { backup, removedFiles };
}
