import { useState } from "react";
import { Select } from "../Select.tsx";
import { SpinnerIcon } from "../ChatBits.tsx";
import { downloadName, exportUrl, isRenderedExport, type ExportItem } from "../../lib/report-export.ts";

export function DownloadIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path d="M6 1.5v6.5M6 8 3.2 5.2M6 8l2.8-2.8M1.5 10.5h9" />
    </svg>
  );
}

function download(url: string, name = ""): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

/** Ambil dulu, baru simpan: kegagalan server jadi pesan, bukan berkas JSON yang ikut terunduh. */
async function downloadRendered(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as { error?: string } | undefined;
    throw new Error(body?.error ?? `Ekspor gagal (${response.status})`);
  }
  const href = URL.createObjectURL(await response.blob());
  download(href, downloadName(response.headers.get("content-disposition"), "ekspor.pdf"));
  // Beberapa browser baru membaca blob setelah klik selesai diproses.
  window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/**
 * Tombol Ekspor di baris alat laporan (tugas maupun project). Memilih satu baris langsung mengunduh berkasnya; untuk PDF
 * tombolnya menunggu sampai server selesai merender. Isi menunya dari `web/lib/report-export.ts`.
 */
export function ExportMenu({ ariaLabel, items }: { ariaLabel: string; items: ExportItem[] }) {
  const [busy, setBusy] = useState(false);

  const run = async (value: string) => {
    const url = exportUrl(items, value);
    if (!url) return;
    if (!isRenderedExport(url)) {
      download(url);
      return;
    }
    setBusy(true);
    try {
      await downloadRendered(url);
    } catch (error) {
      alert((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Select
      variant="chip"
      className="h-7 rounded-md px-2 font-medium text-muted hover:bg-hover hover:text-ink"
      trigger={
        <>
          {busy ? <SpinnerIcon className="size-3.5" /> : <DownloadIcon />}
          <span aria-live="polite">{busy ? "Membuat PDF…" : "Ekspor"}</span>
        </>
      }
      disabled={busy}
      ariaLabel={ariaLabel}
      listWidth={300}
      value=""
      options={items}
      onChange={(value) => void run(value)}
    />
  );
}
