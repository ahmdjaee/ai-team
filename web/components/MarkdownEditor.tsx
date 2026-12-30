import { useEffect, useRef, useState } from "react";
import type { EditorView } from "../lib/editor-view.ts";
import { lineCount, lineEndingOf, withLineEnding } from "../lib/markdown-blocks.ts";
import { Button } from "./Button.tsx";
import { Segmented } from "./report/Segmented.tsx";
import { TabTools } from "./TabTools.tsx";

export { editorViewOf, type EditorView } from "../lib/editor-view.ts";

type RichModule = typeof import("./markdown/RichEditor.tsx");
// TipTap hanya diunduh saat ada editor Markdown yang dibuka.
const loadRich = (): Promise<RichModule> => import("./markdown/RichEditor.tsx");

const RAW_ONLY_NOTE =
  "Dokumen ini hanya bisa disunting di Raw. Ada penulisan (misalnya gambar, HTML, atau entitas) yang akan berubah kalau ditulis ulang oleh Editor.";

const LOAD_FAILED_NOTE = "Editor belum bisa dimuat, jadi dokumen dibuka di Raw. Muat ulang halaman untuk mencoba lagi.";

const RAW_TEXT = "font-mono text-xs leading-[26px]";

/** Sumber Markdown apa adanya, dengan nomor baris. Tingginya mengikuti isi; yang menggulir adalah pembungkusnya. */
function RawEditor({ value, onChange, ariaLabel }: { value: string; onChange: (text: string) => void; ariaLabel: string }) {
  const lines = value.split("\n");
  return (
    <div className="relative min-h-56">
      {/* Bayangan teks: memberi tinggi pada kotak dan menaruh nomor di awal tiap baris, termasuk baris yang melipat. */}
      <div aria-hidden="true" className={`whitespace-pre-wrap break-words pl-12 [overflow-wrap:anywhere] ${RAW_TEXT}`}>
        {lines.map((line, index) => (
          <div key={index} className="relative">
            <span className="absolute -left-12 w-8 select-none text-right tabular-nums text-faint">{index + 1}</span>
            <span className="invisible">{line || "\u200b"}</span>
          </div>
        ))}
      </div>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={ariaLabel}
        spellCheck={false}
        data-lines={lineCount(value)}
        className={`absolute inset-0 size-full resize-none overflow-hidden whitespace-pre-wrap break-words bg-transparent pl-12 text-ink outline-none [overflow-wrap:anywhere] ${RAW_TEXT}`}
      />
    </div>
  );
}

/**
 * Editor Markdown dengan dua mode: **Editor** (langsung jadi, menu `/`) dan **Raw** (sumber apa adanya).
 *
 * ```tsx
 * <MarkdownEditor
 *   ariaLabel="Memori global"
 *   value={text}
 *   view={view}
 *   onView={setView}
 *   note="Dibaca semua bot di semua project."
 *   onSave={async (next) => (await api.saveMemory(next)).text}
 * />
 * ```
 *
 * - Saklar Editor | Raw, penanda "belum disimpan", dan tombol Simpan dirender lewat `TabTools`, jadi muncul di baris alat
 *   halaman yang punya `TabToolsProvider`.
 * - `onSave` kosong berarti penyimpanan diurus pemanggil lewat `onDraft` (mis. form Pengaturan); tombol Simpan tidak
 *   ditampilkan. `autosave` menampilkan "Tersimpan otomatis" sebagai gantinya.
 * - `variant="box"` membungkus editor dengan kotak bergaris untuk dipakai di dalam form.
 * - Pengaman isi: dokumen yang akan berubah kalau ditulis ulang (lihat `isRichSafe`) hanya dibuka di Raw. Membuka
 *   dokumen di Editor tidak pernah mengubah teksnya; teks baru ditulis ulang setelah Anda menyunting.
 */
