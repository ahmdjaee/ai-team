/**
 * Kepala halaman satu baris: judul, tab, dan aksi sebaris; alat milik tab di baris terpisah yang hilang kalau kosong.
 * Deterministik: bun run check:page-header
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveView } from "../web/components/LiveView.tsx";
import { PageHeader } from "../web/components/PageHeader.tsx";
import { TabBar } from "../web/components/TabBar.tsx";
import { TabTools, TabToolsProvider, ToolRow } from "../web/components/TabTools.tsx";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}
const noop = (): void => undefined;

// 1. Satu baris: urutan judul → tab → aksi di dalam satu <header> bergaris bawah.
const tabs = (
  <TabBar
    ariaLabel="Tampilan tugas"
    tabs={[{ id: "work", label: "Kerja" }, { id: "live", label: "Live", dot: true }, { id: "report", label: "Laporan", count: 4 }]}
    value="report"
    onChange={noop}
  />
);
const header = renderToStaticMarkup(<PageHeader breadcrumb="Toko" title="Uji checkout" tabs={tabs} actions={<button type="button">Tanya</button>} />);
const inside = header.slice(header.indexOf("<header"), header.indexOf("</header>"));
const order = ["Toko", "Uji checkout", 'role="tablist"', "Tanya"].map((part) => inside.indexOf(part));
expect("judul, tab, dan aksi ada di satu baris kepala", order.every((at) => at > 0), true);
expect("urutannya induk, judul, tab, aksi", [...order].sort((a, b) => a - b), order);
expect("di ruang sempit induk mengalah untuk judul", /<span class="hidden [^"]*@4xl:block">Toko/.test(header), true);
expect("induk, judul, dan keterangan rata garis dasar", /<header[^>]*><div class="[^"]*items-baseline/.test(header), true);
expect("kepala bergaris bawah", /<header class="[^"]*border-b border-line/.test(header), true);

// 2. Tab: peran, tab aktif, dan nama aksesibel tidak berubah bentuk.
expect("satu tab terpilih", (header.match(/aria-selected="true"/g) ?? []).length, 1);
expect("hitungan terpisah spasi dari labelnya", /Laporan <span[^>]*>4<\/span>/.test(header), true);
expect("titik Live tampil sebelum labelnya", /bg-live-dot"><\/span>Live/.test(header), true);
expect("tab yang tidak muat bisa digulir", /role="tablist"[^>]*class="[^"]*overflow-x-auto/.test(header), true);

// 3. Baris alat.
const row = renderToStaticMarkup(<ToolRow slot={noop} />);
expect("baris alat kosong disembunyikan", [/empty:hidden/.test(row), /><\/div>$/.test(row)], [true, true]);
expect("tanpa provider alat tampil di tempat, aksi di kanan", /^Saklar<div class="ml-auto[^"]*">Ekspor<\/div>$/.test(renderToStaticMarkup(<TabTools end="Ekspor">Saklar</TabTools>)), true);
expect("tanpa aksi tidak ada pembungkus kosong", renderToStaticMarkup(<TabTools>Saklar</TabTools>), "Saklar");
expect("slot belum terpasang: belum dirender", renderToStaticMarkup(<TabToolsProvider target={null}><TabTools>Saklar</TabTools></TabToolsProvider>), "");

// 4. Tiap pemakai TabBar memasangnya di dalam PageHeader, bukan sebagai baris sendiri.
const components = join(dirname(fileURLToPath(import.meta.url)), "..", "web", "components");
const users = readdirSync(components).filter((name) => name.endsWith(".tsx") && !["TabBar.tsx", "PageHeader.tsx", "TabTools.tsx"].includes(name));
const outside = users.filter((name) => {
  const source = readFileSync(join(components, name), "utf8");
  return (source.match(/<TabBar\b/g) ?? []).length !== (source.match(/tabs=\{\s*<TabBar\b/g) ?? []).length;
});
expect("semua TabBar ada di kepala halaman", outside, []);

// 4b. Tab Live: alamat dan tombol ada di baris alat, tidak memotong bingkai tampilan browser.
// LiveView membaca `document.hidden` saat dipasang; di Bun itu tidak ada.
const host = globalThis as { document?: unknown };
const realDocument = host.document;
host.document = { hidden: false };
const live = renderToStaticMarkup(<LiveView taskId="T-1" live={{ active: true, url: "http://uji.test/a", viewport: { width: 1280, height: 800 } }} />);
if (realDocument === undefined) delete host.document;
else host.document = realDocument;
const [above = "", frame = ""] = live.split("data-live-frame");
expect("alamat Live di atas bingkai", [above.includes("http://uji.test/a"), frame.includes("uji.test")], [true, false]);
expect("Ambil alih di atas bingkai", [above.includes("Ambil alih"), frame.includes("Ambil alih")], [true, false]);

// 5. Laporan tugas dan report project memakai lebar penuh, tidak dibatasi kolom baca.
const capped = ["TaskReport.tsx", "ProjectReport.tsx"].filter((name) => /max-w-\[7\d\dpx\]/.test(readFileSync(join(components, name), "utf8")));
expect("laporan memakai lebar penuh", capped, []);

if (failed > 0) {
  console.error(`\n${failed} pengujian gagal.`);
  process.exit(1);
}
console.log("Semua pengujian kepala halaman lulus.");
