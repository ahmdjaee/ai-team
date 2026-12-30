/** Pintu impor bersama untuk data mesin. Pemilih mesin + modelnya `EngineModelChip` di `composer/BotSelectors.tsx`. */
export { useEngines, usableEngine } from "../accounts.ts";
export { ENGINE_SHORT, botDefaultModel, modelName } from "../lib/engines.ts";

/** Satu kalimat risiko yang wajib terlihat di dekat setiap pilihan Gemini. */
export function GeminiRiskNote({ className = "" }: { className?: string }) {
  return (
    <p className={`text-[11px] text-faint ${className}`}>
      Gemini berjalan lewat Antigravity CLI dengan akun Google yang Anda tambahkan di app. Google menyebut pemakaian agy di
      dalam aplikasi lain belum didukung untuk akun pribadi, dan akun bisa ditangguhkan — pakai dengan sadar risikonya.
    </p>
  );
}
