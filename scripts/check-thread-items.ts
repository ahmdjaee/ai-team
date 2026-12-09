/** Uji model tampilan thread dan potongan markdown chat. Deterministik, tanpa model: bun run check:thread-items */
import type { StoredEvent } from "../web/api.ts";
import { healMarkdownTail, splitMarkdownBlocks } from "../web/markdown.ts";
import { threadItems, type BotBlock, type ThreadItem } from "../web/thread-items.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

let seq = 0;
/** Event tersimpan, satu detik per event. */
const at = (event: Record<string, unknown>, role = "qa") =>
  ({ seq: ++seq, ts: new Date(Date.UTC(2026, 10, 25, 0, 0, seq)).toISOString(), taskId: "T", role, ...event }) as StoredEvent;
const user = (text: string) => at({ type: "user", text, from: "owner" });
const said = (text: string, role?: string) => at({ type: "assistant", text }, role);
const thought = (text: string) => at({ type: "thinking", text });
const tool = (id: string) => at({ type: "tool", toolUseId: id, name: "Bash", input: { command: `echo ${id}` } });
const done = (id: string, isError = false) => at({ type: "tool_result", toolUseId: id, isError, preview: "ok" });
const result = (extra: Record<string, unknown> = {}) =>
  at({ type: "result", subtype: "success", isError: false, durationMs: 1000, numTurns: 1, ...extra });

const kinds = (items: ThreadItem[]) => items.map((item) => (item.kind === "bot" ? `bot:${item.header ? "H" : "-"}` : item.kind));
const blocks = (item: ThreadItem | undefined): BotBlock[] => (item?.kind === "bot" ? item.blocks : []);

// ---------- giliran & kepala grup ----------
{
  const events = [user("halo"), thought("hmm"), said("jawab"), result(), user("lagi"), said("oke")];
  const model = threadItems(events);
  expect("satu grup per giliran, berkepala", kinds(model.items), ["user", "bot:H", "user", "bot:H"]);
  expect("isi grup pertama", blocks(model.items[1]).map((block) => block.kind), ["thinking", "text", "result"]);
  expect("giliran terakhir masih terbuka", model.openGroup, true);
  expect("result menutup giliran", threadItems(events.slice(0, 4)).openGroup, false);
}
{
  const events = [user("halo"), said("a"), at({ type: "notice", text: "catatan" }), said("b")];
  expect("catatan memotong grup, lanjutannya tanpa kepala", kinds(threadItems(events).items), ["user", "bot:H", "notice", "bot:-"]);
}
{
  const events = [user("halo"), said("qa bicara", "qa"), said("engineer bicara", "engineer")];
  const items = threadItems(events).items;
  expect("bot lain di tengah giliran: grup baru berkepala", kinds(items), ["user", "bot:H", "bot:H"]);
  expect("peran grup", items.filter((item) => item.kind === "bot").map((item) => (item.kind === "bot" ? item.role : "")), ["qa", "engineer"]);
}
{
  const events = [user("halo"), said("a"), result(), at({ type: "handoff", from: "qa", to: "engineer" }), said("lanjut", "engineer")];
  expect("operan = item sendiri, giliran baru", kinds(threadItems(events).items), ["user", "bot:H", "handoff", "bot:H"]);
}
{
  const events = [result(), said("Build selesai.")];
  expect("giliran dari agen sendiri setelah result tetap berkepala", kinds(threadItems(events).items), ["bot:H", "bot:H"]);
}
{
  const system = at({ type: "user", text: "Dioper dari chat utama", from: "system" });
  expect("pesan sistem bukan gelembung Anda", kinds(threadItems([system]).items), ["system"]);
}

// ---------- berpikir ----------
{
  const first = user("halo"); // 00:00:N
  const events = [first, thought("satu"), thought("dua"), thought("tiga"), said("jawab")];
  const block = blocks(threadItems(events).items[1])[0];
  expect("thinking berurutan digabung", block?.kind === "thinking" ? block.text : undefined, "satu\n\ndua\n\ntiga");
  expect("durasinya dari event sebelum thinking pertama", block?.kind === "thinking" ? block.durationMs : undefined, 3000);
  expect("key mengikuti thinking pertama", block?.key, `${events[1]!.seq}-thinking-`);
}
{
  const events = [user("x"), thought("a"), tool("t1"), done("t1"), thought("b")];
  const kindsInGroup = blocks(threadItems(events).items[1]).map((block) => block.kind);
  expect("thinking dipisah tool tidak digabung", kindsInGroup, ["thinking", "tool", "thinking"]);
}
expect("thinking kosong diabaikan", blocks(threadItems([user("x"), thought("  "), said("y")]).items[1]).map((b) => b.kind), ["text"]);

