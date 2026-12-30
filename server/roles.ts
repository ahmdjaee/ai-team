import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EffortLevel, PermissionMode } from "@anthropic-ai/claude-agent-sdk";
import { CONFIG } from "./config.ts";
import { getCustomRole, listCustomRoles, type CustomRole, type RoleCapability, type RoleTone } from "./custom-roles.ts";
import { ANTIGRAVITY_CODE_DIR, PERSONAL_GEMINI_DIR } from "./protected.ts";
import type { AutonomyMode, BuiltInRoleId, RoleId } from "./types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const persona = (name: string): string => readFileSync(join(here, "prompts", `${name}.md`), "utf8");

/** Bentuk `//abs/path`: rule izin yang menunjuk path absolut di disk, bukan relatif ke cwd. */
const abs = (path: string): string => `//${path.replace(/^\/+/, "")}`;

export type RoleDef = {
  id: RoleId;
  title: string;
  shortLabel?: string;
  code?: string;
  tone?: RoleTone;
  custom?: boolean;
  capability?: RoleCapability;
  blurb: string;
  model: string;
  effort: EffortLevel;
  permissionMode: PermissionMode;
  permissions: { allow: string[]; ask: string[]; deny: string[] };
  allowedTools: string[];
  disallowedTools: string[];
  persona: string;
  usesBrowser: boolean;
  producesReport: boolean;
};

/**
 * Tool Artifact Claude Code: membuat/mengubah halaman claude.ai. Pemilik melarang Artifact di laptop ini, dan
 * larangan di `~/.claude/CLAUDE.md` tidak terbaca sesi app (folder login app terpisah) — jadi ditolak di sini,
 * di semua mode (aturan deny juga berlaku di mode Auto), dan disembunyikan dari model lewat `disallowedTools`.
 */
export const ARTIFACT_TOOLS = ["Artifact", "ArtifactComments", "ArtifactData"];

