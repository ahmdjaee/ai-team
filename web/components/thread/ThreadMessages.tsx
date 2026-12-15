import { memo, type ReactNode } from "react";
import { ROLE_SHORT, attachmentUrl, isImageFile, type EngineId, type RoleId, type StoredEvent } from "../../api.ts";
import { formatElapsed, formatTokens, type Activity } from "../../activity.ts";
import { useNow } from "../../lib/clock.ts";
import { attachmentLabel } from "../../lib/composer.ts";
import type { BotBlock, ThreadItem } from "../../thread-items.ts";
import { ApprovalCard, QuestionCard, ToolCall } from "../Cards.tsx";
import { AlertCircleIcon, CheckCircleIcon, SpinnerIcon, StopSquareIcon, ThinkingBlock } from "../ChatBits.tsx";
import { PaperclipIcon, RoleAvatar } from "../composer/ComposerIcons.tsx";
import { CopyImageButton } from "../CopyImageButton.tsx";
import { ENGINE_SHORT } from "../EnginePicker.tsx";
import { Markdown } from "../Markdown.tsx";

/** Teks bot. Teks live dan pesan tersimpan memakai komponen dan tampilan yang sama, jadi pergantiannya tidak terlihat. */
export const BotText = memo(function BotText({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className="max-w-[92%]">
      <Markdown text={text} streaming={streaming} />
    </div>
  );
});

/** Lampiran di gelembung pesan Anda: gambar sebagai pratinjau, berkas lain sebagai chip nama. */
function MessageAttachments({ taskId, files }: { taskId: string; files: string[] }) {
  return (
    <div className="mt-1.5 flex max-w-[85%] flex-wrap items-start justify-end gap-2">
      {files.map((file) =>
        isImageFile(file) ? (
          <div key={file} className="group relative">
            <a href={attachmentUrl(taskId, file)} target="_blank" rel="noreferrer" title={attachmentLabel(file)}>
              <img
                src={attachmentUrl(taskId, file)}
                alt={attachmentLabel(file)}
                loading="lazy"
                className="max-h-40 max-w-[240px] cursor-zoom-in rounded-lg border border-line object-cover"
              />
            </a>
            <CopyImageButton compact src={attachmentUrl(taskId, file)} />
          </div>
        ) : (
          <a
            key={file}
            href={attachmentUrl(taskId, file)}
            target="_blank"
            rel="noreferrer"
            className="flex max-w-[240px] items-center gap-1.5 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-xs text-ink hover:bg-hover"
          >
            <PaperclipIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate">{attachmentLabel(file)}</span>
          </a>
        ),
      )}
    </div>
  );
}

/** Pesan Anda: gelembung kanan yang tenang (permukaan netral + garis tipis, selaras Geist). */
export function OwnerMessage({ text, attachments, taskId }: { text: string; attachments?: string[]; taskId: string }) {
  return (
    <div className="flex flex-col items-end">
      {text && (
        <div
          data-owner-bubble
          className="max-w-[82%] break-words whitespace-pre-wrap rounded-[18px] rounded-br-[6px] border border-bubble-user-border bg-bubble-user px-4 py-2.5 text-[14px] leading-relaxed text-ink"
        >
          {text}
        </div>
      )}
      {attachments && attachments.length > 0 && <MessageAttachments taskId={taskId} files={attachments} />}
    </div>
  );
}

/** Baris penutup giliran: hasil, lama, token, dan biaya — dalam bahasa pemilik. */
function ResultLine({ event }: { event: Extract<StoredEvent, { type: "result" }> }) {
  const icon = event.interrupted ? (
    <StopSquareIcon className="h-3.5 w-3.5" />
  ) : event.isError ? (
    <AlertCircleIcon className="h-3.5 w-3.5 text-tag-red-ink" />
  ) : (
    <CheckCircleIcon className="h-3.5 w-3.5" />
  );
  const outcome = event.interrupted ? "Dihentikan" : event.isError ? `Gagal (${event.subtype})` : "Selesai";
  const parts = [
    outcome,
    event.background ? "dimulai agen sendiri" : undefined,
    `${event.numTurns} putaran`,
    formatElapsed(event.durationMs),
    event.tokens !== undefined ? `${formatTokens(event.tokens)} token` : undefined,
    // costUsd = total berjalan sesi; event lama belum punya biaya per turn.
    event.turnCostUsd !== undefined
      ? `$${event.turnCostUsd.toFixed(4)}`
      : event.costUsd !== undefined
        ? `total sesi $${event.costUsd.toFixed(4)}`
        : undefined,
  ].filter(Boolean);
  return (
    <p data-thread-result className="flex items-center gap-1.5 border-t border-line pt-2 text-[11px] text-faint">
      {icon}
      <span className={event.isError && !event.interrupted ? "text-tag-red-ink" : undefined}>{parts.join(" · ")}</span>
    </p>
  );
}

