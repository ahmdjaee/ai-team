import { useRef, type KeyboardEvent } from "react";
import { formatTabCount, nextTabIndex, tabDotClass, tabStopId, type TabItem } from "../lib/tabs.ts";

export type { TabItem } from "../lib/tabs.ts";

/**
 * Tab halaman berbentuk pil bergaris, dipasang di `tabs` milik `PageHeader` supaya sebaris dengan judul. Alat milik tab
 * yang terbuka (saringan, saklar tampilan) masuk ke `ToolRow` di bawah kepala halaman.
 *
 * ```tsx
 * <TabBar
 *   ariaLabel="Bagian tugas"
 *   tabs={[{ id: "work", label: "Kerja" }, { id: "live", label: "Live", dot: true }, { id: "report", label: "Laporan", count: 4 }]}
 *   value={tab}
 *   onChange={setTab}
 * />
 * ```
 *
 * - Panah kiri/kanan dan Home/End hanya memindah fokus; Enter, Spasi, atau klik yang membuka tab. `onChange` tidak
 *   dipanggil untuk tab yang sudah aktif.
 * - `value` boleh tidak ada di `tabs` (mis. halaman setelan yang dibuka dari menu): tidak ada tab yang ditandai aktif.
 * - Hitungan ikut nama aksesibel ("Laporan 4"). `dot` hanya hiasan, jadi jelaskan keadaannya di isi tab juga.
 * - Tab yang tidak muat bisa digulir mendatar.
 */
export function TabBar<Id extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
}: {
  tabs: readonly TabItem<Id>[];
  value: NoInfer<Id>;
  onChange: (id: NoInfer<Id>) => void;
  ariaLabel: string;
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
    <div
      ref={list}
      role="tablist"
      aria-label={ariaLabel}
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-lg border border-line bg-panel p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
            className={`flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40 ${
              active ? "bg-hover font-medium text-ink" : "text-muted hover:bg-hover/70 hover:text-ink"
            }`}
          >
            {dot && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />}
            {tab.label}
            {/* Spasi ini tidak tampak di flex, tetapi memisahkan label dan angka di nama aksesibel. */}
            {count !== null && " "}
            {count !== null && <span className="text-[11px] font-normal tabular-nums text-faint">{count}</span>}
          </button>
        );
      })}
    </div>
  );
}