export const DENY_ALWAYS = [
  // Konektor claude.ai milik akun (Figma, Mobbin, Claude Docs, dll.) ikut menempel ke sesi CLI.
  // Tim ini hanya boleh memakai tool buatan aplikasi ini, bukan konektor pribadi Anda.
  "mcp__claude_ai_*",
  ...ARTIFACT_TOOLS,
  "Bash(sudo:*)",
  "Bash(mkfs:*)",
  "Bash(dd:*)",
  "Bash(shutdown:*)",
  "Bash(reboot:*)",
  `Edit(${abs("etc/**")})`,
  `Edit(${abs(`${homedir()}/.claude/**`)})`,
  `Read(${abs(`${homedir()}/.claude/.credentials.json`)})`,
  // Catatan pribadi pemilik produk: ada di folder tugas yang boleh dibaca agen,
  // jadi larangannya harus eksplisit.
  `Read(${abs(`${CONFIG.tasksDir}/**/notes.md`)})`,
  `Write(${abs(`${CONFIG.tasksDir}/**/notes.md`)})`,
  `Edit(${abs(`${CONFIG.tasksDir}/**/notes.md`)})`,
  // Draf pesan yang belum Anda kirim juga bukan untuk bot.
  `Read(${abs(`${CONFIG.tasksDir}/**/draft.json`)})`,
  `Write(${abs(`${CONFIG.tasksDir}/**/draft.json`)})`,
  `Edit(${abs(`${CONFIG.tasksDir}/**/draft.json`)})`,
  // Mesin Antigravity: data & hooks.json milik AI Team, ~/.gemini pribadi, dan kode hook-nya.
  // Bot Claude yang menyunting salah satunya bisa mematikan pagar bot Gemini.
  // Akun AI milik app (token Claude, keyring Google) dan metadatanya.
  `Read(${abs(`${CONFIG.dataDir}/accounts.json`)})`,
  ...[
    ...new Set([
      CONFIG.accountsDir,
      CONFIG.browserSessionsDir,
      CONFIG.dbConfigsDir,
      CONFIG.trackerConfigsDir,
      CONFIG.antigravity.dir,
      CONFIG.opencode.dir,
      PERSONAL_GEMINI_DIR,
    ]),
  ].flatMap((dir) => [
    `Read(${abs(`${dir}/**`)})`,
    `Write(${abs(`${dir}/**`)})`,
    `Edit(${abs(`${dir}/**`)})`,
  ]),
  `Write(${abs(`${ANTIGRAVITY_CODE_DIR}/**`)})`,
  `Edit(${abs(`${ANTIGRAVITY_CODE_DIR}/**`)})`,
];

/**
 * Perintah git yang dibaca Reviewer tanpa kartu persetujuan. `branch` juga punya bentuk yang mengubah
 * (`git branch -D x`, `git branch baru`); bentuk itu ditolak pagar keras server/readonly-repo.ts di semua mode.
 */
const GIT_READS = ["status", "diff", "log", "show", "blame", "branch", "for-each-ref", "rev-list", "rev-parse", "merge-base", "ls-files"];

/**
 * Perintah git yang mengubah working tree, index, branch, atau remote. Workspace dipakai bersama tugas lain
 * (Reviewer jalan paralel dengan Engineer), jadi role yang hanya menilai tidak boleh menjalankannya di mode apa pun.
 */
const GIT_WRITES = [
  "add",
  "am",
  "apply",
  "checkout",
  "cherry-pick",
  "clean",
  "commit",
  "merge",
  "pull",
  "push",
  "rebase",
  "reset",
  "restore",
  "revert",
  "stash",
  "switch",
];

export const ROLES: Record<BuiltInRoleId, RoleDef> = {
  qa: {
    id: "qa",
    title: "QA Engineer",
    shortLabel: "QA",
    code: "QA",
    tone: "green",
    blurb: "Menguji lewat browser, mengumpulkan bukti, menulis laporan Markdown.",
    model: CONFIG.models.qa,
    effort: CONFIG.effort.qa,
    permissionMode: "acceptEdits",
    permissions: {
      allow: ["mcp__browser__*", "mcp__team__*", "mcp__db__*", "Read", "Glob", "Grep", "TodoWrite"],
      // Catatan: rule `ask` dievaluasi SEBELUM rule `allow`, jadi menaruh "Bash" di sini
      // akan menelan seluruh allow-list. Perintah yang tidak ada di allow tetap minta
      // persetujuan lewat canUseTool karena tidak di-auto-approve oleh permissionMode.
      ask: [],
      deny: [
        // Larangan menyunting workspace ditambahkan per project oleh permissionsFor().
        "Bash(rm:*)",
        "Bash(git push:*)",
        "Bash(git commit:*)",
        ...DENY_ALWAYS,
      ],
    },
    allowedTools: [],
    disallowedTools: [],
    persona: persona("qa"),
    usesBrowser: true,
    producesReport: true,
  },
  engineer: {
    id: "engineer",
    title: "Software Engineer",
    shortLabel: "Engineer",
    code: "EN",
    tone: "blue",
    blurb: "Mengerjakan perubahan kode di workspace, menjalankan test, melaporkan diff.",
    model: CONFIG.models.engineer,
    effort: CONFIG.effort.engineer,
    permissionMode: "acceptEdits",
    permissions: {
      allow: [
        "mcp__team__*",
        "Read",
        "Glob",
        "Grep",
        "TodoWrite",
        "Bash(npm test:*)",
        "Bash(npm run test:*)",
        "Bash(npm run typecheck:*)",
        "Bash(npm run lint:*)",
        "Bash(npm run build:*)",
        "Bash(bun test:*)",
        "Bash(bun run test:*)",
        "Bash(bun run typecheck:*)",
        "Bash(bun run lint:*)",
        "Bash(bun run build:*)",
        "Bash(./vendor/bin/phpunit:*)",
        "Bash(vendor/bin/phpunit:*)",
        "Bash(php artisan test:*)",
        "Bash(composer test:*)",
        "Bash(pytest:*)",
        "Bash(npx tsc:*)",
        "Bash(npx vitest:*)",
        "Bash(git status:*)",
        "Bash(git diff:*)",
        "Bash(git log:*)",
        // Gerbang "hanya kalau diminta pemilik" ada di hook, lihat server/policy.ts.
        "Bash(git add:*)",
        "Bash(git commit:*)",
        "Bash(ls:*)",
        "Bash(cat:*)",
        "Bash(head:*)",
        "Bash(tail:*)",
        "Bash(wc:*)",
        "Bash(grep:*)",
        "Bash(rg:*)",
      ],
      ask: [],
      deny: [
        "Bash(git push:*)",
        "Bash(git reset --hard:*)",
        "Bash(git checkout:*)",
        "Bash(rm -rf:*)",
        "Bash(docker:*)",
        "Bash(systemctl:*)",
        ...DENY_ALWAYS,
      ],
    },
    allowedTools: [],
    disallowedTools: [],
    persona: persona("engineer"),
    usesBrowser: false,
    producesReport: true,
  },
  devops: {
    id: "devops",
    title: "DevOps Engineer",
    shortLabel: "DevOps",
    code: "DO",
    tone: "orange",
    blurb: "Inspeksi server, rencana + rollback, eksekusi setelah Anda setujui.",
    model: CONFIG.models.devops,
    effort: CONFIG.effort.devops,
    permissionMode: "default",
    permissions: {
      allow: [
        "mcp__team__*",
        "mcp__db__*",
        "Read",
        "Glob",
        "Grep",
        "TodoWrite",
        "Bash(cat:*)",
        "Bash(head:*)",
        "Bash(tail:*)",
        "Bash(ls:*)",
        "Bash(find:*)",
        "Bash(grep:*)",
        "Bash(rg:*)",
        "Bash(wc:*)",
        "Bash(stat:*)",
        "Bash(du:*)",
        "Bash(uname:*)",
        "Bash(ip:*)",
        "Bash(lsof:*)",
        "Bash(netstat:*)",
        "Bash(curl -s:*)",
        "Bash(curl -I:*)",
        "Bash(docker inspect:*)",
        "Bash(docker compose config:*)",
        "Bash(systemctl show:*)",
        "Bash(systemctl list-units:*)",
        "Bash(systemctl is-active:*)",
        "Bash(systemctl cat:*)",
        "Bash(nginx -T:*)",
        "Bash(docker ps:*)",
        "Bash(docker logs:*)",
        "Bash(docker compose ps:*)",
        "Bash(docker compose logs:*)",
        "Bash(systemctl status:*)",
        "Bash(journalctl:*)",
        "Bash(df:*)",
        "Bash(free:*)",
        "Bash(uptime:*)",
        "Bash(ss:*)",
        "Bash(ps:*)",
        "Bash(nginx -t:*)",
        "Bash(git status:*)",
        "Bash(git log:*)",
        // Laporan tugas: tanpa ini setiap penulisan report.md memunculkan kartu persetujuan.
        // Sengaja hanya folder tugas — kode dan konfigurasi server tetap butuh persetujuan.
        `Write(${abs(`${CONFIG.tasksDir}/**`)})`,
        `Edit(${abs(`${CONFIG.tasksDir}/**`)})`,
      ],
      ask: [],
      deny: ["Bash(rm -rf /:*)", "Bash(chmod -R 777:*)", ...DENY_ALWAYS],
    },
    allowedTools: [],
    disallowedTools: [],
    persona: persona("devops"),
    usesBrowser: false,
    producesReport: true,
  },
  uiux: {
    id: "uiux",
    title: "UI/UX Designer",
    shortLabel: "UI/UX",
    code: "UX",
    tone: "yellow",
    blurb: "Mengaudit tampilan dan alur lewat browser, menulis temuan dan spesifikasi untuk Engineer.",
    model: CONFIG.models.uiux,
    effort: CONFIG.effort.uiux,
    permissionMode: "acceptEdits",
    permissions: {
      allow: ["mcp__browser__*", "mcp__team__*", "Read", "Glob", "Grep", "TodoWrite"],
      ask: [],
      deny: [
        // Larangan menyunting workspace ditambahkan per project oleh permissionsFor().
        "Bash(rm:*)",
        "Bash(git push:*)",
        "Bash(git commit:*)",
        ...DENY_ALWAYS,
      ],
    },
    allowedTools: [],
    disallowedTools: [],
    persona: persona("uiux"),
    usesBrowser: true,
    producesReport: true,
  },
  reviewer: {
    id: "reviewer",
    title: "Code Reviewer",
    shortLabel: "Reviewer",
    code: "RV",
    tone: "purple",
    blurb: "Me-review diff dan kode di workspace, menulis temuan berlokasi file:baris untuk Engineer; tidak mengubah kode.",
    model: CONFIG.models.reviewer,
    effort: CONFIG.effort.reviewer,
    // acceptEdits hanya supaya report.md di folder tugas tidak memunculkan kartu; workspace ditolak permissionsFor().
    permissionMode: "acceptEdits",
    permissions: {
      allow: [
        "mcp__team__*",
        "Read",
        "Glob",
        "Grep",
        "TodoWrite",
        ...GIT_READS.map((sub) => `Bash(git ${sub}:*)`),
        // Mesin Antigravity tidak punya Grep/Glob: pencarian dan potongan output lewat shell.
        "Bash(ls:*)",
        "Bash(cat:*)",
        "Bash(grep:*)",
        "Bash(rg:*)",
        "Bash(head:*)",
        "Bash(tail:*)",
        "Bash(wc:*)",
      ],
      ask: [],
      deny: [
        // Larangan menyunting workspace ditambahkan per project oleh permissionsFor().
        "Bash(rm:*)",
        // Deny awalan ini menolak bentuk biasa lebih awal dengan pesan yang jelas. Pagar sebenarnya ada di
        // server/readonly-repo.ts (dipasang guard.ts): git hanya baca, tulis hanya di folder tugas, di mode apa pun.
        // cwd sesi sudah workspace; `git -C` hanya membuka jalan memutar dari deny di bawah.
        "Bash(git -C:*)",
        ...GIT_WRITES.map((sub) => `Bash(git ${sub}:*)`),
        ...DENY_ALWAYS,
      ],
    },
    allowedTools: [],
    disallowedTools: [],
    persona: persona("reviewer"),
    usesBrowser: false,
    producesReport: true,
  },
};

/** Role yang hanya menilai: kodenya dibaca, perbaikannya tugas Engineer. */
const READS_WORKSPACE_ONLY = new Set<string>(["qa", "uiux", "reviewer"]);

/** Konversi CustomRole menjadi RoleDef dengan pagar izin yang diturunkan dari preset kapabilitasnya. */
export function customRoleToDef(custom: CustomRole): RoleDef {
  const baseSource =
    custom.capability === "write_code"
      ? ROLES.engineer
      : custom.capability === "browser_audit"
        ? ROLES.uiux
        : custom.capability === "ops_readonly"
          ? ROLES.reviewer
          : ROLES.reviewer;
  const allow = [...new Set([...baseSource.permissions.allow, "mcp__db__*", ...(custom.usesBrowser ? ["mcp__browser__*"] : [])])];
  return {
    id: custom.id,
    title: custom.title,
    shortLabel: custom.shortLabel,
    code: custom.code,
    tone: custom.tone,
    custom: true,
    capability: custom.capability,
    blurb: custom.blurb,
    model: baseSource.model,
    effort: custom.defaultEffort,
    permissionMode: baseSource.permissionMode,
    permissions: {
      allow,
      ask: [],
      deny: [...baseSource.permissions.deny],
    },
    allowedTools: [],
    disallowedTools: [],
    persona: custom.persona,
    usesBrowser: custom.usesBrowser,
    producesReport: custom.producesReport,
  };
}

export function getRole(id: string): RoleDef | undefined {
  if (Object.hasOwn(ROLES, id)) return ROLES[id as BuiltInRoleId];
  const custom = getCustomRole(id);
  return custom ? customRoleToDef(custom) : undefined;
}

/** Selalu mengembalikan RoleDef (fallback aman bila custom role pernah dihapus tapi dirujuk tugas lama). */
export function roleOrFallback(id: string): RoleDef {
  return (
    getRole(id) ?? {
      ...ROLES.reviewer,
      id,
      title: id,
      shortLabel: id.slice(0, 14),
      code: id.slice(0, 2).toUpperCase(),
      tone: "gray",
      custom: true,
    }
  );
}

/** Semua role aktif: 5 role bawaan diikuti custom role. */
export function allRoles(): RoleDef[] {
  return [...Object.values(ROLES), ...listCustomRoles().map(customRoleToDef)];
}

export function allRoleIds(): RoleId[] {
  return allRoles().map((role) => role.id);
}

/** Role yang diizinkan menulis ke folder workspace (memerlukan kunci workspace / worktree). */
export function isWriteWorkspaceRole(roleId: RoleId): boolean {
  if (roleId === "engineer" || roleId === "devops") return true;
  return getCustomRole(roleId)?.capability === "write_code";
}

/** Role yang tunduk pada pagar read-only git (`server/readonly-repo.ts`). */
export function isReadOnlyRepoRole(roleId: RoleId): boolean {
  if (roleId === "reviewer") return true;
  const cap = getCustomRole(roleId)?.capability;
  return cap === "readonly_code" || cap === "ops_readonly";
}

/**
 * Aturan izin yang memuat path folder, dihitung per project.
 * Workspace tiap project berbeda, jadi rule ini tidak bisa dibekukan saat modul dimuat.
 */
export function permissionsFor(roleId: RoleId, workspaceDir: string): RoleDef["permissions"] {
  const role = roleOrFallback(roleId);
  const base = role.permissions;
  const readOnlyWorkspace =
    READS_WORKSPACE_ONLY.has(roleId) ||
    (role.custom && role.capability !== "write_code");
  if (!readOnlyWorkspace) return base;
  return { ...base, deny: [`Edit(${abs(`${workspaceDir}/**`)})`, ...base.deny] };
}

/**
 * Mode otonomi tugas → permissionMode SDK.
 * "ask" sengaja memakai mode bawaan tiap role, supaya perilakunya persis seperti sebelum
 * fitur ini ada: QA & Engineer auto-approve edit berkas, DevOps menanyakan semuanya.
 */
export function resolvePermissionMode(role: RoleDef, mode: AutonomyMode): PermissionMode {
  if (mode === "auto") return "auto";
  if (mode === "readonly") return "plan";
  return role.permissionMode;
}

export const BUILTIN_ROLE_IDS = Object.keys(ROLES) as BuiltInRoleId[];
export const ROLE_IDS: BuiltInRoleId[] = BUILTIN_ROLE_IDS;

export function isRoleId(value: string): boolean {
  return Object.hasOwn(ROLES, value) || Boolean(getCustomRole(value));
}
