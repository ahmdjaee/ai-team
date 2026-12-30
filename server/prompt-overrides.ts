/**
 * Override / aturan tambahan prompt per bot — tingkat global (`data/prompt-overrides.json`)
 * dan tingkat project (`data/projects/<id>/prompt-overrides.json`).
 *
 * Aturan tambahan ditempel sesudah persona inti role sehingga format laporan dan pagar keamanan
 * bawaan tetap utuh, sekaligus memungkinkan pemilik menyesuaikan perilaku bot per project lewat UI.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG } from "./config.ts";
import { projectDir } from "./projects.ts";
import type { RoleId } from "./types.ts";

const MAX_OVERRIDE_CHARS = 8_000;

function readMap(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim().slice(0, MAX_OVERRIDE_CHARS);
    }
    return out;
  } catch {
    return {};
  }
}

function writeMap(path: string, data: Record<string, string>): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, path);
}

const globalPath = (): string => join(CONFIG.dataDir, "prompt-overrides.json");
const projectPath = (projectId: string): string => join(projectDir(projectId), "prompt-overrides.json");

export function readGlobalPromptOverrides(): Record<string, string> {
  return readMap(globalPath());
}

export function writeGlobalPromptOverride(roleId: RoleId, text: string): Record<string, string> {
  const map = readGlobalPromptOverrides();
  const trimmed = text.trim().slice(0, MAX_OVERRIDE_CHARS);
  if (trimmed) map[roleId] = trimmed;
  else delete map[roleId];
  writeMap(globalPath(), map);
  return map;
}

export function readProjectPromptOverrides(projectId: string): Record<string, string> {
  return readMap(projectPath(projectId));
}

export function writeProjectPromptOverride(projectId: string, roleId: RoleId, text: string): Record<string, string> {
  const map = readProjectPromptOverrides(projectId);
  const trimmed = text.trim().slice(0, MAX_OVERRIDE_CHARS);
  if (trimmed) map[roleId] = trimmed;
  else delete map[roleId];
  writeMap(projectPath(projectId), map);
  return map;
}

/** Fungsi murni untuk menyusun blok aturan tambahan prompt (global + per project). */
export function buildPromptOverrideBlock(globalRule?: string, projectRule?: string): string {
  const parts: string[] = [];
  if (globalRule?.trim()) {
    parts.push(`## Aturan tambahan pemilik produk (global)\n${globalRule.trim()}`);
  }
  if (projectRule?.trim()) {
    parts.push(`## Aturan tambahan khusus project untuk bot ini\n${projectRule.trim()}`);
  }
  return parts.length > 0 ? `\n\n${parts.join("\n\n")}` : "";
}

/** Blok aturan tambahan prompt efektif untuk satu role & project (ditempel ke system prompt bot). */
export function promptOverrideBlock(roleId: RoleId, projectId?: string): string {
  const globalRule = readGlobalPromptOverrides()[roleId];
  const projectRule = projectId ? readProjectPromptOverrides(projectId)[roleId] : undefined;
  return buildPromptOverrideBlock(globalRule, projectRule);
}
