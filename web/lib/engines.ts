import type { EngineId, ModelOption, RoleId, SettingsView } from "../api.ts";

export const ENGINE_SHORT: Record<EngineId, string> = { claude: "Claude", antigravity: "Gemini" };

/** Model bawaan bot untuk mesin itu: Pengaturan → Bot, lalu `.env` (Claude); Gemini kosong = bawaan agy. */
export function botDefaultModel(settings: SettingsView | undefined, role: RoleId, engine: EngineId): string | undefined {
  if (!settings) return undefined;
  const fallbackClaude = settings.defaults.claudeModels[role as keyof typeof settings.defaults.claudeModels] ?? settings.defaults.claudeModels.reviewer;
  return engine === "claude" ? (settings.claudeModels[role] ?? fallbackClaude) : settings.geminiModels[role];
}

/** Nama model untuk ditampilkan: nama dari daftar akun kalau ada, kalau tidak id-nya. */
export function modelName(models: ModelOption[] | undefined, id: string | undefined): string | undefined {
  if (!id) return undefined;
  return models?.find((model) => model.id === id)?.name ?? id;
}
