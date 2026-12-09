/**
 * Model tampilan thread tugas: event tersimpan → daftar item yang dirender. Fungsi murni, dites tanpa DOM
 * (`scripts/check-thread-items.ts`).
 *
 * - Pesan pemilik, pesan sistem (operan dari chat utama), dan operan memisahkan giliran.
 * - Keluaran bot dalam satu giliran dikumpulkan dalam satu grup; grup pertama sebuah giliran berkepala
 *   (avatar + nama bot). Catatan di tengah giliran memotong grup, lanjutannya tanpa kepala.
 * - Thinking yang berurutan digabung jadi satu blok (Gemini mengirimnya dalam potongan-potongan kecil).
 * - Tool memegang hasilnya sendiri; tool tanpa hasil di giliran yang sudah ditutup dianggap dihentikan.
 * - Teks/thinking yang masih mengalir tidak ada di sini: thread merendernya di ekor grup terakhir, supaya flush
 *   10×/detik tidak menghitung ulang ribuan event.
 */
import type { RoleId, StoredEvent, UiEvent } from "./api.ts";

type Of<T extends StoredEvent["type"]> = Extract<StoredEvent, { type: T }>;
export type ToolResultEvent = Extract<UiEvent, { type: "tool_result" }>;

export type ToolState = "running" | "done" | "failed" | "stopped";

export type BotBlock =
  | { kind: "thinking"; key: string; text: string; durationMs?: number }
  | { kind: "text"; key: string; text: string }
  | {
      kind: "tool";
      key: string;
      name: string;
      input: unknown;
      result?: ToolResultEvent;
      state: ToolState;
      startedAt?: string;
      endedAt?: string;
    }
  | { kind: "approval"; key: string; event: Of<"approval"> }
  | { kind: "question"; key: string; event: Of<"question"> }
  | { kind: "approval_resolved"; key: string; event: Of<"approval_resolved"> }
  | { kind: "error"; key: string; message: string }
  | { kind: "result"; key: string; event: Of<"result"> };

export type ThreadItem =
  | { kind: "user"; key: string; event: Of<"user"> }
  | { kind: "system"; key: string; event: Of<"user"> }
  | { kind: "handoff"; key: string; event: Of<"handoff"> }
  | { kind: "notice"; key: string; event: Of<"notice"> }
  | { kind: "compact"; key: string; event: Of<"compact"> }
  | { kind: "bot"; key: string; role: RoleId; header: boolean; blocks: BotBlock[] };

export type ThreadModel = {
  items: ThreadItem[];
  /** Grup bot terakhir masih terbuka (giliran belum ditutup `result`): teks live menyambung di dalamnya. */
  openGroup: boolean;
};

/** Kunci stabil. Kartu permintaan memakai id-nya: salinan seq 0 dan salinan tersimpan adalah kartu yang sama. */
export function eventKey(event: StoredEvent): string {
  if (event.type === "approval") return `approval-${event.approvalId}`;
  if (event.type === "question") return `question-${event.questionId}`;
  return `${event.seq}-${event.type}-${event.type === "tool" ? event.toolUseId : ""}`;
}

function time(ts: string | undefined): number | undefined {
  if (!ts) return undefined;
  const value = Date.parse(ts);
  return Number.isFinite(value) ? value : undefined;
}

type BotGroup = Extract<ThreadItem, { kind: "bot" }>;
type ToolBlock = Extract<BotBlock, { kind: "tool" }>;

class Builder {
  readonly items: ThreadItem[] = [];
  private group: BotGroup | null = null;
  /** Giliran baru dimulai: grup bot berikutnya berkepala. */
  private newTurn = true;
  /** Tool yang belum punya hasil, menurut toolUseId. */
  readonly open = new Map<string, ToolBlock>();

  /** Tutup grup yang terbuka; `turn` = giliran berikutnya berkepala lagi. */
  close(turn: boolean): void {
    this.group = null;
    if (turn) this.newTurn = true;
  }

  item(item: ThreadItem): void {
    this.items.push(item);
  }

