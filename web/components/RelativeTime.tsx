import { useNow } from "../lib/clock.ts";
import { formatRelativeAge } from "../lib/sidebar.ts";

/** Perbarui label waktu saja, tanpa merender ulang seluruh daftar percakapan. */
export function RelativeTime({ value }: { value: string }) {
  const now = useNow(true, 60_000);
  return <>{formatRelativeAge(value, now)}</>;
}
