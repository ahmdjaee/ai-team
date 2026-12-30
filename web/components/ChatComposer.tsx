import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ROLE_SHORT, type Playbook, type RoleInfo, type RoleId } from "../api.ts";
import { extractClipboardFiles, readImageFromClipboard, shouldFallbackToNativePaste } from "../lib/clipboard.ts";
import { roleByMention, roleKey } from "../lib/composer.ts";
import { applySlashPlaybook, filterPlaybooks, formatPipelineChain, slashBefore, type SlashMatch } from "../lib/playbooks.ts";
import { PaperclipIcon, RoleAvatar, ArrowRightIcon } from "./composer/ComposerIcons.tsx";
import type { ComposerAttachment } from "./composer/types.ts";
import { Button } from "./Button.tsx";
import { SpinnerIcon } from "./ChatBits.tsx";
import { Tooltip } from "./Tooltip.tsx";

const INPUT_MAX_HEIGHT = 200;

type Mention = { start: number; end: number; query: string };

/** `@kata` yang sedang diketik tepat sebelum kursor. */
function mentionBefore(text: string, caret: number): Mention | undefined {
  const match = /(^|\s)@([\w/]*)$/.exec(text.slice(0, caret));
  if (!match) return undefined;
  const start = caret - match[2]!.length - 1;
  return { start, end: caret, query: match[2]! };
}

/**
 * Kotak chat utama: strip di puncak (`strips`: oper, rujukan temuan), chip lampiran, kotak ketik dengan sebutan
 * `@bot`, lalu toolbar — lampiran dan `toolbarLeft` (bot, mode, URL uji) di kiri, `toolbarRight` (mesin +
 * model) dan tombol kirim di kanan. Di bawah kartu: petunjuk di kiri, `footerRight` (pemakaian) di kanan. Status (teks, lampiran, kirim)
 * dipegang pemanggilnya — chat tugas menyimpan draf di server, chat tugas baru di browser.
 */
