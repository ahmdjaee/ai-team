/**
 * Playbook / template tugas & rantai tahapan handoff semi-otomatis (Pipeline).
 *
 * Tiga lapis (project menimpa global, global menimpa bawaan berdasarkan `slug`):
 * - `builtin`: 5 playbook siap pakai (/smoke, /review-sec, /audit-mobile, /bugfix, /feature)
 * - `global`: tersimpan di `data/playbooks.json`
 * - `project`: tersimpan di `data/projects/<id>/playbooks.json`
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG } from "./config.ts";
import { projectDir } from "./projects.ts";
import { isRoleId } from "./roles.ts";
import type { PipelineStep } from "./tasks.ts";
import type { RoleId } from "./types.ts";

export type PlaybookScope = "builtin" | "global" | "project";

export type Playbook = {
  id: string;
  /** Pemicu slash tanpa `/` (huruf kecil, angka, tanda hubung), mis. `smoke`, `review-sec`. */
  slug: string;
  title: string;
  description?: string;
  /** Bot awal; kosong = pakai bot yang sedang aktif di composer. */
  role?: RoleId;
  /** Isi prompt template yang dimasukkan ke kotak chat. */
  prompt: string;
  /** Rantai tahapan handoff semi-otomatis (opsional, minimal 2 tahap). */
  pipeline?: PipelineStep[];
  scope: PlaybookScope;
  projectId?: string;
  updatedAt?: string;
};

export const BUILTIN_PLAYBOOKS: Playbook[] = [
  {
    id: "builtin-smoke",
    slug: "smoke",
    title: "Smoke test alur inti",
    description: "Uji alur utama di browser, kumpulkan screenshot bukti, dan periksa error console/network.",
    role: "qa",
    prompt:
      "Lakukan smoke test pada alur utama aplikasi (halaman awal, autentikasi/navigasi utama, dan aksi inti). " +
      "Sertakan screenshot bukti tiap langkah penting, catat error console maupun request API 4xx/5xx, lalu simpulkan kelayakannya di laporan.",
    scope: "builtin",
  },
  {
    id: "builtin-review-sec",
    slug: "review-sec",
    title: "Review keamanan & edge-case",
    description: "Code review fokus ke autentikasi, otorisasi, validasi input, dan race condition.",
    role: "reviewer",
    prompt:
      "Review perubahan terbaru dengan fokus pada keamanan (validasi input, autentikasi/otorisasi, path traversal, injeksi, kebocoran data sensitif) dan edge-case/race condition. " +
      "Cantumkan lokasi file:baris dan skenario gagal konkret untuk setiap temuan.",
    scope: "builtin",
  },
  {
    id: "builtin-audit-mobile",
    slug: "audit-mobile",
    title: "Audit UI/UX mobile & responsif",
    description: "Periksa layout viewport mobile/tablet, kontras, keterbacaan, dan alur interaksi.",
    role: "uiux",
    prompt:
      "Audit tampilan dan alur halaman pada viewport desktop dan mobile (390×844). " +
      "Periksa overflow horizontal, keterbacaan teks, jarak klik, aksesibilitas dasar, dan konsistensi komponen. Berikan spesifikasi perbaikan konkret untuk Engineer.",
    scope: "builtin",
  },
  {
    id: "builtin-bugfix",
    slug: "bugfix",
    title: "Alur perbaikan bug (Engineer → Reviewer → QA)",
    description: "Rantai 3 tahap dengan gerbang persetujuan: perbaiki kode, review diff, lalu uji ulang di browser.",
    role: "engineer",
    prompt:
      "Investigasi akar masalah dan perbaiki bug berikut, tambahkan unit test untuk mencegah regresi, lalu jalankan test suite:\n\n",
    pipeline: [
      { role: "engineer", note: "Investigasi, perbaiki kode, dan tambahkan test regresi." },
      { role: "reviewer", note: "Review perubahan perbaikan dari Engineer: cek kebenaran logika, edge-case, dan kualitas test." },
      { role: "qa", note: "Uji ulang skenario bug di browser dan verifikasi tidak ada regresi pada alur terkait." },
    ],
    scope: "builtin",
  },
  {
    id: "builtin-feature",
    slug: "feature",
    title: "Alur fitur baru (Engineer → Reviewer → QA)",
    description: "Implementasi fitur lengkap diikuti code review dan pengujian end-to-end QA.",
    role: "engineer",
    prompt:
      "Implementasikan fitur berikut sesuai pola arsitektur proyek, lengkapi unit test, dan pastikan build/typecheck lolos:\n\n",
    pipeline: [
      { role: "engineer", note: "Implementasikan fitur dan tambahkan unit test." },
      { role: "reviewer", note: "Review implementasi fitur baru: cek konsistensi arsitektur, keamanan, dan potensi regresi." },
      { role: "qa", note: "Uji fitur baru end-to-end di browser beserta kasus negatif/edge-case." },
    ],
    scope: "builtin",
  },
];

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MAX_CUSTOM_PLAYBOOKS = 50;

export function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export function sanitizePipelineSteps(raw: unknown): PipelineStep[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const steps: PipelineStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const role = (item as { role?: unknown }).role;
    if (typeof role !== "string" || !isRoleId(role)) continue;
    const note = typeof (item as { note?: unknown }).note === "string" ? (item as { note: string }).note.trim().slice(0, 600) : "";
    steps.push({ role, ...(note ? { note } : {}) });
    if (steps.length >= 6) break;
  }
  return steps.length >= 2 ? steps : undefined;
}

