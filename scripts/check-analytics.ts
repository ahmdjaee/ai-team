/** Uji logika halaman Analitik: tab periode, format biaya, puncak, dan tinggi batang. */
import { strict as assert } from "node:assert";
import { PERIOD_TABS, barHeight, peakDay, periodDays, sharePercent, usd } from "../web/lib/analytics.ts";

assert.deepEqual(PERIOD_TABS.map((tab) => [tab.label, periodDays(tab.id)]), [["7 hari", 7], ["30 hari", 30], ["90 hari", 90], ["Semua", 0]]);

assert.deepEqual([0, -1, Number.NaN, 0.0123, 0.5, 1.59, 337.291].map(usd), ["$0.00", "$0.00", "$0.00", "$0.0123", "$0.500", "$1.59", "$337.29"]);
assert.deepEqual([sharePercent(85.92, 337.29), sharePercent(0, 10), sharePercent(1, 0)], [25, 0, 0]);

const day = (date: string, costUsd: number) => ({ date, costUsd, tasks: 1 });
assert.equal(peakDay([day("2026-12-01", 1), day("2026-12-02", 5), day("2026-12-03", 5)])?.date, "2026-12-02");
assert.equal(peakDay([day("2026-12-01", 0)]), undefined);
assert.equal(peakDay([]), undefined);

assert.deepEqual([barHeight(5, 5), barHeight(2.5, 5), barHeight(0.01, 5), barHeight(0, 5), barHeight(0, 0)], [100, 50, 6, 2, 2]);
console.log("Analitik: tab periode, format biaya, puncak, dan tinggi batang lulus.");
