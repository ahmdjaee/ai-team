/** Aturan murni Kotak Masuk: tab, saringan project, pengelompokan, waktu, dan cuplikan baris. Diuji `check:inbox`. */
import { STATUS_LABEL, type TaskListItem } from "../api.ts";
import { dayLabel, startOfDay } from "./day.ts";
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

export type InboxSection = { label: string; tasks: TaskListItem[] };

const OWNER_SECTION = "Butuh Anda";

/** Rentang waktu sebuah aktivitas. Sengaja kasar: kepala per tanggal membuat daftar penuh judul berisi satu baris. */
function rangeLabel(ms: number, now: number): string {
  if (!Number.isFinite(ms)) return "Lebih lama";
  const label = dayLabel(ms, now);
  if (label === "Hari ini" || label === "Kemarin") return label;
  // Dibulatkan karena hari pergantian jam tidak tepat 24 jam.
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 7) return "7 hari terakhir";
  return days <= 30 ? "30 hari terakhir" : "Lebih lama";
}

/**
 * Bagian daftar menurut waktu aktivitas terakhir, mengikuti urutan `tasks`. Tugas yang menunggu pemilik dikumpulkan di
 * paling atas berapa pun umurnya, supaya tidak tenggelam di bawah tugas yang lebih baru; `pinOwner: false` untuk tab yang
 * isinya memang hanya itu.
 */
export function inboxSections(tasks: TaskListItem[], now: number, pinOwner = true): InboxSection[] {
  const sections = new Map<string, TaskListItem[]>();
  const pinned = pinOwner ? tasks.filter(needsOwner) : [];
  if (pinned.length > 0) sections.set(OWNER_SECTION, pinned);
  for (const task of tasks) {
    if (pinOwner && needsOwner(task)) continue;
    const label = rangeLabel(Date.parse(task.updatedAt), now);
    const list = sections.get(label);
    if (list) list.push(task);
    else sections.set(label, [task]);
  }
  return [...sections].map(([label, items]) => ({ label, tasks: items }));
}

/** Tanggal di ujung baris, mis. "21 Des". `undefined` = hari ini, tampil sebagai umur ("5m", "2j"). */
export function inboxDate(updatedAt: string, now: number): string | undefined {
  const label = dayLabel(Date.parse(updatedAt), now);
  return label === "Hari ini" ? undefined : label;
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

/** Kata pembuka laporan yang tidak menambah arti di cuplikan satu baris. */
const LEAD_IN = /^(yang dikerjakan|dikerjakan|selesai|ringkasan|hasil)\s*:\s*/i;

export type InboxLine = {
  /** Keadaan yang perlu dilihat lebih dulu, berwarna. */
  lead?: { text: string; tone: "yellow" | "red" | "blue" };
  text: string;
};

/**
 * Baris kedua di Kotak Masuk. Daftar tugas tidak memuat pesan terakhir, jadi isinya keadaan yang sedang berlangsung,
 * atau ringkasan serah terima dari penugasan terakhir yang memilikinya.
 */
export function inboxLine(task: TaskListItem): InboxLine {
  if (task.status === "running") return { lead: { text: "Sedang bekerja", tone: "blue" }, text: "" };
  if (task.status === "queued") return { text: "Menunggu giliran" };
  if (task.status === "waiting") return { lead: { text: "Menunggu jawaban Anda", tone: "yellow" }, text: "" };
  if (task.guardrailPause) {
    return { lead: { text: task.guardrailPause.kind === "cost" ? "Dijeda: batas biaya tercapai" : "Dijeda: batas langkah tercapai", tone: "yellow" }, text: "" };
  }
  const raw = plainExcerpt(task.assignments.findLast((assignment) => assignment.summary?.trim())?.summary ?? "").replace(LEAD_IN, "");
  const summary = raw.charAt(0).toUpperCase() + raw.slice(1);
  if (task.status === "failed") return { lead: { text: "Gagal", tone: "red" }, text: summary };
  if (summary) return { text: summary };
  const label = STATUS_LABEL[task.status];
  return { text: label.charAt(0).toUpperCase() + label.slice(1) };
}
