import { ROLE_SHORT, type RoleId, type RoleInfo, type RoleTone } from "../api.ts";
import { ROLE_CODE } from "./sidebar.ts";

export type ToneClasses = { ink: string; surface: string };

export const TONE_CLASSES: Record<RoleTone, ToneClasses> = {
  green: { ink: "text-tag-green-ink", surface: "bg-tag-green" },
  blue: { ink: "text-tag-blue-ink", surface: "bg-tag-blue" },
  orange: { ink: "text-tag-orange-ink", surface: "bg-tag-orange" },
  yellow: { ink: "text-tag-yellow-ink", surface: "bg-tag-yellow" },
  purple: { ink: "text-tag-purple-ink", surface: "bg-tag-purple" },
  gray: { ink: "text-tag-gray-ink", surface: "bg-tag-gray" },
};

/** Warna semantik yang sama untuk avatar, label teks, dan badge agen (role bawaan + fallback custom). */
export const ROLE_TONE: Record<string, ToneClasses> = {
  qa: { ink: "text-tag-green-ink", surface: "bg-tag-green" },
  engineer: { ink: "text-tag-blue-ink", surface: "bg-tag-blue" },
  devops: { ink: "text-tag-orange-ink", surface: "bg-tag-orange" },
  uiux: { ink: "text-tag-yellow-ink", surface: "bg-tag-yellow" },
  reviewer: { ink: "text-tag-purple-ink", surface: "bg-tag-purple" },
};

const dynamicLabels = new Map<string, { shortLabel: string; code: string; tone: ToneClasses }>();

/** Sinkronkan metadata tampilan custom role dari `GET /api/roles` agar komponen ringan ikut mengenali role baru. */
export function syncRolePresentation(roles: RoleInfo[]): void {
  dynamicLabels.clear();
  for (const role of roles) {
    const shortLabel = role.shortLabel || ROLE_SHORT[role.id] || role.title;
    const code = role.code || ROLE_CODE[role.id] || role.id.slice(0, 2).toUpperCase();
    const tone = (role.tone && TONE_CLASSES[role.tone]) || ROLE_TONE[role.id] || TONE_CLASSES.gray;
    dynamicLabels.set(role.id, { shortLabel, code, tone });
    if (!(role.id in ROLE_SHORT)) ROLE_SHORT[role.id] = shortLabel;
    if (!(role.id in ROLE_CODE)) ROLE_CODE[role.id] = code;
    if (!(role.id in ROLE_TONE)) ROLE_TONE[role.id] = tone;
  }
}

export function roleToneOf(role: RoleId): ToneClasses {
  return dynamicLabels.get(role)?.tone ?? ROLE_TONE[role] ?? TONE_CLASSES.gray;
}

export function roleShortOf(role: RoleId): string {
  return dynamicLabels.get(role)?.shortLabel ?? ROLE_SHORT[role] ?? role;
}

export function roleCodeOf(role: RoleId): string {
  return dynamicLabels.get(role)?.code ?? ROLE_CODE[role] ?? role.slice(0, 2).toUpperCase();
}