export function MarkdownEditor({
  value,
  view,
  onView,
  onSave,
  onDraft,
  autosave = false,
  note,
  footer,
  variant = "page",
  ariaLabel,
  placeholder,
}: {
  value: string;
  view: EditorView;
  onView: (view: EditorView) => void;
  onSave?: (text: string) => Promise<string>;
  /** Dipanggil setiap teks berubah. */
  onDraft?: (text: string) => void;
  autosave?: boolean;
  /** Kalimat penjelasan di atas isi. */
  note?: string;
  /** Kalimat kecil di bawah isi. */
  footer?: string;
  variant?: "page" | "box";
  ariaLabel: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  const [saved, setSaved] = useState(value);
  const [saving, setSaving] = useState(false);
  /** Naik setiap isi diganti dari luar atau dari mode Raw, supaya editor rich dipasang ulang dengan isi itu. */
  const [epoch, setEpoch] = useState(0);
  const [rich, setRich] = useState<RichModule>();
  /** Kode editor gagal diunduh, mis. app dirilis ulang saat halaman ini terbuka. Raw tetap bisa dipakai. */
  const [loadFailed, setLoadFailed] = useState(false);
  /** `true`: isi sekarang tidak aman ditulis ulang, jadi tetap di Raw. */
  const [rawOnly, setRawOnly] = useState(false);
  const textRef = useRef(value);

  useEffect(() => {
    let active = true;
    loadRich().then(
      (module) => active && setRich(module),
      () => active && setLoadFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  // Isi baru dari pemanggil (ganti tugas, ganti bot, hasil simpan). Ketikan sendiri yang dipantulkan balik lewat
  // `onDraft` → `value` tidak dihitung, supaya kursor tidak melompat.
  useEffect(() => {
    setSaved(value);
    if (value === textRef.current) return;
    textRef.current = value;
    setText(value);
    setEpoch((current) => current + 1);
  }, [value]);

  // Pengaman isi diperiksa untuk isi yang datang dari luar, bukan di setiap ketikan.
  useEffect(() => {
    if (rich) setRawOnly(!rich.isRichSafe(textRef.current));
  }, [rich, epoch]);

  const shown: EditorView = rawOnly || loadFailed ? "raw" : view;
  const rawNote = rawOnly ? RAW_ONLY_NOTE : loadFailed ? LOAD_FAILED_NOTE : undefined;
  const dirty = text !== saved;

  // Kotak teks dan editor sama-sama bekerja dengan LF; akhir baris berkas asalnya dikembalikan di sini.
  const edit = (typed: string) => {
    const next = withLineEnding(typed, lineEndingOf(saved));
    textRef.current = next;
    setText(next);
    onDraft?.(next);
  };

  const choose = (next: EditorView) => {
    if (next === shown) return;
    if (next === "raw") {
      onView("raw");
      return;
    }
    // Isi mungkin sudah diubah di Raw: periksa lagi sebelum diserahkan ke editor rich.
    if (rich && !rich.isRichSafe(textRef.current)) {
      setRawOnly(true);
      return;
    }
    setRawOnly(false);
    setEpoch((current) => current + 1);
    onView("editor");
  };

  const save = async () => {
    if (!onSave) return;
    setSaving(true);
    try {
      const sent = textRef.current;
      const next = await onSave(sent);
      setSaved(next);
      // Server boleh merapikan teks. Editor hanya dipasang ulang kalau isinya memang berbeda dan belum diketik lagi.
      if (textRef.current === sent && next !== sent) {
        textRef.current = next;
        setText(next);
        if (next.trim() !== sent.trim()) setEpoch((current) => current + 1);
      }
    } catch (error) {
      alert((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // Klik di area kosong (di bawah atau di samping dokumen) menaruh kursor di baris terakhir, seperti di editor dokumen.
  const focusEnd = useRef<(() => void) | undefined>(undefined);
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const own = surface.current;
    // Varian halaman: area kosongnya milik wadah gulir di luar komponen ini.
    const outer = variant === "page" ? own?.parentElement : undefined;
    if (!own) return;
    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0 || !focusEnd.current) return;
      if (event.target !== own && event.target !== outer) return;
      event.preventDefault();
      focusEnd.current();
    };
    own.addEventListener("mousedown", onMouseDown);
    outer?.addEventListener("mousedown", onMouseDown);
    return () => {
      own.removeEventListener("mousedown", onMouseDown);
      outer?.removeEventListener("mousedown", onMouseDown);
    };
  }, [variant]);

  const body =
    shown === "raw" ? (
      <RawEditor value={withLineEnding(text, "\n")} onChange={edit} ariaLabel={`${ariaLabel} (Markdown)`} />
    ) : !rich ? (
      <p className="text-xs text-faint">Memuat editor…</p>
    ) : (
      <rich.RichEditor key={epoch} initial={text} onChange={edit} ariaLabel={ariaLabel} placeholder={placeholder} focusEnd={focusEnd} />
    );

  return (
    <>
      <TabTools
        end={
          (onSave || autosave) && (
            <div data-markdown-tools className="flex items-center gap-2.5">
              {onSave && dirty && (
                <span className="shrink-0 rounded-md bg-tag-yellow px-2 py-0.5 text-[11px] font-medium text-tag-yellow-ink">
                  Belum disimpan
                </span>
              )}
              {autosave && <span className="shrink-0 text-[11px] text-muted">Tersimpan otomatis</span>}
              {onSave && !autosave && (
                <Button size="xs" variant={dirty ? "primary" : "secondary"} onClick={() => void save()} disabled={saving || !dirty}>
                  {saving ? "Menyimpan…" : dirty ? "Simpan" : "Tersimpan"}
                </Button>
              )}
            </div>
          )
        }
      >
        <Segmented
          ariaLabel="Mode editor"
          value={shown}
          onChange={choose}
          options={[
            { value: "editor", label: "Editor", title: rawNote },
            { value: "raw", label: "Raw" },
          ]}
        />
      </TabTools>

      {variant === "box" ? (
        <div
          ref={surface}
          data-markdown-view={shown}
          className="md-box max-h-[26rem] overflow-y-auto rounded-lg border border-line-strong bg-raised px-3.5 py-2.5 focus-within:border-accent"
        >
          {rawNote && <p className="mb-2 text-[11px] leading-5 text-muted">{rawNote}</p>}
          {body}
        </div>
      ) : (
        <div ref={surface} data-markdown-view={shown} className="mx-auto w-full max-w-[720px]">
          {note && <p className="mb-5 text-xs leading-5 text-muted">{note}</p>}
          {rawNote && <p className="mb-5 rounded-lg bg-sunken px-3 py-2 text-xs leading-5 text-muted">{rawNote}</p>}
          {body}
          {footer && <p className="mt-8 text-xs leading-5 text-muted">{footer}</p>}
        </div>
      )}
    </>
  );
}
