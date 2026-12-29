/** Uji halaman Sedang berjalan: isi dan hitungan tab, bagian Berikutnya, indikator slot, dan tombol tiap baris. */
import { strict as assert } from "node:assert";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ActivePage } from "../web/components/ActivePage.tsx";
import { activeTabContent, groupActiveTasks, slotIndicator } from "../web/lib/active.ts";
import type { Slots, TaskListItem } from "../web/api.ts";

const task = (id: string, status: TaskListItem["status"], extra: Partial<TaskListItem> = {}): TaskListItem => ({
  id, title: `Judul ${id}`, status, updatedAt: "2026-12-16T00:00:00Z", createdAt: "2026-12-01T00:00:00Z",
  projectId: "p", role: "qa", assignments: [], costUsd: 0, assetCount: 0, hasReport: false, ...extra,
});
const ids = (items: TaskListItem[]) => items.map((item) => item.id);
const tasks = [
  task("Q1", "queued"), task("R1", "running", { live: true }), task("W1", "waiting"), task("R2", "running"),
  task("D1", "done"), task("N1", "needs_review"), task("F1", "failed"), task("C1", "cancelled"),
];

// 1. Tab
const groups = groupActiveTasks(tasks);
assert.deepEqual([ids(groups.running), ids(groups.attention), ids(groups.queued)], [["R1", "R2"], ["W1"], ["Q1"]]);
const content = (tab: Parameters<typeof activeTabContent>[1]) => {
  const { main, next } = activeTabContent(groups, tab);
  return [ids(main), ids(next)];
};
assert.deepEqual(content("running"), [["R1", "R2"], ["W1", "Q1"]], "Berikutnya: butuh Anda dulu, lalu antrean");
assert.deepEqual(content("attention"), [["W1"], []]);
assert.deepEqual(content("queued"), [["Q1"], []]);

// 2. Slot
assert.deepEqual(slotIndicator({ inUse: 2, max: 5 }), { bars: [true, true, false, false, false], label: "2 dari 5 slot terpakai" });
assert.deepEqual(slotIndicator({ inUse: 0, max: 0 }), { bars: [false], label: "0 dari 1 slot terpakai" });

// 3. Halaman
const slots: Slots = { inUse: 2, max: 5, runners: 2, workspaceBusy: false };
const render = (items: TaskListItem[], withSlots?: Slots) => renderToStaticMarkup(
  <MemoryRouter><ActivePage tasks={items} projects={[]} slots={withSlots} onChanged={() => {}} /></MemoryRouter>,
);
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1]!.replace(/<[^>]*>/g, ""));
const html = render(tasks, slots);
assert.deepEqual(buttons(html), [
  "Berjalan 2", "Butuh Anda 1", "Antre 1",
  "Judul R1", "Tonton", "Hentikan",
  "Judul R2", "Buka", "Hentikan",
  "Judul W1", "Tinjau persetujuan",
  "Judul Q1", "Batalkan",
]);
assert(html.includes("2 dari 5 slot terpakai"));
assert(html.includes("Berikutnya"));
const empty = render([]);
assert(empty.includes("Tidak ada agen yang sedang berjalan saat ini."));
assert(!empty.includes("slot terpakai"), "slot belum dimuat: jangan menebak");
assert(!empty.includes("Berikutnya"));
console.log("Sedang berjalan: tab, hitungan, bagian Berikutnya, slot, tombol baris, dan kondisi kosong lulus.");
