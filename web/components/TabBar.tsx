import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { formatTabCount, nextTabIndex, tabDotClass, tabStopId, type TabItem } from "../lib/tabs.ts";

export type { TabItem } from "../lib/tabs.ts";

/**
 * Baris tab (40 px) bergaris bawah, dipasang tepat di bawah `PageHeader`. Alat milik tab yang terbuka (saringan, saklar
 * tampilan) masuk ke `right`.
 *
 * ```tsx
 * <TabBar
 *   ariaLabel="Bagian tugas"
 *   tabs={[{ id: "work", label: "Kerja" }, { id: "live", label: "Live", dot: true }, { id: "report", label: "Laporan", count: 4 }]}
 *   value={tab}
 *   onChange={setTab}
 *   right={<Select … />}
 * />
 * ```
 *
 * - Panah kiri/kanan dan Home/End hanya memindah fokus; Enter, Spasi, atau klik yang membuka tab. `onChange` tidak
 *   dipanggil untuk tab yang sudah aktif.
 * - `value` boleh tidak ada di `tabs` (mis. halaman setelan yang dibuka dari menu): tidak ada tab yang ditandai aktif.
 * - Hitungan ikut nama aksesibel ("Laporan 4"). `dot` hanya hiasan, jadi jelaskan keadaannya di isi tab juga.
 * - Tab yang tidak muat bisa digulir mendatar; `right` tidak menyusut.
 */
export function TabBar<Id extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
  right,
}: {
  tabs: readonly TabItem<Id>[];
  value: NoInfer<Id>;
  onChange: (id: NoInfer<Id>) => void;
  ariaLabel: string;
  right?: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const stop = tabStopId(tabs, value);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    // Alt+panah dan sejenisnya milik browser.
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = nextTabIndex(index, tabs.length, event.key);
    if (next === null) return;
    event.preventDefault();
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className="flex h-10 shrink-0 items-center gap-3 border-b border-line pl-3.5 pr-4">
      {/* Turun 1 px supaya garis tab aktif menimpa garis bawah baris ini. */}
      <div
        ref={list}
        role="tablist"
        aria-label={ariaLabel}
        className="-mb-px flex h-10 min-w-0 flex-1 gap-1 self-start overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === value;
          const count = formatTabCount(tab.count);
          const dot = tabDotClass(tab.dot);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={tab.id === stop ? 0 : -1}
              onClick={() => active || onChange(tab.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 pt-0.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${
                active ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {tab.label}
              {/* Spasi ini tidak tampak di flex, tetapi memisahkan label dan angka di nama aksesibel. */}
              {count !== null && " "}
              {count !== null && <span className="text-xs font-normal tabular-nums text-faint">{count}</span>}
              {dot && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />}
            </button>
          );
        })}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}
