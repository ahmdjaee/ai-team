/** Uji logika header tugas Opsi 4 & telemetri kotak chat. Deterministik: bun run check:task-header */
import {
  CONTEXT_WARN_PERCENT,
  formatCompactCost,
  formatComposerTelemetry,
  formatProjectHeaderMeta,
  nextProjectSettingsTab,
  nextSettingsTab,
  statusDotClass,
} from "../web/lib/task-header.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(
    `${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`,
  );
}

// 1. Tombol ⋯ langsung ke Setelan (toggle)
expect("⋯ dari work buka settings", nextSettingsTab("work"), "settings");
expect("⋯ dari report buka settings", nextSettingsTab("report"), "settings");
expect("⋯ dari settings kembali ke work", nextSettingsTab("settings"), "work");

// 4. Format biaya ringkas
expect("biaya 0 kosong", formatCompactCost(0), "");
expect("biaya negatif kosong", formatCompactCost(-1), "");
expect("biaya NaN kosong", formatCompactCost(Number.NaN), "");
expect("biaya >= $1 pakai 2 desimal", formatCompactCost(25.521), "$25.52");
expect("biaya $0.01–$0.99 pakai 3 desimal", formatCompactCost(0.1284), "$0.128");
expect("biaya < $0.01 pakai 4 desimal", formatCompactCost(0.0042), "$0.0042");

// 5. Telemetri kotak chat
expect("kosong saat tanpa konteks & biaya 0", formatComposerTelemetry(undefined, 0), undefined);
expect("hanya konteks", formatComposerTelemetry({ usedTokens: 731_000, maxTokens: 1_000_000, percentage: 73 }, 0), {
  label: "73%",
  title: "Konteks 73% (731k / 1M)",
  warn: false,
});
expect("hanya biaya", formatComposerTelemetry(undefined, 25.521), {
  label: "$25.52",
  title: "Biaya $25.5210",
  warn: false,
});
expect("konteks + biaya normal", formatComposerTelemetry({ usedTokens: 731_000, maxTokens: 1_000_000, percentage: 73 }, 25.521), {
  label: "73% · $25.52",
  title: "Konteks 73% (731k / 1M) · Biaya $25.5210",
  warn: false,
});
expect(
  "konteks melewati ambang peringatan",
  formatComposerTelemetry({ usedTokens: 820_000, maxTokens: 1_000_000, percentage: CONTEXT_WARN_PERCENT }, 1.5),
  {
    label: "80% · $1.50",
    title: "Konteks 80% (820k / 1M) — mendekati batas ringkas otomatis · Biaya $1.5000",
    warn: true,
  },
);

// 6. Warna titik status
expect("dot waiting kuning", statusDotClass("waiting"), "bg-tag-yellow-ink");
expect("dot needs_review oranye", statusDotClass("needs_review"), "bg-tag-orange-ink");
expect("dot failed merah", statusDotClass("failed"), "bg-tag-red-ink");
expect("dot running aksen", statusDotClass("running"), "bg-accent");
expect("dot done hijau", statusDotClass("done"), "bg-tag-green-ink");
expect("dot queued redup", statusDotClass("queued"), "bg-faint");
expect("dot cancelled redup", statusDotClass("cancelled"), "bg-faint");

// 7. Header project (toggle ⋯ → Setelan & ringkasan meta)
expect("project ⋯ dari recap buka settings", nextProjectSettingsTab("recap"), "settings");
expect("project ⋯ dari context buka settings", nextProjectSettingsTab("context"), "settings");
expect("project ⋯ dari settings kembali ke context", nextProjectSettingsTab("settings"), "context");
expect("meta project dengan biaya & waiting", formatProjectHeaderMeta({ costUsd: 3.7188, taskCount: 9, waitingCount: 2 }), {
  cost: "$3.72",
  waiting: "2 butuh Anda",
  title: "9 tugas · 2 butuh Anda · Biaya $3.7188",
});
expect("meta project tanpa biaya & tanpa waiting", formatProjectHeaderMeta({ costUsd: 0, taskCount: 4, waitingCount: 0 }), {
  cost: "",
  waiting: "",
  title: "4 tugas",
});

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan header tugas lulus.");
