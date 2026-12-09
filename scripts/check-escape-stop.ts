/** Uji kapan Esc boleh menghentikan giliran. Deterministik, tanpa model: bun run check:escape-stop */
import { shouldStopOnEscape, type EscapeStopInput } from "../web/lib/escape-stop.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = actual === wanted;
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${String(actual)}, harusnya ${String(wanted)}`}`);
}

const base: EscapeStopInput = {
  key: "Escape",
  busy: true,
  defaultPrevented: false,
  isComposing: false,
  repeat: false,
  modified: false,
  overlayOpen: false,
};
const stops = (patch: Partial<EscapeStopInput>) => shouldStopOnEscape({ ...base, ...patch });

expect("Esc saat bot bekerja menghentikan", stops({}), true);
expect("tidak sibuk: Esc dibiarkan", stops({ busy: false }), false);
expect("tombol lain diabaikan", stops({ key: "Enter" }), false);
expect("Esc yang sudah dipakai (preventDefault) diabaikan", stops({ defaultPrevented: true }), false);
expect("Esc dari IME diabaikan", stops({ isComposing: true }), false);
expect("Esc yang ditahan tidak menembak berulang", stops({ repeat: true }), false);
expect("Esc dengan modifier diabaikan", stops({ modified: true }), false);
expect("dialog/daftar/panel terbuka memakai Esc lebih dulu", stops({ overlayOpen: true }), false);

if (failed > 0) {
  console.error(`${failed} pengujian gagal`);
  process.exit(1);
}
console.log("Semua pengujian lulus.");
