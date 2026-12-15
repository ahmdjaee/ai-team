import { ROLE_TONE } from "../../lib/role-presentation.ts";
import { ROLE_CODE } from "../../lib/sidebar.ts";
import type { EngineId, RoleId } from "../../api.ts";

// ---------- ikon ----------

export function PaperclipIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M13.5 7.5 8.2 12.8a3.25 3.25 0 0 1-4.6-4.6l5.6-5.6a2.1 2.1 0 0 1 3 3L6.6 11.2a1 1 0 0 1-1.4-1.4L10.3 4.7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FolderIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className={className}>
      <path
        d="M1.5 3.5c0-.6.4-1 1-1h2.8L6.8 4h4.7c.6 0 1 .4 1 1v5.5c0 .6-.4 1-1 1h-9c-.6 0-1-.4-1-1z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GlobeIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className={className}>
      <path d="M7 1a6 6 0 1 0 0 12A6 6 0 1 0 7 1M1 7h12M7 1c2 2 2 10 0 12M7 1C5 3 5 11 7 13" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

export function ArrowRightIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path d="M2.5 8H13M9.5 4.5 13 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Warna ikon tiap mesin: Claude oranye, Gemini biru. */
const ENGINE_TONE: Record<EngineId, string> = { claude: "text-tag-orange-ink", antigravity: "text-tag-blue-ink" };

export function EngineIcon({ engine, className = "h-3.5 w-3.5" }: { engine: EngineId; className?: string }) {
  return (
    <svg viewBox="0 0 14 14" aria-hidden="true" className={`${className} shrink-0 ${ENGINE_TONE[engine]}`}>
      <path d="M7 1l1.4 4.6L13 7l-4.6 1.4L7 13 5.6 8.4 1 7l4.6-1.4z" fill="currentColor" />
    </svg>
  );
}

// ---------- avatar bot ----------

export function RoleAvatar({ role, size = "sm" }: { role: RoleId; size?: "sm" | "md" }) {
  const tone = ROLE_TONE[role] ?? { ink: "text-tag-gray-ink", surface: "bg-tag-gray" };
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-bold ${tone.surface} ${tone.ink} ${
        size === "md" ? "h-[26px] w-[26px] text-[10px]" : "h-[22px] w-[22px] text-[9px]"
      }`}
    >
      {ROLE_CODE[role] ?? role.slice(0, 2).toUpperCase()}
    </span>
  );
}
