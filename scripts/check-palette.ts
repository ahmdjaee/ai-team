/** Uji pengelompokan hasil palet perintah dan lebar panel Tanya. Jalankan: bun scripts/check-palette.ts */
import { ASK_DEFAULT_WIDTH, ASK_MIN_WIDTH, clampAskWidth, storedAskWidth } from "../web/lib/ask-panel.ts";
import { activeRowIndex, groupPaletteRows, splitFindingTitle, type PaletteGroup } from "../web/lib/palette.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

// 1. Pengelompokan hasil palet
const row = (id: string, group: PaletteGroup) => ({ id, group });
const rows = [row("T-1", "tasks"), row("T-2", "tasks"), row("F-1", "findings"), row("r", "docs"), row("p", "projects"), row("c", "commands")];
const groups = groupPaletteRows(rows);
expect("label grup", groups.map((group) => group.label), ["Tugas", "Temuan", "Isi dan dokumen", "Ganti project", "Perintah"]);
expect("isi grup pertama", groups[0]?.items.map((item) => item.row.id), ["T-1", "T-2"]);
expect("indeks datar tetap untuk navigasi panah", groups.flatMap((group) => group.items.map((item) => item.index)), [0, 1, 2, 3, 4, 5]);
expect("urutan baris tidak berubah", groups.flatMap((group) => group.items.map((item) => item.row)), rows);
expect("grup tanpa hasil tidak tampil", groupPaletteRows([row("c", "commands")]).map((group) => group.group), ["commands"]);
expect("tanpa hasil", groupPaletteRows([]), []);

// 2. ID temuan
expect("ID dipisah dari judul", splitFindingTitle("F-005 · Halaman kosong · Safari"), { code: "F-005", title: "Halaman kosong · Safari" });
expect("judul tanpa ID", splitFindingTitle("Halaman kosong"), { title: "Halaman kosong" });

const before = [{ id: "act:inbox" }];
const after = [{ id: "hit:1" }, { id: "hit:2" }, { id: "act:inbox" }];
expect("hasil yang datang belakangan tidak menggeser pilihan", [activeRowIndex(before, "act:inbox"), activeRowIndex(after, "act:inbox")], [0, 2]);
expect("belum ada pilihan, atau barisnya hilang: baris pertama", [activeRowIndex(after, undefined), activeRowIndex(after, "task:lama"), activeRowIndex([], "x")], [0, 0, 0]);

// 3. Lebar panel Tanya
expect("bawaan 360", ASK_DEFAULT_WIDTH, 360);
expect("belum tersimpan", storedAskWidth(null), ASK_DEFAULT_WIDTH);
expect("nilai rusak", storedAskWidth("abc"), ASK_DEFAULT_WIDTH);
expect("terlalu sempit", storedAskWidth("100"), ASK_DEFAULT_WIDTH);
expect("bawaan lama ikut ke bawaan baru", storedAskWidth("352"), ASK_DEFAULT_WIDTH);
expect("lebar pilihan pengguna dipertahankan", storedAskWidth("480"), 480);
expect("dijepit ke lebar minimum", clampAskWidth(10, 1440), ASK_MIN_WIDTH);
expect("dijepit supaya isi tugas muat", clampAskWidth(900, 1000), 580);
expect("tidak melebihi 900", clampAskWidth(2000, 3000), 900);
expect("jendela sempit tetap minimum", clampAskWidth(400, 500), ASK_MIN_WIDTH);
expect("dibulatkan", clampAskWidth(360.4, 1440), 360);

if (failed) {
  console.error(`\n${failed} pemeriksaan gagal`);
  process.exit(1);
}
console.log("\nsemua lolos");
