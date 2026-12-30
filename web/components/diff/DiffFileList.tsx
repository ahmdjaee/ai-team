import { diffFileDetail, diffStatusNote, type DiffStatusNote } from "../../lib/diff-list.ts";
import type { DiffFileMeta } from "../../lib/splitDiff.ts";
import { splitPath, STATUS_BADGE } from "./status.ts";

const NOTE_CLASS: Record<DiffStatusNote["tone"], string> = {
  green: "text-tag-green-ink",
  red: "text-tag-red-ink",
  blue: "text-tag-blue-ink",
};

function Counts({ entry }: { entry: DiffFileMeta }) {
  return (
    <span className="shrink-0 font-mono text-[11px]">
      {entry.additions > 0 && <span className="text-tag-green-ink">+{entry.additions}</span>}
      {entry.additions > 0 && entry.deletions > 0 && " "}
      {entry.deletions > 0 && <span className="text-tag-red-ink">−{entry.deletions}</span>}
    </span>
  );
}

/** Daftar berkas dua tingkat di layar lebar; di layar sempit diganti dropdown (lihat Diff.tsx). */
export function DiffFileList({
  files,
  active,
  onSelect,
}: {
  files: DiffFileMeta[];
  active: string | undefined;
  onSelect: (key: string) => void;
}) {
  return (
    <nav aria-label="Daftar file berubah" className="flex flex-col gap-0.5">
      {files.map((entry) => {
        const { name, dir } = splitPath(entry.path);
        const note = diffStatusNote(entry.status);
        const isActive = entry.key === active;
        return (
          <button
            key={entry.key}
            type="button"
            onClick={() => onSelect(entry.key)}
            aria-current={isActive ? "true" : undefined}
            title={`${entry.path} · ${STATUS_BADGE[entry.status].title}`}
            className={`block w-full rounded-lg px-2 py-2 text-left ${isActive ? "bg-hover" : "hover:bg-hover/60"}`}
          >
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{name}</span>
              <Counts entry={entry} />
            </span>
            <span className="mt-0.5 flex min-h-4 items-baseline gap-2 text-[11px]">
              <span className="min-w-0 flex-1 truncate text-faint">{diffFileDetail(dir, entry.source)}</span>
              {note && <span className={`shrink-0 ${NOTE_CLASS[note.tone]}`}>{note.text}</span>}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
