/** Aturan murni Kotak Masuk: tab, saringan project, pengelompokan per hari, dan cuplikan baris. Diuji `check:inbox`. */
import { STATUS_LABEL, type TaskListItem } from "../api.ts";
import { dayLabel } from "./day.ts";
import { isTaskUnread, type TaskSeenState } from "./sidebar.ts";

export type InboxTab = "all" | "unread" | "attention";

/**
 * Bola di tangan pemilik: agen berhenti menunggu persetujuan atau jawaban. Sengaja lebih sempit dari
 * `isAttentionStatus`, yang juga memuat tugas selesai dan gagal.
 */
export function needsOwner(task: Pick<TaskListItem, "status">): boolean {
  return task.status === "waiting";
}

/** Isi ketiga tab, dalam urutan `tasks`. `projectId` kosong = semua project. */
export function inboxTabs(tasks: TaskListItem[], seen: TaskSeenState, projectId = ""): Record<InboxTab, TaskListItem[]> {
  const all = projectId ? tasks.filter((task) => task.projectId === projectId) : tasks;
  return {
    all,
    unread: all.filter((task) => isTaskUnread(task, seen)),
    attention: all.filter(needsOwner),
  };
}

export type InboxDay = { label: string; tasks: TaskListItem[] };

/** Kelompokkan per hari aktivitas terakhir (waktu setempat). Urutan hari dan tugas mengikuti `tasks`. */
export function groupInboxByDay(tasks: TaskListItem[], now: number): InboxDay[] {
  const days = new Map<string, TaskListItem[]>();
  for (const task of tasks) {
    const label = dayLabel(Date.parse(task.updatedAt), now);
    const list = days.get(label);
    if (list) list.push(task);
    else days.set(label, [task]);
  }
  return [...days].map(([label, items]) => ({ label, tasks: items }));
}

/** Ringkasan bisa sampai 4.000 huruf, sedangkan baris hanya memuat satu kalimat. */
const EXCERPT_SOURCE = 1_000;
const EXCERPT_MAX = 240;

/** Markdown → satu baris teks polos. Judul, garis pemisah, baris tabel, dan blok kode dilewati. */
export function plainExcerpt(markdown: string): string {
  const lines: string[] = [];
  let fenced = false;
  for (const raw of markdown.slice(0, EXCERPT_SOURCE).split("\n")) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced || !line || /^#{1,6}\s/.test(line) || /^([-*_]\s*){3,}$/.test(line) || line.startsWith("|")) continue;
    lines.push(line.replace(/^(>\s*)+/, "").replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, ""));
  }
  const text = lines
    .join(" ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX - 1).trimEnd()}…` : text;
}

/**
 * Baris kedua di Kotak Masuk. Daftar tugas tidak memuat pesan terakhir, jadi isinya keadaan yang sedang berlangsung,
 * atau ringkasan serah terima dari penugasan terakhir yang memilikinya.
 */
export function inboxSnippet(task: TaskListItem): string {
  if (task.status === "running") return "Agen sedang bekerja";
  if (task.status === "queued") return "Menunggu giliran";
  if (task.status === "waiting") return "Agen menunggu jawaban Anda";
  if (task.guardrailPause) return task.guardrailPause.kind === "cost" ? "Dijeda: batas biaya tercapai" : "Dijeda: batas langkah tercapai";
  const summary = plainExcerpt(task.assignments.findLast((assignment) => assignment.summary?.trim())?.summary ?? "");
  if (task.status === "failed") return summary ? `Terjadi kendala · ${summary}` : "Terjadi kendala";
  if (summary) return summary;
  const label = STATUS_LABEL[task.status];
  return label.charAt(0).toUpperCase() + label.slice(1);
}
