/** Uji pembantu clipboard gambar (files, items WebKit, fallback native, base64). Deterministik: bun run check:clipboard */
import {
  base64ToBytes,
  bytesToBase64,
  extractClipboardFiles,
  shouldFallbackToNativePaste,
} from "../web/lib/clipboard.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

const png = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
const jpg = new File([new Uint8Array([255, 216, 255])], "foto.jpg", { type: "image/jpeg" });

// 1. extractClipboardFiles
expect("ambil dari clipboardData.files", extractClipboardFiles({ files: [png, jpg] }).map((f) => f.name), ["shot.png", "foto.jpg"]);
expect(
  "ambil dari clipboardData.items saat files kosong (WebKit/Safari)",
  extractClipboardFiles({
    files: [],
    items: [
      { kind: "string", type: "text/plain" },
      { kind: "file", type: "image/png", getAsFile: () => png },
    ],
  }).map((f) => f.name),
  ["shot.png"],
);
expect("kosong saat null/undefined", extractClipboardFiles(null).length, 0);

// 2. shouldFallbackToNativePaste
expect("fallback true saat files kosong dan text/plain kosong (WebKitGTK image paste)", shouldFallbackToNativePaste({ files: [], items: [], getData: () => "" }), true);
expect("fallback false saat ada text/plain (paste teks biasa)", shouldFallbackToNativePaste({ files: [], items: [], getData: () => "halo dunia" }), false);
expect("fallback false saat ada berkas di files", shouldFallbackToNativePaste({ files: [png], getData: () => "" }), false);
expect(
  "fallback false saat ada berkas di items",
  shouldFallbackToNativePaste({ files: [], items: [{ kind: "file", getAsFile: () => png }], getData: () => "" }),
  false,
);

// 3. base64 roundtrip (termasuk buffer besar > 64KB agar aman dari stack overflow)
const big = new Uint8Array(100_000);
for (let i = 0; i < big.length; i += 1) big[i] = (i * 31) & 0xff;
const encoded = bytesToBase64(big);
const decoded = base64ToBytes(encoded);
expect("base64 roundtrip 100 KB panjang sama", decoded.length, big.length);
expect("base64 roundtrip 100 KB byte awal & akhir cocok", [decoded[0], decoded[12345], decoded[99999]], [big[0], big[12345], big[99999]]);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian clipboard lulus.");
