import assert from "node:assert/strict";
import type { Finding } from "../web/api.ts";
import {
  actionable,
  filterAndSortFindings,
  findingCommand,
  laneOf,
  statusMetaLabel,
  summarizeBoard,
} from "../web/lib/finding-board.ts";

function makeFinding(overrides: Partial<Finding> & Pick<Finding, "id" | "title">): Finding {
  return {
    severity: "major",
    status: "open",
    area: "Umum",
    summary: "",
    occurrences: [{ taskId: "T-1" }],
    updatedAt: "2026-12-19T10:00:00.000Z",
    createdAt: "2026-12-19T09:00:00.000Z",
    ...overrides,
  } as Finding;
}

const sample: Finding[] = [
  makeFinding({ id: "F-003", title: "Error JS", severity: "minor", area: "Frontend", updatedAt: "2026-12-19T12:00:00.000Z" }),
  makeFinding({ id: "F-001", title: "Workbook berat", severity: "blocker", area: "Realisasi", updatedAt: "2026-12-19T11:00:00.000Z" }),
  makeFinding({ id: "F-002", title: "Input disabled", severity: "major", area: "DFBP", status: "needs_retest", updatedAt: "2026-12-19T13:00:00.000Z" }),
  makeFinding({ id: "F-004", title: "Sudah beres", severity: "minor", status: "fixed", lastVerifiedAt: "2026-12-19T14:00:00.000Z" }),
  makeFinding({ id: "F-005", title: "False alarm", severity: "minor", status: "invalid" }),
];

// Lane mapping & actionability
assert.equal(laneOf(sample[0]!), "open");
assert.equal(laneOf(sample[2]!), "needs_retest");
assert.equal(laneOf(sample[3]!), "fixed");
assert.equal(laneOf(sample[4]!), "wontfix");
assert.equal(actionable(sample[0]!), true);
assert.equal(actionable(sample[2]!), true);
assert.equal(actionable(sample[3]!), false);
assert.equal(actionable(sample[4]!), false);

// Sorting by severity vs recent
const bySeverity = filterAndSortFindings(sample, { query: "", area: "", level: "", order: "severity" });
assert.deepEqual(
  bySeverity.map((f) => f.id),
  ["F-001", "F-002", "F-003", "F-004", "F-005"],
);

const byRecent = filterAndSortFindings(sample, { query: "", area: "", level: "", order: "recent" });
assert.deepEqual(
  byRecent.map((f) => f.id),
  ["F-002", "F-003", "F-001", "F-004", "F-005"],
);

// Query, area, and severity filters
assert.deepEqual(
  filterAndSortFindings(sample, { query: "f-001", area: "", level: "", order: "severity" }).map((f) => f.id),
  ["F-001"],
);
assert.deepEqual(
  filterAndSortFindings(sample, { query: "", area: "DFBP", level: "major", order: "severity" }).map((f) => f.id),
  ["F-002"],
);

// Summary line
assert.equal(summarizeBoard(sample), "2 terbuka · 1 uji ulang · 1 blocker");
assert.equal(summarizeBoard(sample, 2), "2 terbuka · 1 uji ulang · 1 blocker · 2 dipilih");
assert.equal(summarizeBoard([sample[3]!]), "1 selesai");
assert.equal(summarizeBoard([]), "Belum ada temuan");

// Command generation
assert.equal(findingCommand([sample[1]!, sample[0]!]), "Fix temuan F-001, F-003");
assert.equal(findingCommand([sample[2]!]), "Uji ulang temuan F-002");

// Footer status metadata label
assert.equal(statusMetaLabel(sample[0]!, "1h"), "1 tugas · 1h");
assert.equal(statusMetaLabel(sample[3]!, "1h"), "Lolos uji ulang");
assert.equal(statusMetaLabel(sample[4]!, "1h"), "Bukan masalah");
assert.equal(
  statusMetaLabel(makeFinding({ id: "F-009", title: "Reopened", reopenedAt: "2026-12-19T12:00:00.000Z" }), "1h"),
  "Regresi",
);

console.log("OK finding-board unit tests");
