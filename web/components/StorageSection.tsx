import { useEffect, useState, type ReactNode } from "react";
import { api, type CleanupTarget, type StorageSummary } from "../api.ts";
import { ERROR_NOTE, LINE_LIST, SUCCESS_NOTE } from "../lib/settings-ui.ts";
import { formatBytes, storageParts, type StoragePart } from "../lib/storage.ts";
import { Button } from "./Button.tsx";

const PART_COLOR: Record<StoragePart["id"], string> = {
  cliCache: "bg-accent",
  taskData: "bg-muted",
  dummyUploads: "bg-line-strong",
};

/** Keterangan tiap kategori, termasuk yang aman dibersihkan. */
function describe(id: StoragePart["id"], storage: StorageSummary): { label: string; text: ReactNode; reclaimable?: number } {
  const { reclaimable } = storage;
  if (id === "cliCache") {
    return {
      label: "Cache sesi CLI (Claude & Gemini)",
      text: (
        <>
          Claude {formatBytes(storage.claudeCliBytes)}, Gemini {formatBytes(storage.geminiCliBytes)}. Aman dibersihkan: transkrip
          yatim (bekas kurator, Tanya, atau tugas dihapus) dan sesi tugas selesai &gt; 14 hari,{" "}
          {reclaimable.cliCacheBytes > 0 ? `${formatBytes(reclaimable.cliCacheBytes)} (${reclaimable.cliCacheItems} item).` : "0 B."}
        </>
      ),
      reclaimable: reclaimable.cliCacheBytes,
    };
  }
  if (id === "taskData") {
    return {
      label: "Bukti, laporan & transkrip tugas",
      text: (
        <>
          Screenshot {formatBytes(storage.tasksAssetsBytes)}, transkrip {formatBytes(storage.tasksThreadsBytes)}, unduhan{" "}
          {formatBytes(storage.tasksDownloadsBytes)}. Tidak pernah dihapus otomatis.
        </>
      ),
    };
  }
  return {
    label: "Berkas uji dummy (uploads/)",
    text: (
      <>
        Berkas buatan <code className="font-mono">make_file</code> di tugas selesai, dibatalkan, atau diam &gt; 7 hari.{" "}
        {reclaimable.dummyUploadsBytes > 0
          ? `Aman dibersihkan: ${formatBytes(reclaimable.dummyUploadsBytes)} (${reclaimable.dummyUploadsFiles} berkas).`
          : "Tidak ada yang perlu dibersihkan."}
      </>
    ),
    reclaimable: reclaimable.dummyUploadsBytes,
  };
}

/**
 * Pengaturan → Penyimpanan: menampilkan rincian ruang disk dan menyediakan pembersihan aman untuk
 * berkas uji dummy (`uploads/`) dan cache sesi CLI lama.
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

  const parts = storage ? storageParts(storage) : [];

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xs text-faint">Total terpakai</h2>
          <p className="mt-0.5 text-2xl font-semibold tabular-nums text-ink">{storage ? formatBytes(storage.totalBytes) : "—"}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={loading || busy !== null} onClick={() => void load()}>
            Segarkan
          </Button>
          {storage && storage.reclaimable.totalBytes > 0 && (
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void clean("all")}>
              {busy === "all" ? "Membersihkan…" : `Bersihkan semua (${formatBytes(storage.reclaimable.totalBytes)})`}
            </Button>
          )}
        </div>
      </div>

      {/* Hiasan: angka tiap porsi sudah tertulis di baris kategori. */}
      <div aria-hidden="true" className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-hover">
        {parts
          .filter((part) => part.bytes > 0)
          .map((part) => (
            <div key={part.id} className={`min-w-1 ${PART_COLOR[part.id]}`} style={{ width: `${part.percent}%` }} />
          ))}
      </div>

      {error && <p className={`mt-4 ${ERROR_NOTE}`}>{error}</p>}
      {notice && <p className={`mt-4 ${SUCCESS_NOTE}`}>{notice}</p>}

      <div data-storage-card className={`mt-5 ${LINE_LIST}`}>
        {loading && !storage && <p className="py-3.5 text-[13px] text-faint">Menghitung pemakaian disk…</p>}
        {storage &&
          parts.map(({ id, bytes }) => {
            const { label, text, reclaimable } = describe(id, storage);
            return (
              <div key={id} className="flex items-center gap-4 py-3.5">
                <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${PART_COLOR[id]}`} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-medium text-ink">{label}</h3>
                  <p className="mt-0.5 text-[13px] leading-5 text-muted">{text}</p>
                </div>
                <span className="shrink-0 text-right text-[13px] tabular-nums text-ink">{formatBytes(bytes)}</span>
                <div className="flex w-28 shrink-0 justify-end">
                  {id !== "taskData" && (
                    <Button size="sm" variant="secondary" disabled={busy !== null || !reclaimable} onClick={() => void clean(id)}>
                      {busy === id ? "Membersihkan…" : "Bersihkan"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
      </div>
      <p className="mt-4 text-[13px] leading-5 text-faint">
        Pembersihan tidak pernah menyentuh kredensial akun, profil sesi login, laporan tugas, maupun sesi tugas yang masih terbuka.
      </p>
    </section>
  );
}
