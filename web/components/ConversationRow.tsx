import type { TaskListItem } from "../api.ts";
import { inboxDate, inboxLine, needsOwner, type InboxLine } from "../lib/inbox.ts";
import { roleShortOf } from "../lib/role-presentation.ts";
import { RoleAvatar } from "./composer/ComposerIcons.tsx";
import { RelativeTime } from "./RelativeTime.tsx";

const LEAD_TONE: Record<NonNullable<InboxLine["lead"]>["tone"], string> = {
  yellow: "text-tag-yellow-ink",
  red: "text-tag-red-ink",
  blue: "text-tag-blue-ink",
};

/**
 * Baris percakapan: siapa (avatar bot), apa (judul dan cuplikan), lalu kapan dan di project mana dalam kolom kanan yang
 * lebarnya tetap, supaya cuplikan semua baris berhenti di garis yang sama. Status baca dan navigasi dari pemanggil.
 */
export function ConversationRow({ task, projectName, isUnread, now, onOpen }: {
  task: TaskListItem;
  projectName?: string;
  isUnread: boolean;
  /** Hari ini (ms), penentu apakah ujung baris menulis umur atau tanggal. */
  now: number;
  onOpen: () => void;
}) {
  const waiting = needsOwner(task);
  const line = inboxLine(task);
  const date = inboxDate(task.updatedAt, now);
  const dot = waiting ? "bg-tag-yellow-ink" : "bg-accent";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center gap-3 rounded-lg px-3 text-left outline-none transition-colors hover:bg-hover/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
    >
      <span title={roleShortOf(task.role)} className="shrink-0">
        <RoleAvatar role={task.role} size="md" />
        <span className="sr-only">{roleShortOf(task.role)}</span>
      </span>
      {/* Garis pemisah mulai dari teks, bukan dari avatar, dan tidak ada di baris pertama tiap bagian. */}
      <span className="flex h-16 min-w-0 flex-1 items-center gap-6 border-t border-line group-first:border-transparent">
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[13px] leading-5 ${isUnread || waiting ? "font-semibold text-ink" : "text-ink"}`}>{task.title}</span>
          <span className="mt-0.5 block truncate text-xs leading-4 text-muted">
            {line.lead && <span className={`font-medium ${LEAD_TONE[line.lead.tone]}`}>{line.lead.text}</span>}
            {line.lead && line.text && " · "}
            {line.text}
          </span>
        </span>
        <span className="w-14 shrink-0 text-right text-[11px] leading-5 text-faint @2xl:w-44">
          <span className="flex items-center justify-end gap-2 tabular-nums">
            {isUnread ? (
              <span role="img" aria-label="Belum dibaca" className={`h-1.5 w-1.5 rounded-full ${dot}`} />
            ) : (
              // "Menunggu jawaban Anda" di baris kedua sudah menyebut keadaannya.
              waiting && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />
            )}
            <span className={isUnread || waiting ? "text-ink" : ""}>{date ?? <RelativeTime value={task.updatedAt} />}</span>
          </span>
          <span className="mt-0.5 hidden truncate leading-4 @2xl:block">
            {projectName ?? task.projectId} · {task.id}
          </span>
        </span>
      </span>
    </button>
  );
}
