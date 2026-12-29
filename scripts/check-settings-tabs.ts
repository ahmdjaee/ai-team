/** Uji halaman Pengaturan: tab dari URL, pilihan mesin bot, dan komposisi penyimpanan. Deterministik: bun run check:settings-tabs */
import type { EngineInfo, StorageSummary } from "../web/api.ts";
import { OPENCODE_TARGETS, opencodeLoginActive, opencodeLoginStatus, opencodeSubmitLabel } from "../web/lib/opencode-account.ts";
import { engineOptions } from "../web/lib/settings-bots.ts";
import { SETTINGS_TABS, settingsPath, settingsTabNote, settingsTabOf, withSettingsTab } from "../web/lib/settings-tabs.ts";
import { formatBytes, storageParts } from "../web/lib/storage.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Daftar tab
expect(
  "tujuh tab dengan urutan desain",
  SETTINGS_TABS.map((tab) => tab.label),
  ["Akun AI", "Bot", "Peran dan prompt", "Guardrail", "Playbook", "Notifikasi", "Penyimpanan"],
);
expect("id tab unik", new Set(SETTINGS_TABS.map((tab) => tab.id)).size, SETTINGS_TABS.length);

// 2. ?tab= → tab
expect("setiap id terbaca sebagai tabnya", SETTINGS_TABS.map((tab) => settingsTabOf(tab.id)), SETTINGS_TABS.map((tab) => tab.id));
expect("tanpa ?tab= membuka Akun AI", [settingsTabOf(null), settingsTabOf(undefined), settingsTabOf("")], ["accounts", "accounts", "accounts"]);
expect("nilai tidak dikenal jatuh ke Akun AI", ["context", "Bots", "bots ", "__proto__"].map(settingsTabOf), ["accounts", "accounts", "accounts", "accounts"]);

// 3. Tab → URL
expect("pindah tab mempertahankan parameter lain", withSettingsTab("?project=P-1&tab=bots", "storage").toString(), "project=P-1&tab=storage");
const original = new URLSearchParams("tab=bots");
withSettingsTab(original, "storage");
expect("query asal tidak ikut berubah", original.toString(), "tab=bots");
expect("tautan ke satu tab", settingsPath("accounts"), "/settings?tab=accounts");
expect("tautan membawa saringan, bukan tab halaman asal", settingsPath("bots", "?project=P-1&tab=memory&doc=a.md"), "/settings?project=P-1&tab=bots");
expect(
  "tautan terbaca kembali sebagai tab yang sama",
  SETTINGS_TABS.every((tab) => settingsTabOf(new URL(settingsPath(tab.id, "role=qa"), "http://x").searchParams.get("tab")) === tab.id),
  true,
);

// 4. Keterangan kepala halaman
expect(
  "tersimpan otomatis hanya di tab tanpa tombol Simpan",
  SETTINGS_TABS.filter((tab) => settingsTabNote(tab.id) === "Perubahan tersimpan otomatis").map((tab) => tab.id),
  ["bots", "notifications"],
);

// 5. Pilihan Mesin
const engine = (id: EngineInfo["id"], available: boolean, reason?: string): EngineInfo => ({ id, label: id, available, reason, models: [] });
const blockedOf = (options: ReturnType<typeof engineOptions>) => options.filter((option) => option.disabled).map((option) => option.value);
const allReady = [engine("claude", true), engine("antigravity", true), engine("opencode", true)];
expect(
  "semua mesin siap bisa dipilih",
  engineOptions("claude", allReady),
  [{ value: "claude", label: "Claude" }, { value: "antigravity", label: "Gemini" }, { value: "opencode", label: "OpenCode" }],
);
const geminiOff = engineOptions("claude", [engine("claude", true), engine("antigravity", false, "Tambahkan akun Gemini dulu"), engine("opencode", true)]);
expect("mesin tanpa akun tidak bisa dipilih dan menyebut alasannya", [blockedOf(geminiOff), geminiOff[1]?.description], [["antigravity"], "Tambahkan akun Gemini dulu"]);
expect(
  "mesin terpasang tetap terbaca walau akunnya bermasalah",
  blockedOf(engineOptions("antigravity", [engine("claude", true), engine("antigravity", false), engine("opencode", true)])),
  [],
);
expect("akun belum termuat: hanya mesin terpasang yang hidup", blockedOf(engineOptions("claude")), ["antigravity", "opencode"]);
expect(
  "kurator dan Tanya hanya menawarkan mesin layanan",
  engineOptions("claude", allReady, "service").map((option) => option.value),
  ["claude", "antigravity"],
);

// 5b. Dialog akun OpenCode
expect("pilihan penyedia: gratis dulu, lalu login", OPENCODE_TARGETS.map((item) => item.value), ["free", "opencode", "openai"]);
expect(
  "login berjalan selama CLI hidup atau hasilnya diperiksa",
  (["starting", "awaiting", "verifying", "done", "failed", "cancelled"] as const).map((phase) => opencodeLoginActive({ phase })),
  [true, true, true, false, false, false],
);
expect("tanpa login: tidak berjalan", opencodeLoginActive(undefined), false);
const loginView = (phase: "awaiting" | "failed", error?: string) => ({ integration: "openai" as const, phase, error, startedAt: "2026-12-30T00:00:00Z" });
expect("status menunggu", opencodeLoginStatus(loginView("awaiting"), false), "Menunggu Anda menyelesaikan login di browser.");
expect("status gagal memakai pesan dari server", opencodeLoginStatus(loginView("failed", "Kode kedaluwarsa."), false), "Kode kedaluwarsa.");
expect("sedang mengirim mengalahkan status lain", opencodeLoginStatus(loginView("awaiting"), true), "Menghubungkan…");
expect(
  "teks tombol utama",
  [opencodeSubmitLabel("free", false), opencodeSubmitLabel("free", true), opencodeSubmitLabel("openai", false)],
  ["Pakai model gratis", "Periksa ulang model", "Mulai login"],
);

// 6. Penyimpanan
const storage = (patch: Partial<StorageSummary>): StorageSummary => ({
  totalBytes: 0,
  tasksAssetsBytes: 0,
  tasksThreadsBytes: 0,
  tasksDownloadsBytes: 0,
  tasksUploadsBytes: 0,
  claudeCliBytes: 0,
  geminiCliBytes: 0,
  reclaimable: { dummyUploadsBytes: 0, dummyUploadsFiles: 0, cliCacheBytes: 0, cliCacheItems: 0, totalBytes: 0 },
  ...patch,
});
expect(
  "kategori menjumlahkan sumbernya",
  storageParts(storage({ claudeCliBytes: 40, geminiCliBytes: 10, tasksAssetsBytes: 10, tasksThreadsBytes: 5, tasksDownloadsBytes: 10, tasksUploadsBytes: 25 })),
  [{ id: "cliCache", bytes: 50, percent: 50 }, { id: "taskData", bytes: 25, percent: 25 }, { id: "dummyUploads", bytes: 25, percent: 25 }],
);
expect("penyimpanan kosong tidak membagi nol", storageParts(storage({})).map((part) => part.percent), [0, 0, 0]);
expect("format ukuran memakai koma", [formatBytes(512), formatBytes(1536), formatBytes(417 * 1024 ** 2), formatBytes(3.23 * 1024 ** 3)], ["512 B", "1,5 KB", "417,0 MB", "3,23 GB"]);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian halaman Pengaturan lulus.");
