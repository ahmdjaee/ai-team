import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { inlineWordDiff, parseUnifiedRows, toSplitRows, type SplitCell, type UnifiedRow } from "../../lib/diffParser.ts";
import type { DiffFileEntry } from "../../lib/splitDiff.ts";
import { detectLang, mergeDiffAndSyntax, tokenizeLine, type Lang } from "../../lib/syntax.ts";

/** Tinggi tetap tiap baris (hunk & kode) agar virtualisasi O(1) dan Split kiri/kanan selalu sejajar. */
export const DIFF_ROW_HEIGHT = 22;
const VIRTUAL_THRESHOLD = 120;
const OVERSCAN = 24;

function rowBg(kind: "context" | "add" | "del" | "empty"): string {
  if (kind === "add") return "diff-row-add";
  if (kind === "del") return "diff-row-del";
  if (kind === "empty") return "diff-row-empty";
  return "diff-row-plain";
}

function gutterBg(kind: "context" | "add" | "del" | "empty"): string {
  if (kind === "add") return "diff-num-add";
  if (kind === "del") return "diff-num-del";
  return "diff-num-plain";
}

function CodeContent({
  text,
  lang,
  kind,
  pairText,
}: {
  text: string;
  lang: Lang;
  kind: "context" | "add" | "del" | "empty";
  pairText?: string;
}) {
  if (!text) return <span>{"\u200B"}</span>;
  const tokens = tokenizeLine(text, lang);
  let diffSpans;
  if (pairText !== undefined && (kind === "add" || kind === "del")) {
    const res = kind === "del" ? inlineWordDiff(text, pairText) : inlineWordDiff(pairText, text);
    diffSpans = kind === "del" ? res.aSpans : res.bSpans;
  }
  const segments = mergeDiffAndSyntax(tokens, diffSpans);
  const wordClass = kind === "add" ? "diff-word-add" : "diff-word-del";
  return (
    <>
      {segments.map((seg, i) => {
        const cls = [seg.type ? `diff-tok-${seg.type}` : "", seg.changed ? wordClass : ""].filter(Boolean).join(" ");
        return cls ? (
          <span key={i} className={cls}>
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        );
      })}
    </>
  );
}

