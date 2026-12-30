/** Uji indikator aktivitas agen. Deterministik, tanpa model: bun run check:activity */
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { toUiEvents } from "../server/agent/events.ts";
import { deriveActivity, formatElapsed, formatTokens, shortPath, showThreadActivity, toolLabel, toolPhrase, toolTitle, turnStartedAt } from "../web/activity.ts";
import type { StoredEvent, TaskStatus, WorkerStatus } from "../web/api.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

let seq = 0;
const at = (event: Record<string, unknown>) =>
  ({ seq: ++seq, ts: `2026-11-06T00:00:${String(seq).padStart(2, "0")}.000Z`, taskId: "T", role: "engineer", ...event }) as StoredEvent;
const tool = (id: string, command = id) => at({ type: "tool", toolUseId: id, name: "Bash", input: { command } });
const done = (id: string) => at({ type: "tool_result", toolUseId: id, isError: false, preview: "" });
const result = () => at({ type: "result", subtype: "success", isError: false, durationMs: 1, numTurns: 1 });

const label = (status: WorkerStatus, events: StoredEvent[] = [], streaming = false, taskStatus?: TaskStatus) =>
  deriveActivity({ status, taskStatus, streaming, events })?.label;

const boundary = (compact_metadata: Record<string, unknown>) =>
  toUiEvents({ type: "system", subtype: "compact_boundary", compact_metadata } as unknown as SDKMessage);
expect("compact dipetakan", boundary({ trigger: "auto", pre_tokens: 974_123, post_tokens: 120_000 }), [
  { type: "compact", trigger: "auto", preTokens: 974_123, postTokens: 120_000 },
]);
expect("compact tanpa post_tokens", boundary({ trigger: "manual", pre_tokens: 5_000 }), [
  { type: "compact", trigger: "manual", preTokens: 5_000 },
]);
expect("format token", [950, 12_400, 620_000, 999_600, 1_000_000, 1_500_000].map(formatTokens), ["950", "12k", "620k", "1M", "1M", "1.5M"]);

expect("menunggu keputusan", label("waiting"), "Menunggu keputusan Anda");
expect("nada menunggu", deriveActivity({ status: "waiting", streaming: false, events: [] })?.tone, "waiting");
expect("menyiapkan", label("starting"), "Menyiapkan agen…");
expect("mengantre", label("idle", [], false, "queued"), "Mengantre giliran…");
expect("idle tanpa antrean tidak tampil", label("idle", [], false, "needs_review"), undefined);
expect("error tidak tampil", label("error"), undefined);
expect("berpikir saat tak ada sinyal", label("working"), "Berpikir…");
expect("menulis saat streaming", label("working", [], true), "Menulis jawaban…");

const running = tool("a", "bun run build\nbaris kedua");
expect("tool berjalan: baris pertama perintah", label("working", [running]), "Menjalankan bun run build…");
expect("tool mengalahkan streaming", label("working", [tool("b")], true), "Menjalankan b…");
expect("tool selesai → berpikir", label("working", [tool("c"), done("c")]), "Berpikir…");
expect("tool dari turn lalu tidak dihitung", label("working", [tool("d"), result()]), "Berpikir…");
expect("tool paralel", label("working", [tool("e"), tool("f")]), "Menjalankan f +1 lainnya…");
expect("satu dari paralel selesai", label("working", [tool("g"), tool("h"), done("h")]), "Menjalankan g…");

// Timer kartu status menghitung sejak giliran mulai, bukan sejak event terakhir.
const opening = at({ type: "user", text: "kerjakan", from: "owner" });
const turn = [opening, tool("i"), done("i"), at({ type: "assistant", text: "x" })];
expect("waktu dari awal giliran", deriveActivity({ status: "working", streaming: false, events: turn })?.since, opening.ts);
expect("waktu tetap saat tool berjalan", deriveActivity({ status: "working", streaming: false, events: [...turn, tool("j")] })?.since, opening.ts);
const background = [opening, result(), at({ type: "notice", text: "Build selesai." }), tool("k")];
expect("giliran dari agen sendiri: sejak event pertama setelah result", turnStartedAt(background), background[2]!.ts);
const handoff = at({ type: "handoff", from: "qa", to: "engineer" });
expect("operan memulai giliran", turnStartedAt([opening, result(), handoff, tool("l")]), handoff.ts);
expect("permintaan terbuka (seq 0) diabaikan", turnStartedAt([opening, { ...tool("m"), seq: 0, ts: "" }]), opening.ts);
expect("menunggu: waktu dari event terakhir", deriveActivity({ status: "waiting", streaming: false, events: turn })?.since, turn.at(-1)!.ts);

