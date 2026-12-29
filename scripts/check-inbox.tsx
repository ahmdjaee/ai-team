/** Regresi Kotak Masuk: status baca bersama sidebar, tab, pengelompokan per hari, dan cuplikan baris. */
import { strict as assert } from "node:assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { InboxPage } from "../web/components/InboxPage.tsx";
import { dayLabel, shortDate } from "../web/lib/day.ts";
import { groupInboxByDay, inboxSnippet, inboxTabs, plainExcerpt } from "../web/lib/inbox.ts";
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
assert(!/Disetujui|REVIEW-LEGACY|butuh Anda/.test(html));
assert(html.indexOf("CHAT-AKTIF") < html.indexOf("CHAT-BARU"));
assert(html.indexOf("CHAT-BARU") < html.indexOf("CHAT-LAMA"));
const read = markTaskSeen(seen, "CHAT-BARU", tasks[1]!.updatedAt, Date.parse("2026-12-16T00:05:00Z"));
assert(!render(read).includes('aria-label="Belum dibaca"'));
assert(render(read, tasks.map(t => t.id === "CHAT-BARU" ? { ...t, updatedAt: "2026-12-16T02:00:00Z" } : t))
  .includes('aria-label="Belum dibaca"'));
assert(render(seen, []).includes("Belum ada percakapan."));
assert(render(seen, [task("CHAT-TUNGGU", "waiting", "2026-12-16T00:00:00Z")]).includes("butuh Anda"));
assert(!html.includes("Tandai semua dibaca"), "tombol tidak tampil kalau tidak ada penanganannya");
assert(!/<button[^>]* disabled=""[^>]*>(?:(?!<\/button>).)*Tandai semua dibaca/.test(render(seen, tasks, () => {})));
assert(/<button[^>]* disabled=""[^>]*>(?:(?!<\/button>).)*Tandai semua dibaca/.test(render(read, tasks, () => {})));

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

// 3. Pengelompokan per hari, waktu setempat
const local = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute);
const now = local(2027, 1, 2, 0, 30).getTime();
const groups = groupInboxByDay(
  [
    task("depan", "done", local(2027, 1, 3).toISOString()),
    task("tadi", "done", local(2027, 1, 2, 0, 0).toISOString()),
    task("semalam", "done", local(2027, 1, 1, 23, 59).toISOString()),
    task("kemarin-pagi", "done", local(2027, 1, 1, 0, 0).toISOString()),
    task("tahun-lalu", "done", local(2026, 12, 31, 23, 59).toISOString()),
    task("rusak", "done", "bukan tanggal"),
  ],
  now,
);
assert.deepEqual(groups.map((group) => [group.label, ids(group.tasks)]), [
  ["Hari ini", ["depan", "tadi"]],
  ["Kemarin", ["semalam", "kemarin-pagi"]],
  ["31 Des 2026", ["tahun-lalu"]],
  ["Tanpa tanggal", ["rusak"]],
]);
assert.deepEqual(groupInboxByDay([], now), []);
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
const snippet = (status: TaskListItem["status"], extra?: Partial<TaskListItem>) => inboxSnippet(task("X", status, "2026-12-16T00:00:00Z", extra));
assert.equal(snippet("needs_review", { assignments: [work("Lama"), work("Baru")] }), "Baru");
assert.equal(snippet("done", { assignments: [work("Lama"), work()] }), "Lama", "penugasan tanpa ringkasan dilewati");
assert.equal(snippet("running", { assignments: [work("Lama")] }), "Agen sedang bekerja");
assert.equal(snippet("failed", { assignments: [work("Kuota habis")] }), "Terjadi kendala · Kuota habis");
assert.equal(snippet("cancelled"), "Dibatalkan");
assert.equal(
  snippet("needs_review", { guardrailPause: { kind: "cost", limit: 1, actual: 2, at: "" }, assignments: [work("Lama")] }),
  "Dijeda: batas biaya tercapai",
);
console.log("Kotak Masuk: urutan, baca/balasan baru, tab, saringan project, kelompok hari, cuplikan, dan kondisi kosong lulus.");
