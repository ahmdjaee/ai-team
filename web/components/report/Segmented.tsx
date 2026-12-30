/**
 * Saklar tampilan ringkas untuk baris alat, segaya dengan `TabBar` (Ringkasan | Temuan, Papan | Daftar, Unified | Split).
 * `kind="radio"` memakai peran radio; bawaannya tombol biasa dengan `aria-pressed`.
 */
export function Segmented<Value extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  kind = "toggle",
}: {
  options: readonly {
    value: Value;
    label: string;
    /** Jumlah di samping label, tampil redup. 0 dan kosong tidak ditampilkan. */
    count?: number;
    disabled?: boolean;
    title?: string;
    /** Atribut `data-*` tambahan pada tombolnya. */
    data?: Record<`data-${string}`, string>;
  }[];
  value: Value;
  onChange: (value: Value) => void;
  ariaLabel: string;
  kind?: "toggle" | "radio";
}) {
  const radio = kind === "radio";
  return (
    <div role={radio ? "radiogroup" : "group"} aria-label={ariaLabel} className="flex shrink-0 gap-0.5 rounded-lg border border-line bg-panel p-0.5">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role={radio ? "radio" : undefined}
            aria-checked={radio ? active : undefined}
            aria-pressed={radio ? undefined : active}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.value)}
            data-segment={option.value}
            {...option.data}
            className={`h-6 whitespace-nowrap rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50 ${
              active ? "bg-hover text-ink" : "text-muted hover:text-ink"
            }`}
          >
            {option.label}
            {option.count ? <span className="ml-1 font-normal tabular-nums text-faint"> {option.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