// Kalimat tool dalam bahasa pemilik.
expect("path dipendekkan", shortPath("/var/www/app/web/activity.ts"), "web/activity.ts");
expect("path pendek utuh", shortPath("README.md"), "README.md");
expect("Read", toolTitle("Read", { file_path: "/srv/app/server/types.ts" }), { verb: "Membaca", target: "server/types.ts" });
expect("Edit", toolPhrase("Edit", { file_path: "/srv/app/web/x.ts", old_string: "a", new_string: "b" }), "Mengubah web/x.ts");
expect("Grep", toolPhrase("Grep", { pattern: "deriveActivity" }), "Mencari deriveActivity");
expect("TodoWrite tanpa sasaran", toolTitle("TodoWrite", { todos: [] }), { verb: "Memperbarui daftar kerja" });
expect("browser", toolPhrase("mcp__browser__open", { url: "http://localhost:3000" }), "Membuka halaman http://localhost:3000");
expect("browser tanpa isian", toolPhrase("mcp__browser__screenshot", {}), "Mengambil screenshot");
expect("browser batch", toolPhrase("mcp__browser__batch", { steps: [{ action: "fill" }, { action: "click" }] }), "Menjalankan rangkaian aksi 2 langkah");
expect("browser network", toolPhrase("mcp__browser__network", { url: "/api/save" }), "Memeriksa jaringan /api/save");
expect("browser make_file", toolPhrase("mcp__browser__make_file", {}), "Membuat berkas uji");
expect("browser tool baru", toolTitle("mcp__browser__zoom", {}).verb, "Browser · zoom");
expect("team", toolPhrase("mcp__team__findings_list", {}), "Membaca daftar temuan");
expect("MCP asing", toolPhrase("mcp__github__create_issue", { title: "x" }), "github · create_issue");
expect("tool tak dikenal", toolPhrase("Frobnicate", { command: "ls -la" }), "Frobnicate ls -la");
expect("tool tak dikenal tanpa JSON mentah", toolPhrase("Frobnicate", { a: 1 }), "Frobnicate");
expect("perintah panjang dipotong", toolTitle("Bash", { command: "x".repeat(200) }).target?.length, 80);

expect("label mcp", toolLabel("mcp__browser__screenshot"), "browser.screenshot");
expect("detik", formatElapsed(42_000), "42 dtk");
expect("menit + detik", formatElapsed(185_000), "3 mnt 5 dtk");
expect("menit pas", formatElapsed(180_000), "3 mnt");
expect("di atas 10 menit tanpa detik", formatElapsed(725_000), "12 mnt");
expect("jam", formatElapsed(3_900_000), "1 jam 5 mnt");
expect("jam klien mundur", formatElapsed(-5_000), "0 dtk");

// ---------- penanda aktivitas di thread ----------
{
  const active = { label: "Berpikir…", tone: "active" as const };
  const waiting = { label: "Menunggu keputusan Anda", tone: "waiting" as const };
  expect("thread: bot berpikir, belum ada ekor → tampil", showThreadActivity(active, false, false), true);
  expect("thread: teks/pikiran sudah mengalir → sembunyi", showThreadActivity(active, true, false), false);
  expect("thread: menunggu keputusan → kartu sendiri, sembunyi", showThreadActivity(waiting, false, false), false);
  expect("thread: tidak ada aktivitas → sembunyi", showThreadActivity(undefined, false, false), false);
  expect("thread: sambungan terputus → sembunyi", showThreadActivity(active, false, true), false);
  expect(
    "thread: bersiap setelah pesan terkirim → tampil",
    showThreadActivity(deriveActivity({ status: "starting", streaming: false, events: [] }), false, false),
    true,
  );
}

if (failed > 0) {
  console.error(`${failed} pengujian gagal`);
  process.exit(1);
}
console.log("Semua pengujian lulus.");
