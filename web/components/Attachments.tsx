import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, docRawUrl, type DocContent, type DocInfo } from "../api.ts";
import { fileName, formatFileSize, groupByFolder } from "../lib/attachments.ts";
import { renderMarkdown } from "../markdown.ts";
import { buttonClass } from "./Button.tsx";
import { DownloadIcon } from "./report/ExportMenu.tsx";
import { TabTools } from "./TabTools.tsx";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

/** Berkas s.d. 512 KB di-parse sekali per isi, bukan setiap kali induknya render (mis. saat agen streaming). */
const MarkdownDoc = memo(function MarkdownDoc({ text, taskId }: { text: string; taskId: string }) {
  const html = useMemo(() => renderMarkdown(text, taskId), [text, taskId]);
  return <div className="markdown max-w-[720px] text-[15px]" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Lampiran tugas: berkas teks di folder tugas selain report.md dan gambar bukti. */
export const Attachments = memo(function Attachments({ taskId, docs }: { taskId: string; docs: DocInfo[] }) {
  const [content, setContent] = useState<DocContent>();
  const [error, setError] = useState<string>();
  // Pindah-pindah berkas tidak perlu memanggil server lagi.
  const cache = useRef(new Map<string, DocContent>());

  // Berkas yang sedang dibaca ikut di alamat (`?doc=`), jadi refresh tidak melempar
  // Anda balik ke berkas pertama dan satu lampiran bisa ditunjuk lewat tautan.
  const [search, setSearch] = useSearchParams();
  const fromUrl = search.get("doc");
  const selected = docs.some((doc) => doc.path === fromUrl) ? (fromUrl as string) : docs[0]?.path;

  const select = (path: string) => {
    const next = new URLSearchParams(search);
    next.set("doc", path);
    // Membaca sepuluh lampiran tidak boleh jadi sepuluh langkah Back.
    setSearch(next, { replace: true });
  };

  useEffect(() => {
    cache.current = new Map();
  }, [taskId]);

  useEffect(() => {
    if (!selected) {
      setContent(undefined);
      return;
    }
    const cached = cache.current.get(selected);
    setError(undefined);
    setContent(cached);
    if (cached) return;
    let active = true;
    void api
      .taskDoc(taskId, selected)
      .then((fresh) => {
        cache.current.set(selected, fresh);
        if (active) setContent(fresh);
      })
      .catch((cause: Error) => active && setError(cause.message));
    return () => {
      active = false;
    };
  }, [taskId, selected]);

  if (docs.length === 0) {
    return (
      <div className="h-full overflow-y-auto px-6 py-8">
        <p className="mx-auto max-w-[720px] text-sm leading-relaxed text-muted">
          Tugas ini belum punya lampiran. Berkas apa pun selain `report.md` dan gambar bukti yang ditulis agen ke folder
          tugas akan muncul di sini.
        </p>
      </div>
    );
  }

  const isMarkdown = selected?.toLowerCase().endsWith(".md") ?? false;
  const current = docs.find((doc) => doc.path === selected);

  return (
    <div className="flex h-full min-h-0">
      {selected && (
        <TabTools>
          <a
            href={docRawUrl(taskId, selected)}
            title={`Unduh ${fileName(selected)}`}
            className={buttonClass({ variant: "ghost", size: "xs", className: "text-[13px]" })}
          >
            <DownloadIcon />
            Unduh
          </a>
        </TabTools>
      )}

      <aside aria-label="Daftar lampiran" className="w-80 shrink-0 overflow-y-auto border-r border-line p-2">
        {groupByFolder(docs).map((group) => (
          <div key={group.folder || "."} className="mb-3">
            {group.folder && (
              <h3 title={group.folder} className="truncate px-2 pb-1.5 pt-2 text-xs font-medium text-faint">
                {group.folder}
              </h3>
            )}
            {group.docs.map((doc) => (
              <button
                key={doc.path}
                type="button"
                aria-current={selected === doc.path ? "true" : undefined}
                title={`${doc.path} · ${formatDate(doc.mtime)}`}
                onClick={() => select(doc.path)}
                className={`flex h-9 w-full items-center gap-3 rounded-lg px-2 text-left text-ink ${
                  selected === doc.path ? "bg-hover font-medium" : "hover:bg-hover/60"
                }`}
              >
                <span className="min-w-0 flex-1 truncate text-[13px]">{fileName(doc.path)}</span>
                <span className="shrink-0 text-xs font-normal tabular-nums text-faint">{formatFileSize(doc.size)}</span>
              </button>
            ))}
          </div>
        ))}
      </aside>

      <section aria-label="Pratinjau lampiran" className="min-w-0 flex-1 overflow-y-auto px-6 pb-8">
        <div className="flex min-h-14 items-center gap-3 py-3">
          <h2 title={selected} className="min-w-0 truncate font-mono text-[13px] font-medium text-ink">
            {selected}
          </h2>
          {current && (
            <span className="shrink-0 text-xs text-faint">
              {formatFileSize(current.size)} · {formatDate(current.mtime)}
            </span>
          )}
        </div>

        {error && <p className="rounded-lg bg-tag-red p-3 text-sm text-tag-red-ink">{error}</p>}
        {!error && !content && <p className="text-sm text-faint">Memuat…</p>}
        {content?.binary && (
          <p className="rounded-lg border border-line bg-sunken px-4 py-10 text-center text-sm text-muted">
            Bukan berkas teks — pakai tombol Unduh untuk membukanya di luar aplikasi.
          </p>
        )}
        {content?.truncated && (
          <p className="mb-3 rounded-lg bg-tag-yellow px-3 py-2 text-xs text-tag-yellow-ink">
            Hanya 512 KB pertama yang ditampilkan — unduh untuk versi penuh.
          </p>
        )}
        {content?.text !== undefined &&
          (isMarkdown ? (
            <MarkdownDoc text={content.text} taskId={taskId} />
          ) : (
            <pre className="overflow-x-auto rounded-lg border border-line bg-sunken p-4 font-mono text-xs leading-relaxed text-ink">
              {content.text}
            </pre>
          ))}
      </section>
    </div>
  );
});
