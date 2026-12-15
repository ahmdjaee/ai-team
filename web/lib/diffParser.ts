/**
 * Parser patch unified diff ringan untuk tampilan Unified & Split tervirtualisasi.
 * Word-diff inline dihitung malas (hanya untuk baris yang sedang tampak di viewport).
 */

export type UnifiedRow =
  | { kind: "hunk"; header: string }
  | {
      kind: "context" | "add" | "del";
      oldNum?: number;
      newNum?: number;
      text: string;
      /** Pasangan baris del/add untuk perhitungan word-diff lazy saat dirender. */
      pairText?: string;
    };

export type SplitCell = {
  kind: "context" | "add" | "del" | "empty";
  num?: number;
  text: string;
  pairText?: string;
};

export type SplitRow =
  | { kind: "hunk"; header: string }
  | { kind: "pair"; left: SplitCell; right: SplitCell };

export type DiffSpan = { text: string; changed: boolean };

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;
const WORD_DIFF_MAX_LEN = 600;
const WORD_LCS_MAX_CELLS = 4096;

function pairPending(rows: UnifiedRow[], delStart: number, delEnd: number, addStart: number, addEnd: number): void {
  const count = Math.min(delEnd - delStart, addEnd - addStart);
  for (let i = 0; i < count; i++) {
    const delRow = rows[delStart + i];
    const addRow = rows[addStart + i];
    if (delRow && addRow && delRow.kind === "del" && addRow.kind === "add") {
      delRow.pairText = addRow.text;
      addRow.pairText = delRow.text;
    }
  }
}

/** Urai array hunks (format `git diff`) menjadi baris-baris datar untuk mode Unified. */
export function parseUnifiedRows(hunks: string[]): UnifiedRow[] {
  const rows: UnifiedRow[] = [];
  for (const hunk of hunks) {
    const lines = hunk.split("\n");
    // Buang trailing string kosong akibat newline penutup patch.
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    let oldLine = 0;
    let newLine = 0;
    let inHunk = false;
    let delStart = -1;
    let delEnd = -1;
    let addStart = -1;

    const flushBlock = () => {
      if (delStart >= 0 && addStart >= 0) {
        pairPending(rows, delStart, delEnd, addStart, rows.length);
      }
      delStart = -1;
      delEnd = -1;
      addStart = -1;
    };

    for (const line of lines) {
      if (!inHunk) {
        if (line.startsWith("--- ") || line.startsWith("+++ ")) continue;
      }
      const match = HUNK_RE.exec(line);
      if (match) {
        flushBlock();
        oldLine = Number.parseInt(match[1] ?? "0", 10);
        newLine = Number.parseInt(match[2] ?? "0", 10);
        inHunk = true;
        rows.push({ kind: "hunk", header: line });
        continue;
      }
      if (!inHunk) continue;
      if (line.startsWith("\\")) continue;

      if (line.startsWith("-")) {
        if (addStart >= 0) flushBlock();
        if (delStart < 0) delStart = rows.length;
        rows.push({ kind: "del", oldNum: oldLine++, text: line.slice(1) });
        delEnd = rows.length;
      } else if (line.startsWith("+")) {
        if (addStart < 0) addStart = rows.length;
        rows.push({ kind: "add", newNum: newLine++, text: line.slice(1) });
      } else {
        flushBlock();
        const text = line.startsWith(" ") ? line.slice(1) : line;
        rows.push({ kind: "context", oldNum: oldLine++, newNum: newLine++, text });
      }
    }
    flushBlock();
  }
  return rows;
}

/** Konversi baris Unified menjadi baris sejajar kiri/kanan untuk mode Split. */
export function toSplitRows(unified: UnifiedRow[]): SplitRow[] {
  const out: SplitRow[] = [];
  for (let i = 0; i < unified.length; ) {
    const row = unified[i]!;
    if (row.kind === "hunk") {
      out.push({ kind: "hunk", header: row.header });
      i++;
      continue;
    }
    if (row.kind === "context") {
      out.push({
        kind: "pair",
        left: { kind: "context", num: row.oldNum, text: row.text },
        right: { kind: "context", num: row.newNum, text: row.text },
      });
      i++;
      continue;
    }
    const dels: Array<Exclude<UnifiedRow, { kind: "hunk" }>> = [];
    const adds: Array<Exclude<UnifiedRow, { kind: "hunk" }>> = [];
    while (i < unified.length && unified[i]!.kind === "del") {
      dels.push(unified[i]! as Exclude<UnifiedRow, { kind: "hunk" }>);
      i++;
    }
    while (i < unified.length && unified[i]!.kind === "add") {
      adds.push(unified[i]! as Exclude<UnifiedRow, { kind: "hunk" }>);
      i++;
    }
    const count = Math.max(dels.length, adds.length);
    for (let j = 0; j < count; j++) {
      const d = dels[j];
      const a = adds[j];
      out.push({
        kind: "pair",
        left: d ? { kind: "del", num: d.oldNum, text: d.text, pairText: a?.text } : { kind: "empty", text: "" },
        right: a ? { kind: "add", num: a.newNum, text: a.text, pairText: d?.text } : { kind: "empty", text: "" },
      });
    }
  }
  return out;
}

