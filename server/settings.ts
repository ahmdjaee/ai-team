import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "./config.ts";
import { BUILTIN_ROLE_IDS, allRoleIds, roleOrFallback } from "./roles.ts";
import {
  ENGINE_IDS,
  SERVICE_ENGINE_IDS,
  isEffort,
  type AutonomyMode,
  type BuiltInRoleId,
  type Effort,
  type EngineId,
  type RoleId,
  type ServiceEngineId,
} from "./types.ts";

export type NotificationSettings = {
  approval: boolean;
  question: boolean;
  needsReview: boolean;
  failed: boolean;
  /** true = notifikasi hanya muncul saat tab aplikasi tidak aktif. */
  onlyWhenHidden: boolean;
  /** true = putar bunyi saat notifikasi masuk. */
  sound: boolean;
};

export type GuardrailSettings = {
  /** Batas biaya USD per tugas sebelum auto-pause & minta konfirmasi owner (0 = nonaktif). */
  maxTaskCostUsd: number;
  /** Batas jumlah turn/langkah per giliran sebelum auto-pause (0 = nonaktif). */
  maxTurnsPerRun: number;
  /** Ambang persen kuota langganan (50–100, bawaan 90) untuk saran fallback mesin. */
  quotaWarnPercent: number;
};

/** Bot, kurator memori, dan panel Tanya: semua yang punya model dan tingkat penalaran sendiri. */
export type ModelKey = RoleId | "curator" | "ask";

export type Settings = {
  modes: Record<RoleId, AutonomyMode>;
  /** Mesin bawaan tiap bot untuk tugas dan operan baru; penugasan yang sudah jalan tidak ikut berubah. */
  engines: Record<RoleId, EngineId>;
  /** Mesin kurator memori; kalau akunnya belum siap, kurator memakai mesin lain yang siap. */
  curatorEngine: ServiceEngineId;
  /** true = kurator berjalan otomatis setelah tugas selesai/disetujui; false = hanya lewat tombol Sync. */
  curatorAuto: boolean;
  /** Mesin bawaan panel Tanya (bisa diganti per pertanyaan); kalau akunnya belum siap, mesin lain yang siap. */
  askEngine: ServiceEngineId;
  /** Model Antigravity per bot, kurator, dan Tanya (id dari daftar model `agy`); kosong = model bawaan agy. */
  geminiModels: Partial<Record<ModelKey, string>>;
  /** Model Claude per bot, kurator, dan Tanya (id dari daftar model akun); kosong = `MODEL_*` di `.env`. */
  claudeModels: Partial<Record<ModelKey, string>>;
  /** Model OpenCode per bot (id `penyedia/model` dari daftar model OpenCode); kosong = model bawaan OpenCode. */
  opencodeModels: Partial<Record<ModelKey, string>>;
  /** Tingkat penalaran per bot, kurator, dan Tanya; kosong = `EFFORT_*` di `.env`. */
  efforts: Partial<Record<ModelKey, Effort>>;
  notifications: NotificationSettings;
  guardrails: GuardrailSettings;
};

/** Nilai `.env` yang berlaku kalau Pengaturan kosong, untuk label "Bawaan" di UI. */
export type BuiltInModelKey = BuiltInRoleId | "curator" | "ask";
export type ModelDefaults = { claudeModels: Record<BuiltInModelKey, string>; efforts: Record<BuiltInModelKey, Effort> };

const PATH = join(CONFIG.dataDir, "settings.json");
const MODES: AutonomyMode[] = ["auto", "ask", "readonly"];
const ROLE_KEYS: BuiltInRoleId[] = BUILTIN_ROLE_IDS;
const VALID_KEY = /^[a-z0-9][a-z0-9-]{0,31}$/;
const isKnownModelKey = (key: string): boolean => key === "curator" || key === "ask" || allRoleIds().includes(key) || VALID_KEY.test(key);
/**
 * Id model: huruf, angka, titik, tanda hubung, garis bawah, dan kurung siku (mis.
 * `gemini-3.8-flash`, `claude-opus-5-5`, `sonnet[1m]`). Tidak ada spasi atau karakter shell.
 */
// OpenCode memakai `penyedia/model`, kadang dengan `:varian`.
const MODEL_ID = /^[a-z0-9][a-z0-9._\-[\]/:]{0,119}$/i;

export function validModelId(value: unknown): value is string {
  return typeof value === "string" && MODEL_ID.test(value);
}

/** `.env` hanya dipakai sebagai nilai awal; setelah itu Pengaturan di aplikasi yang berlaku. */
function envMode(name: string): AutonomyMode {
  const value = process.env[name];
  return MODES.includes(value as AutonomyMode) ? (value as AutonomyMode) : "ask";
}

