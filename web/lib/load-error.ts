/**
 * Teks untuk bagian halaman yang gagal tampil. Penyebab paling sering: app dirilis ulang saat jendela ini masih terbuka,
 * jadi berkas halaman yang belum pernah dibuka sudah tidak ada. Memuat ulang selalu menyelesaikannya.
 */
const CHUNK_ERROR = /dynamically imported module|importing a module script failed|module script|loading chunk|failed to fetch|unable to preload/i;

export function isChunkError(error: unknown): boolean {
  return CHUNK_ERROR.test(error instanceof Error ? error.message : String(error ?? ""));
}

export function loadErrorText(error: unknown): { title: string; detail: string } {
  if (isChunkError(error)) {
    return {
      title: "Bagian ini belum bisa dimuat",
      detail: "Biasanya karena app baru diperbarui atau sedang dimulai ulang. Muat ulang untuk melanjutkan.",
    };
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return { title: "Bagian ini berhenti karena kesalahan", detail: message || "Muat ulang untuk mencoba lagi." };
}
