import { memo, useMemo, useState, type ReactNode } from "react";
import { commandOf, formatElapsed, toolLabel, toolTitle } from "../activity.ts";
import { api, ApiError, type UiEvent } from "../api.ts";
import { useNow } from "../lib/clock.ts";
import type { ToolState } from "../thread-items.ts";
import { Button } from "./Button.tsx";
import {
  AlertCircleIcon,
  CheckCircleIcon,
  ChevronIcon,
  SpinnerIcon,
  StopSquareIcon,
} from "./ChatBits.tsx";

type Approval = Extract<UiEvent, { type: "approval" }>;
type Question = Extract<UiEvent, { type: "question" }>;

/**
 * Pengiriman keputusan. Tombol hanya terkunci selama permintaan berjalan; kartu hilang begitu
 * keputusannya tiba lewat stream. 404 berarti permintaannya sudah selesai, bukan gagal dikirim.
 */
function useDecision() {
  const [phase, setPhase] = useState<"idle" | "sending" | "sent" | "expired">("idle");
  const [error, setError] = useState<string>();

  const submit = async (send: () => Promise<unknown>) => {
    setPhase("sending");
    setError(undefined);
    try {
      await send();
      setPhase("sent");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        setPhase("expired");
        return;
      }
      setError((cause as Error).message);
      setPhase("idle");
    }
  };

  return { phase, error, submit, locked: phase !== "idle" };
}

function ExpiredRequest() {
  return <p className="text-xs text-muted">Permintaan ini sudah tidak aktif.</p>;
}

function DecisionStatus({ phase, error }: { phase: string; error?: string }) {
  if (error) return <p className="mt-2 text-xs text-tag-red-ink">Gagal mengirim: {error}. Coba lagi.</p>;
  if (phase === "sent") return <p className="mt-2 text-xs text-muted">Keputusan terkirim.</p>;
  return null;
}

