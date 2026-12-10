/** Uji komponen Button & kepatuhan konsistensi tombol primary di web/. Deterministik: bun run check:button */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buttonClass } from "../web/lib/button.ts";

let failed = 0;
function expect(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : detail !== undefined ? ` — ${JSON.stringify(detail)}` : ""}`);
}

// 1. Varian & ukuran buttonClass
const primary = buttonClass();
expect("default variant adalah primary (bg-primary text-on-primary)", primary.includes("bg-primary") && primary.includes("text-on-primary") && primary.includes("hover:bg-primary-hover"), primary);
expect("default tidak pernah memakai bg-accent", !primary.includes("bg-accent"), primary);
expect("size xs memakai h-7 rounded-md text-xs", buttonClass({ size: "xs" }).includes("h-7") && buttonClass({ size: "xs" }).includes("rounded-md"));
expect("size sm memakai rounded-lg text-xs", buttonClass({ size: "sm" }).includes("rounded-lg") && buttonClass({ size: "sm" }).includes("text-xs"));
expect("size md memakai rounded-lg text-sm", buttonClass({ size: "md" }).includes("rounded-lg") && buttonClass({ size: "md" }).includes("text-sm"));
expect("variant secondary memakai border-line-strong", buttonClass({ variant: "secondary" }).includes("border-line-strong"));
expect("variant danger memakai bg-tag-red", buttonClass({ variant: "danger" }).includes("bg-tag-red"));
expect("shape pill memakai rounded-full", buttonClass({ shape: "pill" }).includes("rounded-full"));
expect("className tambahan diteruskan", buttonClass({ className: "w-full" }).endsWith("w-full"));

// 2. Pastikan tidak ada lagi tombol primary biru (`bg-accent` + `text-on-accent`) di seluruh web/
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".tsx") || full.endsWith(".ts")) out.push(full);
  }
  return out;
}

const webDir = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const blueButtons: string[] = [];
const rawPrimaryButtons: string[] = [];
for (const file of walk(webDir)) {
  if (file.endsWith("/lib/button.ts")) continue;
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    if (line.includes("bg-accent") && line.includes("text-on-accent")) {
      blueButtons.push(`${file.slice(webDir.length + 1)}:${index + 1}`);
    }
    if (line.includes("bg-primary")) {
      rawPrimaryButtons.push(`${file.slice(webDir.length + 1)}:${index + 1}`);
    }
  });
}

expect("tidak ada tombol primary biru (bg-accent text-on-accent) tersisa di web/", blueButtons.length === 0, blueButtons);
expect("semua tombol primary memakai Button/buttonClass (tidak menulis bg-primary manual)", rawPrimaryButtons.length === 0, rawPrimaryButtons);

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan tombol lulus.");
