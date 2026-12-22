/** Uji pemecah diff, parser Unified/Split, word-diff, tokenizer, dan endpoint diff lazy: bun run check:diff */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { inlineWordDiff, parseUnifiedRows, toSplitRows } from "../web/lib/diffParser.ts";
import { initialExpandedKeys, splitDiff, summarize, type DiffFileEntry } from "../web/lib/splitDiff.ts";
import { detectLang, mergeDiffAndSyntax, tokenizeLine } from "../web/lib/syntax.ts";

const modified = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 one
-two
+TWO
+three
 four
@@ -10,2 +11,2 @@
 x
-y
+z
`;

const added = `diff --git a/n.ts b/n.ts
new file mode 100644
index 0..1
--- /dev/null
+++ b/n.ts
@@ -0,0 +1,2 @@
+a
+b
`;

const deleted = `diff --git a/d.ts b/d.ts
deleted file mode 100644
index 1..0
--- a/d.ts
+++ /dev/null
@@ -1 +0,0 @@
-a
`;

const renamePure = `diff --git a/old.ts b/new.ts
similarity index 100%
rename from old.ts
rename to new.ts
`;

const renameChanged = `diff --git a/old.ts b/new.ts
similarity index 80%
rename from old.ts
rename to new.ts
--- a/old.ts
+++ b/new.ts
@@ -1 +1 @@
-a
+b
`;

const binary = `diff --git a/logo.png b/logo.png
index 1..2 100644
Binary files a/logo.png and b/logo.png differ
`;

const tricky = `diff --git a/x.md b/x.md
index 1..2 100644
--- a/x.md
+++ b/x.md
@@ -1,2 +1,2 @@
----
+---
-end
\\ No newline at end of file
+end!
`;

const second = `diff --git a/b.ts b/b.ts
index 1..2 100644
--- a/b.ts
+++ b/b.ts
@@ -1 +1 @@
-a
+b
`;

const modifiedStaged = splitDiff(modified, "staged");
const files = [...modifiedStaged, ...splitDiff(modified, "unstaged")];

type Case = [name: string, ok: boolean];
const CASES: Case[] = [
  ["path, status, tambah/hapus", (() => {
    const f = splitDiff(modified, "unstaged")[0];
    return f?.path === "src/a.ts" && f.status === "M" && f.additions === 3 && f.deletions === 2;
  })()],
  ["patch disimpan mulai dari baris ---", splitDiff(modified, "unstaged")[0]?.hunks[0]?.startsWith("--- a/src/a.ts\n+++ b/src/a.ts\n@@") === true],
  ["dua file jadi dua entri", splitDiff(`${modified}${second}`, "staged").map((f) => f.path).join() === "src/a.ts,b.ts"],
  ["file baru = A", splitDiff(added, "staged")[0]?.status === "A" && splitDiff(added, "staged")[0]?.additions === 2],
  ["file belum dilacak = U", splitDiff(added, "untracked")[0]?.status === "U"],
  ["file terhapus = D, path dari sisi lama", (() => {
    const f = splitDiff(deleted, "unstaged")[0];
    return f?.status === "D" && f.path === "d.ts" && f.deletions === 1;
  })()],
  ["rename murni tanpa hunk", (() => {
    const f = splitDiff(renamePure, "staged")[0];
    return f?.status === "R" && f.oldPath === "old.ts" && f.path === "new.ts" && f.hunks.length === 0;
  })()],
  ["rename dengan perubahan", (() => {
    const f = splitDiff(renameChanged, "staged")[0];
    return f?.status === "R" && f.additions === 1 && f.deletions === 1;
  })()],
  ["file biner tanpa hunk", (() => {
    const f = splitDiff(binary, "unstaged")[0];
    return f?.binary === true && f.hunks.length === 0 && f.path === "logo.png";
  })()],
  ["isi berawalan ---/+++ dihitung, 'No newline' diabaikan", (() => {
    const f = splitDiff(tricky, "unstaged")[0];
    return f?.additions === 2 && f.deletions === 2;
  })()],
  ["keluaran kosong tanpa entri", splitDiff("  \n", "staged").length === 0],
  ["summarize menggabung path yang sama", (() => {
    const s = summarize(files);
    return s.files === 1 && s.additions === 6 && s.deletions === 4;
  })()],
  ["initialExpandedKeys membuka semua diff kecil", (() => {
    const small: DiffFileEntry[] = Array.from({ length: 5 }, (_, i) => ({
      key: `unstaged:f${i}.ts`,
      path: `f${i}.ts`,
      status: "M",
      source: "unstaged",
      additions: 10,
      deletions: 5,
      binary: false,
      hunks: [],
      lineCount: 100,
    }));
    return initialExpandedKeys(small).size === 5;
  })()],
  ["initialExpandedKeys membatasi jumlah file awal pada diff ratusan file", (() => {
    const many: DiffFileEntry[] = Array.from({ length: 208 }, (_, i) => ({
      key: `unstaged:f${i}.ts`,
      path: `f${i}.ts`,
      status: "M",
      source: "unstaged",
      additions: 20,
      deletions: 10,
      binary: false,
      hunks: [],
      lineCount: 80,
    }));
    const open = initialExpandedKeys(many);
    return open.size === 12 && open.has("unstaged:f0.ts") && !open.has("unstaged:f12.ts");
  })()],
  ["initialExpandedKeys membatasi total baris tetapi file pertama tetap terbuka", (() => {
    const heavy: DiffFileEntry[] = [
      { key: "unstaged:big.ts", path: "big.ts", status: "M", source: "unstaged", additions: 2500, deletions: 0, binary: false, hunks: [], lineCount: 2500 },
      { key: "unstaged:next.ts", path: "next.ts", status: "M", source: "unstaged", additions: 10, deletions: 0, binary: false, hunks: [], lineCount: 10 },
    ];
    const open = initialExpandedKeys(heavy);
    return open.size === 1 && open.has("unstaged:big.ts") && !open.has("unstaged:next.ts");
  })()],
  ["parseUnifiedRows & toSplitRows memasangkan baris del/add dengan nomor baris benar", (() => {
    const entry = splitDiff(modified, "unstaged")[0]!;
    const unified = parseUnifiedRows(entry.hunks);
    const split = toSplitRows(unified);
    const firstDel = unified.find((r) => r.kind === "del");
    const firstAdd = unified.find((r) => r.kind === "add");
    const pairWithEmpty = split.find((r) => r.kind === "pair" && r.left.kind === "empty" && r.right.kind === "add");
    return (
      unified.filter((r) => r.kind === "hunk").length === 2 &&
      firstDel?.kind === "del" && firstDel.oldNum === 2 && firstDel.pairText === "TWO" &&
      firstAdd?.kind === "add" && firstAdd.newNum === 2 && firstAdd.pairText === "two" &&
      pairWithEmpty !== undefined
    );
  })()],
  ["inlineWordDiff menyorot hanya kata yang berubah dan melewati baris panjang/tak mirip", (() => {
    const { aSpans, bSpans } = inlineWordDiff("const total = count + 1;", "const total = items + 1;");
    const aChanged = aSpans.filter((s) => s.changed).map((s) => s.text).join("");
    const bChanged = bSpans.filter((s) => s.changed).map((s) => s.text).join("");
    const longLine = "a".repeat(700);
    const longRes = inlineWordDiff(longLine, "b" + longLine.slice(1));
    const unrelated = inlineWordDiff("return foo();", "import bar from 'baz';");
    return (
      aChanged === "count" &&
      bChanged === "items" &&
      longRes.aSpans.every((s) => !s.changed) &&
      unrelated.aSpans.every((s) => !s.changed)
    );
  })()],
  ["syntax tokenizer mengenali bahasa, PHP $var, komentar, dan gabung word-diff tanpa hilang karakter", (() => {
    const phpTokens = tokenizeLine("return $user->name; // cek", detectLang("app/User.php"));
    const merged = mergeDiffAndSyntax(phpTokens, [{ text: "return ", changed: false }, { text: "$user", changed: true }, { text: "->name; // cek", changed: false }]);
    return (
      detectLang("src/App.tsx") === "js" &&
      detectLang("Dockerfile") === "sh" &&
      phpTokens.some((t) => t.type === "kw" && t.text === "return") &&
      phpTokens.some((t) => t.type === "var" && t.text === "$user") &&
      phpTokens.some((t) => t.type === "cmt" && t.text.includes("// cek")) &&
      merged.map((s) => s.text).join("") === "return $user->name; // cek" &&
      merged.some((s) => s.changed && s.text === "$user" && s.type === "var")
    );
  })()],
];

// ---------- Uji server summary + per-file diff + validasi path traversal ----------
const sandbox = mkdtempSync(join(tmpdir(), "ai-team-diff-test-"));
const repo = join(sandbox, "repo");
const dataDir = join(sandbox, "data");
process.env.DATA_DIR = dataDir;
process.env.WORKSPACE_DIR = repo;

try {
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["-C", repo, "config", "user.email", "test@local"]);
  execFileSync("git", ["-C", repo, "config", "user.name", "Tester"]);
  writeFileSync(join(repo, "hello.ts"), "export const x = 1;\nexport const y = 2;\n");
  writeFileSync(join(repo, "old name.ts"), "export const renamed = true;\n");
  mkdirSync(join(repo, "apps/web/src"), { recursive: true });
  writeFileSync(join(repo, "apps/web/src/page.ts"), "export const page = 1;\n");
  writeFileSync(join(repo, "apps/web/src/[ID].tsx"), "export const bracket = 1;\n");
  writeFileSync(join(repo, "apps/web/src/D.tsx"), "export const letterD = 1;\n");
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", "init"]);

  // Buat perubahan: unstaged, staged rename, untracked teks, untracked biner, subfolder monorepo & nama file ber-bracket.
  writeFileSync(join(repo, "hello.ts"), "export const x = 42;\nexport const y = 2;\n");
  execFileSync("git", ["-C", repo, "mv", "old name.ts", "new name.ts"]);
  writeFileSync(join(repo, "apps/web/src/page.ts"), "export const page = 99;\n");
  writeFileSync(join(repo, "apps/web/src/[ID].tsx"), "export const bracket = 2;\n");
  writeFileSync(join(repo, "apps/web/src/D.tsx"), "export const letterD = 2;\n");
  writeFileSync(join(repo, "fresh.php"), "<?php\n$a = 1;\n");
  writeFileSync(join(repo, "pic.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

  const { createProject } = await import("../server/projects.ts");
  createProject({ id: "sub-web", name: "Sub Web", workspaceDir: join(repo, "apps/web") });
  const { parseGitSummary, safeRepoFile, workspaceRouter } = await import("../server/routes/workspace.ts");
  CASES.push([
    "safeRepoFile menolak path traversal & path absolut",
    safeRepoFile(repo, "../escape.txt") === undefined &&
      safeRepoFile(repo, "/etc/passwd") === undefined &&
      safeRepoFile(repo, "a\0b") === undefined &&
      safeRepoFile(repo, "hello.ts") === join(repo, "hello.ts"),
  ]);
  CASES.push([
    "parseGitSummary mengurai rename -M -z dan biner",
    (() => {
      const parsed = parseGitSummary("R100\0old.ts\0new.ts\0M\0img.png\0", "0\t0\t\0old.ts\0new.ts\0-\t-\timg.png\0", "staged");
      return (
        parsed.length === 2 &&
        parsed[0]?.status === "R" && parsed[0].oldPath === "old.ts" && parsed[0].path === "new.ts" &&
        parsed[1]?.binary === true && parsed[1].path === "img.png"
      );
    })(),
  ]);

  const app = express();
  app.use("/api", workspaceRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((done) => server.once("listening", done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const sumRes = await fetch(`${base}/api/workspace/diff/summary`);
    const sum = (await sumRes.json()) as { isRepo: boolean; files: Array<{ key: string; status: string; binary: boolean; additions: number }> };
    CASES.push([
      "GET /api/workspace/diff/summary mengembalikan staged rename, unstaged, untracked & biner",
      sumRes.status === 200 &&
        sum.isRepo &&
        sum.files.some((f) => f.key === "staged:new name.ts" && f.status === "R") &&
        sum.files.some((f) => f.key === "unstaged:hello.ts" && f.status === "M" && f.additions === 1) &&
        sum.files.some((f) => f.key === "untracked:fresh.php" && f.status === "U" && f.additions === 2) &&
        sum.files.some((f) => f.key === "untracked:pic.bin" && f.binary === true),
    ]);

    const fileRes = await fetch(`${base}/api/workspace/diff/file?source=unstaged&path=hello.ts`);
    const fileJson = (await fileRes.json()) as { entry: DiffFileEntry | null };
    CASES.push([
      "GET /api/workspace/diff/file mengembalikan hunk satu file saja",
      fileRes.status === 200 && Boolean(fileJson.entry?.hunks[0]?.includes("+export const x = 42;")),
    ]);

    const untRes = await fetch(`${base}/api/workspace/diff/file?source=untracked&path=fresh.php`);
    const untJson = (await untRes.json()) as { entry: DiffFileEntry | null };
    CASES.push([
      "GET /api/workspace/diff/file memuat file untracked secara malas",
      untRes.status === 200 && untJson.entry?.status === "U" && Boolean(untJson.entry.hunks[0]?.includes("+$a = 1;")),
    ]);

    const badRes = await fetch(`${base}/api/workspace/diff/file?source=unstaged&path=../secret.txt`);
    CASES.push(["GET /api/workspace/diff/file menolak path traversal (400)", badRes.status === 400]);

    const subFileRes = await fetch(
      `${base}/api/workspace/diff/file?project=sub-web&source=unstaged&path=${encodeURIComponent("apps/web/src/page.ts")}`,
    );
    const subFileJson = (await subFileRes.json()) as { entry: DiffFileEntry | null };
    CASES.push([
      "GET /api/workspace/diff/file mendukung workspace subfolder monorepo",
      subFileRes.status === 200 && Boolean(subFileJson.entry?.hunks[0]?.includes("+export const page = 99;")),
    ]);

    const literalRes = await fetch(
      `${base}/api/workspace/diff/file?project=sub-web&source=unstaged&path=${encodeURIComponent("apps/web/src/[ID].tsx")}`,
    );
    const literalJson = (await literalRes.json()) as { entry: DiffFileEntry | null };
    CASES.push([
      "GET /api/workspace/diff/file membaca path [ID].tsx secara literal, bukan pola glob",
      literalRes.status === 200 &&
        literalJson.entry?.path === "apps/web/src/[ID].tsx" &&
        Boolean(literalJson.entry?.hunks[0]?.includes("+export const bracket = 2;")) &&
        !literalJson.entry?.hunks[0]?.includes("letterD"),
    ]);
  } finally {
    server.close();
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

let gagal = 0;
for (const [name, ok] of CASES) {
  if (!ok) gagal += 1;
  console.log(`${ok ? "  ok  " : "GAGAL "} ${name}`);
}
console.log(`\n${CASES.length - gagal}/${CASES.length} kasus sesuai harapan`);
if (gagal > 0) process.exitCode = 1;
