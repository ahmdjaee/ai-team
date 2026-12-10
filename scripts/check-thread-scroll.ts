/** Uji logika scroll sticky-bottom & prepend thread chat. Deterministik: bun run check:thread-scroll */
import {
  NEAR_BOTTOM_THRESHOLD,
  RE_STICK_THRESHOLD,
  nextStickState,
  restorePrependScrollTop,
} from "../web/lib/thread-scroll.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(
    `${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`,
  );
}

const H = 8000;
const C = 600;
const BOTTOM = H - C; // 7400

// 1. Bergerak ke atas sedikit dari dasar langsung melepas stick (tidak boleh ditarik balik!)
expect(
  "scroll naik 10px dari dasar langsung lepas stick",
  nextStickState({
    metrics: { scrollTop: BOTTOM - 10, scrollHeight: H, clientHeight: C },
    prevScrollTop: BOTTOM,
    prevStick: true,
    holding: false,
  }),
  { stick: false, atBottom: false },
);

expect(
  "scroll naik 40px (< NEAR_BOTTOM) saat hold scrollbar tetap lepas stick",
  nextStickState({
    metrics: { scrollTop: BOTTOM - 40, scrollHeight: H, clientHeight: C },
    prevScrollTop: BOTTOM,
    prevStick: true,
    holding: true,
  }),
  { stick: false, atBottom: false },
);

// 2. Saat masih menahan mouse/scrollbar di dasar, tidak langsung memaku ulang
expect(
  "holding di dasar menunda re-stick sampai dilepas",
  nextStickState({
    metrics: { scrollTop: BOTTOM, scrollHeight: H, clientHeight: C },
    prevScrollTop: BOTTOM,
    prevStick: true,
    holding: true,
  }),
  { stick: false, atBottom: true },
);

// 3. Gulir ke bawah sampai benar-benar di dasar mengaktifkan stick kembali
expect(
  "gulir turun hingga jarak <= RE_STICK_THRESHOLD mengaktifkan stick",
  nextStickState({
    metrics: { scrollTop: BOTTOM - RE_STICK_THRESHOLD, scrollHeight: H, clientHeight: C },
    prevScrollTop: BOTTOM - 200,
    prevStick: false,
    holding: false,
  }),
  { stick: true, atBottom: true },
);

// 4. Berhenti di zona 50px dari dasar (antara RE_STICK dan NEAR_BOTTOM) tidak mengaktifkan stick
expect(
  "berhenti 50px dari dasar: atBottom true tapi stick tetap false",
  nextStickState({
    metrics: { scrollTop: BOTTOM - 50, scrollHeight: H, clientHeight: C },
    prevScrollTop: BOTTOM - 200,
    prevStick: false,
    holding: false,
  }),
  { stick: false, atBottom: 50 <= NEAR_BOTTOM_THRESHOLD },
);

// 5. Konten baru bertambah saat posisi belum bergerak naik (scrollHeight naik, scrollTop tetap di dasar baru)
expect(
  "tetap menempel di dasar saat pin menjaga jarak <= RE_STICK_THRESHOLD",
  nextStickState({
    metrics: { scrollTop: BOTTOM + 120, scrollHeight: H + 120, clientHeight: C },
    prevScrollTop: BOTTOM,
    prevStick: true,
    holding: false,
  }),
  { stick: true, atBottom: true },
);

// 6. Pemulihan posisi scroll saat riwayat lama disisipkan di atas
expect(
  "prepend menambah tinggi 5000px → scrollTop bergeser +5000px",
  restorePrependScrollTop({ scrollTop: 120, scrollHeight: 8000 }, 13000),
  5120,
);
expect(
  "prepend tanpa perubahan tinggi → scrollTop tetap",
  restorePrependScrollTop({ scrollTop: 120, scrollHeight: 8000 }, 8000),
  120,
);

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan scroll thread lulus.");
