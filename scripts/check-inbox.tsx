/** Regresi Kotak Masuk: status baca bersama sidebar, tanpa alur review lama. */
import { strict as assert } from "node:assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { InboxPage } from "../web/components/InboxPage.tsx";
import { markTaskSeen, type TaskSeenState } from "../web/lib/sidebar.ts";
import type { TaskListItem } from "../web/api.ts";

const task = (id: string, status: TaskListItem["status"], updatedAt: string): TaskListItem => ({
  id, title: id, status, updatedAt, createdAt: "2026-12-01T00:00:00Z",
  projectId: "p", role: "engineer", assignments: [], costUsd: 0,
  assetCount: 0, hasReport: false,
});
const tasks: TaskListItem[] = [
  { ...task("CHAT-LAMA", "done", "2026-12-14T00:00:00Z"),
    review: { status: "approved", comment: "REVIEW-LEGACY", reviewedAt: "2026-12-14T00:00:00Z" } },
  task("CHAT-BARU", "needs_review", "2026-12-16T00:00:00Z"),
  task("CHAT-AKTIF", "running", "2026-12-16T01:00:00Z"),
];
const seen: TaskSeenState = { baseline: Date.parse("2026-12-15T00:00:00Z"), byId: {} };
const render = (state: TaskSeenState, items = tasks) => renderToStaticMarkup(
  <MemoryRouter><InboxPage tasks={items} projects={[]} seenTasks={state} /></MemoryRouter>,
);
const html = render(seen);
assert(html.includes("1 belum dibaca"));
assert(html.includes('aria-label="Belum dibaca"'));
assert(!/Disetujui|Review|REVIEW-LEGACY|Selesai|Butuh Anda/.test(html));
assert(html.indexOf("CHAT-AKTIF") < html.indexOf("CHAT-BARU"));
assert(html.indexOf("CHAT-BARU") < html.indexOf("CHAT-LAMA"));
const read = markTaskSeen(seen, "CHAT-BARU", tasks[1]!.updatedAt, Date.parse("2026-12-16T00:05:00Z"));
assert(!render(read).includes('aria-label="Belum dibaca"'));
assert(render(read, tasks.map(t => t.id === "CHAT-BARU" ? { ...t, updatedAt: "2026-12-16T02:00:00Z" } : t))
  .includes('aria-label="Belum dibaca"'));
assert(render(seen, []).includes("Belum ada percakapan."));
console.log("Kotak Masuk: gaya percakapan, urutan aktivitas, baca/balasan baru, dan kondisi kosong lulus.");
