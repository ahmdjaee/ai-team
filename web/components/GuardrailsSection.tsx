import { useEffect, useState } from "react";
import type { GuardrailSettings } from "../api.ts";
import type { SettingsPatch } from "../../server/settings.ts";
import { Button } from "./Button.tsx";

/**
 * Pengaturan guardrail biaya & langkah per giliran, plus ambang saran fallback kuota langganan.
 * Nilai 0 menonaktifkan batas sehingga tidak mengganggu alur kerja yang sudah ada.
 */
export function GuardrailsSection({
  guardrails,
  saving,
  save,
}: {
  guardrails: GuardrailSettings;
  saving: boolean;
  save: (patch: SettingsPatch) => void;
}) {
  const [maxCost, setMaxCost] = useState(String(guardrails.maxTaskCostUsd));
  const [maxTurns, setMaxTurns] = useState(String(guardrails.maxTurnsPerRun));
  const [quotaWarn, setQuotaWarn] = useState(String(guardrails.quotaWarnPercent));

  useEffect(() => {
    setMaxCost(String(guardrails.maxTaskCostUsd));
    setMaxTurns(String(guardrails.maxTurnsPerRun));
    setQuotaWarn(String(guardrails.quotaWarnPercent));
  }, [guardrails.maxTaskCostUsd, guardrails.maxTurnsPerRun, guardrails.quotaWarnPercent]);

  const parsedCost = Math.max(0, Math.min(500, Number(maxCost) || 0));
  const parsedTurns = Math.max(0, Math.min(500, Math.round(Number(maxTurns) || 0)));
  const parsedWarn = Math.max(50, Math.min(100, Math.round(Number(quotaWarn) || 90)));

  const dirty =
    Number(parsedCost.toFixed(2)) !== guardrails.maxTaskCostUsd ||
    parsedTurns !== guardrails.maxTurnsPerRun ||
    parsedWarn !== guardrails.quotaWarnPercent;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    save({
      guardrails: {
        maxTaskCostUsd: Number(parsedCost.toFixed(2)),
        maxTurnsPerRun: parsedTurns,
        quotaWarnPercent: parsedWarn,
      },
    });
  };

  return (
    <section data-guardrails-section className="mt-7">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-xs uppercase tracking-wide text-muted">Guardrail biaya &amp; langkah</h3>
          <p className="mt-1 text-xs text-faint">
            Jeda otomatis bila tugas melewati batas biaya atau langkah agar mode Auto tidak berputar tanpa kendali. Isi{" "}
            <span className="font-mono">0</span> untuk menonaktifkan batas.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="mt-3 overflow-hidden rounded-lg border border-line bg-panel">
        <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
          <label className="block p-3.5">
            <span className="block text-xs font-medium text-ink">Batas biaya per tugas (USD)</span>
            <input
              type="number"
              min={0}
              max={500}
              step="0.25"
              value={maxCost}
              onChange={(e) => setMaxCost(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
            <span className="mt-1 block text-[11px] text-faint">
              Contoh: 2.50 · tugas dijeda dan minta konfirmasi untuk lanjut.
            </span>
          </label>

          <label className="block p-3.5">
            <span className="block text-xs font-medium text-ink">Batas langkah (turn) per giliran</span>
            <input
              type="number"
              min={0}
              max={500}
              step="1"
              value={maxTurns}
              onChange={(e) => setMaxTurns(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
            <span className="mt-1 block text-[11px] text-faint">
              Contoh: 40 · mencegah loop panjang dalam satu giliran agen.
            </span>
          </label>

          <label className="block p-3.5">
            <span className="block text-xs font-medium text-ink">Ambang saran fallback kuota (%)</span>
            <input
              type="number"
              min={50}
              max={100}
              step="5"
              value={quotaWarn}
              onChange={(e) => setQuotaWarn(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-line bg-page px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
            <span className="mt-1 block text-[11px] text-faint">
              Tampilkan saran pindah mesin di chat saat kuota ≥ {parsedWarn}%.
            </span>
          </label>
        </div>

        <div className="flex items-center justify-between border-t border-line bg-sunken/40 px-3.5 py-2">
          <span className="text-[11px] text-faint">
            {guardrails.maxTaskCostUsd > 0 || guardrails.maxTurnsPerRun > 0
              ? `Aktif: ${[
                  guardrails.maxTaskCostUsd > 0 ? `maks $${guardrails.maxTaskCostUsd.toFixed(2)}/tugas` : "",
                  guardrails.maxTurnsPerRun > 0 ? `maks ${guardrails.maxTurnsPerRun} turn/giliran` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}`
              : "Batas biaya & turn saat ini nonaktif."}
          </span>
          <Button type="submit" size="xs" disabled={saving || !dirty}>
            {saving ? "Menyimpan…" : "Simpan guardrail"}
          </Button>
        </div>
      </form>
    </section>
  );
}
