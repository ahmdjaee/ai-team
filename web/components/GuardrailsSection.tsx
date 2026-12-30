import { useEffect, useState } from "react";
import type { GuardrailSettings } from "../api.ts";
import type { SettingsPatch } from "../../server/settings.ts";
import { LEAD, LINE_LIST } from "../lib/settings-ui.ts";
import { Button } from "./Button.tsx";

/** Satu setelan: label dan penjelasan di kiri, isian angka beserta satuannya di kanan. */
function NumberRow({
  id,
  label,
  hint,
  unit,
  min,
  max,
  step,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  unit: string;
  min: number;
  max: number;
  step: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-[13px] font-medium text-ink">
          {label}
        </label>
        <p id={`${id}-hint`} className="mt-0.5 text-xs leading-5 text-muted">
          {hint}
        </p>
      </div>
      <div className="flex h-9 w-32 shrink-0 items-center gap-2 rounded-lg border border-line-strong bg-raised px-3 focus-within:border-accent">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-describedby={`${id}-hint ${id}-unit`}
          className="w-full min-w-0 flex-1 bg-transparent text-xs tabular-nums text-ink outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
        <span id={`${id}-unit`} className="shrink-0 text-[11px] text-faint">
          {unit}
        </span>
      </div>
    </div>
  );
}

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
    <section data-guardrails-section>
      <p className={LEAD}>
        Tugas dijeda otomatis saat melewati batas biaya atau langkah, supaya mode Auto tidak berputar tanpa kendali. Isi 0
        untuk menonaktifkan batas.
      </p>

      <form onSubmit={submit} className="mt-4">
        <div className={LINE_LIST}>
          <NumberRow
            id="guardrail-cost"
            label="Batas biaya per tugas"
            hint="Tugas dijeda dan minta konfirmasi untuk lanjut. Contoh: 2.50."
            unit="USD"
            min={0}
            max={500}
            step="0.25"
            value={maxCost}
            onChange={setMaxCost}
          />
          <NumberRow
            id="guardrail-turns"
            label="Batas langkah per giliran"
            hint="Mencegah loop panjang dalam satu giliran agen. Contoh: 40."
            unit="langkah"
            min={0}
            max={500}
            step="1"
            value={maxTurns}
            onChange={setMaxTurns}
          />
          <NumberRow
            id="guardrail-quota"
            label="Ambang saran pindah mesin"
            hint={`Saran muncul di chat saat kuota langganan ≥ ${parsedWarn}%.`}
            unit="%"
            min={50}
            max={100}
            step="5"
            value={quotaWarn}
            onChange={setQuotaWarn}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-faint">
            {guardrails.maxTaskCostUsd > 0 || guardrails.maxTurnsPerRun > 0
              ? `Aktif: ${[
                  guardrails.maxTaskCostUsd > 0 ? `maks $${guardrails.maxTaskCostUsd.toFixed(2)}/tugas` : "",
                  guardrails.maxTurnsPerRun > 0 ? `maks ${guardrails.maxTurnsPerRun} langkah/giliran` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}`
              : "Batas biaya & langkah saat ini nonaktif."}
          </span>
          <Button type="submit" size="sm" disabled={saving || !dirty}>
            {saving ? "Menyimpan…" : "Simpan guardrail"}
          </Button>
        </div>
      </form>
    </section>
  );
}