export function ComposerCard({
  roles,
  onMention,
  playbooks,
  onSelectPlaybook,
  text,
  onText,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  strips,
  toolbarLeft,
  toolbarRight,
  canSend,
  canSubmit,
  sending = false,
  onSend,
  placeholder,
  sendLabel = "Kirim",
  sendText,
  sendTitle,
  hint,
  footerRight,
  inputRef,
}: {
  roles: RoleInfo[];
  onMention: (role: RoleId) => void;
  playbooks?: Playbook[];
  onSelectPlaybook?: (playbook: Playbook) => void;
  text: string;
  onText: (value: string) => void;
  attachments: ComposerAttachment[];
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (key: string) => void;
  strips?: ReactNode;
  toolbarLeft?: ReactNode;
  toolbarRight?: ReactNode;
  canSend: boolean;
  canSubmit: boolean;
  /** Pesan sedang dikirim: tombol kirim berputar dan kotak ketik hanya-baca (fokus tetap di sana). */
  sending?: boolean;
  onSend: () => void;
  placeholder: string;
  sendLabel?: string;
  /** Tombol kirim jadi pil bertulisan (mis. "Oper") alih-alih ikon panah. */
  sendText?: string;
  sendTitle?: string;
  /** Baris kecil di bawah kartu; bawaannya petunjuk keyboard. */
  hint?: ReactNode;
  /** Sisi kanan baris di bawah kartu, mis. pemakaian konteks dan biaya. */
  footerRight?: ReactNode;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const ownInput = useRef<HTMLTextAreaElement>(null);
  const input = inputRef ?? ownInput;
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [mention, setMention] = useState<Mention>();
  const [slash, setSlash] = useState<SlashMatch>();
  const [active, setActive] = useState(0);
  const caretAfter = useRef<number | undefined>(undefined);
  // WebKitGTK di desktop Linux bisa menelan Ctrl+V tanpa memicu `onPaste` saat clipboard hanya berisi gambar.
  const pasteHandled = useRef(false);
  const pasteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(pasteTimer.current), []);

  const matches = useMemo(() => {
    if (!mention) return [];
    const key = roleKey(mention.query);
    return roles.filter((role) => roleKey(role.id).startsWith(key) || roleKey(role.title).startsWith(key));
  }, [mention, roles]);
  const playbookMatches = useMemo(() => {
    if (!slash || !playbooks || playbooks.length === 0) return [];
    return filterPlaybooks(playbooks, slash.query).slice(0, 8);
  }, [slash, playbooks]);
  const mentionOpen = Boolean(mention) && matches.length > 0;
  const slashOpen = !mentionOpen && Boolean(slash) && playbookMatches.length > 0;
  const listOpen = mentionOpen || slashOpen;

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`;
    el.style.overflowY = el.scrollHeight > INPUT_MAX_HEIGHT ? "auto" : "hidden";
    if (caretAfter.current !== undefined) {
      el.setSelectionRange(caretAfter.current, caretAfter.current);
      caretAfter.current = undefined;
    }
  }, [text]);

  /** Token `@…` dibuang dari teks; bot yang disebut jadi bot tujuan. */
  const pick = (role: RoleId, at: Mention, value = text) => {
    const before = value.slice(0, at.start);
    const after = value.slice(at.end).replace(/^[^\S\n]+/, "");
    caretAfter.current = before.length;
    onText(before + after);
    onMention(role);
    setMention(undefined);
  };

  /** Token `/slug` diganti prompt playbook, bot awal & pipeline ikut terpasang. */
  const pickPlaybook = (playbook: Playbook, at: SlashMatch, value = text) => {
    const applied = applySlashPlaybook(value, at, playbook);
    caretAfter.current = applied.caret;
    onText(applied.text);
    if (playbook.role) onMention(playbook.role);
    onSelectPlaybook?.(playbook);
    setSlash(undefined);
  };

  const track = (value: string, caret: number) => {
    const nextMention = mentionBefore(value, caret);
    setMention(nextMention);
    if (nextMention) {
      setSlash(undefined);
      if (nextMention.query !== mention?.query) setActive(0);
      return;
    }
    const nextSlash = playbooks && playbooks.length > 0 ? slashBefore(value, caret) : undefined;
    setSlash(nextSlash);
    if (nextSlash?.query !== slash?.query) setActive(0);
  };

  const onChange = (value: string, caret: number) => {
    // `@qa` lalu spasi: bot dipilih seperti memilih dari daftar.
    const typed = value.slice(caret - 1, caret);
    if (/\s/.test(typed)) {
      const done = mentionBefore(value, caret - 1);
      const role = done ? roleByMention(roles, done.query) : undefined;
      if (done && role) {
        pick(role.id, { ...done, end: caret }, value);
        return;
      }
    }
    onText(value);
    track(value, caret);
  };

  const hasFiles = (event: React.DragEvent) => event.dataTransfer.types.includes("Files");
  const listId = "composer-mentions";

  return (
    <div>
      <div
        data-composer
        onDragOver={(e) => {
          if (!canSend || !hasFiles(e)) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          // Pindah ke elemen anak juga memicu dragleave; hanya keluar sungguhan yang dihitung.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          if (!canSend || !hasFiles(e)) return;
          e.preventDefault();
          setDragging(false);
          onAddFiles([...e.dataTransfer.files]);
        }}
        className={`relative rounded-2xl border bg-raised shadow-lg shadow-black/10 transition-colors focus-within:border-line-strong ${
          dragging ? "border-accent ring-2 ring-accent/30" : "border-line"
        } ${canSend ? "" : "opacity-60"}`}
      >
        {strips && <div className="overflow-hidden rounded-t-2xl">{strips}</div>}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3.5 pt-3" aria-label="Lampiran">
            {attachments.map((item) =>
              item.state === "ready" ? (
                <span
                  key={item.key}
                  data-attachment-chip={item.key}
                  className="group relative flex items-center gap-2 rounded-[10px] border border-line bg-panel py-1 pl-1 pr-7 text-xs text-ink"
                >
                  {item.image && item.preview ? (
                    <img src={item.preview} alt="" className="h-9 w-9 rounded-md object-cover" />
                  ) : (
                    <span className="flex h-9 w-9 items-center justify-center rounded-md bg-hover text-muted">
                      <PaperclipIcon />
                    </span>
                  )}
                  <span className="max-w-[160px] truncate">{item.name}</span>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(item.key)}
                    aria-label={`Hapus lampiran ${item.name}`}
                    title="Hapus lampiran"
                    className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:bg-hover hover:text-ink"
                  >
                    ×
                  </button>
                </span>
              ) : (
                <span
                  key={item.key}
                  data-attachment-upload={item.state === "error" ? "error" : "pending"}
                  className={`relative flex items-center gap-2 rounded-[10px] border py-1 pl-2 pr-7 text-xs ${
                    item.state === "error" ? "border-line bg-tag-red text-tag-red-ink" : "border-line bg-panel text-muted"
                  }`}
                >
                  <span className="max-w-[160px] truncate">{item.name}</span>
                  <span>{item.state === "error" ? `gagal: ${item.error}` : "mengunggah…"}</span>
                  {item.state === "error" && (
                    <button
                      type="button"
                      onClick={() => onRemoveAttachment(item.key)}
                      aria-label="Tutup"
                      className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full hover:bg-hover"
                    >
                      ×
                    </button>
                  )}
                </span>
              ),
            )}
          </div>
        )}

        {mentionOpen && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Sebut bot"
            className="absolute bottom-full left-3 z-30 mb-2 w-[360px] max-w-[calc(100%-1.5rem)] rounded-xl border border-line-strong bg-raised p-1.5 shadow-2xl"
          >
            <li role="presentation" className="px-2 pb-1 pt-1 text-[10px] font-semibold text-faint">
              Sebut bot
            </li>
            {matches.map((role, index) => (
              <li
                key={role.id}
                id={`${listId}-${role.id}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(e) => {
                  // Jangan sampai kotak ketik kehilangan fokus sebelum bot terpilih.
                  e.preventDefault();
                  if (mention) pick(role.id, mention);
                }}
                onMouseEnter={() => setActive(index)}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 ${index === active ? "bg-hover" : ""}`}
              >
                <RoleAvatar role={role.id} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold text-ink">{role.title}</span>
                  {role.blurb && <span className="block truncate text-[11px] text-muted">{role.blurb}</span>}
                </span>
                <span className="shrink-0 text-[11px] text-faint">@{role.id}</span>
              </li>
            ))}
          </ul>
        )}

        {slashOpen && (
          <ul
            id={listId}
            role="listbox"
            aria-label="Playbook dan template"
            className="absolute bottom-full left-3 z-30 mb-2 max-h-72 w-[420px] max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-line-strong bg-raised p-1.5 shadow-2xl"
          >
            <li role="presentation" className="px-2 pb-1 pt-1 text-[10px] font-semibold text-faint">
              Playbook &amp; template
            </li>
            {playbookMatches.map((pb, index) => (
              <li
                key={pb.id}
                id={`${listId}-${pb.slug}`}
                role="option"
                aria-selected={index === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (slash) pickPlaybook(pb, slash);
                }}
                onMouseEnter={() => setActive(index)}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 ${index === active ? "bg-hover" : ""}`}
              >
                <span className="mt-0.5 shrink-0 rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                  /{pb.slug}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-semibold text-ink">{pb.title}</span>
                    {pb.role && (
                      <span className="shrink-0 rounded bg-tag-blue px-1 py-px text-[10px] text-tag-blue-ink">
                        {ROLE_SHORT[pb.role]}
                      </span>
                    )}
                  </span>
                  {pb.pipeline && pb.pipeline.length >= 2 ? (
                    <span className="mt-0.5 block truncate text-[10.5px] text-accent-ink">
                      Alur: {formatPipelineChain(pb.pipeline)}
                    </span>
                  ) : pb.description ? (
                    <span className="mt-0.5 block truncate text-[11px] text-muted">{pb.description}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}

        <textarea
          ref={input}
          value={text}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onSelect={(e) => {
            const el = e.currentTarget;
            if (el.selectionStart === el.selectionEnd) track(el.value, el.selectionStart);
            else {
              setMention(undefined);
              setSlash(undefined);
            }
          }}
          onBlur={() => {
            setMention(undefined);
            setSlash(undefined);
          }}
          onKeyDown={(e) => {
            if (mentionOpen && mention) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActive((index) => (index + step + matches.length) % matches.length);
                return;
              }
              if ((e.key === "Enter" && !e.nativeEvent.isComposing) || e.key === "Tab") {
                e.preventDefault();
                pick(matches[Math.min(active, matches.length - 1)]!.id, mention);
                return;
              }
              if (e.key === "Escape") {
                // Esc hanya menutup daftar bot, bukan panel atau dialog di belakangnya.
                e.preventDefault();
                e.stopPropagation();
                setMention(undefined);
                return;
              }
            }
            if (slashOpen && slash) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                setActive((index) => (index + step + playbookMatches.length) % playbookMatches.length);
                return;
              }
              if ((e.key === "Enter" && !e.nativeEvent.isComposing) || e.key === "Tab") {
                e.preventDefault();
                pickPlaybook(playbookMatches[Math.min(active, playbookMatches.length - 1)]!, slash);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setSlash(undefined);
                return;
              }
            }
            // Enter saat IME masih merangkai kata hanya memilih kata, bukan mengirim.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              onSend();
              return;
            }
            // Cadangan untuk WebKitGTK desktop: kalau Ctrl/Cmd+V tidak memicu event paste sama sekali
            // (khas clipboard hanya gambar tanpa text/plain), baca gambar lewat jembatan native / Clipboard API.
            if (canSend && !sending && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v") {
              pasteHandled.current = false;
              clearTimeout(pasteTimer.current);
              pasteTimer.current = setTimeout(() => {
                if (pasteHandled.current) return;
                void readImageFromClipboard().then((file) => {
                  if (file) onAddFiles([file]);
                });
              }, 50);
            }
          }}
          onPaste={(e) => {
            pasteHandled.current = true;
            clearTimeout(pasteTimer.current);
            // Screenshot atau berkas dari clipboard jadi lampiran; teks biasa ditempel seperti biasa.
            const files = extractClipboardFiles(e.clipboardData);
            if (files.length > 0) {
              e.preventDefault();
              onAddFiles(files);
              return;
            }
            if (shouldFallbackToNativePaste(e.clipboardData)) {
              void readImageFromClipboard().then((file) => {
                if (file) onAddFiles([file]);
              });
            }
          }}
          rows={1}
          disabled={!canSend}
          readOnly={sending}
          aria-label="Arahan untuk agen"
          aria-controls={listOpen ? listId : undefined}
          aria-activedescendant={
            mentionOpen
              ? `${listId}-${matches[active]?.id}`
              : slashOpen
                ? `${listId}-${playbookMatches[active]?.slug}`
                : undefined
          }
          aria-autocomplete="list"
          placeholder={placeholder}
          className="block min-h-[56px] w-full resize-none bg-transparent px-[18px] pb-2 pt-4 text-[15px] leading-relaxed text-ink outline-none placeholder:text-faint"
        />

        <div data-composer-toolbar className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) onAddFiles([...e.target.files]);
                // Memilih berkas yang sama lagi tetap memicu onChange.
                e.target.value = "";
              }}
            />
            <Tooltip label="Lampirkan berkas (atau tempel / seret ke sini)">
              <button
                type="button"
                onClick={() => picker.current?.click()}
                disabled={!canSend}
                aria-label="Lampirkan berkas"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink disabled:text-faint disabled:hover:bg-transparent"
              >
                <PaperclipIcon />
              </button>
            </Tooltip>
            {toolbarLeft}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {toolbarRight}
            <Tooltip label={sending ? "Mengirim…" : (sendTitle ?? sendLabel)}>
              <Button
                shape="pill"
                onClick={onSend}
                disabled={!canSubmit}
                aria-label={sendLabel}
                aria-busy={sending || undefined}
                className={`h-8 disabled:opacity-100 ${
                  sending ? "disabled:bg-hover disabled:text-ink" : "disabled:bg-hover disabled:text-faint"
                } ${sendText ? "pl-3.5 pr-3 text-[13px] font-semibold" : "w-8"}`}
              >
                {sending ? (
                  <>
                    {sendText}
                    <SpinnerIcon className="h-4 w-4" />
                  </>
                ) : sendText ? (
                  <>
                    {sendText}
                    <ArrowRightIcon className="h-4 w-4" />
                  </>
                ) : (
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="h-4 w-4">
                    <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
      <div data-composer-footer className="mt-1.5 flex min-h-5 items-center justify-between gap-4 px-3 text-[11px] text-faint">
        <p className="min-w-0 truncate">
          {hint ?? (canSend ? "Enter kirim · Shift+Enter baris baru · tempel atau seret berkas" : "")}
        </p>
        {footerRight && <div className="flex shrink-0 items-center gap-2">{footerRight}</div>}
      </div>
    </div>
  );
}
