import type { EngineId, ModelKey, ModelOption, RoleId, ServiceEngineId, SettingsView } from "../api.ts";
import type { SettingsPatch } from "../../server/settings.ts";

export const ENGINE_SHORT: Record<EngineId, string> = { claude: "Claude", antigravity: "Gemini", opencode: "OpenCode" };

/** Mesin yang bisa dipilih untuk tugas bot. */
export const TASK_ENGINE_IDS: readonly EngineId[] = ["claude", "antigravity", "opencode"];

/** Mesin yang juga bisa menjalankan kurator memori dan panel Tanya. */
export const SERVICE_ENGINE_IDS: readonly ServiceEngineId[] = ["claude", "antigravity"];

export function isServiceEngine(engine: EngineId): engine is ServiceEngineId {
  return (SERVICE_ENGINE_IDS as readonly EngineId[]).includes(engine);
}

/** Pilihan model di Pengaturan untuk kunci dan mesin ini; undefined = bawaan mesin. */
export function modelSettingOf(settings: SettingsView, key: ModelKey, engine: EngineId): string | undefined {
  if (engine === "claude") return settings.claudeModels[key];
  if (engine === "antigravity") return settings.geminiModels[key];
  return settings.opencodeModels[key];
}

/** Patch Pengaturan untuk mengganti model satu kunci di mesin ini; `null` = kembali ke bawaan. */
export function modelPatchOf(engine: EngineId, key: ModelKey, model: string | null): SettingsPatch {
  if (engine === "claude") return { claudeModels: { [key]: model } };
  if (engine === "antigravity") return { geminiModels: { [key]: model } };
  return { opencodeModels: { [key]: model } };
}

/** Label pilihan "Bawaan" di pemilih model, per mesin. */
export function builtinModelLabel(engine: EngineId, fallbackName: string | undefined): string {
  if (engine === "claude") return `Bawaan (.env: ${fallbackName ?? "—"})`;
  const cli = engine === "antigravity" ? "agy" : "OpenCode";
  return `Bawaan ${cli}${fallbackName ? ` (${fallbackName})` : ""}`;
}

/**
 * Model bawaan bot untuk mesin itu menurut Pengaturan → Bot, lalu `.env` (Claude, hanya bot bawaan). `undefined` = pakai
 * bawaan lain: peran khusus mengikuti model yang dihitung server (`RoleInfo.model`), mesin lain bawaan CLI-nya.
 */
export function botDefaultModel(settings: SettingsView | undefined, role: RoleId, engine: EngineId): string | undefined {
  if (!settings) return undefined;
  if (engine !== "claude") return modelSettingOf(settings, role, engine);
  return settings.claudeModels[role] ?? (settings.defaults.claudeModels as Record<string, string | undefined>)[role];
}

/** Nama model untuk ditampilkan: nama dari daftar akun kalau ada, kalau tidak id-nya. */
export function modelName(models: ModelOption[] | undefined, id: string | undefined): string | undefined {
  if (!id) return undefined;
  return models?.find((model) => model.id === id)?.name ?? id;
}