function useVisibleRange(
  rowCount: number,
  bodyRef: RefObject<HTMLDivElement | null>,
  scrollRoot: RefObject<HTMLDivElement | null>,
): [number, number] {
  const virtualized = rowCount > VIRTUAL_THRESHOLD;
  const [range, setRange] = useState<[number, number]>(() => [0, virtualized ? Math.min(rowCount, 80) : rowCount]);

  useEffect(() => {
    if (!virtualized) {
      setRange([0, rowCount]);
      return;
    }
    const root = scrollRoot.current;
    if (!root) {
      setRange([0, Math.min(rowCount, 120)]);
      return;
    }
    const totalHeight = rowCount * DIFF_ROW_HEIGHT;
    let raf = 0;
    const compute = () => {
      raf = 0;
      const body = bodyRef.current;
      const container = scrollRoot.current;
      if (!body || !container) return;
      const rootRect = container.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const offsetTop = bodyRect.top - rootRect.top;
      const rawTop = -offsetTop - OVERSCAN * DIFF_ROW_HEIGHT;
      const rawBottom = rootRect.height - offsetTop + OVERSCAN * DIFF_ROW_HEIGHT;
      if (rawBottom <= 0 || rawTop >= totalHeight) {
        setRange((prev) => (prev[0] === 0 && prev[1] === 0 ? prev : [0, 0]));
        return;
      }
      const start = Math.max(0, Math.floor(Math.max(0, rawTop) / DIFF_ROW_HEIGHT));
      const end = Math.min(rowCount, Math.ceil(Math.min(totalHeight, rawBottom) / DIFF_ROW_HEIGHT));
      setRange((prev) => (prev[0] === start && prev[1] === end ? prev : [start, end]));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    compute();
    root.addEventListener("scroll", schedule, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : undefined;
    ro?.observe(root);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      root.removeEventListener("scroll", schedule);
      ro?.disconnect();
    };
  }, [rowCount, virtualized, bodyRef, scrollRoot]);

  return virtualized ? range : [0, rowCount];
}

function UnifiedLine({ row, lang }: { row: UnifiedRow; lang: Lang }) {
  if (row.kind === "hunk") {
    return (
      <div className="diff-row-hunk flex h-[22px] items-center leading-[22px]">
        <span className="diff-num-hunk inline-block w-[92px] shrink-0 select-none px-2 text-right">…</span>
        <span className="whitespace-pre px-3">{row.header}</span>
      </div>
    );
  }
  const sign = row.kind === "add" ? "+" : row.kind === "del" ? "−" : " ";
  return (
    <div className={`${rowBg(row.kind)} flex h-[22px] leading-[22px]`}>
      <span className={`${gutterBg(row.kind)} inline-block w-[46px] shrink-0 select-none px-2 text-right tabular-nums`}>
        {row.oldNum ?? ""}
      </span>
      <span className={`${gutterBg(row.kind)} inline-block w-[46px] shrink-0 select-none border-r border-line/60 px-2 text-right tabular-nums`}>
        {row.newNum ?? ""}
      </span>
      <span
        className={`inline-block w-5 shrink-0 select-none text-center ${
          row.kind === "add" ? "text-tag-green-ink" : row.kind === "del" ? "text-tag-red-ink" : "text-faint"
        }`}
      >
        {sign}
      </span>
      <span className="flex-1 whitespace-pre pr-4">
        <CodeContent text={row.text} lang={lang} kind={row.kind} pairText={row.pairText} />
      </span>
    </div>
  );
}

function SplitCellLine({ cell, lang }: { cell: SplitCell; lang: Lang }) {
  const sign = cell.kind === "add" ? "+" : cell.kind === "del" ? "−" : " ";
  return (
    <div className={`${rowBg(cell.kind)} flex h-[22px] leading-[22px]`}>
      <span className={`${gutterBg(cell.kind)} inline-block w-[46px] shrink-0 select-none border-r border-line/60 px-2 text-right tabular-nums`}>
        {cell.num ?? ""}
      </span>
      <span
        className={`inline-block w-[18px] shrink-0 select-none text-center ${
          cell.kind === "add" ? "text-tag-green-ink" : cell.kind === "del" ? "text-tag-red-ink" : "text-faint"
        }`}
      >
        {sign}
      </span>
      <span className="flex-1 whitespace-pre pr-3">
        <CodeContent text={cell.text} lang={lang} kind={cell.kind} pairText={cell.pairText} />
      </span>
    </div>
  );
}

/**
 * Penampil diff tervirtualisasi (Unified & Split) tanpa library eksternal berat.
 * Syntax highlighting dan word-diff hanya dijalankan untuk baris yang sedang tampak di layar.
 */
const DiffBody = memo(function DiffBody({
  entry,
  mode,
  scrollRoot,
}: {
  entry: DiffFileEntry;
  mode: "unified" | "split";
  scrollRoot: RefObject<HTMLDivElement | null>;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const lang = useMemo(() => detectLang(entry.path), [entry.path]);
  const unifiedRows = useMemo(() => parseUnifiedRows(entry.hunks), [entry.hunks]);
  const splitRows = useMemo(() => (mode === "split" ? toSplitRows(unifiedRows) : null), [mode, unifiedRows]);

  const rowCount = mode === "split" ? (splitRows?.length ?? 0) : unifiedRows.length;
  const [start, end] = useVisibleRange(rowCount, bodyRef, scrollRoot);
  const topHeight = start * DIFF_ROW_HEIGHT;
  const bottomHeight = (rowCount - end) * DIFF_ROW_HEIGHT;

  if (mode === "split" && splitRows) {
    const visible = splitRows.slice(start, end);
    return (
      <div ref={bodyRef} data-diff-body data-diff-rows={rowCount} className="diff-view grid grid-cols-2 font-mono text-[12px]">
        <div className="min-w-0 overflow-x-auto border-r border-line">
          <div className="w-max min-w-full">
            {topHeight > 0 && <div style={{ height: topHeight }} aria-hidden />}
            {visible.map((row, i) =>
              row.kind === "hunk" ? (
                <div key={start + i} className="diff-row-hunk flex h-[22px] items-center leading-[22px]">
                  <span className="diff-num-hunk inline-block w-[46px] shrink-0 select-none px-2 text-right">…</span>
                  <span className="whitespace-pre px-2">{row.header}</span>
                </div>
              ) : (
                <SplitCellLine key={start + i} cell={row.left} lang={lang} />
              ),
            )}
            {bottomHeight > 0 && <div style={{ height: bottomHeight }} aria-hidden />}
          </div>
        </div>
        <div className="min-w-0 overflow-x-auto">
          <div className="w-max min-w-full">
            {topHeight > 0 && <div style={{ height: topHeight }} aria-hidden />}
            {visible.map((row, i) =>
              row.kind === "hunk" ? (
                <div key={start + i} className="diff-row-hunk flex h-[22px] items-center leading-[22px]">
                  <span className="diff-num-hunk inline-block w-[46px] shrink-0 select-none px-2 text-right">…</span>
                  <span className="whitespace-pre px-2 text-transparent select-none">{row.header}</span>
                </div>
              ) : (
                <SplitCellLine key={start + i} cell={row.right} lang={lang} />
              ),
            )}
            {bottomHeight > 0 && <div style={{ height: bottomHeight }} aria-hidden />}
          </div>
        </div>
      </div>
    );
  }

  const visible = unifiedRows.slice(start, end);
  return (
    <div ref={bodyRef} data-diff-body data-diff-rows={rowCount} className="diff-view overflow-x-auto font-mono text-[12px]">
      <div className="w-max min-w-full">
        {topHeight > 0 && <div style={{ height: topHeight }} aria-hidden />}
        {visible.map((row, i) => (
          <UnifiedLine key={start + i} row={row} lang={lang} />
        ))}
        {bottomHeight > 0 && <div style={{ height: bottomHeight }} aria-hidden />}
      </div>
    </div>
  );
});

export default DiffBody;
