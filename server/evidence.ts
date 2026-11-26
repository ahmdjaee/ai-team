/**
 * Asal tiap gambar bukti tugas: putaran laporan mana yang memilikinya.
 *
 * Laporan jarang menautkan gambar sebagai gambar. Biasanya nama berkas ditulis sebagai kode
 * (`./assets/x.png`), kadang tanpa `.png`. Karena itu yang dicari adalah sebutan nama berkas di teks
 * tiap putaran. Gambar yang tidak disebut ditebak dari run bot yang mengambilnya, yaitu dari waktu
 * berkas dibanding `startedAt` tiap penugasan.
 */
import { findingHeads, type ReportRound } from "./recap.ts";
import type { RoleId } from "./types.ts";

export type EvidenceRun = { role: RoleId; startedAt: string };

export type EvidenceItem = {
  name: string;
  /** Waktu berkas ditulis (ISO). */
  takenAt?: string;
  /** Indeks di `rounds`. Kosong = tidak bisa dikaitkan ke putaran mana pun. */
  round?: number;
  /** mention = namanya disebut di putaran itu; run = ditebak dari run bot yang sama dengan gambar yang disebut. */
  via?: "mention" | "run";
  /** Temuan (ref F-nnn, atau T-n kalau tanpa ref) yang blok laporannya menyebut berkas ini. */
  findings: string[];
  /** Run bot yang sedang berjalan saat gambar diambil. */
  run?: EvidenceRun;
};

/** Token nama berkas: batasnya karakter di luar `[\w-]`; titik hanya ikut kalau diikuti nama lagi (ekstensi). */
const TOKEN_RE = /[\w-]+(?:\.[\w-]+)*/g;

function stemOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Stem satu kata (mis. `login`) terlalu umum untuk dicocokkan tanpa ekstensi. */
function distinctiveStem(stem: string): boolean {
  return stem.split(/[-_]+/).filter(Boolean).length >= 2;
}

/** Sebutan nama aset di `text`: nama → posisi sebutan pertama. */
function mentionsIn(text: string, byToken: Map<string, string>): Map<string, number> {
  const found = new Map<string, number>();
  for (const match of text.matchAll(TOKEN_RE)) {
    const name = byToken.get(match[0]);
    if (name && !found.has(name)) found.set(name, match.index ?? 0);
  }
  return found;
}

function runIndex(at: number | undefined, starts: number[]): number | undefined {
  if (at === undefined || Number.isNaN(at)) return undefined;
  let found: number | undefined;
  starts.forEach((start, index) => {
    if (start <= at) found = index;
  });
  return found;
}

export function evidenceOrigins(input: {
  rounds: ReportRound[];
  assets: Array<{ name: string; takenAt?: string }>;
  assignments: Array<{ role: RoleId; startedAt: string }>;
}): EvidenceItem[] {
  const byToken = new Map<string, string>();
  for (const { name } of input.assets) byToken.set(name, name);
  for (const { name } of input.assets) {
    const stem = stemOf(name);
    // Nama lengkap aset lain menang atas stem.
    if (stem !== name && distinctiveStem(stem) && !byToken.has(stem)) byToken.set(stem, name);
  }

  const origin = new Map<string, { round: number; at: number }>();
  input.rounds.forEach((round, index) => {
    for (const [name, at] of mentionsIn(round.body, byToken)) {
      if (!origin.has(name)) origin.set(name, { round: index, at });
    }
  });

  const findings = new Map<string, string[]>();
  for (const head of findingHeads(input.rounds.map((round) => round.body).join(""))) {
    const label = head.ref ?? head.id;
    if (!label) continue;
    for (const name of mentionsIn(head.body, byToken).keys()) {
      const list = findings.get(name) ?? [];
      if (!list.includes(label)) list.push(label);
      findings.set(name, list);
    }
  }

  const runs = [...input.assignments]
    .map((assignment) => ({ ...assignment, at: Date.parse(assignment.startedAt) }))
    .filter((assignment) => !Number.isNaN(assignment.at))
    .sort((a, b) => a.at - b.at);
  const starts = runs.map((run) => run.at);
  const items = input.assets.map((asset) => ({
    asset,
    run: runIndex(asset.takenAt ? Date.parse(asset.takenAt) : undefined, starts),
  }));

  // Putaran yang paling banyak dipakai gambar yang disebut, per run; seri → putaran terakhir.
  const roundOfRun = new Map<number, number>();
  const votes = new Map<number, Map<number, number>>();
  for (const { asset, run } of items) {
    const known = origin.get(asset.name);
    if (run === undefined || !known) continue;
    const tally = votes.get(run) ?? new Map<number, number>();
    tally.set(known.round, (tally.get(known.round) ?? 0) + 1);
    votes.set(run, tally);
  }
  for (const [run, tally] of votes) {
    let best: [number, number] | undefined;
    for (const [round, count] of tally) {
      if (!best || count > best[1] || (count === best[1] && round > best[0])) best = [round, count];
    }
    if (best) roundOfRun.set(run, best[0]);
  }

  const result = items.map(({ asset, run }): EvidenceItem & { at: number } => {
    const known = origin.get(asset.name);
    const inferred = !known && run !== undefined ? roundOfRun.get(run) : undefined;
    const runInfo = run === undefined ? undefined : runs[run];
    return {
      name: asset.name,
      ...(asset.takenAt ? { takenAt: asset.takenAt } : {}),
      ...(known ? { round: known.round, via: "mention" as const } : inferred !== undefined ? { round: inferred, via: "run" as const } : {}),
      findings: findings.get(asset.name) ?? [],
      ...(runInfo ? { run: { role: runInfo.role, startedAt: runInfo.startedAt } } : {}),
      at: known?.at ?? Number.POSITIVE_INFINITY,
    };
  });

  const time = (item: EvidenceItem): number => (item.takenAt ? Date.parse(item.takenAt) : Number.POSITIVE_INFINITY);
  result.sort(
    (a, b) =>
      (a.round ?? Number.POSITIVE_INFINITY) - (b.round ?? Number.POSITIVE_INFINITY) ||
      (a.at === b.at ? 0 : a.at < b.at ? -1 : 1) ||
      (time(a) === time(b) ? 0 : time(a) < time(b) ? -1 : 1) ||
      a.name.localeCompare(b.name),
  );
  return result.map(({ at: _at, ...item }) => item);
}
