/**
 * Menjaga skala huruf tetap kecil seperti sebelum redesign: teks kerangka berhenti di 14 px.
 * Deterministik: bun run check:type-scale
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { LARGE_TEXT_ALLOWED, UI_TEXT_MAX_PX, largeTextCount, textSizesOf } from "../web/lib/type-scale.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Pembaca kelas ukuran.
expect("kelas bernama dan kelas px", textSizesOf('"text-xs text-[10.5px] md:text-sm !text-[13px]"'), [12, 10.5, 14, 13]);
expect("warna dan perataan bukan ukuran", textSizesOf('"text-ink text-center text-faint/80 text-smaller"'), []);
expect("ukuran besar terhitung", largeTextCount('"text-base text-[15px] text-sm text-2xl"'), 3);
expect("batas kerangka", UI_TEXT_MAX_PX, 14);

// 2. Seluruh web/: huruf di atas batas hanya di file yang didaftar, dan tidak melebihi jatahnya.
const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? entry.name === "node_modules" ? [] : sources(join(dir, entry.name))
      : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : [],
  );
const found: Record<string, number> = {};
for (const file of sources(WEB)) {
  const name = relative(WEB, file);
  if (name === "lib/type-scale.ts") continue;
  const count = largeTextCount(readFileSync(file, "utf8"));
  if (count > 0) found[name] = count;
}
const over = Object.entries(found)
  .filter(([name, count]) => count > (LARGE_TEXT_ALLOWED[name] ?? 0))
  .map(([name, count]) => `${name}: ${count} (jatah ${LARGE_TEXT_ALLOWED[name] ?? 0})`);
expect(`tidak ada huruf di atas ${UI_TEXT_MAX_PX} px di luar daftar`, over, []);
const stale = Object.keys(LARGE_TEXT_ALLOWED).filter((name) => !found[name]);
expect("daftar pengecualian tidak memuat file yang sudah bersih", stale, []);

// 3. Kerangka yang paling sering terlihat memakai ukuran lama.
const src = (name: string): string => readFileSync(join(WEB, name), "utf8");
expect("tab 12 px, angkanya 11 px", textSizesOf(src("components/TabBar.tsx")), [12, 11]);
expect("baris tugas sidebar: judul 12.5 px, keterangan 10.5 px", textSizesOf(src("components/TaskList.tsx")).slice(0, 2), [12.5, 10.5]);
expect("kepala halaman paling besar 14 px", Math.max(...textSizesOf(src("components/PageHeader.tsx"))), 14);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian skala huruf lulus.");
