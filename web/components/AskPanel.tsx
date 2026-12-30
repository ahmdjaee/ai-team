import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { formatElapsed, toolPhrase } from "../activity.ts";
import { api, type AskDefaults, type AskMessage, type EngineId, type ServiceEngineId } from "../api.ts";
import { subscribe } from "../realtime.ts";
import { NO_STREAM, type Streaming } from "../useTaskThread.ts";
import { NoteLine, SpinnerIcon, StopSquareIcon, ThinkingBlock } from "./ChatBits.tsx";
import { Button } from "./Button.tsx";
import { ASK_DEFAULT_WIDTH, clampAskWidth, storedAskWidth } from "../lib/ask-panel.ts";
import { isServiceEngine } from "../lib/engines.ts";
import { useNow } from "../lib/clock.ts";
import { settingsPath } from "../lib/settings-tabs.ts";
import { RE_STICK_THRESHOLD, nextStickState } from "../lib/thread-scroll.ts";
import { EngineModelChip } from "./composer/BotSelectors.tsx";
import { Markdown } from "./Markdown.tsx";
import { Tooltip } from "./Tooltip.tsx";
import { ENGINE_SHORT, modelName, usableEngine, useEngines } from "./EnginePicker.tsx";

type AskSnapshot = { messages: AskMessage[]; busy: boolean; costUsd: number; defaults: AskDefaults };
/**
 * Topik `ask:<id>`: snapshot dulu (juga tiap tersambung ulang), lalu aliran jawaban. Tidak ada yang ditulis ke disk.
 * Mesin dan daftar model dibaca dari akun (`useEngines`), jadi ikut berubah saat Anda login atau keluar.
 */
type AskStreamEvent =
  | ({ type: "snapshot" } & AskSnapshot)
  | { type: "delta"; kind: "text" | "thinking"; text: string }
  | { type: "tool"; name: string; input: unknown }
  | { type: "tool_done" }
  | { type: "answer"; message: AskMessage }
  | { type: "busy"; busy: boolean }
  | { type: "error"; message: string };

/** Contoh pertanyaan di panel yang masih kosong; diklik = mengisi kotak tanya. */
const STARTERS = [
  "Ringkas temuan terpenting tugas ini",
  "Kenapa bot memilih langkah terakhirnya?",
  "Apa yang belum diuji atau dikerjakan?",
];

/** Tinggi maksimum kotak tanya; setelah itu isinya yang di-scroll. */
const ASK_INPUT_MAX = 160;

/** Token jawaban ditampung dan dikeluarkan maksimal 10× per detik, bukan per token. */
const STREAM_FLUSH_MS = 100;

const WIDTH_KEY = "ai-team-ask-width";

function readWidth(): number {
  try {
    return storedAskWidth(localStorage.getItem(WIDTH_KEY));
  } catch {
    // localStorage bisa diblokir; pakai bawaan
    return ASK_DEFAULT_WIDTH;
  }
}

/**
 * Mesin + model yang dipilih di panel, diingat selama tab ini terbuka (juga saat pindah tugas). Kosong =
 * bawaan Pengaturan → Bot (baris Panel Tanya); model kosong = model bawaan Tanya di mesin itu.
 */
type Choice = { engine?: ServiceEngineId; model?: string };
let lastChoice: Choice = {};

/**
 * Panel Tanya (incognito): sesi Claude atau Gemini terpisah yang tahu seluk-beluk satu tugas,
 * tapi tidak pernah menulis ke percakapan tugas itu dan tidak tersimpan di disk.
 */
/** Mesin · model · biaya di bawah jawaban. Nama model diambil dari daftar akun kalau ada. */
function AnswerMeta({ message }: { message: AskMessage }) {
  const { engines } = useEngines();
  const models = engines?.find((item) => item.id === message.engine)?.models;
  const parts = [
    message.engine ? ENGINE_SHORT[message.engine] : undefined,
    modelName(models, message.model),
    message.costUsd !== undefined ? `$${message.costUsd.toFixed(4)}` : undefined,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <p className="mt-1.5 text-[10px] text-faint" title={message.model}>
      {parts.join(" · ")}
    </p>
  );
}

