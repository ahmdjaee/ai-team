/** Regresi Kotak Masuk: status baca bersama sidebar, tab, pengelompokan, waktu, dan cuplikan baris. */
import { strict as assert } from "node:assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { InboxPage } from "../web/components/InboxPage.tsx";
import { dayLabel, shortDate } from "../web/lib/day.ts";
import { inboxDate, inboxLine, inboxSections, inboxTabs, plainExcerpt } from "../web/lib/inbox.ts";
import { markTaskSeen, type TaskSeenState } from "../web/lib/sidebar.ts";
import type { TaskListItem } from "../web/api.ts";

const task = (id: string, status: TaskListItem["status"], updatedAt: string, extra: Partial<TaskListItem> = {}): TaskListItem => ({
  id, title: id, status, updatedAt, createdAt: "2026-12-01T00:00:00Z",
  projectId: "p", role: "engineer", assignments: [], costUsd: 0,
  assetCount: 0, hasReport: false, ...extra,
});
const ids = (items: TaskListItem[]) => items.map((item) => item.id);

// 1. Halaman: urutan, status baca, dan kondisi kosong
const tasks: TaskListItem[] = [
  { ...task("CHAT-LAMA", "done", "2026-12-14T00:00:00Z"),
    review: { status: "approved", comment: "REVIEW-LEGACY", reviewedAt: "2026-12-14T00:00:00Z" } },
  task("CHAT-BARU", "needs_review", "2026-12-16T00:00:00Z"),
  task("CHAT-AKTIF", "running", "2026-12-16T01:00:00Z"),
];
const seen: TaskSeenState = { baseline: Date.parse("2026-12-15T00:00:00Z"), byId: {} };
const render = (state: TaskSeenState, items = tasks, onMarkRead?: (ids: string[]) => void) => renderToStaticMarkup(
  <MemoryRouter><InboxPage tasks={items} projects={[]} seenTasks={state} onMarkRead={onMarkRead} /></MemoryRouter>,
);
/** Teks tab seperti nama aksesibelnya, mis. "Belum dibaca 1". */
const tabNames = (html: string) =>
  [...html.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/g)].map((match) => match[1]!.replace(/<[^>]*>/g, ""));
const html = render(seen);
assert.deepEqual(tabNames(html), ["Semua 3", "Belum dibaca 1", "Butuh Anda"]);
assert.equal(html.split('aria-label="Belum dibaca"').length - 1, 1);
assert(!/Disetujui|REVIEW-LEGACY|Menunggu jawaban Anda/.test(html));
assert(html.indexOf("CHAT-AKTIF") < html.indexOf("CHAT-BARU"));
assert(html.indexOf("CHAT-BARU") < html.indexOf("CHAT-LAMA"));
const read = markTaskSeen(seen, "CHAT-BARU", tasks[1]!.updatedAt, Date.parse("2026-12-16T00:05:00Z"));
assert(!render(read).includes('aria-label="Belum dibaca"'));
assert(render(read, tasks.map(t => t.id === "CHAT-BARU" ? { ...t, updatedAt: "2026-12-16T02:00:00Z" } : t))
  .includes('aria-label="Belum dibaca"'));
