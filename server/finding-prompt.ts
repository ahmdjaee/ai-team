/** Dipakai bersama oleh panel tugas baru dan draf tugas yang sudah ada. */
export function findingPrompt(ids: string[], retest: boolean): string {
  const action = retest ? "Uji ulang" : "Perbaiki";
  const next = retest
    ? "Periksa perbaikannya dan catat hasil uji ulang beserta bukti untuk setiap temuan."
    : "Cari akar masalah, lakukan perbaikan, jalankan pengujian yang relevan, lalu laporkan hasil tiap temuan untuk diuji ulang.";
  return `${action} temuan ${ids.join(", ")} sesuai register temuan project ini. ${next}`;
}
