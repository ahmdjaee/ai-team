import { memo, useId, useState, type ReactNode } from "react";
import { formatElapsed } from "../activity.ts";
import { useNow } from "../lib/clock.ts";

/**
 * Potongan UI chat yang dipakai bersama oleh thread tugas, panel Tanya, dan chat tugas baru: ikon, blok berpikir,
 * kartu status (spinner + timer + Stop), dan tombol Stop. Ikon digambar inline (garis 2, kotak 24) supaya app
 * tidak butuh pustaka ikon.
 */

type IconProps = { className?: string };

function Icon({ className = "h-4 w-4", children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

/** Lingkaran berputar; berhenti untuk pengguna yang meminta gerak dikurangi. */
export function SpinnerIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <Icon className={`motion-safe:animate-spin ${className}`}>
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </Icon>
  );
}

export function BrainIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
      <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
      <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4" />
      <path d="M17.599 6.5a3 3 0 0 0 .399-1.375" />
      <path d="M6.003 5.125A3 3 0 0 0 6.401 6.5" />
      <path d="M3.477 10.896a4 4 0 0 1 .585-.396" />
      <path d="M19.938 10.5a4 4 0 0 1 .585.396" />
      <path d="M6 18a4 4 0 0 1-1.967-.516" />
      <path d="M19.967 17.484A4 4 0 0 1 18 18" />
    </Icon>
  );
}

export function CheckCircleIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  );
}

export function AlertCircleIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 8v4" />
      <path d="M12 16h.01" />
    </Icon>
  );
}

export function HelpCircleIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </Icon>
  );
}

export function ShieldIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
    </Icon>
  );
}

export function ClockIcon({ className }: IconProps) {
  return (
    <Icon className={className}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </Icon>
  );
}

/** Kotak terisi: tanda Stop dan "dihentikan". */
export function StopSquareIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`shrink-0 ${className ?? "h-4 w-4"}`}>
      <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
    </svg>
  );
}

export function ChevronIcon({ open, className }: IconProps & { open: boolean }) {
  return <Icon className={className}>{open ? <path d="m6 9 6 6 6-6" /> : <path d="m9 18 6-6-6-6" />}</Icon>;
}

/**
 * Blok berpikir: pill tertutup berisi label, dibuka untuk membaca isinya. Saat live labelnya "Sedang berpikir…"
 * dengan ikon accent; setelah selesai "Proses berpikir · 8 dtk" dengan warna redup.
 */
export const ThinkingBlock = memo(function ThinkingBlock({
  text,
  durationMs,
  live,
}: {
  text: string;
  durationMs?: number;
  live: boolean;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const label = live
    ? "Sedang berpikir…"
    : durationMs !== undefined && durationMs >= 1_000
      ? `Proses berpikir · ${formatElapsed(durationMs)}`
      : "Proses berpikir";
  return (
    // Hanya blok live yang beranimasi masuk: salinan tersimpan menggantikannya di tempat yang sama tanpa kedip.
    <div data-thinking={live ? "live" : "done"} className={`${live ? "chat-in " : ""}flex flex-col gap-2`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
        className={`flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors hover:bg-hover/65 hover:text-muted ${
          live ? "text-muted" : "text-faint"
        }`}
      >
        <BrainIcon className={`h-3.5 w-3.5 ${live ? "text-accent" : "text-faint"}`} />
        {label}
        <ChevronIcon open={open} className="h-3.5 w-3.5 text-faint" />
      </button>
      <div
        id={bodyId}
        hidden={!open}
        className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-xs leading-relaxed text-muted"
      >
        {text}
      </div>
    </div>
  );
});

const TONES = {
  active: "bg-accent-soft text-accent-ink",
  waiting: "bg-tag-yellow text-tag-yellow-ink",
  danger: "bg-tag-red text-tag-red-ink",
} as const;

/**
 * Kartu status di atas kotak chat: ikon dalam tile berwarna (berputar saat bekerja), judul, keterangan dengan
 * timer yang berdetak, dan aksi di kanan (Stop). Timernya hidup di sini saja.
 */
export function StatusCard({
  tone,
  icon,
  title,
  description,
  since,
  trailing,
}: {
  tone: keyof typeof TONES;
  icon: ReactNode;
  title: string;
  description?: string;
  /** Awal hitungan timer (ms epoch). Kosong = tanpa timer. */
  since?: number;
  trailing?: ReactNode;
}) {
  const now = useNow(since !== undefined);
  const elapsed = since !== undefined ? formatElapsed(now - since) : undefined;
  const meta = [description, elapsed].filter(Boolean).join(" · ");
  return (
    <section
      role="status"
      aria-label={title}
      data-status-card={tone}
      className="chat-in mb-2 flex items-center gap-2.5 rounded-xl border border-line bg-raised px-3 py-2.5 shadow-sm"
    >
      <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${TONES[tone]}`}>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold text-ink">{title}</p>
        {meta && <p className="truncate text-xs tabular-nums text-muted">{meta}</p>}
      </div>
      {trailing}
    </section>
  );
}

export function StopButton({ stopping, onStop, label = "Stop" }: { stopping: boolean; onStop: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onStop}
      disabled={stopping}
      aria-busy={stopping || undefined}
      title="Hentikan giliran yang sedang berjalan"
      className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 py-1 text-xs font-medium text-ink transition-colors hover:bg-hover disabled:text-muted"
    >
      {stopping ? <SpinnerIcon className="h-3.5 w-3.5" /> : <StopSquareIcon className="h-3.5 w-3.5" />}
      {label}
    </button>
  );
}

/** Baris kecil berikon di dalam thread (mis. "Dihentikan."). */
export function NoteLine({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-xs text-muted">
      <span className="flex h-4 w-3.5 shrink-0 items-center justify-center text-faint">{icon}</span>
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
