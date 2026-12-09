import { useEffect, useState } from "react";

/**
 * Waktu sekarang, diperbarui tiap `intervalMs` selama `live` (mis. lama giliran atau tool yang sedang berjalan).
 * Dipakai di komponen kecil yang menampilkan timer, supaya detiknya tidak me-render ulang seluruh thread.
 */
export function useNow(live: boolean, intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [live, intervalMs]);
  return live ? now : Date.now();
}
