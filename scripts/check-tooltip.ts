/** Uji penempatan tooltip: sisi, pindah ke seberang, dan batas jendela. Deterministik: bun run check:tooltip */
import { placeTooltip } from "../web/lib/tooltip.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

const viewport = { width: 1000, height: 600 };
const bubble = { width: 100, height: 26 };
const at = (left: number, top: number) => ({ left, top, width: 30, height: 30 });

expect("kanan: di samping, tengah vertikal", placeTooltip(at(10, 100), bubble, viewport, "right"), { left: 46, top: 102 });
expect("atas: di atas, tengah mendatar", placeTooltip(at(400, 100), bubble, viewport, "top"), { left: 365, top: 68 });
expect("bawah: di bawah, tengah mendatar", placeTooltip(at(400, 100), bubble, viewport, "bottom"), { left: 365, top: 136 });
expect("kanan tidak muat pindah ke kiri", placeTooltip(at(960, 100), bubble, viewport, "right"), { left: 854, top: 102 });
expect("atas tidak muat pindah ke bawah", placeTooltip(at(400, 4), bubble, viewport, "top"), { left: 365, top: 40 });
expect("bawah tidak muat pindah ke atas", placeTooltip(at(400, 565), bubble, viewport, "bottom"), { left: 365, top: 533 });
expect("digeser dari tepi kiri dan kanan", [placeTooltip(at(0, 100), bubble, viewport, "top").left, placeTooltip(at(970, 100), bubble, viewport, "top").left], [8, 892]);
expect("digeser dari tepi atas dan bawah", [placeTooltip(at(10, 0), bubble, viewport, "right").top, placeTooltip(at(10, 570), bubble, viewport, "right").top], [8, 566]);
expect("kedua sisi tidak muat: tetap menempel di tepi jendela", placeTooltip(at(20, 100), bubble, { width: 120, height: 600 }, "right"), { left: 12, top: 102 });
expect("gelembung lebih lebar dari jendela mulai dari tepi kiri", placeTooltip(at(20, 100), bubble, { width: 90, height: 600 }, "bottom").left, 8);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian tooltip lulus.");
