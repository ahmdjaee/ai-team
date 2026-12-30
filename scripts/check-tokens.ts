/** Uji kontras token warna `web/styles.css` di mode terang dan gelap (WCAG AA). Deterministik: bun run check:tokens */
import { readFileSync } from "node:fs";
import { AA_TEXT, contrastRatio, parseHex, relativeLuminance } from "../web/lib/contrast.ts";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

// 1. Fungsi hitung kontras
check("hex 6 digit terurai", JSON.stringify(parseHex("#1A2b3C")) === JSON.stringify({ r: 26, g: 43, b: 60 }));
check("hex 3 digit dilebarkan", JSON.stringify(parseHex("#f0a")) === JSON.stringify({ r: 255, g: 0, b: 170 }));
check("bentuk selain hex ditolak", [parseHex("rgba(0, 0, 0, 0.5)"), parseHex("#12345"), parseHex("#11223344"), parseHex("")].every((v) => v === null));
check("luminans hitam 0 dan putih 1", relativeLuminance({ r: 0, g: 0, b: 0 }) === 0 && Math.abs(relativeLuminance({ r: 255, g: 255, b: 255 }) - 1) < 1e-9);
check("hitam terhadap putih 21:1", Math.abs(contrastRatio("#000000", "#ffffff") - 21) < 1e-9);
check("warna sama 1:1", contrastRatio("#287aa0", "#287aa0") === 1);
check("urutan warna tidak berpengaruh", contrastRatio("#005fb8", "#ffffff") === contrastRatio("#ffffff", "#005fb8"));
check("#767676 lolos tipis, #777777 tidak", contrastRatio("#767676", "#fff") >= AA_TEXT && contrastRatio("#777777", "#fff") < AA_TEXT);

// 2. Token dari styles.css
type Tokens = Record<string, string>;
const css = readFileSync(new URL("../web/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Isi blok deklarasi pertama setelah `selector` (blok token tidak bersarang). */
function tokensOf(selector: RegExp): Tokens {
  const match = selector.exec(css);
  if (!match) return {};
  const start = match.index + match[0].length;
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim().toLowerCase()]));
}

const light = tokensOf(/^:root\s*\{/m);
const darkSystem = tokensOf(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme="light"\]\)\s*\{/);
const darkChosen = tokensOf(/^:root\[data-theme="dark"\]\s*\{/m);

const SURFACES = ["page", "panel", "raised", "hover", "sunken", "bubble-user"];
const TEXTS = ["ink", "muted", "faint"];
const TAGS = ["gray", "blue", "yellow", "orange", "green", "red", "purple"];
const PAIRS: Array<[text: string, surface: string]> = [
  ...TEXTS.flatMap((text) => SURFACES.map((surface): [string, string] => [text, surface])),
  ...TAGS.map((tag): [string, string] => [`tag-${tag}-ink`, `tag-${tag}-bg`]),
  ["on-accent", "accent"],
];

for (const [theme, tokens] of [
  ["terang", light],
  ["gelap (sistem)", darkSystem],
  ["gelap (dipilih)", darkChosen],
] as const) {
  for (const [text, surface] of PAIRS) {
    const [fg, bg] = [tokens[`--${text}`] ?? "", tokens[`--${surface}`] ?? ""];
    const name = `${theme}: ${text} di atas ${surface}`;
    if (!parseHex(fg) || !parseHex(bg)) {
      check(name, false, `token tidak ditemukan atau bukan hex ("${fg}", "${bg}")`);
      continue;
    }
    const ratio = contrastRatio(fg, bg);
    // Dibulatkan ke bawah supaya 4,499 tidak tertulis 4,50 di samping GAGAL.
    check(name, ratio >= AA_TEXT, (Math.floor(ratio * 100) / 100).toFixed(2));
  }
}

// 3. Kedua blok mode gelap harus identik, dan menimpa token yang sama dengan mode terang
const names = [...new Set([...Object.keys(darkSystem), ...Object.keys(darkChosen)])];
const different = names.filter((name) => darkSystem[name] !== darkChosen[name]);
check("kedua blok mode gelap identik", names.length > 0 && different.length === 0, different.join(", "));
const missing = Object.keys(light).filter((name) => !(name in darkChosen));
check("semua token terang punya nilai gelap", missing.length === 0, missing.join(", "));

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian token warna lulus.");
