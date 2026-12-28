import { useEffect, useState } from "react";
import { api, type CleanupTarget, type StorageSummary } from "../api.ts";
import { Button } from "./Button.tsx";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace(".", ",")} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1).replace(".", ",")} MB`;
  return `${(mb / 1024).toFixed(2).replace(".", ",")} GB`;
}

/**
 * Bagian "Penyimpanan & pemeliharaan" di Pengaturan: menampilkan rincian ruang disk dan
 * menyediakan pembersihan aman untuk berkas uji dummy (`uploads/`) dan cache sesi CLI lama.
 */
export function StorageSection() {
  const [storage, setStorage] = useState<StorageSummary>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<CleanupTarget | null>(null);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();

  const load = async () => {
    setLoading(true);
    setError(undefined);
    try {
      setStorage(await api.storage());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal membaca ukuran penyimpanan");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const clean = async (target: CleanupTarget) => {
    setBusy(target);
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.cleanStorage(target);
      setStorage(result.storage);
      setNotice(
        result.freedBytes > 0
          ? `Dibebaskan ${formatBytes(result.freedBytes)} (${result.removedItems} item).`
          : "Tidak ada berkas yang perlu dibersihkan.",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Gagal membersihkan penyimpanan");
    } finally {
      setBusy(null);
    }
  };

  const taskDataBytes = storage
    ? storage.tasksAssetsBytes + storage.tasksThreadsBytes + storage.tasksDownloadsBytes
    : 0;
  const cliTotalBytes = storage ? storage.claudeCliBytes + storage.geminiCliBytes : 0;

  return (
    <section className="mt-7 pb-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <h3 className="text-xs uppercase tracking-wide text-muted">Penyimpanan & pemeliharaan</h3>
          {storage && (
            <span className="rounded bg-hover px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted">
              Total {formatBytes(storage.totalBytes)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" disabled={loading || busy !== null} onClick={() => void load()}>
            Segarkan
          </Button>
          {storage && storage.reclaimable.totalBytes > 0 && (
            <Button size="xs" variant="secondary" disabled={busy !== null} onClick={() => void clean("all")}>
              {busy === "all" ? "Membersihkan…" : `Bersihkan semua (${formatBytes(storage.reclaimable.totalBytes)})`}
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className="mt-2 rounded-lg bg-tag-red px-3 py-1.5 text-xs text-tag-red-ink">{error}</p>
      )}
      {notice && (
        <p className="mt-2 rounded-lg bg-tag-green px-3 py-1.5 text-xs text-tag-green-ink">{notice}</p>
      )}

      <div data-storage-card className="mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
        {loading && !storage ? (
          <p className="px-3.5 py-3 text-xs text-faint">Menghitung pemakaian disk…</p>
        ) : storage ? (
          <>
            <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-ink">Bukti, laporan & transkrip tugas</span>
                <span className="mt-0.5 block text-xs text-faint">
                  Screenshot ({formatBytes(storage.tasksAssetsBytes)}), transkrip ({formatBytes(storage.tasksThreadsBytes)}),
                  unduhan ({formatBytes(storage.tasksDownloadsBytes)}) — tidak pernah dihapus otomatis.
                </span>
              </div>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{formatBytes(taskDataBytes)}</span>
            </div>

            <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-ink">Berkas uji dummy (uploads/)</span>
                <span className="mt-0.5 block text-xs text-faint">
                  Berkas buatan <code className="font-mono">make_file</code> di tugas selesai/dibatalkan atau diam &gt; 7 hari.
                  {storage.reclaimable.dummyUploadsBytes > 0
                    ? ` Aman dibersihkan: ${formatBytes(storage.reclaimable.dummyUploadsBytes)} (${storage.reclaimable.dummyUploadsFiles} berkas).`
                    : " Tidak ada yang perlu dibersihkan."}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <span className="font-mono text-xs tabular-nums text-muted">{formatBytes(storage.tasksUploadsBytes)}</span>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy !== null || storage.reclaimable.dummyUploadsBytes === 0}
                  onClick={() => void clean("dummyUploads")}
                >
                  {busy === "dummyUploads" ? "…" : "Bersihkan"}
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium text-ink">Cache sesi CLI (Claude & Gemini)</span>
                <span className="mt-0.5 block text-xs text-faint">
                  Claude {formatBytes(storage.claudeCliBytes)} · Gemini {formatBytes(storage.geminiCliBytes)}. Transkrip yatim
                  (bekas kurator/Tanya/tugas dihapus) &amp; sesi tugas selesai &gt; 14 hari:{" "}
                  {storage.reclaimable.cliCacheBytes > 0
                    ? `${formatBytes(storage.reclaimable.cliCacheBytes)} (${storage.reclaimable.cliCacheItems} item).`
                    : "0 B."}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <span className="font-mono text-xs tabular-nums text-muted">{formatBytes(cliTotalBytes)}</span>
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busy !== null || storage.reclaimable.cliCacheBytes === 0}
                  onClick={() => void clean("cliCache")}
                >
                  {busy === "cliCache" ? "…" : "Bersihkan"}
                </Button>
              </div>
            </div>
          </>
        ) : null}
      </div>
      <p className="mt-2 text-xs text-faint">
        Pembersihan tidak pernah menyentuh kredensial akun, profil sesi login, laporan tugas, maupun sesi tugas yang masih terbuka.
      </p>
    </section>
  );
}
