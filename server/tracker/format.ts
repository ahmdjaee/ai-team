/**
 * Parser URL / key tracker & formatter ekspor temuan / impor konteks PR & Issue (fungsi murni).
 */
import type { Finding, FindingSeverity } from "../findings.ts";
import type { RoleId } from "../types.ts";

export type ParsedTrackerRef =
  | { tracker: "github"; kind: "pr" | "issue"; owner: string; repo: string; number: number }
  | { tracker: "promag"; kind: "task"; taskRef: string };

const GH_URL_RE = /^https?:\/\/[^/]+\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/(pull|issues)\/(\d+)(?:[/?#].*)?$/i;
const PROMAG_KEY_RE = /^[A-Z][A-Z0-9]{1,9}-\d{1,6}$/;
const PROMAG_URL_KEY_RE = /\/tasks\/([A-Za-z0-9_-]{3,64})(?:[/?#].*)?$/i;

/** Kenali tautan GitHub PR/Issue atau key/tautan tugas Promag (mis. `WEB-103`). */
export function parseTrackerInput(raw: string): ParsedTrackerRef | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const gh = GH_URL_RE.exec(trimmed);
  if (gh) {
    const number = Number.parseInt(gh[4]!, 10);
    if (Number.isInteger(number) && number > 0) {
      return {
        tracker: "github",
        kind: gh[3]!.toLowerCase() === "pull" ? "pr" : "issue",
        owner: gh[1]!,
        repo: gh[2]!,
        number,
      };
    }
  }

  if (PROMAG_KEY_RE.test(trimmed.toUpperCase())) {
    return { tracker: "promag", kind: "task", taskRef: trimmed.toUpperCase() };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const pm = PROMAG_URL_KEY_RE.exec(trimmed);
    if (pm?.[1]) {
      return { tracker: "promag", kind: "task", taskRef: pm[1] };
    }
  }

  return undefined;
}

const PROMAG_PRIORITY: Record<FindingSeverity, "urgent" | "high" | "medium"> = {
  blocker: "urgent",
  major: "high",
  minor: "medium",
};

export function severityToPromagPriority(severity: FindingSeverity): "urgent" | "high" | "medium" {
  return PROMAG_PRIORITY[severity] ?? "medium";
}

export type FormatFindingOptions = {
  projectName: string;
  reportExcerpt?: string;
  evidenceFiles?: string[];
  extraLabels?: string[];
};

/** Susun judul, isi Markdown, dan label untuk ekspor temuan `F-nnn` ke GitHub Issue. */
export function formatFindingForGitHub(
  finding: Finding,
  options: FormatFindingOptions,
): { title: string; body: string; labels: string[] } {
  const title = `[${finding.id}] ${finding.title}`;
  const meta = [
    `- **ID Temuan:** \`${finding.id}\``,
    `- **Project:** ${options.projectName}`,
    `- **Severity:** \`${finding.severity}\``,
    `- **Status AI Team:** \`${finding.status}\``,
    ...(finding.area ? [`- **Area:** ${finding.area}`] : []),
  ];

  const sections: string[] = [meta.join("\n")];
  if (finding.summary?.trim()) {
    sections.push(`## Ringkasan\n\n${finding.summary.trim()}`);
  }
  if (options.reportExcerpt?.trim()) {
    sections.push(`## Cuplikan Laporan\n\n${options.reportExcerpt.trim().slice(0, 3_000)}`);
  }
  if (finding.occurrences.length > 0) {
    const occLines = finding.occurrences.map(
      (o) => `- \`${o.taskId}\`${o.localId ? ` (${o.localId})` : ""} — ${o.at.slice(0, 10)}${o.note ? `: ${o.note}` : ""}`,
    );
    sections.push(`## Dilaporkan di\n\n${occLines.join("\n")}`);
  }
  if (options.evidenceFiles && options.evidenceFiles.length > 0) {
    sections.push(`## Bukti Screenshot\n\n${options.evidenceFiles.slice(0, 15).map((f) => `- \`${f}\``).join("\n")}`);
  }
  if (finding.fix?.note) {
    sections.push(`## Catatan Perbaikan Terakhir\n\n${finding.fix.note}`);
  }
  sections.push("---\n*Diekspor dari AI Team*");

  const labels = [...new Set([...(options.extraLabels ?? ["ai-team"]), finding.severity])];
  return { title, body: sections.join("\n\n"), labels };
}

/** Susun judul, deskripsi teks polos, prioritas, dan label untuk ekspor temuan ke Promag. */
export function formatFindingForPromag(
  finding: Finding,
  options: FormatFindingOptions,
): { title: string; description: string; priority: "urgent" | "high" | "medium"; labels: string[] } {
  const title = `[${finding.id}] ${finding.title}`.slice(0, 480);
  const lines = [
    `ID Temuan: ${finding.id}`,
    `Project: ${options.projectName}`,
    `Severity: ${finding.severity}`,
    `Status AI Team: ${finding.status}`,
    ...(finding.area ? [`Area: ${finding.area}`] : []),
  ];
  if (finding.summary?.trim()) {
    lines.push("", "Ringkasan:", finding.summary.trim());
  }
  if (options.reportExcerpt?.trim()) {
    const plain = options.reportExcerpt.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/[#*`]+/g, "").trim();
    if (plain) lines.push("", "Cuplikan Laporan:", plain.slice(0, 2_500));
  }
  if (finding.occurrences.length > 0) {
    lines.push(
      "",
      "Dilaporkan di:",
      ...finding.occurrences.map((o) => `- ${o.taskId}${o.localId ? ` (${o.localId})` : ""}${o.note ? `: ${o.note}` : ""}`),
    );
  }
  if (options.evidenceFiles && options.evidenceFiles.length > 0) {
    lines.push("", `Bukti screenshot: ${options.evidenceFiles.slice(0, 10).join(", ")}`);
  }

  return {
    title,
    description: lines.join("\n"),
    priority: severityToPromagPriority(finding.severity),
    labels: [...new Set(["ai-team", finding.severity])],
  };
}

export type ImportedTrackerItem = {
  tracker: "github" | "promag";
  kind: "pr" | "issue" | "task";
  id: string;
  title: string;
  url?: string;
  body: string;
  author?: string;
  state?: string;
  labels?: string[];
  /** Khusus PR GitHub. */
  baseBranch?: string;
  headBranch?: string;
  changedFiles?: Array<{ path: string; additions: number; deletions: number }>;
};

/** Ubah konteks PR/Issue/Promag yang diimpor menjadi instruksi siap kirim + rekomendasi bot awal. */
export function formatImportedTaskPrompt(item: ImportedTrackerItem): {
  suggestedRole: RoleId;
  suggestedTitle: string;
  prompt: string;
} {
  if (item.kind === "pr") {
    const branchLine =
      item.headBranch && item.baseBranch
        ? `Review perubahan pada branch \`${item.headBranch}\` dibanding \`${item.baseBranch}\` (PR ${item.id}).`
        : `Review Pull Request ${item.id}: ${item.title}.`;
    const parts = [branchLine];
    if (item.url) parts.push(`URL: ${item.url}`);
    if (item.body.trim()) parts.push(`## Deskripsi PR\n${item.body.trim().slice(0, 4_000)}`);
    if (item.changedFiles && item.changedFiles.length > 0) {
      const list = item.changedFiles
        .slice(0, 30)
        .map((f) => `- \`${f.path}\` (+${f.additions} / -${f.deletions})`)
        .join("\n");
      parts.push(`## File Berubah (${item.changedFiles.length})\n${list}`);
    }
    parts.push("Fokuskan review pada kebenaran logika, keamanan, edge-case, dan potensi regresi.");
    return {
      suggestedRole: "reviewer",
      suggestedTitle: `Review PR ${item.id}: ${item.title}`.slice(0, 120),
      prompt: parts.join("\n\n"),
    };
  }

  const label = item.tracker === "promag" ? `Tugas Promag ${item.id}` : `GitHub Issue ${item.id}`;
  const parts = [`Kerjakan ${label}: ${item.title}`];
  if (item.url) parts.push(`URL: ${item.url}`);
  if (item.labels && item.labels.length > 0) parts.push(`Label: ${item.labels.join(", ")}`);
  if (item.body.trim()) parts.push(`## Deskripsi\n${item.body.trim().slice(0, 4_000)}`);
  parts.push("Analisis akar masalah / kebutuhan di kode, implementasikan perbaikan beserta test, lalu jalankan test suite.");
  return {
    suggestedRole: "engineer",
    suggestedTitle: `${item.id}: ${item.title}`.slice(0, 120),
    prompt: parts.join("\n\n"),
  };
}
