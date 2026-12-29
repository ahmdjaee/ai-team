import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api } from "../../api.ts";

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

const ITEM = "block rounded-lg px-2.5 py-2 text-left outline-none hover:bg-hover focus-visible:bg-hover";

/** Menu Ekspor laporan tugas: HTML mandiri dan temuan sebagai Markdown. */
export function ExportMenu({ taskId }: { taskId: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return;
    if (event.key === "Escape") {
      // Esc hanya menutup menu ini, tidak ikut menghentikan agen atau menutup panel Tanya.
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(current + step + items.length) % items.length]?.focus();
  };

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        data-report-export
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 ${
          open ? "bg-hover text-ink" : "text-muted"
        }`}
      >
        <DownloadIcon />
        Ekspor
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Ekspor laporan"
          className="absolute right-0 top-full z-30 mt-1 w-72 rounded-xl border border-line-strong bg-raised p-1.5 shadow-2xl shadow-black/25"
        >
          <a
            role="menuitem"
            href={api.taskReportHtmlUrl(taskId)}
            download
            data-task-report-html-download
            onClick={close}
            className={ITEM}
          >
            <span className="block text-[13px] font-medium text-ink">Export HTML</span>
            <span className="mt-0.5 block text-xs text-muted">
              Laporan lengkap dengan screenshot tertanam. Bisa dibuka offline atau dicetak ke PDF.
            </span>
          </a>
          <a
            role="menuitem"
            href={api.taskFindingsMarkdownUrl(taskId)}
            download
            data-task-findings-download
            onClick={close}
            className={ITEM}
          >
            <span className="block text-[13px] font-medium text-ink">Download temuan</span>
            <span className="mt-0.5 block text-xs text-muted">Temuan tugas ini sebagai Markdown, dibagi Temuan dan Resolved.</span>
          </a>
        </div>
      )}
    </div>
  );
}
