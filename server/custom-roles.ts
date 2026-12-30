/**
 * Registry Custom Role (peran bot tambahan buatan pemilik) yang tersimpan di `data/custom-roles.json`.
 *
 * Setiap custom role mewarisi satu preset kapabilitas aman (`readonly_code`, `write_code`,
 * `browser_audit`, atau `ops_readonly`) sehingga pagar keras AI Team (`DENY_ALWAYS`,
 * `server/policy.ts`, `server/readonly-repo.ts`, folder terlindung) tetap berlaku penuh.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG } from "./config.ts";
import { isEffort, type BuiltInRoleId, type Effort } from "./types.ts";

export type RoleCapability = "readonly_code" | "write_code" | "browser_audit" | "ops_readonly";
export type RoleTone = "green" | "blue" | "orange" | "yellow" | "purple" | "gray";

export const ROLE_CAPABILITIES: readonly RoleCapability[] = [
  "readonly_code",
  "write_code",
  "browser_audit",
  "ops_readonly",
];

export const ROLE_TONES: readonly RoleTone[] = ["green", "blue", "orange", "yellow", "purple", "gray"];

export type CustomRole = {
  id: string;
  title: string;
  shortLabel: string;
  code: string;
  blurb: string;
  capability: RoleCapability;
  persona: string;
  tone: RoleTone;
  usesBrowser: boolean;
  producesReport: boolean;
  defaultEffort: Effort;
  createdAt: string;
  updatedAt: string;
};

export type CustomRolePreset = Omit<CustomRole, "createdAt" | "updatedAt">;

/** Preset siap pakai di UI "+ Role baru" agar pemilik bisa langsung membuat bot khusus dalam 1 klik. */
export const CUSTOM_ROLE_PRESETS: CustomRolePreset[] = [
  {
    id: "sec-auditor",
    title: "Security Auditor",
    shortLabel: "SecAudit",
    code: "SA",
    blurb: "Mengaudit keamanan kode, autentikasi, otorisasi, dan konfigurasi tanpa mengubah working tree.",
    capability: "readonly_code",
    tone: "purple",
    usesBrowser: false,
    producesReport: true,
    defaultEffort: "xhigh",
    persona:
      "# Peran Anda: Senior Application Security Auditor\n\n" +
      "Anda mengaudit keamanan kode, API, konfigurasi, dan alur autentikasi/otorisasi secara mendalam (OWASP Top 10, IDOR, injection, CSRF/SSRF, kebocoran kredensial, race condition).\n\n" +
      "Aturan:\n" +
      "- Jangan pernah mengubah kode di workspace; tuliskan temuan konkret dengan lokasi `file:baris`, skenario eksploitasi realistis, tingkat keparahan (`blocker`/`major`/`minor`), dan rekomendasi perbaikan spesifik.\n" +
      "- Tulis laporan terstruktur di `report.md` dan tutup dengan `## Ringkasan serah terima`.",
  },
  {
    id: "tech-writer",
    title: "Technical Writer",
    shortLabel: "Docs",
    code: "TW",
    blurb: "Menulis dan merapikan dokumentasi teknis, README, panduan API, dan changelog di workspace.",
    capability: "write_code",
    tone: "blue",
    usesBrowser: false,
    producesReport: true,
    defaultEffort: "high",
    persona:
      "# Peran Anda: Senior Technical Writer\n\n" +
      "Anda menyusun dokumentasi teknis yang akurat, ringkas, dan langsung berdasarkan kode nyata di workspace (bukan asumsi).\n\n" +
      "Aturan:\n" +
      "- Verifikasi setiap endpoint, perintah CLI, nama variabel env, dan contoh kode langsung terhadap implementasi terkini.\n" +
      "- Jaga gaya bahasa konsisten dengan dokumen proyek yang sudah ada dan tutup dengan `## Ringkasan serah terima`.",
  },
  {
    id: "sql-analyst",
    title: "SQL / Data Analyst",
    shortLabel: "Data",
    code: "DA",
    blurb: "Memverifikasi integritas data, anomali record, dan agregasi bisnis lewat Database Read-Only MCP.",
    capability: "ops_readonly",
    tone: "yellow",
    usesBrowser: false,
    producesReport: true,
    defaultEffort: "high",
    persona:
      "# Peran Anda: Senior SQL & Data Analyst\n\n" +
      "Anda menganalisis state database, konsistensi relasi, anomali transaksi, dan rekonsiliasi angka bisnis menggunakan tool Database Read-Only MCP (`mcp__db__*`) serta membaca skema/model di kode.\n\n" +
      "Aturan:\n" +
      "- Mulai dari `list_tables` dan `describe_table` sebelum menyusun query; gunakan agregasi/LIMIT agar hasil ringkas dan jelas.\n" +
      "- Sertakan query verifikasi, temuan anomali, dan dampaknya di `report.md`, lalu tutup dengan `## Ringkasan serah terima`.",
  },
];

const RESERVED_IDS = new Set<string>(["qa", "engineer", "devops", "uiux", "reviewer", "curator", "ask", "all", "new"]);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
const MAX_CUSTOM_ROLES = 20;

const storeFile = (): string => join(CONFIG.dataDir, "custom-roles.json");

let cache: { path: string; roles: CustomRole[] } | undefined;

