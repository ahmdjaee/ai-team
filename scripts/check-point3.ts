/**
 * Uji deterministik + integrasi HTTP terisolasi (tanpa menyentuh data asli) untuk fitur Point 3:
 * 1. Database Read-Only MCP (SQL guard, redaksi kolom sensitif, live SQLite, config 0600, HTTP routes, pagar Antigravity)
 * 2. Custom Role & Override Prompt per Project (CRUD, preset, warisan izin read-only vs write, prompt overrides global + project)
 * 3. Issue Tracker Sync — GitHub Issues/PR & Promag MCP (parser, formatter, mock GitHub REST & Promag MCP roundtrip, export F-nnn, import PR/Issue/Promag)
 *
 * Jalankan: bun run check:point3
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import express from "express";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-point3-"));
const repo = join(sandbox, "repo");
mkdirSync(repo, { recursive: true });
process.env.DATA_DIR = join(sandbox, "data");
process.env.WORKSPACE_DIR = repo;

const { CONFIG, ensureDirs } = await import("../server/config.ts");
ensureDirs();

const { protectedDirs } = await import("../server/protected.ts");
const { createProject, deleteProject } = await import("../server/projects.ts");
const { createTask, assetsDir, fallbackTitle, reportPath, updateTask } = await import("../server/tasks.ts");
const { getFinding, upsertFinding } = await import("../server/findings.ts");
const { validateReadOnlySql, redactSensitiveRows, formatRowsMarkdown } = await import("../server/db/sql-guard.ts");
const { maskDsn, projectDbEnabledFor } = await import("../server/db/config.ts");
const { describeDbTable, executeReadOnlyQuery, queryMysql, queryPostgres, listDbTables, testDbConnection } = await import("../server/db/mcp.ts");
const {
  CUSTOM_ROLE_PRESETS,
  deleteCustomRole,
  normalizeRoleSlug,
  saveCustomRole,
} = await import("../server/custom-roles.ts");
const {
  DENY_ALWAYS,
  allRoleIds,
  isReadOnlyRepoRole,
  isRoleId,
  isWriteWorkspaceRole,
  permissionsFor,
  roleOrFallback,
} = await import("../server/roles.ts");
const { buildPromptOverrideBlock, promptOverrideBlock } = await import("../server/prompt-overrides.ts");
const { commandVerdict } = await import("../server/agent/guard.ts");
const { classifyTool } = await import("../server/engines/antigravity/tools.ts");
const { isAgyRuntimeRead } = await import("../server/engines/antigravity/permissions.ts");
const { getSettings, updateSettings } = await import("../server/settings.ts");
const { buildUsageAnalytics } = await import("../server/analytics.ts");
const { parseGitHubRemoteUrl } = await import("../server/tracker/config.ts");
const {
  formatFindingForGitHub,
  formatFindingForPromag,
  formatImportedTaskPrompt,
  parseTrackerInput,
} = await import("../server/tracker/format.ts");
const { projectsRouter } = await import("../server/routes/projects.ts");
const { tasksRouter } = await import("../server/routes/tasks.ts");
const { rolesRouter } = await import("../server/routes/roles.ts");
const { trackerRouter } = await import("../server/routes/tracker.ts");

let failed = 0;
function check(name: string, ok: boolean, detail?: string): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

// ============================================================
// Mock Server: GitHub REST API + Promag Streamable HTTP MCP
// ============================================================
const mockCaptured: { ghIssue?: Record<string, unknown>; promagTask?: Record<string, unknown> } = {};
const mockApp = express();
mockApp.use(express.json());

mockApp.get("/repos/acme/webapp", (req, res) => {
  if (req.headers.authorization !== "Bearer gh-secret-token-123456") {
    res.status(401).json({ message: "Bad credentials" });
    return;
  }
  res.json({ full_name: "acme/webapp", private: true });
});

mockApp.post("/repos/acme/webapp/issues", (req, res) => {
  mockCaptured.ghIssue = req.body as Record<string, unknown>;
  res.status(201).json({
    number: 42,
    html_url: "https://github.com/acme/webapp/issues/42",
    title: req.body?.title,
  });
});

mockApp.get("/repos/acme/webapp/pulls/77", (_req, res) => {
  res.json({
    number: 77,
    title: "Fix race condition on checkout",
    body: "Menambahkan lock transaksi saat stok dikurangi.",
    html_url: "https://github.com/acme/webapp/pull/77",
    state: "open",
    user: { login: "alice" },
    labels: [{ name: "bug" }],
    base: { ref: "main" },
    head: { ref: "fix/checkout-lock" },
  });
});

mockApp.get("/repos/acme/webapp/pulls/77/files", (_req, res) => {
  res.json([
    { filename: "src/checkout.ts", additions: 24, deletions: 5 },
    { filename: "src/checkout.test.ts", additions: 40, deletions: 0 },
  ]);
});

mockApp.get("/repos/acme/webapp/issues/19", (_req, res) => {
  res.json({
    number: 19,
    title: "Export CSV gagal saat nama memuat koma",
    body: "Kolom tergeser di Excel.",
    html_url: "https://github.com/acme/webapp/issues/19",
    state: "open",
    user: { login: "bob" },
    labels: [{ name: "bug" }, { name: "major" }],
  });
});

// Promag Streamable HTTP MCP endpoint (SSE response format)
mockApp.post("/promag/mcp", (req, res) => {
  if (req.headers.authorization !== "Bearer pm-secret-key-987654") {
    res.status(401).send("Unauthorized");
    return;
  }
  const { id, method, params } = req.body ?? {};
  if (method === "initialize") {
    res.setHeader("mcp-session-id", "sess-mock-1");
    res.json({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-03-26", serverInfo: { name: "promag-mock" } } });
    return;
  }
  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments ?? {};
    let payload: unknown;
    if (toolName === "whoami") {
      payload = { name: "Jae", email: "jae@example.com" };
    } else if (toolName === "list_projects") {
      payload = [{ id: "proj-pm-1", name: "Web App", key: "WEB" }];
    } else if (toolName === "create_task") {
      mockCaptured.promagTask = args;
      payload = { id: "task-uuid-1", key: "WEB-108", title: args.title, url: "https://hub.vesperia.id/tasks/WEB-108" };
    } else if (toolName === "get_task") {
      payload = {
        id: "task-uuid-2",
        key: args.task || "WEB-103",
        title: "Perbaiki validasi diskon voucher",
        description: "Voucher expired masih bisa dipakai lewat API langsung.",
        status: "todo",
        labels: ["backend", "security"],
        url: "https://hub.vesperia.id/tasks/WEB-103",
      };
    } else {
      res.status(400).json({ jsonrpc: "2.0", id, error: { message: `unknown tool ${toolName}` } });
      return;
    }
    // Kembalikan dalam format text/event-stream untuk menguji parser SSE Streamable HTTP!
    res.setHeader("content-type", "text/event-stream");
    res.send(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } })}\n\n`);
    return;
  }
  res.status(400).json({ jsonrpc: "2.0", id, error: { message: "unsupported method" } });
});

const mockServer = await new Promise<ReturnType<typeof mockApp.listen>>((resolve) => {
  const s = mockApp.listen(0, "127.0.0.1", () => resolve(s));
});
const mockPort = (mockServer.address() as AddressInfo).port;
const mockBase = `http://127.0.0.1:${mockPort}`;

const app = express();
app.use(express.json());
app.use("/api", projectsRouter, tasksRouter, rolesRouter, trackerRouter);

const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  // Siapkan repo git dengan remote GitHub untuk uji deteksi otomatis
  execFileSync("git", ["-C", repo, "init", "-b", "main"], { stdio: "ignore" });
  execFileSync("git", ["-C", repo, "remote", "add", "origin", "git@github.com:acme/webapp.git"], { stdio: "ignore" });

  const proj = createProject({ name: "Staging App", workspaceDir: repo });

  // ============================================================
  // 1. Database Read-Only MCP
  // ============================================================
  {
    // 1a. Pagar SQL statis — query baca diizinkan
    const allowedQueries = [
      "SELECT id, email FROM users LIMIT 5",
      "WITH active AS (SELECT * FROM orders WHERE status = 'paid') SELECT count(*) FROM active",
      "SHOW TABLES",
      "DESCRIBE users",
      "EXPLAIN SELECT * FROM users WHERE id = 1",
      "PRAGMA table_info(users)",
      "-- komentar awal\nSELECT 'DELETE FROM fake' AS note;",
    ];
    check(
      "validateReadOnlySql mengizinkan seluruh query baca valid (termasuk literal string berisi kata DELETE)",
      allowedQueries.every((q) => validateReadOnlySql(q).ok),
      allowedQueries.filter((q) => !validateReadOnlySql(q).ok).join(" | "),
    );

    // 1b. Pagar SQL statis — seluruh mutasi / bypass ditolak
    const blockedQueries = [
      "INSERT INTO users (email) VALUES ('x@y.z')",
      "UPDATE users SET role = 'admin'",
      "DELETE FROM users WHERE id = 1",
      "DROP TABLE users",
      "ALTER TABLE users ADD COLUMN x TEXT",
      "CREATE TABLE evil (id INT)",
      "TRUNCATE TABLE users",
      "REPLACE INTO users VALUES (1, 'a')",
      "ATTACH DATABASE '/tmp/x.db' AS x",
      "SELECT 1; DROP TABLE users",
      "SELECT 1; SELECT 2",
      "SELECT /*!50000 1 */ FROM users",
      "WITH gone AS (DELETE FROM users RETURNING id) SELECT * FROM gone",
      "SELECT * FROM users FOR UPDATE",
      "SELECT * INTO OUTFILE '/tmp/dump.txt' FROM users",
      "SELECT pg_read_file('/etc/passwd')",
      "PRAGMA foreign_keys = OFF",
      "EXPLAIN ANALYZE DELETE FROM users",
    ];
    check(
      "validateReadOnlySql menolak seluruh mutasi, DDL, multi-statement, MySQL /*!*/, FOR UPDATE, INTO, dan PRAGMA tulis",
      blockedQueries.every((q) => !validateReadOnlySql(q).ok),
      blockedQueries.filter((q) => validateReadOnlySql(q).ok).join(" | "),
    );

    // Temuan review PR #10: beda baca literal/komentar antara pagar dan database menyembunyikan `; COMMIT; …`
    type Engine = "postgres" | "mysql" | "sqlite";
    const tail = "; COMMIT; DELETE FROM users; --";
    const bypass: Array<[Engine, string]> = [
      ["postgres", `SELECT '\\'${tail} '`],
      ["postgres", `SELECT 1 AS a$b$${tail} $b$`],
      ["postgres", `SELECT 1 AS "x'"${tail} '`],
      ["postgres", `SELECT 1 /* a /* b */ ' */${tail} '`],
      ["postgres", `SELECT 1 # '\n${tail} '`],
      ["mysql", `SELECT 1 AS \`x'\`${tail} '`],
      ["mysql", `SELECT 1 # '\n${tail} '`],
      ["mysql", `SELECT 1--1 ${tail}`],
      ["mysql", `SELECT "x\\"${tail} "`],
      ["mysql", "SELECT 1 /*M!100100 INTO OUTFILE '/tmp/x' */"],
      ["postgres", `SELECT U&"pg\\005fread_file"('/etc/passwd')`],
      ["postgres", `SELECT "pg_read_file"('/etc/passwd')`],
      ["postgres", "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"],
      ["postgres", "SELECT * FROM dblink_exec('host=x', 'DELETE FROM users')"],
      ["mysql", "SELECT load_file('/etc/passwd')"],
      ["sqlite", `SELECT 1 AS [x']${tail} '`],
    ];
    const passed = bypass.filter(([engine, q]) => validateReadOnlySql(q, engine).ok).map(([, q]) => q);
    check("validateReadOnlySql menolak pernyataan yang disembunyikan di balik beda-baca literal", passed.length === 0, passed.join(" | "));

    // Query baca yang dulu salah ditolak
    const legit: Array<[Engine, string]> = [
      ["postgres", "SELECT replace(name, 'a', 'b') FROM users"],
      ["postgres", 'SELECT "set", u.set FROM users u'],
      ["postgres", "SELECT $q$DELETE FROM x$q$ AS note"],
      ["postgres", "SELECT E'it\\'s DROP' AS note"],
      ["mysql", "SHOW CREATE TABLE users"],
      ["mysql", "SELECT insert(name, 1, 2, 'x'), `update` FROM users"],
      ["mysql", "SELECT 1 # DROP\n"],
      ["sqlite", "SELECT 1; \n;"],
    ];
    const refused = legit.map(([engine, q]) => [q, validateReadOnlySql(q, engine)] as const).filter(([, r]) => !r.ok);
    check("validateReadOnlySql menerima fungsi replace(), SHOW CREATE TABLE, dan nama berkutip", refused.length === 0, JSON.stringify(refused));

    // Batas baris dan waktu dipasang di database, bukan setelah semua baris dimuat
    const recorder = () => {
      const sent: string[] = [];
      return { sent, tx: { unsafe: async (sql: string) => (sent.push(sql), [{ n: 1 }]) } };
    };
    const checkedOf = (sql: string, engine: Engine) => {
      const result = validateReadOnlySql(sql, engine);
      if (!result.ok) throw new Error(result.reason);
      return result;
    };
    const pg = recorder();
    await queryPostgres(pg.tx, checkedOf("SELECT * FROM users", "postgres"), 11, 5_000);
    check(
      "Postgres: batas waktu di server dan hanya mengambil maxRows + 1 baris",
      pg.sent[0] === "SET LOCAL statement_timeout = 5000" && pg.sent.at(-1) === "FETCH 11 FROM ai_team_rows",
      pg.sent.join(" | "),
    );
    const my = recorder();
    await queryMysql(my.tx, checkedOf("SELECT * FROM users", "mysql"), 11, 5_000);
    const myLimit = recorder();
    await queryMysql(myLimit.tx, checkedOf("SELECT * FROM users LIMIT 99999", "mysql"), 11, 5_000);
    check(
      "MySQL: batas waktu di server dan batas baris, juga kalau query punya LIMIT sendiri",
      my.sent.join("|") === "SET SESSION max_execution_time = 5000|SET SESSION sql_select_limit = 11|SELECT * FROM users" &&
        (myLimit.sent.at(-1) ?? "").endsWith("AS ai_team_rows LIMIT 11"),
      [...my.sent, ...myLimit.sent].join(" | "),
    );

    // 1c. Redaksi kolom sensitif
    const redacted = redactSensitiveRows([
      { id: 1, email: "a@b.com", password_hash: "bcrypt$123", api_token: "tok_999", secret_key: "sk_live" },
    ]);
    check(
      "redactSensitiveRows menyamarkan password/token/secret dan mempertahankan kolom normal",
      redacted[0]?.email === "a@b.com" &&
        redacted[0]?.password_hash === "[disamarkan]" &&
        redacted[0]?.api_token === "[disamarkan]" &&
        redacted[0]?.secret_key === "[disamarkan]",
    );

    // 1d. Live SQLite fixture + MCP helpers
    const sqlitePath = join(sandbox, "staging.sqlite");
    const seedDb = new Database(sqlitePath, { create: true });
    seedDb.run("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT)");
    seedDb.run("CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, total INTEGER)");
    for (let i = 1; i <= 15; i += 1) {
      seedDb.run("INSERT INTO users (email, password_hash) VALUES (?, ?)", `u${i}@app.test`, `hash_${i}`);
    }
    seedDb.run("INSERT INTO orders (user_id, total) VALUES (1, 150000)");
    seedDb.close();

    const dbCfg = { engine: "sqlite" as const, dsn: `sqlite://${sqlitePath}`, maxRows: 10, timeoutMs: 5_000 };
    const testRes = await testDbConnection(dbCfg);
    const tables = await listDbTables(dbCfg);
    const cols = await describeDbTable(dbCfg, "users");
    const qRes = await executeReadOnlyQuery(dbCfg, "SELECT id, email, password_hash FROM users ORDER BY id");
    const md = formatRowsMarkdown(qRes.rows.slice(0, 2));

    check("testDbConnection SQLite berhasil & menghitung 2 tabel", testRes.ok && testRes.tablesCount === 2);
    check("listDbTables & describeDbTable membaca skema users/orders", tables.length === 2 && cols.some((c) => c.name === "email"));
    check(
      "executeReadOnlyQuery membatasi maxRows, menandai truncated, dan menyamarkan password_hash",
      qRes.rows.length === 10 && qRes.truncated && qRes.rows[0]?.password_hash === "[disamarkan]",
    );
    check("formatRowsMarkdown merender tabel Markdown rapi", md.includes("| id | email | password_hash |") && md.includes("[disamarkan]"));

    let rejectedMutation = false;
    try {
      await executeReadOnlyQuery(dbCfg, "DELETE FROM users WHERE id = 1");
    } catch {
      rejectedMutation = true;
    }
    check("executeReadOnlyQuery menolak mutasi SQL di runtime", rejectedMutation);

    // 1e. Masking DSN, izin 0600, protected dirs, Antigravity allowlist, dan HTTP CRUD
    const masked = maskDsn("postgres://readonly:S3cr3tPass!@staging.internal:5432/shop");
    check("maskDsn menyamarkan kata sandi tanpa membocorkannya", !masked.includes("S3cr3tPass") && masked.includes("staging.internal"));
    check(
      "maskDsn: tanda samar terbaca, kata sandi di parameter dan yang tidak di-encode ikut tersamar",
      masked === "postgres://readonly:••••@staging.internal:5432/shop" &&
        maskDsn("postgres://db/shop?user=a&password=rahasia&sslmode=require") === "postgres://db/shop?user=a&password=••••&sslmode=require" &&
        maskDsn("mysql://u:p@ss/w@db/shop") === "mysql://u:••••@db/shop",
    );

    const putDb = await fetch(`${baseUrl}/api/projects/${proj.id}/db`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ engine: "sqlite", dsn: sqlitePath, allowedRoles: ["qa", "devops"], maxRows: 25 }),
    });
    const putDbJson = (await putDb.json()) as { ok?: boolean; db?: Record<string, unknown> };
    const getDbJson = (await (await fetch(`${baseUrl}/api/projects/${proj.id}/db`)).json()) as { db?: Record<string, unknown> };
    const testDbHttp = await fetch(`${baseUrl}/api/projects/${proj.id}/db/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const testDbHttpJson = (await testDbHttp.json()) as { ok?: boolean; tablesCount?: number };
    const storedMode = statSync(join(CONFIG.dbConfigsDir, `${proj.id}.json`)).mode & 0o777;

    check(
      "HTTP PUT/GET /projects/:id/db menyimpan dengan chmod 0600 & tidak pernah mengembalikan DSN mentah",
      putDb.ok && putDbJson.ok === true && !("dsn" in (getDbJson.db ?? {})) && Boolean(getDbJson.db?.hasDsn) && storedMode === 0o600,
    );
    check("HTTP POST /projects/:id/db/test memverifikasi DB tersimpan", testDbHttp.ok && testDbHttpJson.tablesCount === 2);
    check(
      "projectDbEnabledFor mengizinkan QA/DevOps dan menolak Engineer",
      projectDbEnabledFor(proj.id, "qa") && projectDbEnabledFor(proj.id, "devops") && !projectDbEnabledFor(proj.id, "engineer"),
    );

    const agyDbClass = classifyTool("mcp_db_query", { sql: "SELECT 1" });
    const agyRuntimeAllowed = isAgyRuntimeRead(join(CONFIG.antigravity.dir, "antigravity-cli", "mcp", "db", "query.json"));
    check(
      "Antigravity mengklasifikasikan mcp_db_* sebagai server internal & mengizinkan baca skema mcp/db/*.json",
      agyDbClass.kind === "ours" && agyRuntimeAllowed,
    );
    check(
      "db-configs dan tracker-configs masuk protectedDirs() dan DENY_ALWAYS",
      protectedDirs().includes(CONFIG.dbConfigsDir) &&
        protectedDirs().includes(CONFIG.trackerConfigsDir) &&
        DENY_ALWAYS.some((r) => r.includes("db-configs")) &&
        DENY_ALWAYS.some((r) => r.includes("tracker-configs")),
    );

    const delDb = await fetch(`${baseUrl}/api/projects/${proj.id}/db`, { method: "DELETE" });
    check("HTTP DELETE /projects/:id/db menghapus konfigurasi & menonaktifkan DB MCP", delDb.ok && !projectDbEnabledFor(proj.id, "qa"));
  }

  // ============================================================
  // 2. Custom Role & Override Prompt per Project
  // ============================================================
  {
    check("CUSTOM_ROLE_PRESETS menyediakan Security Auditor, Technical Writer, dan SQL Analyst", CUSTOM_ROLE_PRESETS.length >= 3);
    check("normalizeRoleSlug membersihkan karakter non-slug", normalizeRoleSlug("  Sec Auditor!! ") === "sec-auditor");

    // Tolak ID bawaan/sistem
    let rejectedReserved = false;
    try {
      saveCustomRole({ id: "qa", title: "Fake QA", capability: "readonly_code", persona: "test" });
    } catch {
      rejectedReserved = true;
    }
    check("saveCustomRole menolak ID role bawaan/tercadang", rejectedReserved);

    // Tambah custom role readonly_code & write_code lewat HTTP
    const secPreset = CUSTOM_ROLE_PRESETS.find((p) => p.id === "sec-auditor")!;
    const writerPreset = CUSTOM_ROLE_PRESETS.find((p) => p.id === "tech-writer")!;
    const createSec = await fetch(`${baseUrl}/api/custom-roles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(secPreset),
    });
    const createWriter = await fetch(`${baseUrl}/api/custom-roles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(writerPreset),
    });
    check("HTTP POST /custom-roles menyimpan custom role baru", createSec.ok && createWriter.ok);

    const rolesRes = (await (await fetch(`${baseUrl}/api/roles`)).json()) as {
      roles: Array<{ id: string; custom?: boolean; shortLabel?: string }>;
    };
    check(
      "GET /api/roles dan isRoleId/allRoleIds langsung mengenali custom role",
      isRoleId("sec-auditor") &&
        allRoleIds().includes("tech-writer") &&
        rolesRes.roles.some((r) => r.id === "sec-auditor" && r.custom === true && r.shortLabel === "SecAudit"),
    );

    // Warisan pagar izin berdasarkan capability
    const secPerms = permissionsFor("sec-auditor", repo);
    const writerPerms = permissionsFor("tech-writer", repo);
    const secTask = createTask({
      title: "Audit keamanan auth",
      description: "Audit auth",
      role: "sec-auditor",
      projectId: proj.id,
      pendingStart: true,
    });
    const commitVerdictSec = commandVerdict(secTask.id, "sec-auditor", "git commit -m 'feat: evil'");
    check(
      "custom role readonly_code mewarisi larangan edit workspace & git write",
      isReadOnlyRepoRole("sec-auditor") &&
        !isWriteWorkspaceRole("sec-auditor") &&
        secPerms.deny.some((rule) => rule.startsWith("Edit(") && rule.includes(repo)) &&
        commitVerdictSec.decision === "deny",
    );
    check(
      "custom role write_code boleh menyunting workspace dan ditandai sebagai write-workspace role",
      isWriteWorkspaceRole("tech-writer") &&
        !isReadOnlyRepoRole("tech-writer") &&
        !writerPerms.deny.some((rule) => rule.startsWith("Edit(") && rule.includes(repo)),
    );
    check(
      "fallbackTitle menghapus @mention custom role di awal pesan",
      fallbackTitle("@sec-auditor periksa endpoint login") === "periksa endpoint login",
    );

    // Analitik pemakaian mendukung custom role tanpa error
    const analytics = buildUsageAnalytics({
      tasks: [{ ...secTask, costUsd: 0.25 }],
      projects: [proj],
      curatorCosts: {},
    });
    check(
      "buildUsageAnalytics mencatat tugas & biaya custom role",
      analytics.byRole.some((row) => row.role === "sec-auditor" && row.tasks === 1 && row.costUsd === 0.25),
    );

    // Override prompt global & per-project
    const block = buildPromptOverrideBlock("Gunakan Bahasa Indonesia.", "Selalu jalankan bun test.");
    check(
      "buildPromptOverrideBlock menyusun blok global & project dengan heading jelas",
      block.includes("Aturan tambahan pemilik produk (global)") && block.includes("Aturan tambahan khusus project"),
    );

    const putGlobal = await fetch(`${baseUrl}/api/prompt-overrides`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "sec-auditor", text: "Sertakan referensi CWE di tiap temuan." }),
    });
    const putProjPrompt = await fetch(`${baseUrl}/api/projects/${proj.id}/prompt-overrides`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role: "sec-auditor", text: "Fokus ke endpoint /api/payments." }),
    });
    const combined = promptOverrideBlock("sec-auditor", proj.id);
    check(
      "HTTP PUT /prompt-overrides (global & project) tergabung di promptOverrideBlock()",
      putGlobal.ok && putProjPrompt.ok && combined.includes("referensi CWE") && combined.includes("/api/payments"),
    );

    // Nama bawaan objek bukan peran
    let protoRejected = false;
    try {
      saveCustomRole({ id: "constructor", title: "Aneh", capability: "readonly_code", persona: "x" });
    } catch {
      protoRejected = true;
    }
    check(
      "nama bawaan objek JavaScript tidak dikenali sebagai peran",
      protoRejected && !isRoleId("toString") && !isRoleId("constructor") && roleOrFallback("constructor").title === "constructor",
    );

    // Role yang masih dipakai tidak bisa dihapus
    updateSettings({ modes: { ...getSettings().modes, "sec-auditor": "auto" }, efforts: { "sec-auditor": "low" }, claudeModels: { "sec-auditor": "claude-uji" } });
    const busyRole = await fetch(`${baseUrl}/api/custom-roles/sec-auditor`, { method: "DELETE" });
    check("DELETE /custom-roles/:id ditolak selama ada tugas aktif yang memakainya", busyRole.status === 409 && (await busyRole.text()).includes(secTask.id) && isRoleId("sec-auditor"));
    updateTask(secTask.id, { status: "done" });

    // Hapus custom role — roleOrFallback tetap aman untuk tugas lama!
    const delRole = await fetch(`${baseUrl}/api/custom-roles/sec-auditor`, { method: "DELETE" });
    check(
      "DELETE /custom-roles/:id menghapus role, dan roleOrFallback tetap aman untuk riwayat tugas",
      delRole.ok && !isRoleId("sec-auditor") && roleOrFallback("sec-auditor").id === "sec-auditor",
    );
    const left = getSettings();
    check(
      "setelan dan aturan tambahan role yang dihapus ikut hilang, milik role lain tetap",
      ![left.modes, left.efforts, left.claudeModels].some((map) => "sec-auditor" in map) && Boolean(left.modes.qa) && !promptOverrideBlock("sec-auditor", undefined).includes("CWE"),
      JSON.stringify(left),
    );
    deleteCustomRole("tech-writer");
  }

  // Project yang dihapus tidak mewariskan koneksi database dan token ke project baru bernama sama
  {
    const old = createProject({ name: "Toko Warisan", workspaceDir: repo });
    await fetch(`${baseUrl}/api/projects/${old.id}/db`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ engine: "postgres", dsn: "postgres://u:rahasia@db/toko", allowedRoles: ["qa"] }) });
    await fetch(`${baseUrl}/api/projects/${old.id}/tracker`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ github: { enabled: true, repo: "acme/toko", token: "ghp_uji" } }) });
    const files = [CONFIG.dbConfigsDir, CONFIG.trackerConfigsDir].map((dir) => join(dir, `${old.id}.json`));
    const existed = projectDbEnabledFor(old.id, "qa") && files.every((file) => existsSync(file));
    deleteProject(old.id);
    const fresh = createProject({ name: "Toko Warisan", workspaceDir: repo });
    check("deleteProject ikut menghapus DSN database dan token tracker", existed && fresh.id === old.id && files.every((file) => !existsSync(file)) && !projectDbEnabledFor(fresh.id, "qa"), JSON.stringify({ existed, id: fresh.id }));
  }

  // ============================================================
  // 3. Issue Tracker Sync (GitHub Issues/PR & Promag)
  // ============================================================
  {
    // 3a. Parser URL / key & git remote
    const pPr = parseTrackerInput("https://github.com/acme/webapp/pull/77");
    const pIssue = parseTrackerInput("https://github.com/acme/webapp/issues/19");
    const pPromagKey = parseTrackerInput("web-103");
    const pPromagUrl = parseTrackerInput("https://hub.vesperia.id/tasks/WEB-103");
    const pBad = parseTrackerInput("bukan url tracker");

    check(
      "parseTrackerInput mengenali GitHub PR, GitHub Issue, key Promag, dan URL Promag",
      pPr?.tracker === "github" &&
        pPr.kind === "pr" &&
        pPr.number === 77 &&
        pIssue?.tracker === "github" &&
        pIssue.kind === "issue" &&
        pPromagKey?.tracker === "promag" &&
        pPromagKey.taskRef === "WEB-103" &&
        pPromagUrl?.tracker === "promag" &&
        pPromagUrl.taskRef === "WEB-103" &&
        pBad === undefined,
    );
    check(
      "parseGitHubRemoteUrl mengurai remote SSH maupun HTTPS",
      parseGitHubRemoteUrl("git@github.com:acme/webapp.git") === "acme/webapp" &&
        parseGitHubRemoteUrl("https://github.com/acme/webapp.git") === "acme/webapp",
    );

    // 3b. Konfigurasi tracker & deteksi remote otomatis
    const initTracker = (await (await fetch(`${baseUrl}/api/projects/${proj.id}/tracker`)).json()) as {
      detectedRepo: string | null;
    };
    check("GET /projects/:id/tracker mendeteksi repo GitHub otomatis dari git remote", initTracker.detectedRepo === "acme/webapp");

    const saveTrackerRes = await fetch(`${baseUrl}/api/projects/${proj.id}/tracker`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        github: {
          enabled: true,
          repo: "acme/webapp",
          token: "gh-secret-token-123456",
          apiBaseUrl: mockBase,
          defaultLabels: ["ai-team", "qa-finding"],
        },
        promag: {
          enabled: true,
          mcpUrl: `${mockBase}/promag/mcp`,
          apiKey: "pm-secret-key-987654",
          projectId: "proj-pm-1",
          projectName: "Web App",
          defaultStatus: "todo",
        },
      }),
    });
    const saveTrackerJson = (await saveTrackerRes.json()) as {
      ok?: boolean;
      tracker?: { github?: Record<string, unknown>; promag?: Record<string, unknown> };
    };
    const trackerFileMode = statSync(join(CONFIG.trackerConfigsDir, `${proj.id}.json`)).mode & 0o777;
    check(
      "PUT /projects/:id/tracker menyimpan chmod 0600 dan menyamarkan token/API key di response",
      saveTrackerRes.ok &&
        trackerFileMode === 0o600 &&
        saveTrackerJson.tracker?.github?.hasToken === true &&
        !("token" in (saveTrackerJson.tracker?.github ?? {})) &&
        saveTrackerJson.tracker?.promag?.hasApiKey === true &&
        !("apiKey" in (saveTrackerJson.tracker?.promag ?? {})),
    );

    // 3c. Test koneksi ke mock GitHub & mock Promag MCP (SSE)
    const testGhRes = await fetch(`${baseUrl}/api/projects/${proj.id}/tracker/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "github" }),
    });
    const testGhJson = (await testGhRes.json()) as { ok?: boolean; fullName?: string; via?: string };
    check(
      "POST /projects/:id/tracker/test (GitHub) berhasil via token ke mock API",
      testGhRes.ok && testGhJson.fullName === "acme/webapp" && testGhJson.via === "token",
    );

    const testPmRes = await fetch(`${baseUrl}/api/projects/${proj.id}/tracker/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "promag" }),
    });
    const testPmJson = (await testPmRes.json()) as {
      ok?: boolean;
      user?: string;
      projects?: Array<{ id: string; key?: string }>;
    };
    check(
      "POST /projects/:id/tracker/test (Promag MCP Streamable HTTP + SSE) membaca user & daftar project",
      testPmRes.ok && testPmJson.user === "Jae" && testPmJson.projects?.[0]?.key === "WEB",
    );

    // 3d. Ekspor temuan F-001 (dengan report.md & screenshot bukti) ke GitHub & Promag
    const qaTask = createTask({
      title: "Uji checkout",
      description: "Uji checkout staging",
      role: "qa",
      projectId: proj.id,
      pendingStart: true,
    });
    writeFileSync(
      reportPath(qaTask.id),
      "# Laporan QA\n\n## Temuan\n\n### T-1 — Total diskon salah saat kupon dipakai 2 kali\nLangkah reproduksi: klik terapkan kupon 2x.\nBukti: ./assets/kupon-bug.png\n",
    );
    mkdirSync(assetsDir(qaTask.id), { recursive: true });
    writeFileSync(join(assetsDir(qaTask.id), "kupon-bug.png"), Buffer.from("fake-png"));

    const finding = upsertFinding(
      proj.id,
      {
        title: "Total diskon salah saat kupon dipakai 2 kali",
        area: "Checkout",
        severity: "blocker",
        summary: "Nilai total bisa menjadi negatif ketika tombol kupon diklik cepat dua kali.",
        occurrence: { taskId: qaTask.id, localId: "T-1", note: "Tereproduksi di staging" },
      },
      "curator",
    );

    // Uji formatter murni
    const ghFormatted = formatFindingForGitHub(finding, {
      projectName: proj.name,
      reportExcerpt: "Langkah reproduksi: klik 2x",
      evidenceFiles: [`${qaTask.id}/assets/kupon-bug.png`],
    });
    const pmFormatted = formatFindingForPromag(finding, { projectName: proj.name });
    check(
      "formatter ekspor menyertakan [F-001], severity→priority urgent, cuplikan, dan bukti",
      ghFormatted.title.startsWith("[F-001]") &&
        ghFormatted.body.includes("kupon-bug.png") &&
        ghFormatted.labels.includes("blocker") &&
        pmFormatted.priority === "urgent",
    );

    const exportTo = (body: Record<string, unknown>) =>
      fetch(`${baseUrl}/api/projects/${proj.id}/findings/${finding.id}/export`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    // Pratinjau: isi yang sama dengan yang dikirim, tanpa mengirim apa pun
    {
      mockCaptured.ghIssue = undefined;
      const read = async (body: Record<string, unknown>) =>
        ((await (await exportTo({ tracker: "github", preview: true, ...body })).json()) as { preview?: { title: string; body: string } }).preview;
      const full = await read({});
      const bare = await read({ includeReport: false });
      check(
        "pratinjau ekspor memuat cuplikan & bukti, atau tidak sama sekali kalau dimatikan, dan tidak mengirim",
        Boolean(full?.title.startsWith("[F-001]")) &&
          Boolean(full?.body.includes("Langkah reproduksi")) &&
          Boolean(bare?.body.includes("Nilai total bisa menjadi negatif")) &&
          !bare?.body.includes("Langkah reproduksi") &&
          !bare?.body.includes("kupon-bug.png") &&
          mockCaptured.ghIssue === undefined &&
          !getFinding(proj.id, finding.id)?.externalRefs?.length,
        JSON.stringify({ full, bare }),
      );
    }

    // Ekspor HTTP ke GitHub
    const expGhRes = await fetch(`${baseUrl}/api/projects/${proj.id}/findings/${finding.id}/export`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tracker: "github" }),
    });
    const expGhJson = (await expGhRes.json()) as { ok?: boolean; ref?: { tracker: string; id: string; url?: string } };
    check(
      "POST /findings/F-001/export ke GitHub membuat issue dengan cuplikan laporan & menyimpan externalRef",
      expGhRes.ok &&
        expGhJson.ref?.id === "#42" &&
        String((mockCaptured.ghIssue as { body?: string } | undefined)?.body ?? "").includes("Langkah reproduksi") &&
        String((mockCaptured.ghIssue as { body?: string } | undefined)?.body ?? "").includes("kupon-bug.png"),
    );

    // Ekspor HTTP ke Promag
    const expPmRes = await fetch(`${baseUrl}/api/projects/${proj.id}/findings/${finding.id}/export`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tracker: "promag" }),
    });
    const expPmJson = (await expPmRes.json()) as { ok?: boolean; ref?: { tracker: string; id: string } };
    const reloadedFinding = getFinding(proj.id, finding.id);
    check(
      "POST /findings/F-001/export ke Promag membuat task & kedua externalRefs tersimpan di register",
      expPmRes.ok &&
        expPmJson.ref?.id === "WEB-108" &&
        mockCaptured.promagTask?.priority === "urgent" &&
        reloadedFinding?.externalRefs?.length === 2,
    );

    // Klik kedua tidak membuat issue ganda; mengirim lagi harus disengaja
    {
      mockCaptured.ghIssue = undefined;
      const twice = await exportTo({ tracker: "github" });
      const blocked = twice.status === 409 && mockCaptured.ghIssue === undefined;
      const pair = await Promise.all([exportTo({ tracker: "github", again: true }), exportTo({ tracker: "github", again: true })]);
      check(
        "ekspor ulang ditolak kecuali disengaja, dan dua permintaan bersamaan hanya membuat satu issue",
        blocked && pair.map((res) => res.status).sort().join() === "200,409" && mockCaptured.ghIssue !== undefined,
        `${twice.status} ${pair.map((res) => res.status)}`,
      );
    }

    // 3e. Impor konteks PR GitHub, Issue GitHub, dan Task Promag
    const impPrRes = await fetch(`${baseUrl}/api/tracker/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "https://github.com/acme/webapp/pull/77", projectId: proj.id }),
    });
    const impPrJson = (await impPrRes.json()) as { ok?: boolean; suggestedRole?: string; prompt?: string };
    check(
      "POST /tracker/import untuk PR GitHub merekomendasikan Reviewer & menyertakan branch + daftar file berubah",
      impPrRes.ok &&
        impPrJson.suggestedRole === "reviewer" &&
        String(impPrJson.prompt).includes("fix/checkout-lock") &&
        String(impPrJson.prompt).includes("src/checkout.ts"),
    );

    const impIssueRes = await fetch(`${baseUrl}/api/tracker/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "https://github.com/acme/webapp/issues/19", projectId: proj.id }),
    });
    const impIssueJson = (await impIssueRes.json()) as { ok?: boolean; suggestedRole?: string; prompt?: string };
    check(
      "POST /tracker/import untuk GitHub Issue merekomendasikan Engineer & menyertakan deskripsi",
      impIssueRes.ok && impIssueJson.suggestedRole === "engineer" && String(impIssueJson.prompt).includes("Export CSV"),
    );

    const impPmRes = await fetch(`${baseUrl}/api/tracker/import`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: "WEB-103", projectId: proj.id }),
    });
    const impPmJson = (await impPmRes.json()) as { ok?: boolean; suggestedRole?: string; prompt?: string };
    check(
      "POST /tracker/import untuk key Promag WEB-103 mengambil detail MCP & merekomendasikan Engineer",
      impPmRes.ok && impPmJson.suggestedRole === "engineer" && String(impPmJson.prompt).includes("validasi diskon voucher"),
    );

    // Uji murni formatImportedTaskPrompt
    const purePrompt = formatImportedTaskPrompt({
      tracker: "github",
      kind: "pr",
      id: "#12",
      title: "Refactor auth",
      body: "Split middleware",
      baseBranch: "main",
      headBranch: "refactor/auth",
    });
    check("formatImportedTaskPrompt memetakan PR ke role reviewer", purePrompt.suggestedRole === "reviewer");
  }
} finally {
  server.close();
  mockServer.close();
  rmSync(sandbox, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan Point 3 lolos.");
