/**
 * Pagar keras untuk role yang hanya membaca repo (Reviewer).
 *
 * Aturan `Bash(git stash:*)` di `roles.ts` hanya cocok di awal string, jadi `git --no-pager stash`,
 * `env git checkout -- x`, `/usr/bin/git reset`, `bash -c "git commit"`, atau subperintah yang tidak
 * terdaftar (`git bisect`, `git worktree add`) lolos di mode Auto. Di sini setiap bagian rantai perintah
 * dibaca sampai ke perintah sebenarnya, lalu git hanya boleh menjalankan subperintah baca. Perintah lain
 * yang menulis berkas (redirect, `tee`, `cp`, `mv`, `sed -i`, `find -delete`, `rg --pre`) hanya boleh
 * menulis ke folder tugas atau /tmp.
 *
 * Ini bukan sandbox: skrip atau interpreter (`python -c`, `node -e`) tetap tidak terbaca. Tujuannya
 * menutup jalan yang wajar dipakai model saat me-review, di kedua mesin dan di semua mode.
 */
import { basename, isAbsolute, resolve } from "node:path";
import { splitCommand } from "./engines/antigravity/rules.ts";

/** Subperintah git yang hanya membaca. */
export const GIT_READ_SUBCOMMANDS = new Set([
  "annotate",
  "blame",
  "cat-file",
  "count-objects",
  "describe",
  "diff",
  "diff-files",
  "diff-index",
  "diff-tree",
  "for-each-ref",
  "grep",
  "help",
  "log",
  "ls-files",
  "ls-tree",
  "merge-base",
  "name-rev",
  "range-diff",
  "rev-list",
  "rev-parse",
  "shortlog",
  "show",
  "show-ref",
  "status",
  "version",
  "whatchanged",
]);

/** Opsi global git yang mengambil nilai di token berikutnya. */
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--exec-path"]);

/** Opsi git yang bisa menjalankan program atau menulis berkas. */
const GIT_RUNS_PROGRAM = /^(-c|--config-env|--exec-path)(=|$)/;
const GIT_WRITES_FILE = /^(--output|--output-directory)(=|$)|^--ext-diff$/;

