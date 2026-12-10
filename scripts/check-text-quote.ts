/** Uji format kutipan teks terpilih & posisi popover "Tambahkan ke chat". Deterministik: bun run check:text-quote */
import {
  MAX_QUOTE_CHARS,
  appendQuoteToDraft,
  computeSelectionPopover,
  formatSelectionQuote,
} from "../web/lib/text-quote.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(
    `${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`,
  );
}

// 1. Format kutipan
expect("kosong / spasi saja menghasilkan kosong", formatSelectionQuote("   \n\t "), "");
expect("satu baris diberi prefiks >", formatSelectionQuote("  error 500 di /api/login  "), "> error 500 di /api/login");
expect(
  "multi baris dengan baris kosong dan CRLF dinormalisasi",
  formatSelectionQuote("baris satu\r\n\r\nbaris dua"),
  "> baris satu\n>\n> baris dua",
);
const huge = "a".repeat(MAX_QUOTE_CHARS + 50);
expect(
  "teks sangat panjang dipotong dengan elipsis",
  formatSelectionQuote(huge).length === `> ${"a".repeat(MAX_QUOTE_CHARS)}…`.length,
  true,
);

// 2. Tempel ke draf kotak chat
expect("draf kosong diisi kutipan + baris baru siap ketik", appendQuoteToDraft("", "baris uji"), "> baris uji\n\n");
expect(
  "draf yang sudah ada dipertahankan sebelum kutipan",
  appendQuoteToDraft("Tolong perbaiki ini:", "TypeError: x is undefined"),
  "Tolong perbaiki ini:\n\n> TypeError: x is undefined\n\n",
);
expect("seleksi kosong tidak mengubah draf", appendQuoteToDraft("halo", "   "), "halo");

// 3. Posisi popover melayang
expect(
  "muncul di atas seleksi bila ruang cukup",
  computeSelectionPopover({ left: 400, top: 200, right: 600, bottom: 220 }, { width: 1440, height: 900 }),
  { left: 416, top: 160, placement: "above" },
);
expect(
  "pindah ke bawah seleksi bila terlalu dekat tepi atas",
  computeSelectionPopover({ left: 400, top: 20, right: 600, bottom: 40 }, { width: 1440, height: 900 }),
  { left: 416, top: 48, placement: "below" },
);
expect(
  "dijepit ke tepi kanan layar bila seleksi di ujung kanan",
  computeSelectionPopover({ left: 1380, top: 300, right: 1435, bottom: 320 }, { width: 1440, height: 900 }),
  { left: 1260, top: 260, placement: "above" },
);
expect(
  "dijepit ke tepi kiri layar bila seleksi di ujung kiri",
  computeSelectionPopover({ left: 4, top: 300, right: 40, bottom: 320 }, { width: 1440, height: 900 }),
  { left: 12, top: 260, placement: "above" },
);

if (failed > 0) {
  console.error(`\n${failed} pemeriksaan gagal.`);
  process.exit(1);
}
console.log("\nSemua pemeriksaan kutipan teks lulus.");