function defaults(): Settings {
  return {
    modes: {
      qa: envMode("AUTONOMY_QA"),
      engineer: envMode("AUTONOMY_ENGINEER"),
      devops: envMode("AUTONOMY_DEVOPS"),
      uiux: envMode("AUTONOMY_UIUX"),
      reviewer: envMode("AUTONOMY_REVIEWER"),
    },
    engines: { qa: "claude", engineer: "claude", devops: "claude", uiux: "claude", reviewer: "claude" },
    curatorEngine: "claude",
    curatorAuto: CONFIG.curatorAuto,
    askEngine: "claude",
    geminiModels: {},
    claudeModels: {},
    opencodeModels: {},
    efforts: {},
    notifications: { approval: true, question: true, needsReview: true, failed: true, onlyWhenHidden: true, sound: true },
    guardrails: { maxTaskCostUsd: 0, maxTurnsPerRun: 0, quotaWarnPercent: 90 },
  };
}

function clampNonNeg(value: unknown, max: number, fallback: number): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, num);
}

/** Buang nilai yang tidak dikenal: settings.json bisa disunting tangan, dan PUT tidak divalidasi skema. */
function sanitize(settings: Settings): Settings {
  for (const role of ROLE_KEYS) {
    if (!MODES.includes(settings.modes[role])) settings.modes[role] = "ask";
    if (!ENGINE_IDS.includes(settings.engines[role])) settings.engines[role] = "claude";
  }
  for (const key of Object.keys(settings.modes)) {
    if (!MODES.includes(settings.modes[key]!)) delete settings.modes[key];
  }
  for (const key of Object.keys(settings.engines)) {
    if (!ENGINE_IDS.includes(settings.engines[key]!)) delete settings.engines[key];
  }
  if (!SERVICE_ENGINE_IDS.includes(settings.curatorEngine)) settings.curatorEngine = "claude";
  if (typeof settings.curatorAuto !== "boolean") settings.curatorAuto = CONFIG.curatorAuto;
  if (!SERVICE_ENGINE_IDS.includes(settings.askEngine)) settings.askEngine = "claude";
  for (const key of Object.keys(settings.geminiModels)) {
    if (!isKnownModelKey(key) || !validModelId(settings.geminiModels[key])) {
      delete settings.geminiModels[key];
    }
  }
  for (const key of Object.keys(settings.claudeModels)) {
    if (!isKnownModelKey(key) || !validModelId(settings.claudeModels[key])) {
      delete settings.claudeModels[key];
    }
  }
  for (const key of Object.keys(settings.opencodeModels)) {
    if (!isKnownModelKey(key) || !validModelId(settings.opencodeModels[key])) {
      delete settings.opencodeModels[key];
    }
  }
  for (const key of Object.keys(settings.efforts)) {
    if (!isKnownModelKey(key) || !isEffort(settings.efforts[key])) delete settings.efforts[key];
  }
  const n = settings.notifications;
  if (typeof n.approval !== "boolean") n.approval = true;
  if (typeof n.question !== "boolean") n.question = true;
  if (typeof n.needsReview !== "boolean") n.needsReview = true;
  if (typeof n.failed !== "boolean") n.failed = true;
  if (typeof n.onlyWhenHidden !== "boolean") n.onlyWhenHidden = true;
  if (typeof n.sound !== "boolean") n.sound = true;
  const g = settings.guardrails ?? { maxTaskCostUsd: 0, maxTurnsPerRun: 0, quotaWarnPercent: 90 };
  settings.guardrails = {
    maxTaskCostUsd: Number(clampNonNeg(g.maxTaskCostUsd, 500, 0).toFixed(2)),
    maxTurnsPerRun: Math.round(clampNonNeg(g.maxTurnsPerRun, 500, 0)),
    quotaWarnPercent: Math.max(50, Math.min(100, Math.round(clampNonNeg(g.quotaWarnPercent, 100, 90)))),
  };
  return settings;
}

/** Salinan objek peta dari JSON: abaikan yang bukan objek biasa. */
function record<T>(value: unknown): Partial<Record<string, T>> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, T>) } : {};
}

let cache: Settings | undefined;

export function getSettings(): Settings {
  if (cache) return cache;
  const base = defaults();
  if (existsSync(PATH)) {
    try {
      const stored = JSON.parse(readFileSync(PATH, "utf8")) as Partial<Settings>;
      cache = sanitize({
        modes: { ...base.modes, ...(stored.modes ?? {}) },
        engines: { ...base.engines, ...(stored.engines ?? {}) },
        curatorEngine: stored.curatorEngine ?? base.curatorEngine,
        curatorAuto: typeof stored.curatorAuto === "boolean" ? stored.curatorAuto : base.curatorAuto,
        askEngine: stored.askEngine ?? base.askEngine,
        geminiModels: record<string>(stored.geminiModels),
        claudeModels: record<string>(stored.claudeModels),
        opencodeModels: record<string>(stored.opencodeModels),
        efforts: record<Effort>(stored.efforts),
        notifications: { ...base.notifications, ...(stored.notifications ?? {}) },
        guardrails: { ...base.guardrails, ...(stored.guardrails ?? {}) },
      });
      return cache;
    } catch {
      // berkas rusak: pakai bawaan
    }
  }
  cache = base;
  return cache;
}

