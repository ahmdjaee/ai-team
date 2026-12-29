import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { STATUS_LABEL, STATUS_STYLE, api, type QuotaAlert, type UsageAnalytics } from "../api.ts";
import { PERIOD_TABS, barHeight, peakDay, periodDays, sharePercent, usd, type PeriodTab } from "../lib/analytics.ts";
import { shortDate } from "../lib/day.ts";
import { ENGINE_SHORT } from "../lib/engines.ts";
import { projectPath, taskPath } from "../lib/paths.ts";
import { roleShortOf, roleToneOf } from "../lib/role-presentation.ts";
import { settingsPath } from "../lib/settings-tabs.ts";
import { PageHeader } from "./PageHeader.tsx";
import { TabBar } from "./TabBar.tsx";

/**
 * Halaman Analitik (`/analytics`): biaya harian, rincian per project dan per bot, tugas termahal,
 * serta peringatan kuota langganan.
 */
export function AnalyticsPage() {
  const [period, setPeriod] = useState<PeriodTab>("30");
  const days = periodDays(period);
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

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Analitik"
        actions={
          <span className="pr-2 text-xs text-faint">Biaya berasal dari Claude. Penugasan Gemini dihitung per tugas.</span>
        }
      />
      <TabBar ariaLabel="Periode" tabs={PERIOD_TABS} value={period} onChange={setPeriod} />

      <div className="@container min-h-0 flex-1 space-y-9 overflow-y-auto px-6 pt-7 pb-10">
        {error && <p className="rounded-lg bg-tag-red px-3 py-2 text-[13px] text-tag-red-ink">{error}</p>}
        {!analytics && !error && <p className="text-[13px] text-faint">Memuat analitik…</p>}
        {analytics && (
          <>
            {quotaAlerts.length > 0 && <QuotaNotice alerts={quotaAlerts} />}
            <Totals analytics={analytics} />
            <DailyCost daily={analytics.daily} allTime={analytics.days === 0} />

            <div className="grid grid-cols-1 gap-x-12 gap-y-9 @3xl:grid-cols-2">
              <section>
                <SectionTitle>Per project</SectionTitle>
                {analytics.byProject.length === 0 && (
                  <p className="py-2 text-[13px] text-faint">Belum ada pemakaian pada rentang ini.</p>
                )}
                {analytics.byProject.map((row) => (
                  <Row key={row.projectId} cost={row.totalCostUsd}>
                    <Link to={projectPath(row.projectId)} className="min-w-0 flex-1 truncate text-ink hover:underline">
                      {row.projectName}
                    </Link>
                    <span className="shrink-0 tabular-nums text-faint">{row.tasks} tugas</span>
                  </Row>
                ))}
              </section>

              <section>
                <SectionTitle>Per bot</SectionTitle>
                {analytics.byRole.map((row) => (
                  <Row key={row.role} cost={row.costUsd}>
                    <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full bg-current ${roleToneOf(row.role).ink}`} />
                    <span className="min-w-0 flex-1 truncate text-ink">{roleShortOf(row.role)}</span>
                    <span className="shrink-0 tabular-nums text-faint">{row.tasks} tugas</span>
                    <span className="w-10 shrink-0 text-right tabular-nums text-faint">{row.sharePercent}%</span>
                  </Row>
                ))}
              </section>
            </div>

            {analytics.topTasks.length > 0 && (
              <section>
                <SectionTitle>Tugas dengan biaya terbesar</SectionTitle>
                {analytics.topTasks.map((item) => (
                  <Row key={item.id} cost={item.totalCostUsd}>
                    <Link to={taskPath(item.id)} className="min-w-0 flex-1 truncate text-ink hover:underline">
                      <span className="mr-2 text-xs text-faint">{item.id}</span>
                      {item.title}
                    </Link>
                    <span className="max-w-[30%] shrink-0 truncate text-xs text-faint">
                      {roleShortOf(item.role)} · {item.projectName}
                    </span>
                    <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs ${STATUS_STYLE[item.status]}`}>
                      {STATUS_LABEL[item.status]}
                    </span>
                  </Row>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-sm font-semibold text-ink">{children}</h2>;
}

/** Baris tabel bergaris tipis; biaya selalu di kolom paling kanan. */
function Row({ cost, children }: { cost: number; children: ReactNode }) {
  return (
    <div className="flex h-10 items-center gap-3 border-b border-line text-[13px]">
      {children}
      <span className="w-20 shrink-0 text-right font-medium tabular-nums text-ink">{usd(cost)}</span>
    </div>
  );
}

function QuotaNotice({ alerts }: { alerts: QuotaAlert[] }) {
  const text = alerts
    .map((alert) => {
      const fallback = alert.fallbackEngine ? ` — disarankan beralih sementara ke ${ENGINE_SHORT[alert.fallbackEngine]}` : "";
      return `${ENGINE_SHORT[alert.engine]} ${alert.percent}% (${alert.label})${fallback}`;
    })
    .join(" · ");
  return (
    <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-tag-yellow px-3 py-2 text-[13px] text-tag-yellow-ink">
      <div>
        <strong>Peringatan kuota langganan:</strong> {text}
      </div>
      <Link to={settingsPath("bots")} className="font-medium underline underline-offset-2">
        Atur di Pengaturan
      </Link>
    </section>
  );
}

function Totals({ analytics }: { analytics: UsageAnalytics }) {
  const { totals, byEngine } = analytics;
  const cost = [`Bot ${usd(totals.botCostUsd)}`, `Tanya ${usd(totals.askCostUsd)}`];
  if (totals.deletedCostUsd > 0) cost.push(`Terhapus ${usd(totals.deletedCostUsd)}`);
  const figures = [
    { label: "Total biaya", value: usd(totals.totalCostUsd), note: cost.join(" · ") },
    {
      label: "Kurator memori",
      value: usd(totals.curatorCostUsd),
      note: `${sharePercent(totals.curatorCostUsd, totals.totalCostUsd)}% dari total`,
    },
    {
      label: "Tugas",
      value: String(totals.totalTasks),
      note: `${totals.doneTasks} selesai · ${totals.activeTasks} aktif · ${totals.failedTasks} gagal`,
    },
    {
      label: "Penugasan",
      value: String(byEngine.reduce((sum, row) => sum + row.assignments, 0)),
      note: byEngine
        .map((row) => `${ENGINE_SHORT[row.engine]} ${row.assignments}${row.costUsd > 0 ? ` (${usd(row.costUsd)})` : ""}`)
        .join(" · "),
    },
  ];
  return (
    <section aria-label="Ringkasan" className="grid grid-cols-2 gap-y-6 @3xl:grid-cols-4">
      {figures.map((figure, index) => (
        <div
          key={figure.label}
          className={`min-w-0 pr-6 ${index % 2 === 1 ? "border-l border-line pl-6" : ""} ${
            index === 2 ? "@3xl:border-l @3xl:border-line @3xl:pl-6" : ""
          }`}
        >
          <p className="text-xs text-muted">{figure.label}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{figure.value}</p>
          <p className="mt-1 text-xs text-faint">{figure.note}</p>
        </div>
      ))}
    </section>
  );
}

/** Sampai sekian hari, tiap batang punya label tanggalnya sendiri. */
const LABEL_EACH_MAX = 10;

function DailyCost({ daily, allTime }: { daily: UsageAnalytics["daily"]; allTime: boolean }) {
  const peak = peakDay(daily);
  const each = daily.length <= LABEL_EACH_MAX;
  const labels = each ? daily : [daily[0], daily[Math.floor(daily.length / 2)], daily.at(-1)].filter((point) => point !== undefined);
  const gap = daily.length > 45 ? "gap-0.5" : "gap-2";
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <SectionTitle>Biaya harian</SectionTitle>
          {/* Server hanya mengirim tren 30 hari untuk seluruh riwayat. */}
          {allTime && <span className="text-xs text-faint">{daily.length} hari terakhir</span>}
        </div>
        {peak && (
          <span className="text-xs tabular-nums text-faint">
            Puncak {usd(peak.costUsd)} pada {shortDate(peak.date)}
          </span>
        )}
      </div>
      <div className={`mt-4 flex h-36 items-end ${gap}`}>
        {daily.map((point) => (
          <div
            key={point.date}
            title={`${shortDate(point.date)}: ${usd(point.costUsd)} (${point.tasks} tugas)`}
            className="group flex h-full min-w-0 flex-1 items-end justify-center"
          >
            <div
              style={{ height: `${barHeight(point.costUsd, peak?.costUsd ?? 0)}%` }}
              className={`w-full max-w-14 rounded-t-[3px] transition-colors ${
                point.costUsd > 0 ? "bg-accent group-hover:bg-accent-hover" : "bg-line"
              }`}
            />
          </div>
        ))}
      </div>
      <div className={`mt-2 flex text-xs tabular-nums text-faint ${each ? gap : "justify-between"}`}>
        {labels.map((point) => (
          <span key={point.date} className={each ? "min-w-0 flex-1 text-center" : ""}>
            {shortDate(point.date)}
          </span>
        ))}
      </div>
    </section>
  );
}
