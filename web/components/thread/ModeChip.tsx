import { MODE_LABEL, MODE_NOTE, type AutonomyMode } from "../../api.ts";
import { Select } from "../Select.tsx";

function ModeIcon({ mode }: { mode: AutonomyMode }) {
  return (
    <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted" aria-hidden="true">
      {mode === "auto" ? (
        <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5">
          <path
            d="M8.8 2 3.8 9h4l-.6 5 5-7h-4l.6-5Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
        </svg>
      ) : mode === "ask" ? (
        <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5">
          <path
            d="M8 2.2 13 4.2v3.7c0 3-2.1 5.1-5 6-2.9-.9-5-3-5-6V4.2L8 2.2Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5">
          <path
            d="M2.2 8s2.2-3.5 5.8-3.5S13.8 8 13.8 8s-2.2 3.5-5.8 3.5S2.2 8 2.2 8Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <circle cx="8" cy="8" r="1.6" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      )}
    </span>
  );
}

/** Pemilih mode otonomi tugas di toolbar kotak chat, berdampingan dengan pemilih bot. */
export function ModeChip({
  mode,
  onChange,
  disabled,
}: {
  mode: AutonomyMode;
  onChange: (next: AutonomyMode) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      variant="chip"
      value={mode}
      onChange={(value) => onChange(value as AutonomyMode)}
      ariaLabel="Mode tugas"
      title={`Mode: ${MODE_LABEL[mode]} — ${MODE_NOTE[mode]}`}
      disabled={disabled}
      listWidth={300}
      className="py-1 pl-2 pr-2 !text-xs font-medium text-muted hover:bg-hover hover:text-ink"
      trigger={
        <>
          <ModeIcon mode={mode} />
          <span className="truncate">{MODE_LABEL[mode]}</span>
        </>
      }
      options={(["auto", "ask", "readonly"] as AutonomyMode[]).map((item) => ({
        value: item,
        label: MODE_LABEL[item],
        description: MODE_NOTE[item],
        leading: <ModeIcon mode={item} />,
      }))}
    />
  );
}