assert(render(seen, []).includes("Belum ada percakapan."));
assert(render(seen, [task("CHAT-TUNGGU", "waiting", "2026-12-16T00:00:00Z")]).includes("Menunggu jawaban Anda"));
assert(html.includes("p · CHAT-BARU"), "project dan nomor tugas ada di kolom kanan");
assert(/sr-only">Engineer</.test(html), "bot terbaca pembaca layar, bukan hanya avatar");
assert(!html.includes("Tandai semua dibaca"), "tombol tidak tampil kalau tidak ada penanganannya");
assert(!/<button[^>]* disabled=""[^>]*>(?:(?!<\/button>).)*Tandai semua dibaca/.test(render(seen, tasks, () => {})));
assert(/<button[^>]* disabled=""[^>]*>(?:(?!<\/button>).)*Tandai semua dibaca/.test(render(read, tasks, () => {})));

assert(/mx-auto w-full max-w-4xl/.test(html), "daftar selebar kolom chat");

// 2. Tab dan saringan project
const mixed = [
  task("A", "waiting", "2026-12-16T03:00:00Z"),
  task("B", "needs_review", "2026-12-16T02:00:00Z", { projectId: "q" }),
  task("C", "failed", "2026-12-14T00:00:00Z"),
  task("D", "queued", "2026-12-16T01:00:00Z"),
];
const lists = inboxTabs(mixed, seen);
assert.deepEqual(ids(lists.all), ["A", "B", "C", "D"]);
assert.deepEqual(ids(lists.unread), ["A", "B"]);
assert.deepEqual(ids(lists.attention), ["A"], "selesai dan gagal bukan Butuh Anda");
const onlyQ = inboxTabs(mixed, seen, "q");
assert.deepEqual([ids(onlyQ.all), ids(onlyQ.unread), ids(onlyQ.attention)], [["B"], ["B"], []]);

// 3. Bagian menurut rentang waktu setempat
const local = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute);
const now = local(2027, 1, 2, 0, 30).getTime();
const dated = [
  task("depan", "done", local(2027, 1, 3).toISOString()),
  task("tadi", "done", local(2027, 1, 2, 0, 0).toISOString()),
  task("semalam", "done", local(2027, 1, 1, 23, 59).toISOString()),
  task("seminggu", "done", local(2026, 12, 26, 0, 0).toISOString()),
  task("delapan-hari", "waiting", local(2026, 12, 25, 23, 59).toISOString()),
  task("sebulan", "done", local(2026, 12, 3, 0, 0).toISOString()),
  task("lebih", "done", local(2026, 12, 2, 23, 59).toISOString()),
  task("rusak", "done", "bukan tanggal"),
];
const shape = (pin?: boolean) => inboxSections(dated, now, pin).map((section) => [section.label, ids(section.tasks)]);
assert.deepEqual(shape(), [
  ["Butuh Anda", ["delapan-hari"]],
  ["Hari ini", ["depan", "tadi"]],
  ["Kemarin", ["semalam"]],
  ["7 hari terakhir", ["seminggu"]],
  ["30 hari terakhir", ["sebulan"]],
  ["Lebih lama", ["lebih", "rusak"]],
], "yang menunggu pemilik di paling atas berapa pun umurnya");
assert.deepEqual(shape(false)[3], ["30 hari terakhir", ["delapan-hari", "sebulan"]], "tanpa disematkan, ikut rentang waktunya");
assert.deepEqual(inboxSections([], now), []);
assert.deepEqual(
  [local(2027, 1, 2, 0, 5), local(2027, 1, 1), local(2026, 12, 21)].map((date) => inboxDate(date.toISOString(), now)),
  [undefined, "Kemarin", "21 Des 2026"],
  "hari ini memakai umur, sisanya tanggal supaya 8h tidak terbaca 8 jam",
);
assert.equal(dayLabel(local(2026, 8, 5).getTime(), local(2026, 12, 29).getTime()), "5 Agu");
assert.deepEqual([shortDate("2026-12-01"), shortDate("2026-05-21"), shortDate("2026-13-01"), shortDate("x")], ["1 Des", "21 Mei", "2026-13-01", "x"]);

// 4. Cuplikan
assert.equal(
  plainExcerpt("## Hasil\n\n- **Selesai.** Lihat [laporan](report.md) dan `app.ts`\n```\nkode\n```\n---\n| a | b |\n1. [x] Tes lulus"),
  "Selesai. Lihat laporan dan app.ts Tes lulus",
);
assert.equal(plainExcerpt("nama_berkas_panjang * 2"), "nama_berkas_panjang * 2");
assert.equal(plainExcerpt("a".repeat(500)).length, 240);
const work = (summary?: string) => ({ role: "engineer", startedAt: "2026-12-16T00:00:00Z", costUsd: 0, summary });
const line = (status: TaskListItem["status"], extra?: Partial<TaskListItem>) => inboxLine(task("X", status, "2026-12-16T00:00:00Z", extra));
assert.deepEqual(line("needs_review", { assignments: [work("Lama"), work("Baru")] }), { text: "Baru" });
assert.deepEqual(line("done", { assignments: [work("Lama"), work()] }), { text: "Lama" }, "penugasan tanpa ringkasan dilewati");
assert.deepEqual(line("done", { assignments: [work("Yang dikerjakan: memeriksa log")] }), { text: "Memeriksa log" }, "kata pembuka laporan dibuang");
assert.deepEqual(line("done", { assignments: [work("Selesaikan dulu: hasil")] }), { text: "Selesaikan dulu: hasil" }, "kalimat biasa tidak ikut terpotong");
assert.deepEqual(line("running", { assignments: [work("Lama")] }), { lead: { text: "Sedang bekerja", tone: "blue" }, text: "" });
assert.deepEqual(line("failed", { assignments: [work("Kuota habis")] }), { lead: { text: "Gagal", tone: "red" }, text: "Kuota habis" });
assert.deepEqual(line("cancelled"), { text: "Dibatalkan" });
assert.deepEqual(
  line("needs_review", { guardrailPause: { kind: "cost", limit: 1, actual: 2, at: "" }, assignments: [work("Lama")] }),
  { lead: { text: "Dijeda: batas biaya tercapai", tone: "yellow" }, text: "" },
);
console.log("Kotak Masuk: urutan, baca/balasan baru, tab, saringan project, bagian waktu, cuplikan, dan kondisi kosong lulus.");
