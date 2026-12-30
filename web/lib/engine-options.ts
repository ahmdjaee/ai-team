/** Isi pemilih mesin + model di kotak chat, dikelompokkan per mesin. Murni, diuji `scripts/check-task-chat.tsx`. */
import type { EngineId, EngineInfo } from "../api.ts";
import type { ComboOption } from "../components/Combobox.tsx";
import { ENGINE_SHORT, SERVICE_ENGINE_IDS, TASK_ENGINE_IDS, modelName } from "./engines.ts";

/** Siapa yang memilih: bot tugas boleh semua mesin, layanan (panel Tanya) hanya mesin layanan. */
export type EngineScope = "task" | "service";

/** Mesin yang ditawarkan pemilih, menurut pemakainya. */
export function engineIdsFor(scope: EngineScope): readonly EngineId[] {
  return scope === "service" ? SERVICE_ENGINE_IDS : TASK_ENGINE_IDS;
}

/** Awalan nilai pilihan yang membuka Pengaturan alih-alih memilih model. */
const ACCOUNT_PREFIX = "account:";

/** Nama model tanpa nama mesinnya di depan: "Gemini 4 Hydrogen" → "4 Hydrogen", "OpenCode / Big Pickle" → "Big Pickle". */
export function shortModel(name: string | undefined, engine: EngineId): string | undefined {
  if (!name) return undefined;
  return name.replace(new RegExp(`^${ENGINE_SHORT[engine]}[\\s/-]+`, "i"), "") || name;
}

/** Teks chip model: nama mesin selalu disebut sekali, mis. "Claude Sonnet 5.6". */
export function modelChipLabel(engine: EngineId, name: string | undefined): string {
  return [ENGINE_SHORT[engine], shortModel(name, engine)].filter(Boolean).join(" ");
}

export type ModelChoice = { kind: "account" } | { kind: "model"; engine: EngineId; model?: string };

/** Arti nilai pilihan. Id model boleh memuat ":". */
export function parseModelChoice(value: string): ModelChoice {
  if (value.startsWith(ACCOUNT_PREFIX)) return { kind: "account" };
  const at = value.indexOf(":");
  return { kind: "model", engine: value.slice(0, at) as EngineId, model: value.slice(at + 1) || undefined };
}

/**
 * Pilihan untuk `Combobox`. Baris pertama tiap mesin = model bawaan (`<mesin>:`). Mesin yang akunnya belum siap hanya
 * punya satu baris yang membuka Pengaturan, bisa dicapai papan ketik; `reason` menjelaskan sebabnya.
 */
export function modelOptions({
  engines,
  engine,
  model,
  defaultModel,
  defaultLabel,
  hasAccount,
  scope = "task",
}: {
  /** Kosong = akun masih diperiksa. */
  engines: EngineInfo[] | undefined;
  engine: EngineId;
  model: string | undefined;
  defaultModel: (engine: EngineId, info: EngineInfo | undefined) => string | undefined;
  defaultLabel: string;
  /** Akunnya sudah ditambahkan, walau mungkin perlu login ulang. */
  hasAccount: (engine: EngineId) => boolean;
  scope?: EngineScope;
}): ComboOption[] {
  return engineIdsFor(scope).flatMap((id): ComboOption[] => {
    const info = engines?.find((entry) => entry.id === id);
    const keywords = `${ENGINE_SHORT[id]} ${id}`;
    if (!engines) return [{ value: `${id}:`, label: "Memeriksa akun…", group: id, disabled: true, keywords }];
    if (!info?.available) {
      return [
        hasAccount(id)
          ? { value: `${ACCOUNT_PREFIX}${id}`, label: "Akun belum siap", hint: info?.reason, badge: "Buka Pengaturan", group: id, keywords }
          : { value: `${ACCOUNT_PREFIX}${id}`, label: "Belum ada akun", badge: "Tambah akun", group: id, keywords: `${keywords} tambah akun` },
      ];
    }
    const models = info.models ?? [];
    const list: ComboOption[] = [
      { value: `${id}:`, label: defaultLabel, meta: shortModel(modelName(models, defaultModel(id, info)), id), group: id, keywords },
      ...models.map((item) => ({
        value: `${id}:${item.id}`,
        label: item.name || item.id,
        hint: item.description,
        group: id,
        keywords: `${keywords} ${item.id}`,
      })),
    ];
    if (id === engine && model && !models.some((item) => item.id === model)) {
      list.push({ value: `${id}:${model}`, label: model, meta: "tidak terdaftar", group: id, keywords });
    }
    return list;
  });
}
