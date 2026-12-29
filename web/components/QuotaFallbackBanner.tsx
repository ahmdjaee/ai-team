import { useEffect, useState } from "react";
import { api, type EngineId, type QuotaAlert } from "../api.ts";
import { ENGINE_SHORT } from "./EnginePicker.tsx";

/**
 * Saran fallback mesin yang tenang di atas kotak chat: hanya muncul jika kuota mesin yang sedang
 * dipilih menyentuh ambang peringatan (bawaan ≥90%) dari cache pemakaian server.
 */
export function QuotaFallbackBanner({
  engine,
  onSwitchEngine,
}: {
  engine: EngineId;
  onSwitchEngine?: (next: EngineId) => void;
}) {
  const [alerts, setAlerts] = useState<QuotaAlert[]>([]);

  useEffect(() => {
    let active = true;
    void api
      .quotaAlerts()
      .then((res) => {
        if (active) setAlerts(res.alerts);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [engine]);

  const alert = alerts.find((item) => item.engine === engine);
  if (!alert) return null;

  return (
    <div
      data-quota-fallback
      className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-tag-yellow px-3 py-1.5 text-xs text-tag-yellow-ink"
    >
      <span className="min-w-0 flex-1">
        Kuota <strong>{ENGINE_SHORT[alert.engine]}</strong> hampir habis ({alert.percent}% · {alert.label}).
      </span>
      {alert.fallbackEngine && onSwitchEngine && (
        <button
          type="button"
          onClick={() => onSwitchEngine(alert.fallbackEngine!)}
          className="shrink-0 rounded-md border border-tag-yellow-ink/30 bg-page px-2.5 py-0.5 font-medium text-ink transition-colors hover:bg-hover"
        >
          Pindah ke {ENGINE_SHORT[alert.fallbackEngine]}
        </button>
      )}
    </div>
  );
}
