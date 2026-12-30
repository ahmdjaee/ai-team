/** Uji alur chat tugas: teks kecil, petunjuk, pilihan mesin + model, dan markup komponennya. Deterministik, tanpa browser. */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import type { EngineInfo, RoleInfo, SettingsView, StoredEvent } from "../web/api.ts";
import { ApprovalCard } from "../web/components/Cards.tsx";
import { ComposerCard } from "../web/components/ChatComposer.tsx";
import { EngineModelChip, UrlStrip } from "../web/components/composer/BotSelectors.tsx";
import { renderItem } from "../web/components/thread/ThreadMessages.tsx";
import { composerHint } from "../web/lib/composer.ts";
import { engineIdsFor, modelChipLabel, modelOptions, parseModelChoice, shortModel } from "../web/lib/engine-options.ts";
import { botDefaultModel } from "../web/lib/engines.ts";
import { findTrackerUrl, mergeImport, newTaskExamples } from "../web/lib/new-task.ts";
import { formatClock, formatProcessLine, formatResultLine, groupTimes } from "../web/lib/thread-format.ts";
import { threadItems, type ProcessSummary } from "../web/thread-items.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}
const render = (node: ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

// ---------- jam ----------
const at = new Date(2026, 11, 29, 9, 5).toISOString();
expect("jam dua digit bertitik", formatClock(at), "09.05");
expect("jam kosong kalau waktunya tidak ada atau rusak", [formatClock(undefined), formatClock("bukan tanggal")], ["", ""]);

// ---------- ringkasan langkah ----------
const summary = (patch: Partial<ProcessSummary>): ProcessSummary => ({
  state: "done", toolCount: 0, thinkingCount: 0, failedCount: 0, label: "Membaca a.ts…", ...patch,
});
expect("selesai: langkah + lama", formatProcessLine(summary({ durationMs: 194_000 }), 17), "17 langkah · 3 mnt 14 dtk");
expect("lama di bawah 1 detik tidak ditulis", formatProcessLine(summary({ durationMs: 400 }), 2), "2 langkah");
expect("berjalan: langkah yang sedang dikerjakan", formatProcessLine(summary({ state: "running", durationMs: 5_000 }), 3), "Membaca a.ts…");
expect("dihentikan dan gagal disebut", [formatProcessLine(summary({ state: "stopped" }), 4), formatProcessLine(summary({ state: "failed" }), 2)], [
  "Dihentikan · 4 langkah",
  "Gagal · 2 langkah",
]);

// ---------- baris penutup giliran ----------
type ResultEvent = Extract<StoredEvent, { type: "result" }>;
const result = (patch: Partial<ResultEvent>) =>
  ({ type: "result", seq: 9, ts: at, role: "qa", subtype: "success", isError: false, numTurns: 1, durationMs: 217_000, ...patch }) as ResultEvent;
expect("giliran selesai", formatResultLine(result({ tokens: 1_500_000, turnCostUsd: 0.19 })), "Selesai · 1 putaran · 3 mnt 37 dtk · 1.5M token · $0.1900");
expect("event lama: biaya total sesi", formatResultLine(result({ costUsd: 2 })), "Selesai · 1 putaran · 3 mnt 37 dtk · total sesi $2.0000");
expect("gagal menyebut sebabnya", formatResultLine(result({ isError: true, subtype: "error_max_turns" })).startsWith("Gagal (error_max_turns)"), true);
expect("dihentikan menang atas gagal", formatResultLine(result({ isError: true, interrupted: true })).startsWith("Dihentikan ·"), true);

// ---------- jam dan markup balasan ----------
const events = [
  { type: "user", seq: 1, ts: at, text: "Uji checkout", from: "owner" },
  { type: "assistant", seq: 2, ts: at, role: "qa", text: "Selesai diuji." },
  { type: "result", seq: 3, ts: at, role: "qa", subtype: "success", isError: false, numTurns: 1, durationMs: 1_000 },
] as unknown as StoredEvent[];
const times = groupTimes(events);
const items = threadItems(events, { active: false }).items;
const bot = items.find((item) => item.kind === "bot")!;
expect("key grup bot menemukan waktu event pembukanya", times.get(bot.key), at);
const thread = render(items.map((item) => renderItem(item, "T-1", undefined, times.get(item.key))));
expect("kepala balasan memuat jam", thread.includes(">09.05</time>"), true);
expect("pesan Anda memakai gelembung tanpa garis", /data-owner-bubble="true" class="[^"]*bg-bubble-user/.test(thread) && !thread.includes("border-bubble-user-border"), true);
expect("tanpa waktu: kepala tetap tampil tanpa jam", render(renderItem(bot, "T-1")).includes("<time"), false);

