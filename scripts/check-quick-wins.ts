/**
 * Uji deterministik + integrasi HTTP terisolasi (tanpa menyentuh data asli) untuk 4 fitur Quick Wins:
 * 1. Profil sesi browser project (expiry metadata & endpoint CRUD)
 * 2. Diff read-only (ref/branch/commit selector, keamanan ref, komentar inline → draf Kerja)
 * 3. Ekspor laporan HTML mandiri (base64 screenshot, anti-XSS, batas ukuran, print CSS, endpoint .html)
 * 4. Pencarian global full-text (tokenisasi, snippet, ranking, endpoint /api/search)
 *
 * Jalankan: bun run check:quick-wins
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-quick-wins-"));
const repo = join(sandbox, "repo");
mkdirSync(repo, { recursive: true });
process.env.DATA_DIR = join(sandbox, "data");
process.env.WORKSPACE_DIR = repo;

const { ensureDirs } = await import("../server/config.ts");
ensureDirs();

const { saveProjectSession, summarizeSession } = await import("../server/browser/sessions.ts");
const { mimeForImage, renderProjectReportHtml, renderTaskReportHtml } = await import("../server/report-html.ts");
const { createProject, writeContext, writeProjectMemory } = await import("../server/projects.ts");
const { assetsDir, createTask, reportPath, saveAttachment, writeDraft, writeNotes } = await import("../server/tasks.ts");
const { upsertFinding } = await import("../server/findings.ts");
const { writeMemory } = await import("../server/memory.ts");
const { projectsRouter } = await import("../server/routes/projects.ts");
const { tasksRouter } = await import("../server/routes/tasks.ts");
const { searchRouter } = await import("../server/routes/search.ts");
const { isSafeGitRef, workspaceRouter } = await import("../server/routes/workspace.ts");
const { extractSnippet, findingSearchUrl, scoreDocument, searchIndexableDocs, tokenizeQuery } = await import("../server/search.ts");
const { commentsByFile, diffScopeKey, formatDiffCommentsPrompt, lineKey } = await import("../web/lib/diff-comments.ts");

import type { SearchDoc } from "../server/search.ts";
import type { DiffComment } from "../web/lib/diff-comments.ts";

let failed = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

const app = express();
app.use(express.json());
app.use("/api", projectsRouter, tasksRouter, workspaceRouter, searchRouter);

const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // ============================================================
  // 1. Profil sesi browser (metadata expiry aman + HTTP CRUD)
  // ============================================================
  {
    const nowMs = Date.parse("2026-12-28T10:00:00Z");
    const nowSec = nowMs / 1000;
    const meta = summarizeSession(
      "admin",
      "project",
      {
        cookies: [
          { name: "sid", value: "SECRET1", domain: ".staging.local", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" },
          { name: "old", value: "SECRET2", domain: "staging.local", path: "/", expires: nowSec - 60, httpOnly: true, secure: false, sameSite: "Lax" },
          { name: "soon", value: "SECRET3", domain: "api.staging.local", path: "/", expires: nowSec + 3600, httpOnly: true, secure: true, sameSite: "Lax" },
          { name: "later", value: "SECRET4", domain: "api.staging.local", path: "/", expires: nowSec + 86400, httpOnly: true, secure: true, sameSite: "Lax" },
        ],
        origins: [{ origin: "https://staging.local", localStorage: [{ name: "tok", value: "TOPSECRET" }] }],
      },
      "https://staging.local/dashboard",
      "2026-12-28T09:00:00Z",
      nowMs,
    );
    const serialized = JSON.stringify(meta);
    check("session meta menghitung expiredCookies", meta.expiredCookies === 1, serialized);
    check(
      "session meta menemukan earliestExpiry dari cookie aktif terdekat",
      meta.earliestExpiry === new Date((nowSec + 3600) * 1000).toISOString(),
      meta.earliestExpiry,
    );
    check("session meta tidak pernah membocorkan nilai cookie/token", !serialized.includes("SECRET") && !serialized.includes("TOPSECRET"));
    check("session meta dedup domain & strip titik awal", meta.domains.includes("staging.local") && meta.domains.includes("api.staging.local"));

    const proj = createProject({ name: "Portal Uji", targetUrl: "http://127.0.0.1:3000", workspaceDir: repo });
    saveProjectSession(
      proj.id,
      "kasir",
      {
        cookies: [{ name: "c", value: "RAHASIA", domain: "portal.local", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }],
        origins: [],
      },
      "http://portal.local/login",
    );

    const listRes = await fetch(`${baseUrl}/api/projects/${proj.id}/sessions`);
    const listJson = (await listRes.json()) as { sessions: Array<{ name: string; cookies: number }> };
    check("GET /projects/:id/sessions mengembalikan daftar profil tanpa rahasia", listRes.status === 200 && listJson.sessions.length === 1 && listJson.sessions[0]?.name === "kasir" && !JSON.stringify(listJson).includes("RAHASIA"));

    const delRes = await fetch(`${baseUrl}/api/projects/${proj.id}/sessions/kasir`, { method: "DELETE" });
    const afterDel = (await (await fetch(`${baseUrl}/api/projects/${proj.id}/sessions`)).json()) as { sessions: unknown[] };
    check("DELETE /projects/:id/sessions/:name menghapus profil", delRes.status === 200 && afterDel.sessions.length === 0);
  }

  // ============================================================
  // 2. Diff: validasi ref aman, komentar inline, draf append, & endpoint git refs/compare/commit
  // ============================================================
  {
    check("isSafeGitRef menerima branch & commit normal", isSafeGitRef("main") && isSafeGitRef("origin/feat/qa-v2") && isSafeGitRef("HEAD~2") && isSafeGitRef("a1b2c3d"));
    check(
      "isSafeGitRef menolak flag git, range, traversal, & spasi",
      !isSafeGitRef("--output=/tmp/x") &&
        !isSafeGitRef("-n") &&
        !isSafeGitRef("main..dev") &&
        !isSafeGitRef("HEAD@{0}") &&
        !isSafeGitRef("a b") &&
        !isSafeGitRef("branch.lock") &&
        !isSafeGitRef(""),
    );

    const comments: DiffComment[] = [
      { id: "2", path: "src/b.ts", side: "new", line: 10, code: "return x;", body: "Tambahkan validasi null.", createdAt: 2 },
      { id: "1", path: "src/a.ts", side: "old", line: 42, code: "const ok = a === b;", body: "Pakai `timingSafeEqual`.", createdAt: 1 },
      { id: "3", path: "src/a.ts", side: "new", line: 5, code: "const q = `raw`;", body: "Hindari query string langsung.", createdAt: 3 },
    ];
    const prompt = formatDiffCommentsPrompt(comments, { scopeLabel: "main … feat/demo" });
    check("lineKey menghasilkan kunci unik side:line", lineKey("new", 42) === "new:42" && lineKey("old", 42) === "old:42");
    check(
      "formatDiffCommentsPrompt menyertakan scope & urutan file:baris",
      prompt.includes("main … feat/demo") &&
        prompt.indexOf("src/a.ts:5") < prompt.indexOf("src/a.ts:42") &&
        prompt.indexOf("src/a.ts:42") < prompt.indexOf("src/b.ts:10"),
    );
    check(
      "formatDiffCommentsPrompt menandai baris lama vs baru dan escape backtick",
      prompt.includes("(baris lama)") && prompt.includes("(baris baru)") && prompt.includes("const q = 'raw';"),
    );
    const scoped: DiffComment[] = [
      { ...comments[0]!, id: "a", path: "src/a.ts", fileKey: "unstaged:src/a.ts", scope: "", scopeLabel: "working tree main" },
      { ...comments[0]!, id: "b", path: "src/a.ts", fileKey: "staged:src/a.ts", scope: "", scopeLabel: "working tree main" },
      { ...comments[0]!, id: "c", path: "src/a.ts", fileKey: "compare:src/a.ts", scope: "commit:abc", scopeLabel: "commit abc" },
    ];
    const idsAt = (scope: string) => [...commentsByFile(scoped, scope)].map(([key, items]) => `${key}=${items.map((item) => item.id)}`).join(" ");
    check(
      "komentar hanya tampil di kartu (staged/unstaged) dan diff tempat ia ditulis",
      idsAt("") === "unstaged:src/a.ts=a staged:src/a.ts=b" && idsAt("commit:abc") === "compare:src/a.ts=c" && idsAt("base:main") === "",
      `${idsAt("")} | ${idsAt("commit:abc")}`,
    );
    check("kunci diff membedakan ref pembanding", new Set([diffScopeKey("base:main", ""), diffScopeKey("base:main", "dev"), diffScopeKey("", "")]).size === 3);
    const mixed = formatDiffCommentsPrompt(scoped, { scopeLabel: "lingkup yang sedang dipilih" });
    check(
      "prompt menyebut diff tempat komentar ditulis, bukan yang sedang dipilih",
      mixed.includes("(working tree main)") && mixed.includes("(commit abc)") && !mixed.includes("sedang dipilih") && mixed.split("Catatan review pada diff").length === 3,
      mixed,
    );
    check("formatDiffCommentsPrompt kosong untuk daftar kosong", formatDiffCommentsPrompt([]) === "");

    const gitExec = (args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      }).trim();

    gitExec(["init", "-b", "main"]);
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src/app.ts"), "export const v = 1;\n");
    gitExec(["add", "."]);
    gitExec(["commit", "-m", "initial commit"]);
    const rootSha = gitExec(["rev-parse", "--short", "HEAD"]);

    gitExec(["checkout", "-b", "feat/demo"]);
    writeFileSync(join(repo, "src/app.ts"), "export const v = 2;\nexport const extra = true;\n");
    writeFileSync(join(repo, "src/new.ts"), "export const fresh = 1;\n");
    gitExec(["add", "."]);
    gitExec(["commit", "-m", "add feature demo"]);
    const featSha = gitExec(["rev-parse", "--short", "HEAD"]);

    // Kembali ke main untuk memastikan PR diff `main...feat/demo` bekerja tanpa checkout feat/demo!
    gitExec(["checkout", "main"]);

    const refsRes = await fetch(`${baseUrl}/api/workspace/refs`);
    const refsJson = (await refsRes.json()) as {
      isRepo: boolean;
      branch: string;
      branches: Array<{ name: string }>;
      commits: Array<{ hash: string }>;
    };
    check("GET /workspace/refs mengembalikan branch aktif & daftar branch", refsJson.isRepo && refsJson.branch === "main" && refsJson.branches.some((b) => b.name === "feat/demo"));
    check("GET /workspace/refs mengembalikan riwayat commit", refsJson.commits.some((c) => c.hash === rootSha));

    const prSumRes = await fetch(`${baseUrl}/api/workspace/diff/summary?base=main&head=feat/demo`);
    const prSum = (await prSumRes.json()) as { mode: string; compareLabel: string; files: Array<{ path: string; source: string }> };
    check(
      "diff summary base+head menampilkan perubahan branch lain tanpa checkout",
      prSum.mode === "compare" &&
        prSum.files.length === 2 &&
        prSum.files.every((f) => f.source === "compare") &&
        prSum.files.some((f) => f.path === "src/new.ts"),
      JSON.stringify(prSum),
    );

    const prFileRes = await fetch(
      `${baseUrl}/api/workspace/diff/file?source=compare&base=main&head=feat/demo&path=${encodeURIComponent("src/app.ts")}`,
    );
    const prFile = (await prFileRes.json()) as { entry: { path: string; additions: number; deletions: number } | null };
    check(
      "diff file mode compare mengambil patch file tunggal",
      prFile.entry?.path === "src/app.ts" && prFile.entry.additions === 2 && prFile.entry.deletions === 1,
      JSON.stringify(prFile),
    );

    const commitSumRes = await fetch(`${baseUrl}/api/workspace/diff/summary?commit=${encodeURIComponent(featSha)}`);
    const commitSum = (await commitSumRes.json()) as { mode: string; files: Array<{ path: string; source: string }> };
    check("diff summary mode commit membaca satu commit", commitSum.mode === "commit" && commitSum.files.length === 2 && commitSum.files[0]?.source === "commit");

    const rootCommitRes = await fetch(`${baseUrl}/api/workspace/diff/summary?commit=${encodeURIComponent(rootSha)}`);
    const rootCommit = (await rootCommitRes.json()) as { mode: string; files: Array<{ path: string }> };
    check("diff summary mendukung root commit (tanpa parent)", rootCommit.mode === "commit" && rootCommit.files.some((f) => f.path === "src/app.ts"));

    const badRefRes = await fetch(`${baseUrl}/api/workspace/diff/summary?base=--output=/tmp/evil`);
    check("ref berbahaya ditolak 400", badRefRes.status === 400, `status=${badRefRes.status}`);
  }

  // ============================================================
  // 3. Ekspor Laporan HTML Mandiri + POST /tasks/:id/draft/append + Search HTTP
  // ============================================================
  {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03]);
    const fakePngB64 = fakePng.toString("base64");

    check("mimeForImage mengenali png/jpg/webp/gif", mimeForImage("a.jpg") === "image/jpeg" && mimeForImage("b.webp") === "image/webp" && mimeForImage("c.png") === "image/png");

    const taskHtml = renderTaskReportHtml({
      task: { id: "T-042", title: "Uji login <script>alert(1)</script>", role: "QA Engineer", status: "needs_review", targetUrl: "http://127.0.0.1:4320/demo" },
      project: { name: "Demo App" },
      generatedAt: "2026-12-28T09:00:00Z",
      verdict: { tone: "bad", text: "BELUM SIAP" },
      rounds: [
        {
          title: "Laporan awal",
          body: "Ditemukan bug login.\n\n![Bukti login](./assets/shot-1.png)\n\n<img src=x onerror=alert(1)>",
          verdict: { tone: "bad", text: "BELUM SIAP" },
        },
      ],
      evidence: [{ name: "shot-1.png", round: 0, findings: [] }, { name: "extra.jpg", findings: [] }],
      opened: [
        {
          finding: {
            id: "F-001",
            title: "Bypass password kosong",
            severity: "blocker",
            status: "open",
            summary: "Bisa login tanpa password.",
            occurrences: [{ taskId: "T-042", at: "2026-12-28T09:00:00Z" }],
            createdAt: "2026-12-28T09:00:00Z",
            updatedAt: "2026-12-28T09:00:00Z",
          },
          blocks: [],
        },
      ],
      resolved: [],
      unlinked: [],
      readAsset: (name) => (name === "shot-1.png" || name === "extra.jpg" ? { mime: mimeForImage(name), buffer: fakePng } : undefined),
    });

    check("Task HTML mandiri adalah dokumen HTML5 dengan print CSS", taskHtml.startsWith("<!DOCTYPE html>") && taskHtml.includes("@media print") && taskHtml.includes("window.print()"));
    check("Task HTML menyematkan screenshot sebagai data URI base64", taskHtml.includes(`data:image/png;base64,${fakePngB64}`) && taskHtml.includes(`data:image/jpeg;base64,${fakePngB64}`));
    check("Task HTML men-escape judul & tag HTML berbahaya (anti-XSS)", !taskHtml.includes("<script>alert(1)</script>") && !taskHtml.includes("<img src=x onerror=alert(1)>") && taskHtml.includes("&lt;script&gt;"));
    check("Task HTML memuat temuan terbuka", taskHtml.includes("F-001") && taskHtml.includes("Bypass password kosong"));

    const cappedHtml = renderTaskReportHtml({
      task: { id: "T-043", title: "Batas gambar", role: "QA", status: "done" },
      project: { name: "Demo" },
      generatedAt: "2026-12-28T09:00:00Z",
      verdict: null,
      rounds: [{ title: "R1", body: "Ringkas" }],
      evidence: [{ name: "big.png", round: 0, findings: [] }],
      opened: [],
      resolved: [],
      unlinked: [],
      readAsset: () => ({ mime: "image/png", buffer: Buffer.alloc(128, 7) }),
      maxTotalImageBytes: 32,
    });
    check("Task HTML menghormati batas ukuran gambar & mencatat gambar yang dilewati", cappedHtml.includes("1 gambar dilewati"));

    const projectHtml = renderProjectReportHtml({
      project: { name: "Demo Project", targetUrl: "http://localhost:3000" },
      generatedAt: "2026-12-28T09:00:00Z",
      state: "**Kesimpulan:** SIAP DENGAN CATATAN\n\nMasih ada 1 major.",
      findings: [
        {
          id: "F-010",
          title: "Timeout saat ekspor CSV",
          area: "Ekspor",
          severity: "major",
          status: "open",
          occurrences: [{ taskId: "T-009", at: "2026-12-28T08:00:00Z" }],
          createdAt: "2026-12-28T08:00:00Z",
          updatedAt: "2026-12-28T08:00:00Z",
        },
      ],
      counts: { blocker: 0, major: 1, minor: 0, needs_retest: 0, fixed: 0 },
      coverage: [{ area: "Auth", subject: "admin", state: "tested", updatedAt: "2026-12-28T08:00:00Z" }],
      recap: {
        projectId: "demo",
        generatedAt: "2026-12-28T09:00:00Z",
        emptyCount: 0,
        totals: { reports: 1, summaries: 0, good: 0, warn: 1, bad: 0, blocker: 0, major: 1, minor: 0, other: 0, costUsd: 0.25 },
        entries: [
          {
            taskId: "T-011",
            title: "Uji ekspor",
            role: "qa",
            status: "done",
            source: "report",
            assetCount: 1,
            costUsd: 0.25,
            updatedAt: "2026-12-28T08:30:00Z",
            changedAt: "2026-12-28T08:30:00Z",
            verdict: { tone: "warn", text: "CATATAN" },
            summary: "Ekspor CSV lambat.",
            findings: [{ id: "F-010", title: "Timeout saat ekspor CSV", severity: "major" }],
          },
        ],
        deleted: [],
      },
      deleted: { "T-009": { title: "Tugas lama", deletedAt: "2026-12-28T08:10:00Z" } },
      taskAssets: { "T-011": ["csv.png"] },
      readAsset: (_taskId, file) => (file === "csv.png" ? { mime: "image/png", buffer: fakePng } : undefined),
    });

    check(
      "Project HTML memuat verdict, register, cakupan, label tugas dihapus, & bukti base64",
      projectHtml.includes("SIAP DENGAN CATATAN") &&
        projectHtml.includes("F-010") &&
        projectHtml.includes("Auth") &&
        projectHtml.includes("dihapus") &&
        projectHtml.includes(`data:image/png;base64,${fakePngB64}`),
    );

    // Uji HTTP end-to-end: draft append, report.html tugas & project, serta /api/search
    const proj = createProject({ name: "Checkout Web", targetUrl: "http://localhost:4000", workspaceDir: repo });
    const task = createTask({ title: "Uji webhook pembayaran", description: "Cek signature", role: "qa", projectId: proj.id, pendingStart: true });
    mkdirSync(assetsDir(task.id), { recursive: true });
    writeFileSync(join(assetsDir(task.id), "bukti.png"), fakePng);
    writeFileSync(reportPath(task.id), "# Laporan\n\nHasil: GAGAL\n\n## Ringkasan\nSignature webhook Midtrans gagal diverifikasi.\n\n![Bukti](./assets/bukti.png)\n");
    writeNotes(task.id, "Periksa ulang secret webhook di staging besok.");
    writeContext(proj.id, "Staging menggunakan payment gateway Midtrans sandbox.");
    writeProjectMemory(proj.id, "Endpoint callback memakai header X-Signature-SHA512.");
    writeMemory("Selalu cek log nginx bila status 502.");
    upsertFinding(proj.id, { title: "Verifikasi signature webhook lemah", severity: "blocker", area: "Pembayaran", summary: "HMAC tidak dicek secara timing-safe." }, "owner");

    // Draft append
    const savedAtt = saveAttachment(task.id, "lampiran.txt", Buffer.from("isi lampiran"));
    writeDraft(task.id, { text: "Draf awal", attachments: [savedAtt] });
    const append1 = await fetch(`${baseUrl}/api/tasks/${task.id}/draft/append`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Catatan review pada diff:\n- src/app.ts:2" }),
    });
    const draft1 = (await append1.json()) as { text: string; attachments: string[] };
    check(
      "POST /tasks/:id/draft/append menambah teks sambil menjaga draf & lampiran lama",
      append1.status === 200 && draft1.text.includes("Draf awal") && draft1.text.includes("src/app.ts:2") && draft1.attachments[0] === savedAtt,
    );
    const appendDup = await fetch(`${baseUrl}/api/tasks/${task.id}/draft/append`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Catatan review pada diff:\n- src/app.ts:2" }),
    });
    const draftDup = (await appendDup.json()) as { text: string };
    check("POST /tasks/:id/draft/append tidak menggandakan blok identik berurutan", draftDup.text === draft1.text);

    // Endpoint report.html
    const tHtmlRes = await fetch(`${baseUrl}/api/tasks/${task.id}/report.html`);
    const tHtmlBody = await tHtmlRes.text();
    check(
      "GET /tasks/:id/report.html mengirim HTML attachment dengan bukti base64 dari disk",
      tHtmlRes.status === 200 &&
        (tHtmlRes.headers.get("content-type") ?? "").includes("text/html") &&
        (tHtmlRes.headers.get("content-disposition") ?? "").includes(".html") &&
        tHtmlBody.includes(`data:image/png;base64,${fakePngB64}`),
    );

    const pHtmlRes = await fetch(`${baseUrl}/api/projects/${proj.id}/report.html`);
    const pHtmlBody = await pHtmlRes.text();
    check(
      "GET /projects/:id/report.html mengirim HTML project dengan temuan & bukti base64",
      pHtmlRes.status === 200 &&
        pHtmlBody.includes("Verifikasi signature webhook lemah") &&
        pHtmlBody.includes(`data:image/png;base64,${fakePngB64}`),
    );

    // Endpoint /api/search
    const sShort = (await (await fetch(`${baseUrl}/api/search?q=a`)).json()) as { hits: unknown[] };
    check("GET /api/search mengembalikan kosong untuk query < 2 karakter", sShort.hits.length === 0);

    const sWebhook = (await (await fetch(`${baseUrl}/api/search?q=webhook`)).json()) as { hits: Array<{ kind: string; id: string }> };
    const kinds = new Set(sWebhook.hits.map((h) => h.kind));
    check(
      "GET /api/search menemukan temuan, report.md, dan notes.md sekaligus",
      kinds.has("finding") && kinds.has("report") && kinds.has("note"),
      JSON.stringify(sWebhook.hits.map((h) => h.kind)),
    );

    const sScoped = (await (await fetch(`${baseUrl}/api/search?q=midtrans&project=${proj.id}`)).json()) as { hits: Array<{ kind: string }> };
    check("GET /api/search menemukan context.md & report.md dengan filter project", sScoped.hits.some((h) => h.kind === "context") && sScoped.hits.some((h) => h.kind === "report"));

    const sGlobal = (await (await fetch(`${baseUrl}/api/search?q=nginx%20502`)).json()) as { hits: Array<{ url: string }> };
    check("GET /api/search menemukan memori global", sGlobal.hits.some((h) => h.url === "/memory"));
  }

  // ============================================================
  // 4. Pencarian Global Full-Text (unit murni: ranking, multi-term, snippet)
  // ============================================================
  {
    check(
      "hasil cari temuan membuka papan temuan di temuan itu",
      findingSearchUrl("p 1", "F-128") === "/projects/p%201?tab=recap&finding=F-128",
      findingSearchUrl("p 1", "F-128"),
    );
    check("tokenizeQuery memecah, huruf kecil, & dedup", JSON.stringify(tokenizeQuery("  CORS   jwt cors  ")) === JSON.stringify(["cors", "jwt"]));

    const snippet = extractSnippet(
      "Bagian awal panjang sekali. Pada halaman checkout terjadi **galat CORS header** ketika memanggil API pembayaran dengan token JWT kedaluwarsa.",
      ["cors", "jwt"],
      "cors header",
      80,
    );
    check("extractSnippet memusatkan cuplikan di sekitar kata kunci", snippet.toLowerCase().includes("cors") && snippet.length <= 84, snippet);

    const docs: SearchDoc[] = [
      {
        id: "finding:p1:F-128",
        kind: "finding",
        matchId: "F-128",
        title: "F-128 · Validasi kupon gagal di checkout",
        body: "Diskon 100% masih bisa dipakai ulang saat race condition pada endpoint pembayaran.",
        url: "/projects/p1?tab=recap&finding=F-128",
        projectId: "p1",
        projectName: "Shop",
        severity: "blocker",
        updatedAt: "2026-12-28T08:00:00Z",
      },
      {
        id: "report:T-050",
        kind: "report",
        matchId: "T-050",
        title: "T-050 · Audit keamanan checkout",
        body: "Ditemukan race condition pada kupon dan header CORS terlalu longgar.",
        url: "/tasks/T-050/report",
        projectId: "p1",
        projectName: "Shop",
        taskId: "T-050",
        updatedAt: "2026-12-28T09:00:00Z",
      },
      {
        id: "note:T-050",
        kind: "note",
        matchId: "T-050",
        title: "T-050 · Catatan pribadi",
        body: "Ingat cek ulang header CORS di nginx staging besok pagi.",
        url: "/tasks/T-050/notes",
        projectId: "p1",
        projectName: "Shop",
        taskId: "T-050",
        updatedAt: "2026-12-28T09:10:00Z",
      },
    ];

    const byId = searchIndexableDocs(docs, "F-128");
    check("pencarian ID temuan menempatkan F-128 di urutan teratas", byId.length === 1 && byId[0]?.id === "finding:p1:F-128");

    const multi = searchIndexableDocs(docs, "race kupon");
    check("pencarian multi-kata memakai logika AND lintas temuan & laporan", multi.length === 2 && !multi.some((h) => h.kind === "note"));

    const corsHits = searchIndexableDocs(docs, "cors nginx");
    check("pencarian catatan menemukan notes.md yang cocok kedua kata", corsHits.length === 1 && corsHits[0]?.kind === "note" && corsHits[0].url === "/tasks/T-050/notes");

    const missScore = scoreDocument(docs[0]!, "tidakada", ["tidakada"]);
    check("dokumen yang tidak cocok mendapat skor 0", missScore === 0);
  }
} finally {
  server.close();
  rmSync(sandbox, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan GAGAL.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan Quick Wins lolos.");