// ---------- tool ----------
{
  const events = [user("x"), tool("a"), tool("b"), tool("c"), done("a"), done("b", true)];
  const tools = blocks(threadItems(events).items[1]);
  expect("keadaan tool", tools.map((block) => (block.kind === "tool" ? block.state : "")), ["done", "failed", "running"]);
  const first = tools[0];
  expect("waktu mulai dan selesai tool", first?.kind === "tool" ? [first.startedAt, first.endedAt] : [], [events[1]!.ts, events[4]!.ts]);
  expect("hasil tool menempel di kartunya", first?.kind === "tool" ? first.result?.preview : undefined, "ok");
  expect("tool_result bukan baris sendiri", tools.length, 3);
}
{
  const events = [user("x"), tool("a"), result({ interrupted: true })];
  const block = blocks(threadItems(events).items[1])[0];
  expect("tool tanpa hasil di giliran yang ditutup = dihentikan", block?.kind === "tool" ? [block.state, block.endedAt] : [], ["stopped", events[2]!.ts]);
}
{
  const events = [user("x"), tool("a")];
  const running = blocks(threadItems(events, { active: true }).items[1])[0];
  const idle = blocks(threadItems(events, { active: false }).items[1])[0];
  expect("tool terbuka saat proses jalan = berjalan", running?.kind === "tool" ? running.state : "", "running");
  expect("tool terbuka saat proses tidak jalan = dihentikan", idle?.kind === "tool" ? idle.state : "", "stopped");
}

// ---------- kartu permintaan ----------
{
  const approval = at({ type: "approval", approvalId: "A1", toolName: "Bash", input: {}, canRemember: false });
  const open = threadItems([user("x"), approval]);
  expect("approval terbuka tampil", blocks(open.items[1]).map((block) => block.kind), ["approval"]);
  expect("key approval = id-nya, bukan seq", blocks(open.items[1])[0]?.key, "approval-A1");
  const copy = { ...approval, seq: 0, ts: "" } as StoredEvent;
  expect("salinan seq 0 berkunci sama", blocks(threadItems([user("x"), copy]).items[1])[0]?.key, "approval-A1");
  const closed = threadItems([user("x"), approval, at({ type: "approval_resolved", approvalId: "A1", decision: "allow" })]);
  expect("approval terjawab hilang, keputusannya tampil", blocks(closed.items[1]).map((block) => block.kind), ["approval_resolved"]);
  const question = at({ type: "question", questionId: "Q1", questions: [] });
  const answered = threadItems([user("x"), question, at({ type: "question_resolved", questionId: "Q1", answers: {} })]);
  expect("pertanyaan terjawab hilang", answered.items.length, 1);
}

// ---------- result & error ----------
{
  const events = [user("x"), at({ type: "error", message: "rusak" }), result({ isError: true, subtype: "error_during_execution" })];
  const group = blocks(threadItems(events).items[1]);
  expect("error dan result di grup giliran", group.map((block) => block.kind), ["error", "result"]);
}
expect("result tanpa keluaran lain tetap punya grup berkepala", kinds(threadItems([user("x"), result({ interrupted: true })]).items), ["user", "bot:H"]);

// ---------- markdown chat ----------
expect("blok tingkat atas", splitMarkdownBlocks("satu\n\ndua\n- a\n- b\n\n```ts\nx\n\ny\n```\n\n# Judul"), [
  "satu",
  "dua",
  "- a\n- b",
  "```ts\nx\n\ny\n```",
  "# Judul",
]);
expect("list utuh satu blok", splitMarkdownBlocks("- a\n\n- b\n- c"), ["- a\n\n- b\n- c"]);
expect("fence belum ditutup sampai akhir", splitMarkdownBlocks("teks\n\n```\nkode"), ["teks", "```\nkode"]);
expect("definisi rujukan tidak dipotong", splitMarkdownBlocks("lihat [x]\n\n[x]: http://a"), ["lihat [x]\n\n[x]: http://a"]);
expect("kosong", splitMarkdownBlocks("  \n"), []);
expect("tebal belum ditutup", healMarkdownTail("ini **penting"), "ini **penting**");
expect("kode inline belum ditutup", healMarkdownTail("pakai `bun"), "pakai `bun`");
expect("tebal berisi kode", healMarkdownTail("**lihat `x"), "**lihat `x`**");
expect("coret belum ditutup", healMarkdownTail("~~lama"), "~~lama~~");
expect("sudah lengkap tidak diubah", healMarkdownTail("**a** dan `b`"), "**a** dan `b`");
expect("bintang di dalam kode tidak dihitung", healMarkdownTail("`a**b`"), "`a**b`");
expect("fence dibiarkan", healMarkdownTail("```\n**x"), "```\n**x");

if (failed > 0) {
  console.error(`${failed} pengujian gagal`);
  process.exit(1);
}
console.log("Semua pengujian lulus.");