// ---------- petunjuk kotak chat ----------
expect("petunjuk biasa", composerHint({ canSend: true, busy: false }), "Enter kirim · Shift+Enter baris baru · @ untuk mengoper ke bot lain");
expect("bot bekerja: Esc disebut dulu", composerHint({ canSend: true, busy: true }), "Esc menghentikan bot · Enter kirim · Shift+Enter baris baru");
expect("oper menang atas bot bekerja", composerHint({ canSend: true, busy: true, handoffFrom: "QA Engineer" }), "Enter oper · pilih QA Engineer lagi untuk batal oper · @ sebut bot");
expect(
  "mesin pengganti menang atas oper",
  composerHint({ canSend: true, busy: false, handoffFrom: "QA", switched: { from: "Gemini", to: "Claude" } }),
  "Mesin bawaan bot ini (Gemini) belum punya akun, jadi operan ini memakai Claude.",
);
expect("tugas tertutup menang atas semuanya", composerHint({ canSend: false, busy: true, handoffFrom: "QA" }), "Tugas sudah ditutup — buka lagi lewat review.");

// ---------- lebar chat (ukuran sebelum redesign, permintaan pemilik 30 Des 2026) ----------
const chatSource = (name: string): string => readFileSync(new URL(`../web/components/${name}`, import.meta.url), "utf8");
expect("kolom pesan dan kotak chat selebar 896 px", (chatSource("TaskThread.tsx").match(/mx-auto w-full max-w-4xl/g) ?? []).length, 2);
expect("halaman tugas baru selebar 768 px", /max-w-3xl flex-1/.test(chatSource("NewTaskChat.tsx")), true);
expect("teks bot 92% dan gelembung Anda paling lebar 82% kolom", ["max-w-[92%]", "max-w-[82%]"].map((part) => chatSource("thread/ThreadMessages.tsx").includes(part)), [true, true]);

// ---------- baris URL uji ----------
const url = render(<UrlStrip value="http://localhost:3000" onChange={() => undefined} />);
expect("baris URL memuat label, isian bernama, dan tombol Ubah", ["Diuji di", 'aria-label="URL yang diuji"', 'value="http://localhost:3000"', ">Ubah<"].map((part) => url.includes(part)), [true, true, true, true]);
expect("baris URL terkunci saat tugas tidak bisa dikirimi", (render(<UrlStrip value="" onChange={() => undefined} disabled />).match(/disabled=""/g) ?? []).length, 2);

