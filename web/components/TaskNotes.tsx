import { memo, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api.ts";
import { MarkdownEditor, editorViewOf, type EditorView } from "./MarkdownEditor.tsx";

const NOTE = "Catatan pribadi untuk tugas ini. Tidak pernah dikirim ke bot.";

/** Jeda setelah ketikan terakhir sebelum catatan dikirim ke server. */
const AUTOSAVE_DELAY_MS = 1_200;

/**
 * Catatan satu tugas. Berbeda dengan konteks project yang dibuka khusus untuk
 * disunting, catatan ditulis sambil berpindah-pindah tab — jadi tidak ada tombol Simpan:
 * draf dikirim sebentar setelah ketikan berhenti, dan sisanya ikut terkirim saat
 * komponen ditinggalkan atau halaman ditutup.
 */
/** Batas body `fetch(..., { keepalive })` di browser 64 KiB; di atas itu fetch-nya langsung gagal. */
const KEEPALIVE_MAX_BYTES = 60_000;

export const TaskNotes = memo(function TaskNotes({ taskId, onSaved }: { taskId: string; onSaved: () => void }) {
  const [text, setText] = useState<string>();
  const [search, setSearch] = useSearchParams();
  const view = editorViewOf(search.get("view"));
  const timer = useRef<number | undefined>(undefined);
  /** Teks terakhir yang sudah sampai ke server; dibandingkan saat menyimpan otomatis. */
  const pending = useRef<{ taskId: string; saved: string; draft: string }>({ taskId, saved: "", draft: "" });
  // onSaved milik render terbaru — cleanup effect di bawah tidak boleh memakai versi render pertama.
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  useEffect(() => {
    let active = true;
    // Pindah tugas: draf tugas sebelumnya disimpan dulu sebelum ref-nya ditimpa.
    if (pending.current.taskId !== taskId) flush(true);
    setText(undefined);
    void api.taskNotes(taskId).then((data) => {
      if (!active) return;
      setText(data.text);
      pending.current = { taskId, saved: data.text, draft: data.text };
    });
    return () => {
      active = false;
    };
  }, [taskId]);

  // Satu jalur simpan untuk tombol, perpindahan tab, dan penutupan halaman.
  const flush = (keepalive = false) => {
    window.clearTimeout(timer.current);
    const { taskId: id, saved, draft } = pending.current;
    if (draft === saved) return;
    const body = JSON.stringify({ text: draft });
    // Catatan besar dikirim tanpa keepalive: kalau halaman ditutup, permintaannya bisa terputus,
    // tapi dengan keepalive ia pasti gagal (dulu hilang diam-diam).
    const small = new Blob([body]).size <= KEEPALIVE_MAX_BYTES;
    void fetch(`/api/tasks/${encodeURIComponent(id)}/notes`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
      keepalive: keepalive && small,
    })
      .then((response) => {
        if (!response.ok) return;
        // Baru dianggap tersimpan setelah server menerimanya; gagal → dicoba lagi di flush berikutnya.
        // Penyimpanan yang lebih baru (atau pindah tugas) tidak boleh ditimpa jawaban yang lebih lama.
        if (pending.current.taskId === id && pending.current.saved === saved) pending.current.saved = draft;
        onSavedRef.current();
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flush(true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      flush(true);
    };
  }, []);

  const setView = (next: EditorView) => {
    const params = new URLSearchParams(search);
    params.set("view", next);
    setSearch(params, { replace: true });
  };

  if (text === undefined) return <p className="p-6 text-sm text-faint">Memuat catatan…</p>;

  return (
    <div className="h-full overflow-y-auto px-6 py-6">
      <MarkdownEditor
        ariaLabel="Catatan tugas"
        value={text}
        view={view}
        onView={setView}
        note={NOTE}
        autosave
        onDraft={(draft) => {
          pending.current.draft = draft;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => flush(), AUTOSAVE_DELAY_MS);
        }}
      />
    </div>
  );
});
