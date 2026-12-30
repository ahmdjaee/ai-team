/** Aturan murni dialog "Tambah akun OpenCode" (`web/components/OpencodeDialog.tsx`). */
import type { OpencodeLoginView } from "../api.ts";

export type OpencodeTarget = "free" | "opencode" | "openai";

export const OPENCODE_TARGETS: readonly { value: OpencodeTarget; label: string; description: string }[] = [
  { value: "free", label: "Model gratis OpenCode", description: "Tanpa login. Hanya model gratis yang disediakan OpenCode." },
  { value: "opencode", label: "Akun OpenCode (Go / Zen)", description: "Login lewat browser dengan kode." },
  { value: "openai", label: "ChatGPT (OpenAI)", description: "Login langganan ChatGPT lewat browser dengan kode." },
];

/** Login masih berjalan: CLI hidup, atau hasilnya sedang diperiksa. */
export function opencodeLoginActive(login: Pick<OpencodeLoginView, "phase"> | undefined): boolean {
  return login?.phase === "starting" || login?.phase === "awaiting" || login?.phase === "verifying";
}

/** Kalimat status di kaki dialog. */
export function opencodeLoginStatus(login: OpencodeLoginView | undefined, busy: boolean): string {
  if (busy) return "Menghubungkan…";
  switch (login?.phase) {
    case "starting":
      return "Meminta kode login…";
    case "awaiting":
      return "Menunggu Anda menyelesaikan login di browser.";
    case "verifying":
      return "Login diterima. Membaca daftar model…";
    case "done":
      return "Akun terhubung.";
    case "failed":
      return login.error ?? "Login gagal.";
    case "cancelled":
      return "Login dibatalkan.";
    default:
      return "Login disimpan di folder akun app, terpisah dari opencode di terminal.";
  }
}

/** Teks tombol utama untuk pilihan penyedia. */
export function opencodeSubmitLabel(target: OpencodeTarget, connected: boolean): string {
  if (target === "free") return connected ? "Periksa ulang model" : "Pakai model gratis";
  return "Mulai login";
}