  push(role: RoleId, block: BotBlock): void {
    // Bot lain di tengah giliran (operan dari kotak chat) membuka grup baru berkepala.
    if (this.group && this.group.role !== role) this.close(true);
    if (!this.group) {
      this.group = { kind: "bot", key: `g-${block.key}`, role, header: this.newTurn, blocks: [] };
      this.items.push(this.group);
      this.newTurn = false;
    }
    this.group.blocks.push(block);
  }

  last(): BotBlock | undefined {
    return this.group?.blocks.at(-1);
  }

  get isOpen(): boolean {
    return this.group !== null;
  }

  /** Tool yang tidak akan pernah selesai sendiri: giliran ditutup, dioper, atau proses tidak berjalan. */
  stopOpenTools(endedAt: string | undefined): void {
    for (const tool of this.open.values()) {
      tool.state = "stopped";
      tool.endedAt = endedAt;
    }
    this.open.clear();
  }
}

export function threadItems(events: readonly StoredEvent[], options: { active: boolean } = { active: true }): ThreadModel {
  const out = new Builder();
  const resolved = new Set<string>();
  for (const event of events) {
    if (event.type === "approval_resolved") resolved.add(event.approvalId);
    if (event.type === "question_resolved") resolved.add(event.questionId);
  }

  let previousTs: number | undefined;
  for (const event of events) {
    const key = eventKey(event);
    const ts = time(event.ts);
    switch (event.type) {
      case "user":
        out.close(true);
        out.item({ kind: event.from === "system" ? "system" : "user", key, event });
        break;
      case "handoff":
        out.stopOpenTools(event.ts);
        out.close(true);
        out.item({ kind: "handoff", key, event });
        break;
      case "notice":
        out.close(false);
        out.item({ kind: "notice", key, event });
        break;
      case "compact":
        out.close(false);
        out.item({ kind: "compact", key, event });
        break;
      case "thinking": {
        if (!event.text.trim()) break;
        const step = ts !== undefined && previousTs !== undefined ? Math.max(0, ts - previousTs) : undefined;
        const last = out.last();
        if (last?.kind === "thinking") {
          last.text = `${last.text}\n\n${event.text}`;
          last.durationMs = last.durationMs !== undefined && step !== undefined ? last.durationMs + step : last.durationMs;
        } else {
          out.push(event.role, { kind: "thinking", key, text: event.text, durationMs: step });
        }
        break;
      }
      case "assistant":
        if (event.text.trim()) out.push(event.role, { kind: "text", key, text: event.text });
        break;
      case "tool": {
        const block: ToolBlock = {
          kind: "tool",
          key,
          name: event.name,
          input: event.input,
          state: "running",
          startedAt: event.ts || undefined,
        };
        out.open.set(event.toolUseId, block);
        out.push(event.role, block);
        break;
      }
      case "tool_result": {
        const block = out.open.get(event.toolUseId);
        if (!block) break;
        out.open.delete(event.toolUseId);
        block.result = event;
        block.state = event.isError ? "failed" : "done";
        block.endedAt = event.ts || undefined;
        break;
      }
      case "approval":
        if (!resolved.has(event.approvalId)) out.push(event.role, { kind: "approval", key, event });
        break;
      case "question":
        if (!resolved.has(event.questionId)) out.push(event.role, { kind: "question", key, event });
        break;
      case "approval_resolved":
        out.push(event.role, { kind: "approval_resolved", key, event });
        break;
      case "error":
        out.push(event.role, { kind: "error", key, message: event.message });
        break;
      case "result":
        out.stopOpenTools(event.ts);
        out.push(event.role, { kind: "result", key, event });
        out.close(true);
        break;
      default:
        break;
    }
    // Permintaan terbuka (seq 0) tidak punya waktu; jangan sampai mengacaukan durasi berpikir.
    if (ts !== undefined) previousTs = ts;
  }

  if (!options.active) out.stopOpenTools(undefined);
  return { items: out.items, openGroup: out.isOpen };
}
