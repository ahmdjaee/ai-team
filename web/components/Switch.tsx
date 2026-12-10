/**
 * Sakelar monokrom (pengganti checkbox biru bawaan browser) untuk pengaturan on/off.
 */
export function Switch({
  id,
  checked,
  disabled,
  ariaLabel,
  onChange,
}: {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-line-strong/60 disabled:opacity-40 ${
        checked ? "bg-ink" : "bg-line-strong"
      }`}
    >
      <span
        aria-hidden="true"
        className={`block h-4 w-4 rounded-full shadow-xs transition-transform ${
          checked ? "translate-x-4 bg-page" : "translate-x-0 bg-raised"
        }`}
      />
    </button>
  );
}