/** Kata yang menjalankan perintah berikutnya (`env git …`, `xargs git rm`). */
const WRAPPERS = new Set(["env", "command", "exec", "nohup", "time", "nice", "ionice", "stdbuf", "timeout", "xargs", "sudo", "doas"]);
const WRAPPER_VALUE_OPTIONS = new Set(["-n", "-I", "-i", "-P", "-d", "-s", "-L", "-a", "-E", "-u", "-g", "-k", "-c", "-o", "-e"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);

/** Perintah yang menulis ke argumen path-nya. */
const WRITES_ALL_ARGS = new Set(["mv", "touch", "mkdir", "rmdir", "rm", "chmod", "chown", "truncate", "shred", "unlink", "tee"]);
const WRITES_LAST_ARG = new Set(["cp", "ln", "install", "rsync", "scp"]);

type Words = { words: string[]; redirects: string[] };

/** Pecah satu bagian perintah jadi kata (tanpa kutip) dan target redirect. */
function tokenize(segment: string): Words {
  const words: string[] = [];
  const redirects: string[] = [];
  let current = "";
  let started = false;
  let quote: string | undefined;
  let redirectNext = false;
  const flush = () => {
    if (!started) return;
    if (redirectNext) {
      redirects.push(current);
      redirectNext = false;
    } else {
      words.push(current);
    }
    current = "";
    started = false;
  };
  for (let index = 0; index < segment.length; index += 1) {
    const char = segment[index] ?? "";
    if (quote) {
      if (char === quote) quote = undefined;
      else if (char === "\\" && quote === '"') {
        current += segment[index + 1] ?? "";
        index += 1;
      } else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
      continue;
    }
    if (char === "\\") {
      current += segment[index + 1] ?? "";
      started = true;
      index += 1;
      continue;
    }
    if (/\s/.test(char)) {
      flush();
      continue;
    }
    if (char === ">") {
      // `2>`, `&>`: angka/& di depannya bagian dari operator, bukan kata.
      if (/^(\d+|&)$/.test(current)) {
        current = "";
        started = false;
      } else flush();
      if (segment[index + 1] === ">") index += 1;
      if (segment[index + 1] === "&") {
        // `>&2`: menyalin deskriptor, bukan berkas.
        index += 1;
        while (/\d/.test(segment[index + 1] ?? "")) index += 1;
        continue;
      }
      redirectNext = true;
      continue;
    }
    current += char;
    started = true;
  }
  flush();
  return { words, redirects };
}

/** Isi substitusi `$( … )` dan backtick, supaya perintah di dalamnya ikut dinilai. */
function substitutions(command: string): string[] | "nested" {
  const found: string[] = [];
  for (const match of command.matchAll(/`([^`]*)`/g)) found.push(match[1] ?? "");
  let rest = command.replace(/`[^`]*`/g, " ");
  for (;;) {
    // `$( … )`, juga `<( … )` / `>( … )` (mis. `diff <(git show a:x) <(git show b:x)`).
    const match = /[$<>]\(([^()]*)\)/.exec(rest);
    if (!match) break;
    found.push(match[1] ?? "");
    rest = rest.slice(0, match.index) + " " + rest.slice(match.index + match[0].length);
  }
  return /[$<>]\(/.test(rest) ? "nested" : found;
}

type Context = { workspaceDir: string; taskDir?: string };

function safeTarget(target: string, cwd: string, ctx: Context): boolean {
  if (/^&?\d*$/.test(target) || target === "-") return true;
  if (target.startsWith("~") || target.includes("$")) return false;
  const path = isAbsolute(target) ? resolve(target) : resolve(cwd, target);
  if (["/dev/null", "/dev/stdout", "/dev/stderr"].includes(path)) return true;
  const inside = (root: string | undefined) => {
    if (!root) return false;
    const base = resolve(root);
    return path === base || path.startsWith(`${base}/`);
  };
  // Folder tugas bisa berada di dalam workspace (project AI Team sendiri), dan workspace bisa berada di /tmp:
  // urutannya folder tugas → workspace (tolak) → /tmp.
  if (inside(ctx.taskDir)) return true;
  if (inside(ctx.workspaceDir)) return false;
  return inside("/tmp");
}

function gitReason(args: string[]): string | undefined {
  let index = 0;
  while (index < args.length && (args[index] ?? "").startsWith("-")) {
    const option = args[index] ?? "";
    if (GIT_RUNS_PROGRAM.test(option)) return `opsi git ${option.split("=")[0]} bisa menjalankan program`;
    index += GIT_VALUE_OPTIONS.has(option) ? 2 : 1;
  }
  const sub = args[index];
  if (sub === undefined) return undefined;
  const rest = args.slice(index + 1);
  if (rest.some((arg) => GIT_WRITES_FILE.test(arg))) return `git ${sub} dengan --output/--ext-diff menulis berkas atau menjalankan program`;
  if (GIT_READ_SUBCOMMANDS.has(sub)) {
    if (sub === "grep" && rest.some((arg) => /^(-O|--open-files-in-pager)/.test(arg))) return "git grep -O menjalankan program";
    return undefined;
  }
  if (sub === "stash" && ["list", "show"].includes(rest[0] ?? "")) return undefined;
  if ((sub === "branch" || sub === "tag") && listsOnly(sub, rest)) return undefined;
  if (sub === "worktree" && rest[0] === "list") return undefined;
  if (sub === "remote" && rest.every((arg) => arg === "-v" || arg === "--verbose")) return undefined;
  return `git ${sub} bisa mengubah working tree, index, branch, atau remote — Reviewer hanya menjalankan git baca`;
}

/** `git branch`/`git tag` yang hanya mendaftar. */
function listsOnly(sub: "branch" | "tag", args: string[]): boolean {
  // `-a` mendaftar semua branch, tapi di `git tag` artinya membuat tag beranotasi.
  const listing = args.some((arg) =>
    /^(-l|--list|-r|--remotes|--contains|--no-contains|--merged|--no-merged|--points-at|--show-current)$/.test(arg) ||
    (sub === "branch" && /^(-a|--all)$/.test(arg)),
  );
  const changes = args.some(
    (arg) =>
      /^(-d|-D|-m|-M|-c|-C|-f|-u|-s|-e|--delete|--move|--copy|--force|--set-upstream-to|--unset-upstream|--edit-description|--track|--no-track|--annotate|--sign)/.test(arg) ||
      (sub === "tag" && arg === "-a"),
  );
  const positional = args.some((arg) => !arg.startsWith("-"));
  return !changes && (!positional || listing);
}

function segmentReason(segment: string, cwd: { dir: string }, ctx: Context, depth: number): string | undefined {
  const { words, redirects } = tokenize(segment);
  for (const target of redirects) {
    if (!safeTarget(target, cwd.dir, ctx)) return `redirect menulis ke ${target}; Reviewer hanya menulis di folder tugas`;
  }
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      index += 1;
      continue;
    }
    if (!WRAPPERS.has(basename(word))) break;
    const wrapper = basename(word);
    index += 1;
    while (index < words.length) {
      const next = words[index] ?? "";
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(next)) index += 1;
      else if (next.startsWith("-")) index += WRAPPER_VALUE_OPTIONS.has(next) ? 2 : 1;
      else if (wrapper === "timeout" && /^\d/.test(next)) index += 1;
      else break;
    }
  }
  const head = words[index];
  if (head === undefined) return undefined;
  const command = basename(head);
  const args = words.slice(index + 1);

  if (command === "cd") {
    const target = args[0];
    if (target && !target.startsWith("-")) cwd.dir = isAbsolute(target) ? resolve(target) : resolve(cwd.dir, target);
    return undefined;
  }
  if (command === "git") return gitReason(args);
  if (command === "gh") return "gh menghubungi GitHub; Reviewer hanya me-review repo lokal";
  if (SHELLS.has(command) || command === "eval") {
    const flag = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/.test(arg));
    const body = command === "eval" ? args.join(" ") : flag >= 0 ? args[flag + 1] : undefined;
    return body === undefined ? undefined : reason(body, cwd.dir, ctx, depth + 1);
  }
  if (command === "rg" && args.some((arg) => /^--pre(-glob)?(=|$)/.test(arg))) return "rg --pre menjalankan program pada setiap berkas";
  if (command === "find" && args.some((arg) => /^-(delete|exec|execdir|ok|okdir|fprint\w*|fls)$/.test(arg))) {
    return "find dengan -delete/-exec mengubah berkas atau menjalankan program";
  }
  if ((command === "sed" || command === "perl") && args.some((arg) => /^-[a-zA-Z]*i/.test(arg) || arg.startsWith("--in-place"))) {
    return `${command} -i menyunting berkas di tempat`;
  }
  if (command === "patch" && !args.includes("--dry-run")) return "patch mengubah berkas";
  const paths = args.filter((arg) => !arg.startsWith("-"));
  const written = WRITES_ALL_ARGS.has(command) ? paths : WRITES_LAST_ARG.has(command) ? paths.slice(-1) : [];
  const unsafe = written.find((path) => !safeTarget(path, cwd.dir, ctx));
  if (unsafe !== undefined) return `${command} mengubah ${unsafe}; Reviewer hanya menulis di folder tugas`;
  return undefined;
}

function reason(command: string, cwd: string, ctx: Context, depth: number): string | undefined {
  if (depth > 4) return "perintah bertingkat terlalu dalam untuk dinilai";
  const inner = substitutions(command);
  if (inner === "nested") return "substitusi perintah bertingkat tidak bisa dinilai";
  for (const part of inner) {
    const found = reason(part, cwd, ctx, depth + 1);
    if (found) return found;
  }
  const state = { dir: cwd };
  // `cmd &` (latar belakang) juga memisahkan perintah; `&&`, `2>&1`, dan `&>` tidak.
  for (const segment of splitCommand(command.replace(/(^|[^&>])&(?![&>])/g, "$1;"))) {
    const found = segmentReason(segment, state, ctx, depth);
    if (found) return found;
  }
  return undefined;
}

/**
 * Alasan penolakan kalau perintah ini bisa mengubah repo atau berkas di luar folder tugas;
 * `undefined` kalau boleh lanjut ke aturan berikutnya. cwd perintah = workspace.
 */
export function readOnlyRepoReason(command: string, ctx: Context): string | undefined {
  return reason(command, ctx.workspaceDir, ctx, 0);
}