// ---------- mesin + model ----------
const claude: EngineInfo = {
  id: "claude", label: "Claude", available: true,
  models: [{ id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" }, { id: "x:y", name: "Uji" }] as EngineInfo["models"],
};
const gemini: EngineInfo = { id: "antigravity", label: "Gemini", available: false, reason: "Tambahkan akun Gemini dulu" };
const options = (patch: Partial<Parameters<typeof modelOptions>[0]> = {}) =>
  modelOptions({
    engines: [claude, gemini], engine: "claude", model: undefined, defaultModel: () => "claude-sonnet-5-6",
    defaultLabel: "Bawaan bot", hasAccount: () => false, ...patch,
  });
expect("dikelompokkan per mesin, bawaan lebih dulu", options().map((item) => [item.group, item.value, item.label]), [
  ["claude", "claude:", "Bawaan bot"],
  ["claude", "claude:claude-sonnet-5-6", "Claude Sonnet 5.6"],
  ["claude", "claude:x:y", "Uji"],
  ["antigravity", "account:antigravity", "Belum ada akun"],
  ["opencode", "account:opencode", "Belum ada akun"],
]);
expect("model bawaan ditulis di samping", options()[0]?.meta, "Sonnet 5.6");
const geminiRow = (patch: Parameters<typeof options>[0] = {}) => options(patch).find((item) => item.group === "antigravity");
expect("tanpa akun: tawaran tambah akun yang bisa dipilih", [geminiRow()?.badge, geminiRow()?.disabled ?? false], ["Tambah akun", false]);
expect("akun ada tapi belum siap: sebabnya tampil", [geminiRow({ hasAccount: () => true })?.label, geminiRow({ hasAccount: () => true })?.hint], ["Akun belum siap", "Tambahkan akun Gemini dulu"]);
expect("akun masih diperiksa: semua nonaktif", options({ engines: undefined }).map((item) => [item.group, item.label, item.disabled]), [["claude", "Memeriksa akun…", true], ["antigravity", "Memeriksa akun…", true], ["opencode", "Memeriksa akun…", true]]);

// OpenCode: mesin ketiga untuk bot tugas, tidak ditawarkan ke panel Tanya.
const opencode: EngineInfo = {
  id: "opencode", label: "OpenCode", available: true, defaultModel: "opencode/big-pickle",
  models: [{ id: "opencode/big-pickle", name: "OpenCode / Big Pickle" }, { id: "openai/gpt-5", name: "OpenAI / GPT-5" }] as EngineInfo["models"],
};
const withOpencode = options({ engines: [claude, gemini, opencode], engine: "opencode", defaultModel: (id, info) => (id === "claude" ? "claude-sonnet-5-6" : info?.defaultModel) });
expect("model OpenCode bisa dipilih di kotak chat", withOpencode.filter((item) => item.group === "opencode").map((item) => [item.value, item.label, item.meta]), [
  ["opencode:", "Bawaan bot", "Big Pickle"],
  ["opencode:opencode/big-pickle", "OpenCode / Big Pickle", undefined],
  ["opencode:openai/gpt-5", "OpenAI / GPT-5", undefined],
]);
expect("id model OpenCode yang memuat garis miring terbaca utuh", parseModelChoice("opencode:openai/gpt-5"), { kind: "model", engine: "opencode", model: "openai/gpt-5" });
expect("panel Tanya hanya menawarkan mesin layanan", [...new Set(options({ engines: [claude, gemini, opencode], scope: "service" }).map((item) => item.group))], ["claude", "antigravity"]);
expect("mesin per pemakai", [engineIdsFor("task"), engineIdsFor("service")], [["claude", "antigravity", "opencode"], ["claude", "antigravity"]]);
expect("model lama yang tidak terdaftar tetap terpilih", options({ model: "lama" }).find((item) => item.value === "claude:lama")?.meta, "tidak terdaftar");
expect("semua pilihan bisa dicari lewat nama mesin", options().every((item) => /claude|gemini|opencode/i.test(item.keywords ?? "")), true);
expect("arti nilai pilihan", [parseModelChoice("claude:"), parseModelChoice("claude:x:y"), parseModelChoice("account:antigravity")], [
  { kind: "model", engine: "claude" },
  { kind: "model", engine: "claude", model: "x:y" },
  { kind: "account" },
]);
expect("nama mesin disebut sekali di chip", [modelChipLabel("antigravity", "Gemini Hydrogen"), modelChipLabel("claude", "Sonnet"), modelChipLabel("claude", undefined)], ["Gemini Hydrogen", "Claude Sonnet", "Claude"]);
expect("nama yang hanya nama mesin tidak jadi kosong", shortModel("Claude", "claude"), "Claude");
expect("nama model OpenCode tanpa awalan penyedia yang sama dengan mesinnya", [shortModel("OpenCode / Big Pickle", "opencode"), modelChipLabel("opencode", "OpenCode / Big Pickle"), modelChipLabel("opencode", "OpenAI / GPT-5")], ["Big Pickle", "OpenCode Big Pickle", "OpenCode OpenAI / GPT-5"]);
const chip = render(<EngineModelChip engines={[claude, gemini]} engine="claude" model={undefined} defaultModel={() => "claude-sonnet-5-6"} onChange={() => undefined} />);
expect("chip model bernama Mesin dan model", chip.includes('aria-label="Mesin dan model"') && chip.includes(">Claude Sonnet 5.6<"), true);

// ---------- contoh tugas baru ----------
expect("contoh hanya untuk bot yang ada", newTaskExamples([{ id: "qa" }, { id: "devops" }]).map((item) => item.role), ["qa", "devops"]);
expect("tanpa bot: tanpa contoh", newTaskExamples([]), []);

// Model bawaan di pemilih: peran khusus tidak boleh memakai model reviewer
{
  const settings = {
    claudeModels: { qa: "model-qa" },
    geminiModels: {},
    opencodeModels: { "tech-writer": "penyedia/model" },
    defaults: { claudeModels: { qa: "env-qa", engineer: "env-engineer", reviewer: "env-reviewer" } },
  } as unknown as SettingsView;
  expect(
    "model bawaan: Pengaturan, .env, lalu diserahkan ke server untuk peran khusus",
    [botDefaultModel(settings, "qa", "claude"), botDefaultModel(settings, "engineer", "claude"), botDefaultModel(settings, "tech-writer", "claude") ?? "ikut server", botDefaultModel(settings, "tech-writer", "opencode")],
    ["model-qa", "env-engineer", "ikut server", "penyedia/model"],
  );
}

const prUrl = "https://github.com/acme/webapp/pull/77";
expect("tautan PR dikenali di tengah kalimat", findTrackerUrl(`tolong cek (${prUrl}) dan sekitarnya`), prUrl);
expect("tautan issue dengan jangkar", findTrackerUrl(`${prUrl.replace("pull", "issues")}#issuecomment-1 ya`), `${prUrl.replace("pull", "issues")}#issuecomment-1`);
expect("tautan lain tidak ditawarkan", [findTrackerUrl("https://github.com/acme/webapp"), findTrackerUrl("lihat pull/77")], [undefined, undefined]);
expect("impor ke draf kosong", mergeImport("  ", "PROMPT", prUrl), { text: "PROMPT", replaced: true });
expect("draf yang hanya berisi tautan diganti", mergeImport(` ${prUrl}\n`, "PROMPT", prUrl), { text: "PROMPT", replaced: true });
expect("tulisan pemilik dipertahankan di atas prompt", mergeImport(`Cek alur kupon dulu.\n${prUrl}\n`, "PROMPT", prUrl), {
  text: `Cek alur kupon dulu.\n${prUrl}\n\nPROMPT`,
  replaced: false,
});

// ---------- kartu persetujuan dan kotak chat ----------
const approval = render(
  <ApprovalCard event={{ type: "approval", approvalId: "a", role: "devops", toolName: "Bash", input: { command: "docker compose up" }, description: "Ganti container", canRemember: true } as never} />,
);
const buttons = [...approval.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
expect("urutan tombol persetujuan", buttons, ["Izinkan", "Izinkan &amp; ingat", "Tolak"]);
expect("perintah tampil di blok sunken", /<pre class="[^"]*bg-sunken[^"]*">docker compose up<\/pre>/.test(approval), true);

const composer = render(
  <ComposerCard roles={[] as RoleInfo[]} onMention={() => undefined} text="" onText={() => undefined} attachments={[]} onAddFiles={() => undefined}
    onRemoveAttachment={() => undefined} canSend canSubmit onSend={() => undefined} placeholder="Tulis" hint="PETUNJUK" footerRight="PEMAKAIAN" />,
);
expect("petunjuk di kiri, pemakaian di kanan, di bawah toolbar", composer.indexOf("data-composer-toolbar") < composer.indexOf("PETUNJUK") && composer.indexOf("PETUNJUK") < composer.indexOf("PEMAKAIAN"), true);
expect("nama tombol kotak chat tetap", ['aria-label="Lampirkan berkas"', 'aria-label="Kirim"', 'aria-label="Arahan untuk agen"'].every((name) => composer.includes(name)), true);

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan alur chat tugas lulus.");
process.exit(0);
