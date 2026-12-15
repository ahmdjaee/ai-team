import type { RoleId } from "../api.ts";

/** Warna semantik yang sama untuk avatar, label teks, dan badge agen. */
export const ROLE_TONE: Record<RoleId, { ink: string; surface: string }> = {
  qa: { ink: "text-tag-green-ink", surface: "bg-tag-green" },
  engineer: { ink: "text-tag-blue-ink", surface: "bg-tag-blue" },
  devops: { ink: "text-tag-orange-ink", surface: "bg-tag-orange" },
  uiux: { ink: "text-tag-yellow-ink", surface: "bg-tag-yellow" },
  reviewer: { ink: "text-tag-purple-ink", surface: "bg-tag-purple" },
};
