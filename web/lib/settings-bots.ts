/** Isi pilihan Mesin di Pengaturan → Bot, tanpa React. */
import type { EngineId, EngineInfo } from "../api.ts";
import { ENGINE_SHORT, SERVICE_ENGINE_IDS, TASK_ENGINE_IDS } from "./engines.ts";

export type EngineOption = { value: EngineId; label: string; description?: string; disabled?: boolean };

/**
 * Mesin yang akunnya belum siap tampil redup beserta alasannya. Mesin yang sedang terpasang tidak pernah
 * dimatikan, supaya setelan yang ada tetap terbaca walau akunnya sedang bermasalah.
 *
 * `scope` "service" untuk kurator memori dan panel Tanya: hanya mesin yang bisa menjalankannya.
 */
export function engineOptions(current: EngineId, engines?: EngineInfo[], scope: "task" | "service" = "task"): EngineOption[] {
  const ids: readonly EngineId[] = scope === "service" ? SERVICE_ENGINE_IDS : TASK_ENGINE_IDS;
  return ids.map((id) => {
    const info = engines?.find((item) => item.id === id);
    if (info?.available) return { value: id, label: ENGINE_SHORT[id] };
    return { value: id, label: ENGINE_SHORT[id], description: info?.reason ?? "Memeriksa akun…", disabled: id !== current };
  });
}