/** Jawaban tersimpan: pikiran (tertutup), teks, catatan kalau dihentikan, lalu mesin · model · biaya. */
const AskAnswer = memo(function AskAnswer({ message }: { message: AskMessage }) {
  return (
    <div>
      {message.thinking && (
        <div className="mb-2">
          <ThinkingBlock text={message.thinking} durationMs={message.thinkingMs} live={false} />
        </div>
      )}
      {message.text && <Markdown text={message.text} />}
      {message.stopped && (
        <div className="mt-2">
          <NoteLine icon={<StopSquareIcon className="h-3.5 w-3.5" />}>Dihentikan.</NoteLine>
        </div>
      )}
      <AnswerMeta message={message} />
    </div>
  );
});

/** Apa yang sedang dilakukan panel, dengan timer sejak pertanyaan dikirim. */
function AskStatus({ label, since }: { label: string; since: number }) {
  const now = useNow(true);
  return (
    <p role="status" data-ask-status className="chat-in flex items-center gap-2 text-xs text-muted">
      <SpinnerIcon className="h-3.5 w-3.5 text-accent" />
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 tabular-nums text-faint">{formatElapsed(now - since)}</span>
    </p>
  );
}

export const AskPanel = memo(function AskPanel({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const [messages, setMessages] = useState<AskMessage[]>([]);
  const [defaults, setDefaults] = useState<AskDefaults>();
  const [choice, setChoice] = useState<Choice>(() => lastChoice);
  const { engines: allEngines } = useEngines();
  // Panel Tanya hanya berjalan di mesin layanan (Claude, Gemini); mesin khusus tugas bot tidak ditawarkan.
  const engines = useMemo(() => allEngines?.filter((item) => isServiceEngine(item.id)), [allEngines]);
  const [cost, setCost] = useState(0);
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState<Streaming>(NO_STREAM);
  /** Yang terakhir mengalir: menentukan label status dan apakah blok berpikir masih "live". */
  const [phase, setPhase] = useState<"thinking" | "text" | "tool">();
  /** Tool yang sedang dijalankan (mis. "Membaca web/activity.ts"). */
  const [tool, setTool] = useState<string>();
  const [busySince, setBusySince] = useState(() => Date.now());
  const [stopping, setStopping] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string>();
  const bottom = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(readWidth);
  const [dragging, setDragging] = useState(false);

  // Lebar disimpan di browser dan dijepit ulang saat jendela mengecil, supaya
  // panel tidak pernah menelan seluruh layar.
  const clamp = (value: number) => clampAskWidth(value, window.innerWidth);

  useEffect(() => {
    const onResize = () => setWidth((value) => clamp(value));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Disimpan setelah tarikan selesai, bukan di tiap pointermove.
  useEffect(() => {
    if (dragging) return;
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // localStorage bisa diblokir; abaikan
    }
  }, [width, dragging]);

  useEffect(() => {
    let active = true;
    /** Snapshot WebSocket selalu menang atas jawaban GET yang datang belakangan. */
    let fromSocket = false;
    let buffer: Streaming = NO_STREAM;
    let flush: ReturnType<typeof setTimeout> | undefined;
    const resetStream = () => {
      if (flush) clearTimeout(flush);
      flush = undefined;
      buffer = NO_STREAM;
      setStreaming(NO_STREAM);
      setPhase(undefined);
      setTool(undefined);
    };
    const apply = (data: AskSnapshot) => {
      setMessages(data.messages);
      setDefaults(data.defaults);
      setCost(data.costUsd);
      setBusy(data.busy);
    };
    setMessages([]);
    setError(undefined);
    resetStream();

    // Cadangan kalau WebSocket belum/tidak tersambung (mis. proxy tanpa Upgrade).
    void api
      .askHistory(taskId)
      .then((data) => active && !fromSocket && apply(data))
      .catch(() => undefined);

    const off = subscribe<AskStreamEvent>(`ask:${taskId}`, (event) => {
      if (!active) return;
      if (event.type === "snapshot") {
        fromSocket = true;
        resetStream();
        apply(event);
        return;
      }
      if (event.type === "delta") {
        const kind = event.kind === "thinking" ? "thinking" : "text";
        buffer = { ...buffer, [kind]: buffer[kind] + event.text };
        setPhase(kind);
        setTool(undefined);
        if (!flush) {
          flush = setTimeout(() => {
            flush = undefined;
            if (active) setStreaming(buffer);
          }, STREAM_FLUSH_MS);
        }
        return;
      }
      if (event.type === "answer") {
        resetStream();
        setMessages((previous) => [...previous, event.message]);
        setCost((previous) => Number((previous + (event.message.costUsd ?? 0)).toFixed(6)));
      }
      if (event.type === "tool") {
        setPhase("tool");
        setTool(toolPhrase(event.name, event.input));
      }
      if (event.type === "tool_done") setTool(undefined);
      if (event.type === "busy") {
        setBusy(event.busy);
        if (event.busy) setBusySince(Date.now());
        else setStopping(false);
      }
      if (event.type === "error") setError(event.message);
    });

    return () => {
      active = false;
      if (flush) clearTimeout(flush);
      off();
    };
  }, [taskId]);

  // Ikut turun hanya kalau Anda memang sedang di dasar — membaca jawaban lama tidak boleh ditarik ke bawah.
  const viewport = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const holding = useRef(false);
  const prevScrollTop = useRef(0);
  const onScroll = () => {
    const el = viewport.current;
    if (!el) return;
    const next = nextStickState({
      metrics: { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight },
      prevScrollTop: prevScrollTop.current,
      prevStick: stick.current,
      holding: holding.current,
    });
    prevScrollTop.current = el.scrollTop;
    stick.current = next.stick;
  };
  useEffect(() => {
    const release = () => {
      if (!holding.current) return;
      holding.current = false;
      const el = viewport.current;
      if (el && Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight) <= RE_STICK_THRESHOLD) {
        stick.current = true;
      }
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("mouseup", release);
    window.addEventListener("touchend", release);
    window.addEventListener("touchcancel", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("mouseup", release);
      window.removeEventListener("touchend", release);
      window.removeEventListener("touchcancel", release);
      window.removeEventListener("blur", release);
    };
  }, []);
  // Dipaku ke dasar sebelum paint saat jawaban mengalir/berubah selama Anda di dasar & tidak menahan scrollbar.
  const content = useRef<HTMLDivElement>(null);
  const pin = () => {
    const el = viewport.current;
    if (!el || !stick.current || holding.current) return;
    el.scrollTop = el.scrollHeight;
    prevScrollTop.current = el.scrollTop;
  };
  useLayoutEffect(pin, [taskId, messages.length, streaming.text, streaming.thinking, busy, error]);
  useEffect(() => {
    const observer = new ResizeObserver(pin);
    if (viewport.current) observer.observe(viewport.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  // Tanpa akun AI yang siap tidak ada yang bisa menjawab; undefined = belum dimuat.
  const noEngine = engines !== undefined && !engines.some((item) => item.available);
  // Mesin yang dipakai: pilihan panel, lalu bawaan Pengaturan; kalau akunnya belum siap, mesin lain yang siap.
  const usable = usableEngine(choice.engine ?? defaults?.preferred ?? "claude", engines);
  const engine: ServiceEngineId = isServiceEngine(usable) ? usable : "claude";
  const engineModels = engines?.find((item) => item.id === engine)?.models ?? [];
  // Model pilihan hanya berlaku untuk mesinnya dan selama masih ada di daftar akun.
  const model =
    choice.engine === engine && choice.model && (engineModels.length === 0 || engineModels.some((item) => item.id === choice.model))
      ? choice.model
      : undefined;
  const pick = (next: EngineId, nextModel?: string) => {
    if (!isServiceEngine(next)) return;
    lastChoice = { engine: next, model: nextModel };
    setChoice(lastChoice);
  };

  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, ASK_INPUT_MAX)}px`;
    el.style.overflowY = el.scrollHeight > ASK_INPUT_MAX ? "auto" : "hidden";
  }, [text]);

  const send = async () => {
    const value = text.trim();
    if (!value || busy || noEngine) return;
    setText("");
    setError(undefined);
    setBusySince(Date.now());
    stick.current = true;
    setMessages((previous) => [...previous, { role: "user", text: value, ts: new Date().toISOString() }]);
    try {
      await api.ask(taskId, { text: value, engine, model });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const stop = async () => {
    setStopping(true);
    try {
      await api.stopAsk(taskId);
    } catch (cause) {
      setStopping(false);
      setError((cause as Error).message);
    }
  };

  const clear = async () => {
    await api.clearAsk(taskId).catch(() => undefined);
    setMessages([]);
    setStreaming(NO_STREAM);
    setCost(0);
    setError(undefined);
  };

  return (
    <aside className="relative flex shrink-0 flex-col border-l border-line bg-panel" style={{ width }}>
      {/* Gagang lebar: hanya horizontal — tinggi panel selalu mengikuti tinggi layar. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Atur lebar panel Tanya"
        tabIndex={0}
        title="Tarik untuk mengatur lebar · klik dua kali untuk mengembalikan"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={(event) => {
          if (!dragging) return;
          setWidth(clamp(window.innerWidth - event.clientX));
        }}
        onPointerUp={(event) => {
          event.currentTarget.releasePointerCapture(event.pointerId);
          setDragging(false);
        }}
        onPointerCancel={() => setDragging(false)}
        onLostPointerCapture={() => setDragging(false)}
        onDoubleClick={() => setWidth(clamp(ASK_DEFAULT_WIDTH))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          setWidth((value) => clamp(value + (event.key === "ArrowLeft" ? 24 : -24)));
        }}
        className={`absolute -left-1 top-0 z-10 h-full w-2 cursor-col-resize ${
          dragging ? "bg-accent" : "hover:bg-accent-soft"
        }`}
      />
      <div className={`flex h-14 shrink-0 items-center gap-2 pl-5 pr-4 ${dragging ? "select-none" : ""}`}>
        <h3 className="text-sm font-semibold text-ink">Tanya</h3>
        <span
          title="Percakapan ini hilang saat server dimulai ulang"
          className="rounded-md bg-hover px-2 py-0.5 text-[11px] font-medium text-muted"
        >
          Tidak disimpan
        </span>
        <div className="ml-auto flex">
          <Tooltip label="Tutup panel (Esc)" side="bottom">
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panel Tanya"
              className="grid h-7 w-7 place-items-center rounded-md text-muted outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true" className="h-3.5 w-3.5">
                <path d="m3.5 3.5 9 9M12.5 3.5l-9 9" />
              </svg>
            </button>
          </Tooltip>
        </div>
      </div>

      <div
        ref={viewport}
        onScroll={onScroll}
        onWheel={(e) => {
          if (e.deltaY < 0) stick.current = false;
        }}
        onPointerDown={() => {
          holding.current = true;
        }}
        onTouchStart={() => {
          holding.current = true;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div ref={content} className="space-y-4 px-5 pb-4 pt-1">
          <p className="text-[11px] leading-5 text-muted">
            Tanya apa saja soal tugas ini. Jawabannya tidak masuk percakapan utama, tidak dibaca bot yang sedang bekerja,
            dan hilang saat server dimulai ulang.
          </p>
          {messages.length === 0 && !streaming.text && !busy && (
            <div data-ask-empty>
              <p className="text-xs leading-5 text-muted">
                Ia boleh membaca berkas tugas dan workspace, tapi tidak bisa mengubah apa pun.
              </p>
              {!noEngine && (
                <div className="mt-4 flex flex-col items-start gap-2">
                  {STARTERS.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => {
                        setText(starter);
                        input.current?.focus();
                      }}
                      className="rounded-full border border-line-strong px-3 py-1.5 text-left text-xs text-muted transition-colors hover:bg-hover hover:text-ink"
                    >
                      {starter}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {messages.map((message, index) =>
            message.role === "user" ? (
              <div key={`${message.ts}-${index}`} className="flex justify-end">
                <div className="max-w-[90%] break-words whitespace-pre-wrap rounded-xl border border-bubble-user-border bg-bubble-user px-3 py-2 text-[13.5px] leading-relaxed text-ink">
                  {message.text}
                </div>
              </div>
            ) : (
              <AskAnswer key={`${message.ts}-${index}`} message={message} />
            ),
          )}
          {(streaming.thinking || streaming.text) && (
            <div data-live className="flex flex-col gap-2">
              {streaming.thinking && <ThinkingBlock text={streaming.thinking} live={phase === "thinking"} />}
              {streaming.text && <Markdown text={streaming.text} streaming />}
            </div>
          )}
          {busy && (
            <AskStatus
              since={busySince}
              label={
                stopping
                  ? "Menghentikan…"
                  : tool
                    ? `${tool}…`
                    : phase === "text"
                      ? "Menulis jawaban…"
                      : "Berpikir…"
              }
            />
          )}
          {error && <p className="rounded-lg bg-tag-red px-3 py-2 text-xs text-tag-red-ink">{error}</p>}
          <div ref={bottom} />
        </div>
      </div>

      <div className="px-4 pb-3 pt-2">
        <div
          data-ask-composer
          className={`rounded-xl border border-line bg-raised transition-colors focus-within:border-line-strong ${
            noEngine ? "opacity-80" : ""
          }`}
        >
          {noEngine && (
            <p className="rounded-t-xl border-b border-line bg-tag-yellow px-3.5 py-2 text-[11px] text-tag-yellow-ink">
              Tanya butuh akun Claude atau Gemini —{" "}
              <Link to={settingsPath("accounts")} className="underline hover:text-ink">
                tambahkan di Pengaturan → Akun AI
              </Link>
              .
            </p>
          )}
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Enter saat IME masih merangkai kata hanya memilih kata, bukan mengirim.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            disabled={noEngine}
            aria-label="Pertanyaan untuk panel Tanya"
            placeholder={noEngine ? "Belum ada akun AI untuk menjawab" : "Tanya soal tugas ini…"}
            className="block min-h-11 w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm leading-relaxed text-ink outline-none placeholder:text-faint"
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <div className="min-w-0">
              {!noEngine && (
                <EngineModelChip
                  engines={engines}
                  engine={engine}
                  model={model}
                  defaultModel={(id, info) => (isServiceEngine(id) ? defaults?.models[id] : undefined) ?? info?.defaultModel}
                  defaultLabel="Bawaan Tanya"
                  align="start"
                  scope="service"
                  onChange={pick}
                />
              )}
            </div>
            {busy ? (
              // Selama menjawab, tombol kirim menjadi Stop: yang sempat tertulis tetap jadi jawaban.
              <button
                onClick={() => void stop()}
                disabled={stopping}
                aria-label="Hentikan jawaban"
                aria-busy={stopping || undefined}
                title="Hentikan jawaban ini"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-page transition-opacity hover:opacity-80 disabled:opacity-50"
              >
                {stopping ? <SpinnerIcon className="h-4 w-4" /> : <StopSquareIcon className="h-4 w-4" />}
              </button>
            ) : (
              <Button
                shape="pill"
                onClick={() => void send()}
                disabled={noEngine || !text.trim()}
                aria-label="Kirim pertanyaan"
                title="Kirim (Enter)"
                className="h-8 w-8 disabled:bg-hover disabled:text-faint disabled:opacity-100"
              >
                <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="h-4 w-4">
                  <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Button>
            )}
          </div>
        </div>
        <div className="mt-1.5 flex items-center gap-2 px-1 text-[11px] text-faint">
          <span className="truncate">Enter kirim · Shift+Enter baris baru</span>
          {cost > 0 && <span className="shrink-0">· ${cost.toFixed(4)}</span>}
          {messages.length > 0 && (
            <button onClick={() => void clear()} className="ml-auto shrink-0 hover:text-tag-red-ink">
              Hapus percakapan
            </button>
          )}
        </div>
      </div>
    </aside>
  );
});