export type SettingsPatch = Partial<Omit<Settings, "geminiModels" | "claudeModels" | "opencodeModels" | "efforts" | "guardrails">> & {
  geminiModels?: Partial<Record<ModelKey, string | null>>;
  claudeModels?: Partial<Record<ModelKey, string | null>>;
  opencodeModels?: Partial<Record<ModelKey, string | null>>;
  efforts?: Partial<Record<ModelKey, Effort | null>>;
  guardrails?: Partial<GuardrailSettings>;
};

/** Terapkan patch peta: `null`/"" = hapus kunci itu (kembali ke bawaan); nilai tidak sah diabaikan. */
function merge<T>(current: Partial<Record<string, T>>, patch: unknown, valid: (value: unknown) => boolean): Partial<Record<string, T>> {
  const next = { ...current };
  for (const [key, value] of Object.entries(record<T | null | "">(patch))) {
    if (value === null || value === "" || value === undefined) delete next[key];
    else if (valid(value)) next[key] = value as T;
  }
  return next;
}

export function updateSettings(patch: SettingsPatch): Settings {
  const current = getSettings();
  const next = sanitize({
    modes: { ...current.modes, ...(patch.modes ?? {}) },
    engines: { ...current.engines, ...(patch.engines ?? {}) },
    curatorEngine: patch.curatorEngine ?? current.curatorEngine,
    curatorAuto: typeof patch.curatorAuto === "boolean" ? patch.curatorAuto : current.curatorAuto,
    askEngine: patch.askEngine ?? current.askEngine,
    geminiModels: merge(current.geminiModels, patch.geminiModels, validModelId),
    claudeModels: merge(current.claudeModels, patch.claudeModels, validModelId),
    opencodeModels: merge(current.opencodeModels, patch.opencodeModels, validModelId),
    efforts: merge(current.efforts, patch.efforts, isEffort),
    notifications: { ...current.notifications, ...(patch.notifications ?? {}) },
    guardrails: { ...current.guardrails, ...(patch.guardrails ?? {}) },
  });
  const tmp = `${PATH}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2));
  renameSync(tmp, PATH);
  cache = next;
  return next;
}

/** Buang semua setelan sebuah custom role yang dihapus, supaya role baru ber-id sama mulai dari bawaan. */
export function forgetRoleSettings(role: RoleId): void {
  const current = getSettings();
  const without = <T,>(map: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(map).filter(([key]) => key !== role));
  cache = {
    ...current,
    modes: without(current.modes),
    engines: without(current.engines),
    geminiModels: without(current.geminiModels as Record<string, string>),
    claudeModels: without(current.claudeModels as Record<string, string>),
    opencodeModels: without(current.opencodeModels as Record<string, string>),
    efforts: without(current.efforts as Record<string, Effort>),
  };
  updateSettings({});
}

export function defaultModeFor(role: RoleId): AutonomyMode {
  return getSettings().modes[role] ?? "ask";
}

export function defaultEngineFor(role: RoleId): EngineId {
  return getSettings().engines[role] ?? "claude";
}

export function geminiModelFor(role: RoleId): string | undefined {
  return getSettings().geminiModels[role];
}

/** Pilihan model di Pengaturan untuk mesin ini, tanpa jatuh ke `.env`; undefined = bawaan. */
export function modelSetting(key: ModelKey, engine: EngineId): string | undefined {
  const settings = getSettings();
  if (engine === "claude") return settings.claudeModels[key];
  if (engine === "antigravity") return settings.geminiModels[key];
  return settings.opencodeModels[key];
}

/**
 * Model yang benar-benar dipakai: pilihan per penugasan, lalu Pengaturan, lalu `.env` (Claude).
 * Untuk Gemini undefined berarti model bawaan akun agy.
 */
export function modelFor(key: ModelKey, engine: EngineId, override?: string): string | undefined {
  if (override) return override;
  const builtinModel = (CONFIG.models as Record<string, string | undefined>)[key];
  return modelSetting(key, engine) ?? (engine === "claude" ? (builtinModel ?? roleOrFallback(key).model) : undefined);
}

/** Tingkat penalaran: Pengaturan, lalu `.env`, lalu bawaan custom role. */
export function effortFor(key: ModelKey): Effort {
  const configured = getSettings().efforts[key];
  if (configured) return configured;
  const fromEnv = (CONFIG.effort as Record<string, Effort | undefined>)[key];
  if (fromEnv) return fromEnv;
  return (roleOrFallback(key).effort as Effort) ?? "high";
}

/** Apakah kurator memori berjalan otomatis setelah tugas selesai/disetujui (Pengaturan, awal dari `.env`). */
export function curatorAutoEnabled(): boolean {
  return getSettings().curatorAuto;
}

export function guardrailsSettings(): GuardrailSettings {
  return getSettings().guardrails;
}

export function modelDefaults(): ModelDefaults {
  return { claudeModels: { ...CONFIG.models }, efforts: { ...CONFIG.effort } };
}