function coalesce(spans: DiffSpan[]): DiffSpan[] {
  const merged: DiffSpan[] = [];
  for (const span of spans) {
    if (!span.text) continue;
    const last = merged[merged.length - 1];
    if (last && last.changed === span.changed) last.text += span.text;
    else merged.push({ ...span });
  }
  return merged;
}

function splitWords(text: string): string[] {
  return text.match(/[A-Za-z0-9_$]+|\s+|[^\sA-Za-z0-9_$]/g) ?? [];
}

/**
 * Hitung sorotan perbedaan kata/bagian antara dua baris berpasangan (`oldText` vs `newText`).
 * Mengembalikan span untuk sisi yang diminta (`side`: "a" = oldText, "b" = newText).
 */
export function inlineWordDiff(a: string, b: string): { aSpans: DiffSpan[]; bSpans: DiffSpan[] } {
  const unchanged = { aSpans: a ? [{ text: a, changed: false }] : [], bSpans: b ? [{ text: b, changed: false }] : [] };
  if (a === b || !a || !b || a.length > WORD_DIFF_MAX_LEN || b.length > WORD_DIFF_MAX_LEN) return unchanged;

  // Potong awalan dan akhiran identik dalam O(n).
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const preText = a.slice(0, prefix);
  const sufText = suffix > 0 ? a.slice(a.length - suffix) : "";

  const aTokens = splitWords(aMid);
  const bTokens = splitWords(bMid);

  let midASpans: DiffSpan[];
  let midBSpans: DiffSpan[];

  if (aTokens.length > 0 && bTokens.length > 0 && aTokens.length * bTokens.length <= WORD_LCS_MAX_CELLS) {
    const m = aTokens.length;
    const n = bTokens.length;
    const cols = n + 1;
    const dp = new Uint16Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * cols + j] =
          aTokens[i] === bTokens[j]
            ? (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1
            : Math.max(dp[(i + 1) * cols + j] ?? 0, dp[i * cols + (j + 1)] ?? 0);
      }
    }
    midASpans = [];
    midBSpans = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aTokens[i] === bTokens[j]) {
        midASpans.push({ text: aTokens[i]!, changed: false });
        midBSpans.push({ text: bTokens[j]!, changed: false });
        i++;
        j++;
      } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + (j + 1)] ?? 0)) {
        midASpans.push({ text: aTokens[i]!, changed: true });
        i++;
      } else {
        midBSpans.push({ text: bTokens[j]!, changed: true });
        j++;
      }
    }
    while (i < m) midASpans.push({ text: aTokens[i++]!, changed: true });
    while (j < n) midBSpans.push({ text: bTokens[j++]!, changed: true });
  } else {
    midASpans = aMid ? [{ text: aMid, changed: true }] : [];
    midBSpans = bMid ? [{ text: bMid, changed: true }] : [];
  }

  const aSpans = coalesce([
    ...(preText ? [{ text: preText, changed: false }] : []),
    ...midASpans,
    ...(sufText ? [{ text: sufText, changed: false }] : []),
  ]);
  const bSpans = coalesce([
    ...(preText ? [{ text: preText, changed: false }] : []),
    ...midBSpans,
    ...(sufText ? [{ text: sufText, changed: false }] : []),
  ]);

  // Hitung rasio perubahan pada teks non-spasi (indentasi sama bukan berarti dua baris mirip).
  const countNonSpace = (text: string) => text.replace(/\s+/g, "").length;
  const aTotal = countNonSpace(a);
  const bTotal = countNonSpace(b);
  const aChanged = aSpans.reduce((sum, s) => sum + (s.changed ? countNonSpace(s.text) : 0), 0);
  const bChanged = bSpans.reduce((sum, s) => sum + (s.changed ? countNonSpace(s.text) : 0), 0);
  if (aTotal > 0 && bTotal > 0 && aChanged / aTotal > 0.7 && bChanged / bTotal > 0.7) return unchanged;

  return { aSpans, bSpans };
}