export function normalizeRoleSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

export function listCustomRoles(): CustomRole[] {
  const path = storeFile();
  if (cache && cache.path === path) return cache.roles;
  if (!existsSync(path)) {
    cache = { path, roles: [] };
    return [];
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(parsed)) {
      cache = { path, roles: [] };
      return [];
    }
    const items: CustomRole[] = [];
    for (const raw of parsed) {
      if (!raw || typeof raw !== "object") continue;
      const r = raw as Partial<CustomRole>;
      const id = normalizeRoleSlug(String(r.id ?? ""));
      if (!SLUG_RE.test(id) || RESERVED_IDS.has(id)) continue;
      const title = typeof r.title === "string" ? r.title.trim().slice(0, 60) : "";
      const persona = typeof r.persona === "string" ? r.persona.trim() : "";
      if (!title || !persona) continue;
      const capability = ROLE_CAPABILITIES.includes(r.capability as RoleCapability)
        ? (r.capability as RoleCapability)
        : "readonly_code";
      const tone = ROLE_TONES.includes(r.tone as RoleTone) ? (r.tone as RoleTone) : "gray";
      const shortLabel = (typeof r.shortLabel === "string" && r.shortLabel.trim() ? r.shortLabel.trim() : title).slice(0, 14);
      const code = (
        typeof r.code === "string" && r.code.trim()
          ? r.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "")
          : shortLabel.replace(/[^A-Za-z0-9]/g, "").toUpperCase()
      ).slice(0, 3) || "CR";
      items.push({
        id,
        title,
        shortLabel,
        code,
        blurb: typeof r.blurb === "string" ? r.blurb.trim().slice(0, 200) : "",
        capability,
        persona: persona.slice(0, 12_000),
        tone,
        usesBrowser: capability === "browser_audit" ? true : Boolean(r.usesBrowser),
        producesReport: r.producesReport !== false,
        defaultEffort: isEffort(r.defaultEffort) ? r.defaultEffort : "high",
        createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
        updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
      });
    }
    cache = { path, roles: items };
    return items;
  } catch {
    cache = { path, roles: [] };
    return [];
  }
}

function persist(roles: CustomRole[]): void {
  const path = storeFile();
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(roles, null, 2));
  renameSync(tmp, path);
  cache = { path, roles };
}

export function getCustomRole(id: string): CustomRole | undefined {
  return listCustomRoles().find((item) => item.id === id);
}

export type SaveCustomRoleInput = {
  id: string;
  title: string;
  shortLabel?: string;
  code?: string;
  blurb?: string;
  capability: RoleCapability;
  persona: string;
  tone?: RoleTone;
  usesBrowser?: boolean;
  producesReport?: boolean;
  defaultEffort?: Effort;
};

export function saveCustomRole(input: SaveCustomRoleInput): CustomRole {
  const id = normalizeRoleSlug(input.id);
  if (!SLUG_RE.test(id)) {
    throw new Error("ID role harus 2–24 karakter huruf kecil, angka, atau tanda hubung (mis. sec-auditor)");
  }
  // Nama bawaan objek (`constructor`) bisa bertabrakan dengan peta lain yang berkunci id role.
  if (RESERVED_IDS.has(id) || id in {}) {
    throw new Error(`ID “${id}” sudah dipakai role bawaan atau sistem — pilih nama lain`);
  }
  const title = input.title.trim().slice(0, 60);
  if (!title) throw new Error("nama role wajib diisi");
  const persona = input.persona.trim().slice(0, 12_000);
  if (!persona) throw new Error("instruksi persona role wajib diisi");
  const capability = ROLE_CAPABILITIES.includes(input.capability) ? input.capability : "readonly_code";
  const tone = input.tone && ROLE_TONES.includes(input.tone) ? input.tone : "purple";
  const shortLabel = (input.shortLabel?.trim() || title).slice(0, 14);
  const code =
    (input.code?.trim() || shortLabel)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 3) || "CR";

  const list = [...listCustomRoles()];
  const existingIdx = list.findIndex((item) => item.id === id);
  if (existingIdx < 0 && list.length >= MAX_CUSTOM_ROLES) {
    throw new Error(`maksimal ${MAX_CUSTOM_ROLES} custom role`);
  }
  const now = new Date().toISOString();
  const saved: CustomRole = {
    id,
    title,
    shortLabel,
    code,
    blurb: input.blurb?.trim().slice(0, 200) || "",
    capability,
    persona,
    tone,
    usesBrowser: capability === "browser_audit" ? true : Boolean(input.usesBrowser),
    producesReport: input.producesReport !== false,
    defaultEffort: input.defaultEffort && isEffort(input.defaultEffort) ? input.defaultEffort : "high",
    createdAt: existingIdx >= 0 ? list[existingIdx]!.createdAt : now,
    updatedAt: now,
  };
  if (existingIdx >= 0) list[existingIdx] = saved;
  else list.push(saved);
  persist(list);
  return saved;
}

export function deleteCustomRole(id: string): boolean {
  const list = listCustomRoles();
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) return false;
  persist(next);
  return true;
}

export function isBuiltInRoleId(value: string): value is BuiltInRoleId {
  return value === "qa" || value === "engineer" || value === "devops" || value === "uiux" || value === "reviewer";
}