function storePath(scope: "global" | "project", projectId?: string): string {
  if (scope === "project") {
    if (!projectId) throw new Error("projectId wajib diisi untuk playbook project");
    return join(projectDir(projectId), "playbooks.json");
  }
  return join(CONFIG.dataDir, "playbooks.json");
}

function readStored(scope: "global" | "project", projectId?: string): Playbook[] {
  const path = storePath(scope, projectId);
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (!Array.isArray(raw)) return [];
    const items: Playbook[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const slug = normalizeSlug(String((item as { slug?: unknown }).slug ?? ""));
      const title = typeof (item as { title?: unknown }).title === "string" ? (item as { title: string }).title.trim() : "";
      const prompt = typeof (item as { prompt?: unknown }).prompt === "string" ? (item as { prompt: string }).prompt : "";
      if (!SLUG_RE.test(slug) || !title || !prompt.trim()) continue;
      const roleRaw = (item as { role?: unknown }).role;
      const role = typeof roleRaw === "string" && isRoleId(roleRaw) ? roleRaw : undefined;
      const description =
        typeof (item as { description?: unknown }).description === "string"
          ? (item as { description: string }).description.trim().slice(0, 200) || undefined
          : undefined;
      const pipeline = sanitizePipelineSteps((item as { pipeline?: unknown }).pipeline);
      items.push({
        id: typeof (item as { id?: unknown }).id === "string" && (item as { id: string }).id ? (item as { id: string }).id : `pb_${randomBytes(4).toString("hex")}`,
        slug,
        title: title.slice(0, 80),
        description,
        role: role ?? pipeline?.[0]?.role,
        prompt: prompt.slice(0, 8_000),
        pipeline,
        scope,
        ...(scope === "project" && projectId ? { projectId } : {}),
        updatedAt: typeof (item as { updatedAt?: unknown }).updatedAt === "string" ? (item as { updatedAt: string }).updatedAt : undefined,
      });
    }
    return items;
  } catch {
    return [];
  }
}

function writeStored(scope: "global" | "project", items: Playbook[], projectId?: string): void {
  const path = storePath(scope, projectId);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(items, null, 2));
  renameSync(tmp, path);
}

/**
 * Daftar playbook efektif untuk satu project (atau global saja):
 * project menimpa global, global menimpa builtin berdasarkan `slug`.
 */
export function resolvePlaybooks(projectId?: string): Playbook[] {
  const bySlug = new Map<string, Playbook>();
  for (const item of BUILTIN_PLAYBOOKS) bySlug.set(item.slug, item);
  for (const item of readStored("global")) bySlug.set(item.slug, item);
  if (projectId) {
    for (const item of readStored("project", projectId)) bySlug.set(item.slug, item);
  }
  return [...bySlug.values()];
}

export function listScopedPlaybooks(scope: "global" | "project", projectId?: string): Playbook[] {
  return readStored(scope, projectId);
}

export type SavePlaybookInput = {
  id?: string;
  slug: string;
  title: string;
  description?: string;
  role?: RoleId;
  prompt: string;
  pipeline?: PipelineStep[];
};

export function savePlaybook(scope: "global" | "project", input: SavePlaybookInput, projectId?: string): Playbook {
  const slug = normalizeSlug(input.slug);
  if (!SLUG_RE.test(slug)) {
    throw new Error("slug playbook tidak valid — gunakan huruf kecil, angka, dan tanda hubung (mis. smoke-test)");
  }
  const title = input.title.trim().slice(0, 80);
  if (!title) throw new Error("judul playbook wajib diisi");
  const prompt = input.prompt.trim().slice(0, 8_000);
  if (!prompt) throw new Error("isi prompt playbook wajib diisi");

  const pipeline = sanitizePipelineSteps(input.pipeline);
  const role = input.role && isRoleId(input.role) ? input.role : pipeline?.[0]?.role;
  const description = input.description?.trim().slice(0, 200) || undefined;

  const list = readStored(scope, projectId);
  const existingIndex = input.id
    ? list.findIndex((item) => item.id === input.id)
    : list.findIndex((item) => item.slug === slug);

  // Cegah duplikat slug dengan id berbeda pada cakupan yang sama.
  const slugConflict = list.findIndex((item) => item.slug === slug);
  if (slugConflict >= 0 && slugConflict !== existingIndex) {
    throw new Error(`slug “/${slug}” sudah dipakai playbook lain di cakupan ini`);
  }

  if (existingIndex < 0 && list.length >= MAX_CUSTOM_PLAYBOOKS) {
    throw new Error(`maksimal ${MAX_CUSTOM_PLAYBOOKS} playbook kustom per cakupan`);
  }

  const saved: Playbook = {
    id: existingIndex >= 0 ? list[existingIndex]!.id : `pb_${randomBytes(4).toString("hex")}`,
    slug,
    title,
    description,
    role,
    prompt,
    pipeline,
    scope,
    ...(scope === "project" && projectId ? { projectId } : {}),
    updatedAt: new Date().toISOString(),
  };

  if (existingIndex >= 0) list[existingIndex] = saved;
  else list.push(saved);
  writeStored(scope, list, projectId);
  return saved;
}

export function deletePlaybook(scope: "global" | "project", id: string, projectId?: string): boolean {
  const list = readStored(scope, projectId);
  const next = list.filter((item) => item.id !== id);
  if (next.length === list.length) return false;
  writeStored(scope, next, projectId);
  return true;
}
