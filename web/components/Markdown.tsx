import { memo, useMemo } from "react";
import { healMarkdownTail, renderMarkdown, splitMarkdownBlocks } from "../markdown.ts";

/** Satu blok markdown; dirender ulang hanya kalau isinya berubah. `contents` supaya margin antarblok tetap seperti satu dokumen. */
const MarkdownBlock = memo(function MarkdownBlock({ source }: { source: string }) {
  const html = useMemo(() => renderMarkdown(source), [source]);
  return <div className="contents" dangerouslySetInnerHTML={{ __html: html }} />;
});

/**
 * Teks bot di chat. Dirender per blok tingkat atas: saat `streaming`, hanya blok terakhir yang berubah tiap flush
 * dan penanda inline yang belum ditutup dirapikan dulu. Tampilan live dan tampilan final identik (opasitas sama,
 * blok sama), jadi pergantian dari teks live ke pesan tersimpan tidak terlihat.
 */
export const Markdown = memo(function Markdown({
  text,
  streaming = false,
  className = "",
}: {
  text: string;
  streaming?: boolean;
  className?: string;
}) {
  const blocks = useMemo(() => splitMarkdownBlocks(text), [text]);
  const lastIndex = blocks.length - 1;
  return (
    <div className={`markdown text-sm ${className}`} data-streaming={streaming || undefined}>
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} source={streaming && index === lastIndex ? healMarkdownTail(block) : block} />
      ))}
    </div>
  );
});
