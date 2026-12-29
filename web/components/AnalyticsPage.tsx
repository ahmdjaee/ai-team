import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ROLE_SHORT, STATUS_LABEL, STATUS_STYLE, api, type QuotaAlert, type UsageAnalytics } from "../api.ts";
import { projectPath, taskPath } from "../lib/paths.ts";
import { ENGINE_SHORT } from "./EnginePicker.tsx";

const WINDOWS = [
  [7, "7 hari"],
  [30, "30 hari"],
  [90, "90 hari"],
  [0, "Semua"],
] as const;

function usd(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  if (value >= 10) return `$${value.toFixed(2)}`;
  if (value >= 0.1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(4)}`;
}

/**
 * Halaman Analitik Pemakaian & Biaya (`/analytics`) — tren harian, rincian per project,
 * per bot, per mesin, tugas termahal, serta status peringatan kuota langganan.
 */
export function AnalyticsPage() {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<{ analytics: UsageAnalytics; quotaAlerts: QuotaAlert[] }>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    setError(undefined);
    void api
      .usageAnalytics(days)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [days]);

  const analytics = data?.analytics;
  const quotaAlerts = data?.quotaAlerts ?? [];
  const maxDaily = analytics ? Math.max(0.0001, ...analytics.daily.map((d) => d.costUsd)) : 1;

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-line px-8 pt-5 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-ink">Analitik &amp; Biaya</h2>
          <div className="ml-auto flex items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-xs">
            {WINDOWS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={days === value}
                onClick={() => setDays(value)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  days === value ? "bg-hover font-medium text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-1.5 text-xs text-muted">
          Ringkasan pemakaian biaya bot, panel Tanya, kurator, serta distribusi per project &amp; peran.
          Angka biaya berasal dari Claude; penugasan Gemini tercatat di jumlah tugas/penugasan.
        </p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-[1040px] space-y-6">
          {error && <p className="rounded-lg border border-line bg-tag-red p-3 text-xs text-tag-red-ink">{error}</p>}
          {!analytics && !error && <p className="text-xs text-faint">Memuat analitik…</p>}

          {analytics && (
            <>
              {quotaAlerts.length > 0 && (
                <section className="rounded-xl border border-line bg-tag-yellow px-4 py-3 text-xs text-tag-yellow-ink">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>Peringatan kuota langganan:</strong>{" "}
                      {quotaAlerts
                        .map(
                          (a) =>
                            `${ENGINE_SHORT[a.engine]} ${a.percent}% (${a.label})${
                              a.fallbackEngine ? ` — disarankan beralih sementara ke ${ENGINE_SHORT[a.fallbackEngine]}` : ""
                            }`,
                        )
                        .join(" · ")}
                    </div>
                    <Link to="/settings" className="font-medium underline underline-offset-2">
                      Atur di Pengaturan
                    </Link>
                  </div>
                </section>
              )}

              {/* KPI Ringkasan */}
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <div className="rounded-xl border border-line bg-panel p-4">
                  <span className="text-[11px] font-medium text-muted">Total estimasi biaya</span>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                    {usd(analytics.totals.totalCostUsd)}
                  </p>
                  <span className="mt-1 block text-[11px] text-faint">
                    Bot {usd(analytics.totals.botCostUsd)} · Tanya {usd(analytics.totals.askCostUsd)}
                  </span>
                </div>

                <div className="rounded-xl border border-line bg-panel p-4">
                  <span className="text-[11px] font-medium text-muted">Kurator &amp; riwayat terhapus</span>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                    {usd(analytics.totals.curatorCostUsd + analytics.totals.deletedCostUsd)}
                  </p>
                  <span className="mt-1 block text-[11px] text-faint">
                    Kurator {usd(analytics.totals.curatorCostUsd)} · Dihapus {usd(analytics.totals.deletedCostUsd)}
                  </span>
                </div>

                <div className="rounded-xl border border-line bg-panel p-4">
                  <span className="text-[11px] font-medium text-muted">Jumlah tugas</span>
                  <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-ink">
                    {analytics.totals.totalTasks}
                  </p>
                  <span className="mt-1 block text-[11px] text-faint">
                    {analytics.totals.doneTasks} selesai · {analytics.totals.activeTasks} aktif · {analytics.totals.failedTasks} gagal
                  </span>
                </div>

                <div className="rounded-xl border border-line bg-panel p-4">
                  <span className="text-[11px] font-medium text-muted">Penugasan per mesin</span>
                  <div className="mt-1.5 space-y-1 text-xs">
                    {analytics.byEngine.map((row) => (
                      <div key={row.engine} className="flex items-center justify-between">
                        <span className="text-ink">{ENGINE_SHORT[row.engine]}</span>
                        <span className="font-mono text-muted">
                          {row.assignments}× {row.costUsd > 0 ? `· ${usd(row.costUsd)}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Tren harian (bar chart CSS ringan) */}
              <section className="rounded-xl border border-line bg-panel p-4">
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Tren biaya harian ({analytics.daily.length} hari terakhir)
                  </h3>
                  <span className="font-mono text-[11px] text-faint">
                    Puncak {usd(Math.max(0, ...analytics.daily.map((d) => d.costUsd)))}/hari
                  </span>
                </div>
                <div className="flex h-32 items-end gap-1 pt-2">
                  {analytics.daily.map((point) => {
                    const heightPct = point.costUsd > 0 ? Math.max(6, Math.round((point.costUsd / maxDaily) * 100)) : 2;
                    return (
                      <div
                        key={point.date}
                        title={`${point.date}: ${usd(point.costUsd)} (${point.tasks} tugas)`}
                        className="group relative flex h-full min-w-0 flex-1 items-end"
                      >
                        <div
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t-sm transition-colors ${
                            point.costUsd > 0 ? "bg-accent/80 group-hover:bg-accent" : "bg-line"
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 flex justify-between font-mono text-[10px] text-faint">
                  <span>{analytics.daily[0]?.date}</span>
                  <span>{analytics.daily[Math.floor(analytics.daily.length / 2)]?.date}</span>
                  <span>{analytics.daily.at(-1)?.date}</span>
                </div>
              </section>

              {/* Rincian per project & per bot */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <section className="rounded-xl border border-line bg-panel p-4">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Per project</h3>
                  {analytics.byProject.length === 0 ? (
                    <p className="text-xs text-faint">Belum ada pemakaian pada rentang ini.</p>
                  ) : (
                    <div className="divide-y divide-line text-xs">
                      {analytics.byProject.map((row) => (
                        <div key={row.projectId} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                          <Link
                            to={projectPath(row.projectId)}
                            className="min-w-0 flex-1 truncate font-medium text-ink hover:underline"
                          >
                            {row.projectName}
                          </Link>
                          <span className="shrink-0 text-faint">{row.tasks} tugas</span>
                          <span className="w-20 shrink-0 text-right font-mono font-medium tabular-nums text-ink">
                            {usd(row.totalCostUsd)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-line bg-panel p-4">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Per bot</h3>
                  <div className="space-y-2.5 text-xs">
                    {analytics.byRole.map((row) => (
                      <div key={row.role}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-ink">{ROLE_SHORT[row.role]}</span>
                          <span className="font-mono text-muted">
                            {row.tasks} tugas · {usd(row.costUsd)} ({row.sharePercent}%)
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-hover">
                          <div
                            className="h-full rounded-full bg-accent/80"
                            style={{ width: `${row.sharePercent}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              </div>

              {/* Tugas dengan biaya terbesar */}
              {analytics.topTasks.length > 0 && (
                <section className="rounded-xl border border-line bg-panel p-4">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Tugas dengan biaya terbesar</h3>
                  <div className="divide-y divide-line text-xs">
                    {analytics.topTasks.map((item) => (
                      <div key={item.id} className="flex flex-wrap items-center gap-2.5 py-2 first:pt-0 last:pb-0">
                        <Link to={taskPath(item.id)} className="min-w-0 flex-1 truncate font-medium text-ink hover:underline">
                          <span className="mr-2 font-mono text-[11px] text-muted">{item.id}</span>
                          {item.title}
                        </Link>
                        <span className="shrink-0 text-[11px] text-faint">{item.projectName}</span>
                        <span className="shrink-0 text-[11px] text-muted">{ROLE_SHORT[item.role]}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] ${STATUS_STYLE[item.status]}`}>
                          {STATUS_LABEL[item.status]}
                        </span>
                        <span className="w-20 shrink-0 text-right font-mono font-medium tabular-nums text-ink">
                          {usd(item.totalCostUsd)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
