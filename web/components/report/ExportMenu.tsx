import { Select } from "../Select.tsx";
import { exportUrl, type ExportItem } from "../../lib/report-export.ts";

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

function download(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}

/**
 * Tombol Ekspor di baris alat laporan (tugas maupun project). Memilih satu baris langsung mengunduh berkasnya.
 * Isi menunya dari `taskExportItems` / `projectExportItems` di `web/lib/report-export.ts`.
 */
export function ExportMenu({ ariaLabel, items }: { ariaLabel: string; items: ExportItem[] }) {
  return (
    <Select
      variant="chip"
      className="h-7 rounded-md px-2 font-medium text-muted hover:bg-hover hover:text-ink"
      trigger={
        <>
          <DownloadIcon />
          Ekspor
        </>
      }
      ariaLabel={ariaLabel}
      listWidth={300}
      value=""
      options={items}
      onChange={(value) => {
        const url = exportUrl(items, value);
        if (url) download(url);
      }}
    />
  );
}
