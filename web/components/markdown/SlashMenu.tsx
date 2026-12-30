import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { nextBlockIndex, type BlockItem } from "../../lib/markdown-blocks.ts";

export type SlashMenuHandle = {
  /** `true` kalau tombolnya dipakai menu (panah, Enter, Tab), jadi editor tidak ikut memprosesnya. */
  onKeyDown: (event: KeyboardEvent) => boolean;
};

/**
 * Daftar blok yang muncul setelah mengetik `/` di editor Markdown. Fokus tetap di editor: menu ini dikendalikan lewat
 * `onKeyDown` dari `RichEditor`, dan klik memakai `mousedown` supaya kursor tidak pindah.
 */
export const SlashMenu = forwardRef<SlashMenuHandle, { items: BlockItem[]; command: (item: BlockItem) => void }>(
  function SlashMenu({ items, command }, ref) {
    const [active, setActive] = useState(0);
    const list = useRef<HTMLDivElement>(null);

    useEffect(() => setActive(0), [items]);

    useEffect(() => {
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
    }, [active]);

    useImperativeHandle(
      ref,
      () => ({
        onKeyDown: (event) => {
          if (items.length === 0) return false;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            setActive((current) => nextBlockIndex(current, items.length, event.key as "ArrowDown" | "ArrowUp"));
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            const item = items[active];
            if (item) command(item);
            return true;
          }
          return false;
        },
      }),
      [items, active, command],
    );

    return (
      <div
        ref={list}
        role="listbox"
        aria-label="Sisipkan blok"
        className="max-h-[min(30rem,70vh)] w-[300px] overflow-y-auto rounded-xl border border-line-strong bg-raised p-1.5 shadow-2xl shadow-black/25"
      >
        {items.length === 0 && <p className="px-2.5 py-2 text-xs text-muted">Tidak ada blok yang cocok.</p>}
        {items.map((item, index) => (
          <div key={item.id}>
            {item.group !== items[index - 1]?.group && (
              <p className="px-2.5 pb-1 pt-2 text-[11px] text-muted first:pt-1">{item.group}</p>
            )}
            <button
              type="button"
              role="option"
              aria-selected={index === active}
              data-block={item.id}
              tabIndex={-1}
              // mousedown, bukan click: fokus dan kursor harus tetap di editor.
              onMouseDown={(event) => {
                event.preventDefault();
                command(item);
              }}
              onMouseEnter={() => setActive(index)}
              className={`flex h-8 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-xs text-ink ${
                index === active ? "bg-hover" : ""
              }`}
            >
              <span className={index === active ? "font-medium" : ""}>{item.label}</span>
              <span className="font-mono text-[11px] text-faint">{index === active ? "Enter" : item.hint}</span>
            </button>
          </div>
        ))}
      </div>
    );
  },
);
