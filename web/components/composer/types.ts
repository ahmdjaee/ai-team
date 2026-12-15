import type { EngineId, RoleId } from "../../api.ts";

/** Bot, mesin, dan model untuk pesan berikutnya di chat utama. */
export type BotChoice = { role: RoleId; engine: EngineId; model?: string };

/** Lampiran di kotak chat: sudah terunggah (`ready`), sedang diunggah, atau gagal. */
export type ComposerAttachment = {
  key: string;
  name: string;
  image: boolean;
  /** URL pratinjau gambar (lampiran server atau `blob:` sebelum tugasnya ada). */
  preview?: string;
  state: "ready" | "pending" | "error";
  error?: string;
};
