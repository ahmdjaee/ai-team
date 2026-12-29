import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api.ts";
import { MarkdownEditor, editorViewOf, type EditorView } from "./MarkdownEditor.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { TabToolsProvider } from "./TabTools.tsx";

export function Memory() {
  const [text, setText] = useState<string>();
  const [search, setSearch] = useSearchParams();
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const view = editorViewOf(search.get("view"));

  useEffect(() => {
    void api.memory().then((data) => setText(data.text));
  }, []);

  const setView = (next: EditorView) => {
    const params = new URLSearchParams(search);
    params.set("view", next);
    setSearch(params, { replace: true });
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Memori" />
      {/* Halaman ini tanpa tab, jadi baris 40 px di bawah judul memuat keterangan dan alat editor. */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line pl-6 pr-4">
        <p className="min-w-0 truncate text-[13px] text-muted">Dibaca semua bot di semua project</p>
        <div ref={setTools} className="flex shrink-0 items-center gap-2" />
      </div>
      <TabToolsProvider target={tools}>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
          {text === undefined ? (
            <p className="text-[13px] text-faint">Memuat memori…</p>
          ) : (
            <MarkdownEditor
              ariaLabel="Memori global"
              value={text}
              view={view}
              onView={setView}
              footer="Catatan khusus satu project ada di Project → Memori. Bot juga menulis ke sana lewat tool remember."
              onSave={async (next) => (await api.saveMemory(next)).text}
            />
          )}
        </div>
      </TabToolsProvider>
    </div>
  );
}
