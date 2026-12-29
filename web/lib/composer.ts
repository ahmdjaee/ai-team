import { ROLE_SHORT, type RoleId, type RoleInfo } from "../api.ts";
import { ENGINE_SHORT } from "./engines.ts";
import type { BotChoice } from "../components/composer/types.ts";

export const MAX_ATTACHMENTS = 10;
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

/** Screenshot dari clipboard selalu bernama "image.png": beri nama yang bisa dibedakan. */
export function attachmentName(file: File): string {
  return file.name && file.name !== "image.png" ? file.name : `tempel-${new Date().toLocaleTimeString("sv-SE").replace(/:/g, "")}.png`;
}

/** Nama tampilan lampiran: cap waktu yang ditambahkan server dibuang. */
export function attachmentLabel(file: string): string {
  return file.replace(/^\d{8}-\d{6}-/, "");
}

export const roleKey = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Role yang disebut persis oleh `@token` (id atau nama: `@qa`, `@ui/ux`, `@uiux`). */
export function roleByMention(roles: RoleInfo[], token: string): RoleInfo | undefined {
  const key = roleKey(token);
  if (!key) return undefined;
  return roles.find((role) => roleKey(role.id) === key || roleKey(role.title) === key);
}

/**
 * `@role` yang diketik penuh di awal pesan (mis. ditempel) juga memilih bot: tokennya dibuang dari
 * teks. Kosong kalau awal pesan bukan sebutan bot.
 */
export function leadingMention(roles: RoleInfo[], text: string): { role: RoleId; text: string } | undefined {
  const match = /^\s*@([\w/]+)(?=\s|$)\s*/.exec(text);
  const role = match ? roleByMention(roles, match[1]!) : undefined;
  return role && match ? { role: role.id, text: text.slice(match[0].length) } : undefined;
}

/** "Engineer (Gemini)" untuk label oper; mesin hanya disebut kalau bukan Claude. */
export function choiceLabel(roles: RoleInfo[], choice: Pick<BotChoice, "role" | "engine">): string {
  const title = ROLE_SHORT[choice.role] ?? roles.find((item) => item.id === choice.role)?.title ?? choice.role;
  return choice.engine === "claude" ? title : `${title} (${ENGINE_SHORT[choice.engine]})`;
}

export function roleTitle(roles: RoleInfo[], role: RoleId): string {
  return roles.find((item) => item.id === role)?.title ?? ROLE_SHORT[role] ?? role;
}

/** Teks chip URL uji: tanpa protokol dan garis miring penutup. */
export function urlChipLabel(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "") || "Isi URL uji";
}

/** Baris petunjuk di bawah kotak chat tugas, menurut keadaan yang paling perlu diketahui. */
export function composerHint(state: {
  canSend: boolean;
  /** Bot sedang bekerja, bersiap, atau menunggu keputusan. */
  busy: boolean;
  /** Mesin bawaan bot tujuan belum punya akun, jadi operan memakai mesin lain. */
  switched?: { from: string; to: string };
  /** Kirim berarti oper; isinya bot yang memegang tugas sekarang. */
  handoffFrom?: string;
}): string {
  if (!state.canSend) return "Tugas sudah ditutup — buka lagi lewat review.";
  if (state.switched) {
    return `Mesin bawaan bot ini (${state.switched.from}) belum punya akun, jadi operan ini memakai ${state.switched.to}.`;
  }
  if (state.handoffFrom) return `Enter oper · pilih ${state.handoffFrom} lagi untuk batal oper · @ sebut bot`;
  if (state.busy) return "Esc menghentikan bot · Enter kirim · Shift+Enter baris baru";
  return "Enter kirim · Shift+Enter baris baru · @ untuk mengoper ke bot lain";
}