/** Kerangka kartu keputusan yang mengambang di atas kotak chat: kepala yang bisa diciutkan, lalu isinya. */
function DecisionCard({
  kind,
  title,
  meta,
  preview,
  children,
}: {
  kind: "approval" | "question";
  title: string;
  meta?: string;
  /** Cuplikan satu baris selama kartu diciutkan. */
  preview?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const noun = kind === "approval" ? "persetujuan" : "pertanyaan";
  return (
    <div
      {...{ [`data-${kind}-card`]: true }}
      className="chat-in overflow-hidden rounded-2xl border border-line-strong bg-raised shadow-sm"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        title={open ? `Lipat ${noun}` : `Buka ${noun}`}
        className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-hover/50"
      >
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-tag-yellow-ink" />
        <span className="shrink-0 text-[13px] font-semibold text-ink">{title}</span>
        {meta && <span className="shrink-0 text-xs text-faint">{meta}</span>}
        {!open && preview && <span className="min-w-0 flex-1 truncate text-xs text-muted">{preview}</span>}
        <ChevronIcon open={open} className="ml-auto h-3.5 w-3.5 shrink-0 text-muted" />
      </button>
      {open && <div className="max-h-[45vh] overflow-y-auto border-t border-line px-3.5 py-3">{children}</div>}
    </div>
  );
}

export function ApprovalCard({ event }: { event: Approval }) {
  const { phase, error, submit, locked } = useDecision();
  const [reason, setReason] = useState("");
  const [showReason, setShowReason] = useState(false);

  const act = (decision: "allow" | "deny", remember = false) =>
    submit(() => api.approve(event.approvalId, { decision, remember, message: reason || undefined }));

  if (phase === "expired") return <ExpiredRequest />;

  const command = commandOf(event.input);
  const preview = event.description?.trim() || command.split("\n")[0]?.trim();

  return (
    <DecisionCard kind="approval" title="Butuh persetujuan Anda" meta={event.toolName} preview={preview}>
      {event.description && <p className="text-[13px] leading-relaxed text-muted">{event.description}</p>}
      <pre
        className={`${event.description ? "mt-2" : ""} overflow-x-auto rounded-lg bg-sunken px-3 py-2.5 font-mono text-[13px] text-ink`}
      >
        {command}
      </pre>
      {event.reason && <p className="mt-2 text-xs text-muted">Alasan ditanyakan: {event.reason}</p>}

      {showReason && (
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!locked) void act("deny");
            }
          }}
          placeholder="Alasan penolakan / arahan untuk agen (opsional)…"
          className="mt-2.5 w-full rounded-lg border border-line bg-page px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-line-strong"
          rows={2}
          autoFocus
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={locked}
          onClick={() => void act("allow")}
        >
          Izinkan
        </Button>
        {event.canRemember && (
          <Button
            size="sm"
            variant="secondary"
            disabled={locked}
            onClick={() => void act("allow", true)}
          >
            Izinkan & ingat
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          disabled={locked}
          onClick={() => (showReason ? void act("deny") : setShowReason(true))}
        >
          {showReason ? "Kirim penolakan" : "Tolak"}
        </Button>
        {showReason && (
          <Button
            size="sm"
            variant="ghost"
            disabled={locked}
            onClick={() => {
              setShowReason(false);
              setReason("");
            }}
          >
            Batal
          </Button>
        )}
      </div>
      <DecisionStatus phase={phase} error={error} />
    </DecisionCard>
  );
}

export function QuestionCard({ event }: { event: Question }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const { phase, error, submit, locked } = useDecision();

  const complete = event.questions.every((question) => answers[question.question]?.trim());
  const firstPrompt = event.questions[0]?.question;

  if (phase === "expired") return <ExpiredRequest />;

  const send = () => {
    if (locked || !complete) return;
    void submit(() => api.answer(event.questionId, answers));
  };

  return (
    <DecisionCard
      kind="question"
      title="Agen bertanya"
      meta={event.questions.length > 1 ? `${event.questions.length} pertanyaan` : undefined}
      preview={firstPrompt}
    >
      <div className="space-y-3.5">
        {event.questions.map((question) => (
          <div key={question.question}>
            <p className="text-[13px] leading-relaxed text-ink">{question.question}</p>
            {question.options.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {question.options.map((option) => {
                  const active = answers[question.question] === option.label;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [question.question]: option.label }))}
                      title={option.description}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                        active
                          ? "border-line-strong bg-hover font-medium text-ink"
                          : "border-line bg-panel text-muted hover:border-line-strong hover:bg-hover/60 hover:text-ink"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            )}
            <input
              value={answers[question.question] ?? ""}
              onChange={(e) => setAnswers((prev) => ({ ...prev, [question.question]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="atau tulis jawaban sendiri…"
              className="mt-2 w-full rounded-lg border border-line bg-page px-2.5 py-1.5 text-[13px] text-ink placeholder:text-faint outline-none transition-colors focus:border-line-strong"
            />
          </div>
        ))}
      </div>
      <div className="mt-3">
        <Button
          size="sm"
          disabled={locked || !complete}
          onClick={send}
        >
          Kirim jawaban
        </Button>
        <DecisionStatus phase={phase} error={error} />
      </div>
    </DecisionCard>
  );
}

/** Sejak tool mulai; berdetak hanya selama tool berjalan. */
function ToolDuration({ startedAt, endedAt, running }: { startedAt?: string; endedAt?: string; running: boolean }) {
  const now = useNow(running);
  const from = startedAt ? Date.parse(startedAt) : NaN;
  const to = running ? now : endedAt ? Date.parse(endedAt) : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return <span className="shrink-0 text-[11px] tabular-nums text-faint">{formatElapsed(to - from)}</span>;
}

const TOOL_ICON: Record<ToolState, ReactNode> = {
  running: <SpinnerIcon className="h-3.5 w-3.5 text-accent" />,
  done: <CheckCircleIcon className="h-3.5 w-3.5 text-faint" />,
  failed: <AlertCircleIcon className="h-3.5 w-3.5 text-tag-red-ink" />,
  stopped: <StopSquareIcon className="h-3.5 w-3.5 text-faint" />,
};

const TOOL_STATE_LABEL: Record<ToolState, string> = {
  running: "berjalan",
  done: "selesai",
  failed: "gagal",
  stopped: "dihentikan",
};

/**
 * Satu kartu per panggilan tool: ikon keadaan (spinner selama berjalan), kalimat ramah ("Membaca
 * web/activity.ts"), dan durasinya. Dibuka untuk melihat input dan hasilnya. Ribuan kartu di satu thread:
 * hanya render ulang kalau event/hasilnya memang berubah.
 */
export const ToolCall = memo(function ToolCall({
  name,
  input,
  result,
  state = result ? (result.isError ? "failed" : "done") : "running",
  startedAt,
  endedAt,
}: {
  name: string;
  input: unknown;
  result?: Extract<UiEvent, { type: "tool_result" }>;
  state?: ToolState;
  startedAt?: string;
  endedAt?: string;
}) {
  const [open, setOpen] = useState(false);
  const title = useMemo(() => toolTitle(name, input), [name, input]);
  const raw = toolLabel(name);

  return (
    <div
      data-tool={state}
      className={`chat-in -mx-2 rounded-lg transition-colors ${
        open
          ? "border border-line bg-panel/80"
          : state === "failed"
            ? "border border-tag-red-ink/25 bg-tag-red/30"
            : "border border-transparent"
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title={`${raw} · ${TOOL_STATE_LABEL[state]}`}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-hover/65"
      >
        <span aria-label={TOOL_STATE_LABEL[state]} role="img" className="flex">
          {TOOL_ICON[state]}
        </span>
        <span className={`shrink-0 text-xs ${state === "running" ? "text-ink" : "text-muted"}`}>{title.verb}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-faint">{title.target ?? ""}</span>
        {state === "failed" && <span className="shrink-0 text-[11px] text-tag-red-ink">gagal</span>}
        <ToolDuration startedAt={startedAt} endedAt={endedAt} running={state === "running"} />
        <ChevronIcon open={open} className="h-3.5 w-3.5 text-faint" />
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-3 py-2.5">
          <p className="font-mono text-[11px] text-faint">{raw}</p>
          <pre className="overflow-x-auto font-mono text-xs text-ink">{JSON.stringify(input, null, 2)}</pre>
          {result && (
            <pre className={`overflow-x-auto whitespace-pre-wrap font-mono text-xs ${result.isError ? "text-tag-red-ink" : "text-muted"}`}>
              {result.preview}
            </pre>
          )}
        </div>
      )}
    </div>
  );
});
