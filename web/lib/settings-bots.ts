/** Isi pilihan Mesin di Pengaturan → Bot, tanpa React. */
import type { EngineId, EngineInfo } from "../api.ts";
import { ENGINE_SHORT } from "./engines.ts";

const ENGINE_IDS: EngineId[] = ["claude", "antigravity"];

export type EngineOption = { value: EngineId; label: string; description?: string; disabled?: boolean };

/**
 * Mesin yang akunnya belum siap tampil redup beserta alasannya. Mesin yang sedang terpasang tidak pernah
 * dimatikan, supaya setelan yang ada tetap terbaca walau akunnya sedang bermasalah.
 */
export function engineOptions(current: EngineId, engines?: EngineInfo[]): EngineOption[] {
  return ENGINE_IDS.map((id) => {
    const info = engines?.find((item) => item.id === id);
    if (info?.available) return { value: id, label: ENGINE_SHORT[id] };
    return { value: id, label: ENGINE_SHORT[id], description: info?.reason ?? "Memeriksa akun…", disabled: id !== current };
  });
}
