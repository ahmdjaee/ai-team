import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { projectPath } from "../routes.tsx";
import { createPortal } from "react-dom";
import { deriveActivity, formatElapsed, formatTokens, showThreadActivity, type Activity } from "../activity.ts";
import { copyImageFromUrl } from "../lib/clipboard.ts";
import { useNow } from "../lib/clock.ts";
import { formatComposerTelemetry } from "../lib/task-header.ts";
import { appendQuoteToDraft, computeSelectionPopover } from "../lib/text-quote.ts";
import { RE_STICK_THRESHOLD, nextStickState, restorePrependScrollTop } from "../lib/thread-scroll.ts";
import {
  MODE_LABEL,
  MODE_NOTE,
  ROLE_SHORT,
  api,
  attachmentUrl,
  isImageFile,
  type AutonomyMode,
  type ContextUsage,
  type EngineId,
  type RoleId,
  type RoleInfo,
  type StoredEvent,
  type Task,
  type TaskStatus,
  type WorkerStatus,
} from "../api.ts";
import { threadItems, type BotBlock, type ThreadItem } from "../thread-items.ts";
import type { Streaming } from "../useTaskThread.ts";
import { ApprovalCard, QuestionCard, ToolCall } from "./Cards.tsx";
import {
  AlertCircleIcon,
  CheckCircleIcon,
  SpinnerIcon,
  StopSquareIcon,
  ThinkingBlock,
} from "./ChatBits.tsx";
import {
  ATTACHMENT_MAX_BYTES,
  ComposerCard,
  HandoffStrip,
  ModelChip,
  RoleAvatar,
  RoleChip,
  UrlStrip,
  MAX_ATTACHMENTS,
  PaperclipIcon,
  attachmentLabel,
  attachmentName,
  choiceLabel,
  leadingMention,
  roleTitle,
  useBotChoice,
  type ComposerAttachment,
} from "./ChatComposer.tsx";
import { ENGINE_SHORT } from "./EnginePicker.tsx";
import { Markdown } from "./Markdown.tsx";
import { Select } from "./Select.tsx";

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
function ModeChip({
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

/** Teks bot. Teks live dan pesan tersimpan memakai komponen dan tampilan yang sama, jadi pergantiannya tidak terlihat. */
const BotText = memo(function BotText({ text, streaming }: { text: string; streaming?: boolean }) {
  return (
    <div className="max-w-[92%]">
      <Markdown text={text} streaming={streaming} />
    </div>
  );
});

function CopyImageBadge({ src }: { src: string }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void copyImageFromUrl(src).then((ok) => {
          setState(ok ? "done" : "error");
          setTimeout(() => setState("idle"), 1600);
        });
      }}
      title="Salin gambar ke clipboard"
      className="absolute top-1.5 right-1.5 rounded-md border border-line-strong bg-raised/90 px-1.5 py-0.5 text-[10px] font-medium text-ink opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-hover"
    >
      {state === "done" ? "Tersalin" : state === "error" ? "Gagal" : "Salin"}
    </button>
  );
}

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
            <CopyImageBadge src={attachmentUrl(taskId, file)} />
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
function BotGroup({ role, header, blocks, tail }: { role: RoleId; header: boolean; blocks: BotBlock[]; tail?: ReactNode }) {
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

function renderItem(item: ThreadItem, taskId: string, tail?: ReactNode): ReactNode {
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
function ThreadActivity({ activity }: { activity: Activity }) {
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

/** Jeda simpan-otomatis draf setelah Anda berhenti mengetik. */
const DRAFT_SAVE_DELAY_MS = 600;
/** Batas body `fetch(..., { keepalive })` di browser 64 KiB; di atas itu fetch-nya langsung gagal. */
const KEEPALIVE_MAX_BYTES = 60_000;

type Upload = { key: string; name: string; error?: string };

const serializeDraft = (text: string, attachments: string[]): string => JSON.stringify({ text, attachments });
const EMPTY_DRAFT = serializeDraft("", []);

/**
 * Usul agen untuk mengoper tugas, satu baris yang bisa dibentang, tepat di atas kotak chat. "Oper"
 * mengisi kotak chat dengan bot dan catatan usulnya; Anda yang menekan Kirim.
 */
function SuggestionBar({ suggestion, onUse }: { suggestion: NonNullable<Task["suggestedNext"]>; onUse: () => void }) {
  // Usul agen dibiarkan tertutup: catatannya sering panjang.
  const [open, setOpen] = useState(false);
  // Usul yang baru ditulis agen tidak boleh muncul dalam keadaan terbentang.
  useEffect(() => setOpen(false), [suggestion.at]);
  return (
    <div data-suggestion className="mb-2 rounded-lg border border-line bg-tag-orange px-3 py-1.5 text-xs text-tag-orange-ink">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          title={open ? "Tutup usul agen" : "Baca usul agen selengkapnya"}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left hover:opacity-80"
        >
          <span aria-hidden className="shrink-0">
            {open ? "▾" : "▸"}
          </span>
          <span className="truncate">
            Usul agen: lanjutkan ke <strong>{ROLE_SHORT[suggestion.role]}</strong>
            {open ? null : ` — ${suggestion.note}`}
          </span>
        </button>
        <button
          type="button"
          onClick={onUse}
          title="Isi kotak chat dengan bot dan catatan usul ini, lalu tekan Oper untuk mengoper"
          className="shrink-0 rounded-md border border-line-strong px-2.5 py-0.5 font-semibold hover:bg-hover"
        >
          Terapkan di chat
        </button>
      </div>
      {/* Dibatasi tingginya: catatan agen bisa ribuan karakter. */}
      {open && <p className="mt-1.5 max-h-56 overflow-y-auto break-words whitespace-pre-wrap">{suggestion.note}</p>}
    </div>
  );
}

export function TaskThread({
  taskId,
  task,
  roles,
  defaultTargetUrl = "",
  mode,
  onChangeMode,
  contextUsage,
  costUsd,
  onChanged,
  events,
  status,
  streaming,
  error,
  taskStatus,
  disconnected = false,
  hasMore = false,
  loadingOlder = false,
  onLoadOlder,
  canSend,
}: {
  taskId: string;
  /** Tugas yang dibuka: penugasan terakhirnya jadi pilihan bot bawaan di kotak chat. */
  task: Task;
  roles: RoleInfo[];
  /** URL uji bawaan (project, lalu `.env`) kalau tugasnya belum punya. */
  defaultTargetUrl?: string;
  /** Mode otonomi tugas untuk pemilih di kotak chat. */
  mode?: AutonomyMode;
  onChangeMode?: (next: AutonomyMode) => void;
  /** Pemakaian konteks sesi bot terkini untuk telemetri senyap di kotak chat. */
  contextUsage?: ContextUsage;
  /** Total biaya tugas (USD) untuk telemetri senyap di kotak chat. */
  costUsd?: number;
  /** Dipanggil setelah tugas dioper dari kotak chat. */
  onChanged?: () => void;
  events: StoredEvent[];
  status: WorkerStatus;
  streaming: Streaming;
  error?: string;
  taskStatus?: TaskStatus;
  disconnected?: boolean;
  hasMore?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => Promise<void>;
  canSend: boolean;
}) {
  const [text, setText] = useState("");
  // Referensi mengikuti isi draf, termasuk setelah draf dimuat kembali dari server.
  const findingRefs = useMemo(() => [...new Set(text.toUpperCase().match(/\bF-\d{3,}\b/g))], [text]);
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // Pilihan bot di kotak chat. Bawaannya penugasan yang berjalan; berbeda dari itu = kirim berarti oper.
  const current = task.assignments.at(-1);
  const baseline = { role: task.role, engine: current?.engine ?? "claude", model: current?.model } satisfies {
    role: RoleId;
    engine: EngineId;
    model?: string;
  };
  const choiceKey = `${taskId}:${task.assignments.length}`;
  const choice = useBotChoice(baseline, choiceKey);
  const [targetUrl, setTargetUrl] = useState(task.targetUrl ?? defaultTargetUrl);
  useEffect(() => setTargetUrl(task.targetUrl ?? defaultTargetUrl), [choiceKey]);
  const usesBrowser = roles.find((item) => item.id === choice.role)?.usesBrowser ?? false;
  // Boleh ikut turun atau tidak — di ref supaya efek di bawah tidak membaca nilai basi.
  const stick = useRef(true);
  const holding = useRef(false);
  const prevScrollTop = useRef(0);
  const prevScrollHeight = useRef(0);
  const [atBottom, setAtBottom] = useState(true);
  const [hasNew, setHasNew] = useState(false);
  const [selectionQuote, setSelectionQuote] = useState<{ text: string; left: number; top: number } | null>(null);
  // Seq event paling awal & akhir: prepend riwayat lama menurunkan `headSeq`, pesan baru menaikkan `tailSeq`.
  const headSeq = events.length > 0 ? events[0]!.seq : 0;
  const tailSeq = events.length > 0 ? events[events.length - 1]!.seq : 0;
  const prevTaskId = useRef(taskId);
  const prevHeadSeq = useRef(headSeq);
  const lastTail = useRef(tailSeq);

  // Jarak dari atas tempat riwayat lama mulai dimuat, sebelum Anda benar-benar sampai di ujung.
  const LOAD_OLDER_THRESHOLD = 200;
  // Event scroll datang beruntun sebelum `loadingOlder` sempat berubah: cegah permintaan ganda.
  const fetchingOlder = useRef(false);

  const releaseHold = () => {
    if (!holding.current) return;
    holding.current = false;
    const el = viewport.current;
    if (!el) return;
    const distance = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);
    if (distance <= RE_STICK_THRESHOLD) {
      stick.current = true;
      setAtBottom(true);
      setHasNew(false);
    }
  };

  useEffect(() => {
    window.addEventListener("pointerup", releaseHold);
    window.addEventListener("pointercancel", releaseHold);
    window.addEventListener("mouseup", releaseHold);
    window.addEventListener("touchend", releaseHold);
    window.addEventListener("touchcancel", releaseHold);
    window.addEventListener("blur", releaseHold);
    return () => {
      window.removeEventListener("pointerup", releaseHold);
      window.removeEventListener("pointercancel", releaseHold);
      window.removeEventListener("mouseup", releaseHold);
      window.removeEventListener("touchend", releaseHold);
      window.removeEventListener("touchcancel", releaseHold);
      window.removeEventListener("blur", releaseHold);
    };
  }, []);

  const onScroll = () => {
    const el = viewport.current;
    if (!el) return;
    setSelectionQuote(null);
    const next = nextStickState({
      metrics: { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight },
      prevScrollTop: prevScrollTop.current,
      prevStick: stick.current,
      holding: holding.current,
    });
    prevScrollTop.current = el.scrollTop;
    prevScrollHeight.current = el.scrollHeight;
    stick.current = next.stick;
    setAtBottom(next.atBottom);
    if (next.stick) setHasNew(false);
    // Hanya dipicu oleh guliran Anda — kalau gagal, guliran berikutnya yang mencoba lagi.
    if (hasMore && !loadingOlder && el.scrollTop < LOAD_OLDER_THRESHOLD) void loadOlder();
  };

  /** Paku ke dasar, langsung (tanpa animasi): dipanggil sebelum paint hanya bila pengguna sedang mengikuti & tidak sedang menahan scrollbar. */
  const pin = () => {
    const el = viewport.current;
    if (!el || !stick.current || holding.current) return;
    el.scrollTop = el.scrollHeight;
    prevScrollTop.current = el.scrollTop;
    prevScrollHeight.current = el.scrollHeight;
  };

  const jumpToBottom = (behavior: ScrollBehavior = "smooth") => {
    holding.current = false;
    stick.current = true;
    setHasNew(false);
    setAtBottom(true);
    bottom.current?.scrollIntoView({ behavior, block: "end" });
  };

  // Agen boleh terus menulis selagi Anda membaca ke atas; yang muncul hanya tombol "Pesan baru".
  useEffect(() => {
    const grew = tailSeq !== lastTail.current;
    lastTail.current = tailSeq;
    if (grew && !stick.current) setHasNew(true);
  }, [tailSeq]);
  useEffect(() => {
    if (streaming.text && !stick.current) setHasNew(true);
  }, [streaming.text]);

  // Membuka tugas lain selalu mendarat di pesan terbaru.
  useEffect(() => {
    if (prevTaskId.current === taskId) return;
    setHasNew(false);
    setAtBottom(true);
    setSelectionQuote(null);
  }, [taskId]);

  const readSelectionQuote = useCallback(() => {
    if (!canSend) {
      setSelectionQuote(null);
      return;
    }
    const container = content.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionQuote(null);
      return;
    }
    const selected = sel.toString();
    if (!selected.trim()) {
      setSelectionQuote(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const inside =
      container.contains(range.startContainer) && container.contains(range.endContainer);
    if (!inside) {
      setSelectionQuote(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionQuote(null);
      return;
    }
    const coords = computeSelectionPopover(
      { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      { width: window.innerWidth, height: window.innerHeight },
    );
    setSelectionQuote({ text: selected, left: coords.left, top: coords.top });
  }, [canSend]);

  useEffect(() => {
    const onSelectionEnd = () => {
      requestAnimationFrame(readSelectionQuote);
    };
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        setSelectionQuote(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectionQuote(null);
    };
    document.addEventListener("mouseup", onSelectionEnd);
    document.addEventListener("touchend", onSelectionEnd);
    document.addEventListener("keyup", onSelectionEnd);
    document.addEventListener("selectionchange", onSelectionChange);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onSelectionChange);
    return () => {
      document.removeEventListener("mouseup", onSelectionEnd);
      document.removeEventListener("touchend", onSelectionEnd);
      document.removeEventListener("keyup", onSelectionEnd);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onSelectionChange);
    };
  }, [readSelectionQuote]);

  /** Tempelkan teks yang diblok sebagai kutipan ke kotak chat lalu fokus ke textarea. */
  const quoteSelectionToChat = () => {
    if (!selectionQuote) return;
    const next = appendQuoteToDraft(draft.current.text, selectionQuote.text);
    onType(next);
    setSelectionQuote(null);
    window.getSelection()?.removeAllRanges();
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
      el.scrollTop = el.scrollHeight;
    });
  };

  // Draf (teks + lampiran yang sudah terunggah) disimpan di server per tugas: tetap ada saat pindah
  // tugas, halaman, atau browser. Pola simpannya sama dengan TaskNotes — `saved` = JSON terakhir
  // yang sudah diterima server.
  const [files, setFiles] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const draft = useRef<{ taskId: string; saved: string; text: string; files: string[] }>({
    taskId,
    saved: EMPTY_DRAFT,
    text: "",
    files: [],
  });
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());

  const flushDraft = (keepalive = false) => {
    clearTimeout(saveTimer.current);
    const { taskId: id, saved, text: value, files: attached } = draft.current;
    const body = serializeDraft(value, attached);
    if (body === saved) return;
    const small = new Blob([body]).size <= KEEPALIVE_MAX_BYTES;
    const request = fetch(`/api/tasks/${encodeURIComponent(id)}/draft`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
      keepalive: keepalive && small,
    })
      .then((response) => {
        if (!response.ok) return;
        // Gagal → dicoba lagi di flush berikutnya; jawaban lama tidak menimpa simpanan yang lebih baru.
        if (draft.current.taskId === id && draft.current.saved === saved) draft.current.saved = body;
      })
      .catch(() => undefined);
    inFlight.current = request;
  };

  const scheduleSave = () => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => flushDraft(), DRAFT_SAVE_DELAY_MS);
  };

  const dirty = () => serializeDraft(draft.current.text, draft.current.files) !== draft.current.saved;

  // Memuat draf tugas dari server. Dipasang hanya kalau Anda belum mengubah apa pun sejak sinkron terakhir.
  const pullDraft = (id: string) => {
    void api
      .taskDraft(id)
      .then((remote) => {
        if (draft.current.taskId !== id || dirty()) return;
        draft.current = { taskId: id, saved: serializeDraft(remote.text, remote.attachments), text: remote.text, files: remote.attachments };
        setText(remote.text);
        setFiles(remote.attachments);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    // Pindah tugas: draf tugas sebelumnya disimpan dulu, lalu kotak ketik diisi draf tugas ini.
    if (draft.current.taskId !== taskId) flushDraft(true);
    draft.current = { taskId, saved: EMPTY_DRAFT, text: "", files: [] };
    setText("");
    setFiles([]);
    setUploads([]);
    pullDraft(taskId);
  }, [taskId]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushDraft(true);
      // Kembali ke tab ini: ambil draf yang mungkin diubah di browser lain.
      else pullDraft(draft.current.taskId);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      flushDraft(true);
    };
  }, []);

  const onType = (value: string) => {
    setText(value);
    draft.current.text = value;
    scheduleSave();
  };

  const setAttached = (next: string[]) => {
    draft.current.files = next;
    setFiles(next);
    scheduleSave();
  };

  /** Tiap berkas langsung diunggah; chip "mengunggah…" berganti jadi lampiran setelah server menyimpannya. */
  const addFiles = (incoming: File[]) => {
    const id = taskId;
    const room = MAX_ATTACHMENTS - draft.current.files.length - uploads.filter((item) => !item.error).length;
    if (incoming.length > room) alert(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
    for (const file of incoming.slice(0, Math.max(0, room))) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const name = attachmentName(file);
      if (file.size > ATTACHMENT_MAX_BYTES) {
        setUploads((current) => [...current, { key, name, error: "lebih dari 25 MB" }]);
        continue;
      }
      setUploads((current) => [...current, { key, name }]);
      const named = name === file.name ? file : new File([file], name, { type: file.type });
      void api
        .uploadAttachment(id, named)
        .then(({ file: stored }) => {
          setUploads((current) => current.filter((item) => item.key !== key));
          // Pindah tugas selama mengunggah: berkasnya milik tugas lama, jangan ikut ke kotak ketik ini.
          if (draft.current.taskId !== id) return;
          setAttached([...draft.current.files, stored]);
        })
        .catch((cause: Error) =>
          setUploads((current) => current.map((item) => (item.key === key ? { ...item, error: cause.message } : item))),
        );
    }
  };

  const removeFile = (file: string) => {
    setAttached(draft.current.files.filter((item) => item !== file));
    void api.deleteAttachment(taskId, file).catch(() => undefined);
  };


  // Tinggi berubah tanpa render baru: kotak ketik, gambar selesai dimuat, font. Selama di dasar & tidak sedang di-hold, tetap paku ke dasar.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const el = viewport.current;
      if (!el) return;
      if (stick.current && !holding.current) {
        pin();
      } else {
        prevScrollHeight.current = el.scrollHeight;
      }
    });
    if (viewport.current) observer.observe(viewport.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  const loadOlder = async () => {
    if (fetchingOlder.current || !onLoadOlder) return;
    fetchingOlder.current = true;
    const el = viewport.current;
    if (el) prevScrollHeight.current = el.scrollHeight;
    try {
      await onLoadOlder();
    } finally {
      fetchingOlder.current = false;
    }
  };

  // Thread yang belum cukup panjang untuk digulir tidak akan pernah memicu guliran: muat langsung.
  // Bergantung pada jumlah event, jadi kegagalan tidak berulang terus-menerus.
  const eventCount = events.length;
  useEffect(() => {
    const el = viewport.current;
    if (!el || !hasMore || loadingOlder) return;
    if (el.scrollHeight <= el.clientHeight) void loadOlder();
  }, [eventCount, hasMore, loadingOlder]);

  const busy = status === "working" || status === "starting" || status === "waiting";
  const model = useMemo(() => threadItems(events, { active: busy }), [events, busy]);
  // Baris dibentuk ulang hanya saat daftar event berubah — bukan saat token streaming datang.
  const rendered = useMemo(() => model.items.map((item) => renderItem(item, taskId)), [model, taskId]);

  // Teks dan pikiran yang masih mengalir, di ekor grup bot terakhir (atau grup baru kalau giliran ini belum menulis apa pun).
  const tail =
    streaming.thinking || streaming.text ? (
      <div key="live" data-live className="contents">
        {streaming.thinking && <ThinkingBlock text={streaming.thinking} live={!streaming.text} />}
        {streaming.text && <BotText text={streaming.text} streaming />}
      </div>
    ) : undefined;
  const last = model.items.at(-1);
  const joinsLast = Boolean(tail) && model.openGroup && last?.kind === "bot";
  // Satu daftar ber-key: grup terakhir yang menerima ekor live tidak di-mount ulang saat giliran ditutup.
  const rows = joinsLast ? [...rendered.slice(0, -1), renderItem(last!, taskId, tail)] : rendered;
  const liveGroup = tail && !joinsLast ? <BotGroup key="live-group" role={task.role} header blocks={[]} tail={tail} /> : null;

  const streamingNow = Boolean(streaming.text);
  const activity = useMemo(
    () => deriveActivity({ status, taskStatus, streaming: streamingNow, events }),
    [status, taskStatus, streamingNow, events],
  );
  const showActivity = showThreadActivity(activity, Boolean(tail), disconnected);

  // Sinkronkan posisi scroll tepat sebelum paint hanya saat isi thread berubah (bukan setiap ketikan/tick jam):
  // - jika riwayat lama disisipkan di atas (`headSeq` turun), pertahankan baris yang sedang dibaca;
  // - selain itu, paku ke dasar hanya jika pengguna sedang mengikuti dan tidak menahan scrollbar.
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    if (prevTaskId.current !== taskId) {
      prevTaskId.current = taskId;
      holding.current = false;
      stick.current = true;
      prevHeadSeq.current = headSeq;
      prevScrollTop.current = 0;
      prevScrollHeight.current = 0;
      pin();
      return;
    }
    const prepended = prevHeadSeq.current > 0 && headSeq > 0 && headSeq < prevHeadSeq.current;
    prevHeadSeq.current = headSeq;
    if (prepended && !stick.current && prevScrollHeight.current > 0) {
      el.scrollTop = restorePrependScrollTop(
        { scrollTop: el.scrollTop, scrollHeight: prevScrollHeight.current },
        el.scrollHeight,
      );
      prevScrollTop.current = el.scrollTop;
      prevScrollHeight.current = el.scrollHeight;
      return;
    }
    pin();
    prevScrollHeight.current = el.scrollHeight;
  }, [taskId, headSeq, tailSeq, events.length, streaming.text, streaming.thinking, showActivity]);

  const uploading = uploads.some((item) => !item.error);
  // Oper boleh tanpa catatan: bot baru tetap menerima instruksi asli dan ringkasan serah terima.
  const canSubmit =
    canSend && !sending && !uploading && (choice.handoff ? choice.engineReady : text.trim() !== "" || files.length > 0);

  /** Usul agen → kotak chat: bot usulan dipilih dan catatannya siap disunting. */
  const applySuggestion = (role: RoleId, note: string) => {
    choice.setRole(role);
    const now = draft.current.text;
    if (!now.includes(note)) onType(now.trim() ? `${now.trimEnd()}\n\n${note}` : note);
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  const send = async () => {
    if (!canSubmit) return;
    let value = text.trim();
    const sent = draft.current.files;
    // `@qa …` yang ditempel penuh: bot dipilih dulu, Anda yang menekan Kirim lagi.
    const lead = leadingMention(roles, value);
    if (lead && lead.role !== choice.role) {
      choice.setRole(lead.role);
      onType(lead.text);
      return;
    }
    if (lead) value = lead.text.trim();
    setSending(true);
    try {
      // Simpanan draf yang masih di jalan tidak boleh mendarat setelah server membersihkannya.
      clearTimeout(saveTimer.current);
      await inFlight.current;
      if (choice.handoff) {
        await api.handoff(taskId, {
          role: choice.role,
          note: value || undefined,
          engine: choice.engine,
          model: choice.model,
          targetUrl: usesBrowser ? targetUrl.trim() || undefined : undefined,
          attachments: sent,
        });
      } else {
        const url = usesBrowser && targetUrl.trim() !== (task.targetUrl ?? "") ? targetUrl.trim() || undefined : undefined;
        await api.message(taskId, value, sent, url);
      }
      // Server sudah menghapus draf; yang sempat diketik/dilampirkan selama pengiriman tidak ikut terhapus.
      const rest = draft.current.text.trim() === text.trim() ? "" : draft.current.text;
      const restFiles = draft.current.files.filter((file) => !sent.includes(file));
      draft.current = { taskId, saved: EMPTY_DRAFT, text: rest, files: restFiles };
      setText(rest);
      setFiles(restFiles);
      setUploads((current) => current.filter((item) => !item.error));
      if (rest || restFiles.length > 0) flushDraft();
      if (choice.handoff) onChanged?.();
      // Pesan Anda sendiri wajib terlihat.
      jumpToBottom();
    } catch (cause) {
      alert((cause as Error).message);
    } finally {
      setSending(false);
    }
  };

  const attachments: ComposerAttachment[] = [
    ...files.map((file) => ({
      key: file,
      name: attachmentLabel(file),
      image: isImageFile(file),
      preview: isImageFile(file) ? attachmentUrl(taskId, file) : undefined,
      state: "ready" as const,
    })),
    ...uploads.map((item) => ({
      key: item.key,
      name: item.name,
      image: false,
      state: item.error ? ("error" as const) : ("pending" as const),
      error: item.error,
    })),
  ];
  const handoffTo = choiceLabel(roles, choice);
  const telemetry = formatComposerTelemetry(contextUsage, costUsd);

  return (
    <div className="flex h-full flex-col">
      <div className="relative min-h-0 flex-1">
        <div
          ref={viewport}
          onScroll={onScroll}
          onWheel={(e) => {
            if (e.deltaY < 0) {
              stick.current = false;
              setAtBottom(false);
            }
          }}
          onPointerDown={() => {
            holding.current = true;
            setSelectionQuote(null);
          }}
          onTouchStart={() => {
            holding.current = true;
            setSelectionQuote(null);
          }}
          data-thread-viewport
          className="h-full overflow-y-auto [overflow-anchor:none]"
        >
          <div ref={content} className="thread-rows space-y-4 px-5 py-4">
            {error && (
              <div className="rounded-lg border border-line bg-tag-red p-3 text-sm text-tag-red-ink">{error}</div>
            )}

            {loadingOlder && <div className="text-center text-xs text-muted">Memuat…</div>}

            {rows}
            {liveGroup}
            {showActivity && <ThreadActivity activity={activity!} />}
            <div ref={bottom} />
          </div>
        </div>

        {disconnected && (
          <p className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-line bg-tag-yellow px-3 py-1 text-xs text-tag-yellow-ink shadow">
            Sambungan terputus — menyambung ulang…
          </p>
        )}

        {!atBottom && (hasNew || status === "waiting") && (
          <button
            onClick={() => jumpToBottom()}
            className={`absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border px-3 py-1.5 text-xs shadow-lg ${
              status === "waiting"
                ? "border-line bg-tag-yellow text-tag-yellow-ink"
                : "border-line bg-raised text-ink hover:bg-hover"
            }`}
          >
            {status === "waiting" ? "Menunggu keputusan Anda ↓" : "Pesan baru ↓"}
          </button>
        )}

        {selectionQuote &&
          createPortal(
            <button
              type="button"
              data-selection-quote
              style={{ position: "fixed", left: selectionQuote.left, top: selectionQuote.top }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={quoteSelectionToChat}
              className="z-50 inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-2.5 py-1.5 text-xs font-medium text-ink shadow-xl shadow-black/30 transition-colors hover:bg-hover"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted">
                <path
                  d="M6.5 5.5 3 8.5l3.5 3M3.5 8.5h6a3.5 3.5 0 0 1 3.5 3.5v.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Tambahkan ke chat</span>
            </button>,
            document.body,
          )}
      </div>

      <div className="px-4 pb-4 pt-2">
        {task.suggestedNext && (
          <SuggestionBar
            suggestion={task.suggestedNext}
            onUse={() => applySuggestion(task.suggestedNext!.role, task.suggestedNext!.note)}
          />
        )}
        <ComposerCard
          roles={roles}
          onMention={choice.setRole}
          text={text}
          onText={onType}
          attachments={attachments}
          onAddFiles={addFiles}
          onRemoveAttachment={(key) =>
            files.includes(key) ? removeFile(key) : setUploads((current) => current.filter((item) => item.key !== key))
          }
          inputRef={input}
          strips={
            choice.handoff || usesBrowser || findingRefs.length > 0 ? (
              <>
                {findingRefs.length > 0 && (
                  <nav aria-label="Rujukan temuan" className="flex gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5">
                    {findingRefs.map(id => (
                      <Link key={id} to={projectPath(task.projectId) + "?tab=recap&finding=" + id}
                        title={"Lihat " + id + " di register project"}
                        className="shrink-0 rounded-md border border-line-strong bg-hover px-2 py-1 font-mono text-xs text-ink hover:text-accent-ink">
                        {id} ↗
                      </Link>
                    ))}
                  </nav>
                )}
                {choice.handoff && (
                  <HandoffStrip
                    target={`${roleTitle(roles, choice.role)}${choice.role === task.role ? " dengan mesin/model baru" : ""}`}
                    from={roleTitle(roles, task.role)}
                    onCancel={choice.reset}
                  />
                )}
                {usesBrowser && <UrlStrip value={targetUrl} onChange={setTargetUrl} disabled={!canSend} />}
              </>
            ) : undefined
          }
          toolbarLeft={
            <>
              <RoleChip roles={roles} choice={choice} disabled={!canSend} highlight={choice.handoff} />
              {mode && onChangeMode && <ModeChip mode={mode} onChange={onChangeMode} disabled={!canSend} />}
            </>
          }
          toolbarRight={
            <>
              {telemetry && (
                <span
                  data-composer-telemetry
                  title={telemetry.title}
                  className={`shrink-0 font-mono text-[11px] tabular-nums ${
                    telemetry.warn
                      ? "rounded bg-tag-yellow px-1.5 py-0.5 text-tag-yellow-ink"
                      : "px-1 text-faint"
                  }`}
                >
                  {telemetry.label}
                </span>
              )}
              <ModelChip roles={roles} choice={choice} disabled={!canSend} />
            </>
          }
          canSend={canSend}
          canSubmit={canSubmit}
          sending={sending}
          onSend={() => void send()}
          placeholder={
            !canSend
              ? "Tugas sudah ditutup — buka lagi lewat review."
              : choice.handoff
                ? `Catatan untuk ${roleTitle(roles, choice.role)} (opsional)…`
                : `Arahan tambahan untuk ${roleTitle(roles, task.role)}…`
          }
          sendLabel={choice.handoff ? `Oper ke ${handoffTo}` : "Kirim"}
          sendText={choice.handoff ? "Oper" : undefined}
          sendTitle={uploading ? "Tunggu lampiran selesai diunggah" : !choice.engineReady && choice.handoff ? "Mesin ini belum punya akun yang siap — lihat Pengaturan → Akun AI" : undefined}
          hint={
            !canSend
              ? "Tugas sudah ditutup — buka lagi lewat review."
              : choice.switched && choice.settings
                ? `Mesin bawaan bot ini (${ENGINE_SHORT[choice.settings.engines[choice.role]]}) belum punya akun, jadi operan ini memakai ${ENGINE_SHORT[choice.engine]}.`
                : choice.handoff
                ? `Enter oper · pilih ${roleTitle(roles, task.role)} lagi untuk batal oper · @ sebut bot`
                : "Enter kirim · Shift+Enter baris baru · @ sebut bot lain untuk mengoper"
          }
        />
      </div>
    </div>
  );
}