function ErrorCallout({ message }: { message: string }) {
  return (
    <div className="flex gap-2 rounded-lg border border-line bg-tag-red px-3 py-2 text-xs text-tag-red-ink">
      <AlertCircleIcon className="mt-px h-3.5 w-3.5" />
      <p className="min-w-0 whitespace-pre-wrap break-words">{message}</p>
    </div>
  );
}

function renderBlock(block: BotBlock): ReactNode {
  switch (block.kind) {
    case "thinking":
      return <ThinkingBlock key={block.key} text={block.text} durationMs={block.durationMs} live={false} />;
    case "text":
      return <BotText key={block.key} text={block.text} />;
    case "tool":
      return (
        <ToolCall
          key={block.key}
          name={block.name}
          input={block.input}
          result={block.result}
          state={block.state}
          startedAt={block.startedAt}
          endedAt={block.endedAt}
        />
      );
    case "approval":
      return <ApprovalCard key={block.key} event={block.event} />;
    case "question":
      return <QuestionCard key={block.key} event={block.event} />;
    case "approval_resolved":
      return (
        <p key={block.key} className="text-xs text-muted">
          Keputusan Anda: {block.event.decision === "allow" ? "diizinkan" : "ditolak"}
          {block.event.remember ? " (diingat)" : ""}
          {block.event.message ? ` — ${block.event.message}` : ""}
        </p>
      );
    case "error":
      return <ErrorCallout key={block.key} message={block.message} />;
    case "result":
      return <ResultLine key={block.key} event={block.event} />;
  }
}

/** Satu giliran bot: kepala (avatar + nama) sekali per giliran, lalu blok-bloknya; `tail` = teks yang masih mengalir. */
export function BotGroup({ role, header, blocks, tail }: { role: RoleId; header: boolean; blocks: BotBlock[]; tail?: ReactNode }) {
  return (
    <article aria-label={`Balasan ${ROLE_SHORT[role] ?? role}`} className="flex min-w-0 flex-col gap-2.5">
      {header && (
        <p className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <RoleAvatar role={role} />
          {ROLE_SHORT[role] ?? role}
        </p>
      )}
      {blocks.map(renderBlock)}
      {tail}
    </article>
  );
}

export function renderItem(item: ThreadItem, taskId: string, tail?: ReactNode): ReactNode {
  switch (item.kind) {
    case "user":
      return <OwnerMessage key={item.key} text={item.event.text} attachments={item.event.attachments} taskId={taskId} />;
    case "system":
      // Operan dari chat utama bisa membawa lampiran.
      return (
        <div key={item.key}>
          <div className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted">{item.event.text}</div>
          {item.event.attachments && item.event.attachments.length > 0 && (
            <div className="flex justify-end">
              <MessageAttachments taskId={taskId} files={item.event.attachments} />
            </div>
          )}
        </div>
      );
    case "handoff": {
      const event = item.event;
      return (
        <p key={item.key} className="rounded-lg border border-line bg-tag-blue px-3 py-2 text-xs text-tag-blue-ink">
          Dioper: {ROLE_SHORT[event.from] ?? event.from}
          {engineTag(event.fromEngine, event.toEngine, event.fromEngine)} → {ROLE_SHORT[event.to] ?? event.to}
          {engineTag(event.fromEngine, event.toEngine, event.toEngine)}
          {event.note ? ` · ${event.note}` : ""}
        </p>
      );
    }
    case "notice":
      return (
        <p key={item.key} data-thread-notice className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted">
          {item.event.text}
        </p>
      );
    case "compact":
      return (
        <p key={item.key} data-thread-compact className="rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted">
          Konteks diringkas {item.event.trigger === "auto" ? "otomatis" : "manual"} pada {formatTokens(item.event.preTokens)} token. Bot bisa kehilangan detail lama; laporan dan register tetap utuh.
        </p>
      );
    case "bot":
      return <BotGroup key={item.key} role={item.role} header={item.header} blocks={item.blocks} tail={tail} />;
  }
}

/** Label mesin di baris operan — hanya kalau salah satu sisinya bukan Claude, supaya operan lama tetap ringkas. */
function engineTag(from: EngineId | undefined, to: EngineId | undefined, side: EngineId | undefined): string {
  if ((from ?? "claude") === "claude" && (to ?? "claude") === "claude") return "";
  return ` (${ENGINE_SHORT[side ?? "claude"]})`;
}

/**
 * Penanda di ekor thread selama bot belum mengeluarkan apa pun (menyiapkan agen, mengantre, berpikir, menjalankan
 * tool): thread tidak kosong menunggu balasan pertama. Hilang begitu teks/pikiran mulai mengalir.
 */
export function ThreadActivity({ activity }: { activity: Activity }) {
  const since = activity.since ? Date.parse(activity.since) : undefined;
  const now = useNow(since !== undefined);
  return (
    <div role="status" data-thread-activity className="chat-in flex items-center gap-2 text-xs text-muted">
      <SpinnerIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
      <span className="min-w-0 truncate">{activity.label}</span>
      {since !== undefined && (
        <span aria-hidden="true" className="shrink-0 tabular-nums text-faint">
          {formatElapsed(now - since)}
        </span>
      )}
    </div>
  );
}
