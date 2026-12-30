/**
 * Gate: tab Laporan tugas menampilkan Report utama, Temuan, dan Resolved, dan isinya mengikuti register.
 * Butuh server berjalan dengan build terbaru; tidak mengubah data kecuali diberi GATE_MUTATE=1.
 *
 *   GATE_BASE=http://127.0.0.1:4320 GATE_TASK=T-016 bun run gate:task-report
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import type { TaskReportView } from "../../web/api.ts";

const BASE = process.env.GATE_BASE ?? "http://127.0.0.1:4320";
const TASK = process.env.GATE_TASK ?? "T-016";

let failed = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (!ok) failed += 1;
  console.log(`  ${ok ? "ok   " : "GAGAL"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
}

const view = (await (await fetch(`${BASE}/api/tasks/${TASK}/report-view`)).json()) as TaskReportView;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${BASE}/tasks/${TASK}/report`, { waitUntil: "load" });
  await page.locator("[data-report-now]").waitFor({ state: "visible", timeout: 15_000 });

  /** Perpindahan tab lewat router tidak sinkron; tunggu jumlahnya, jangan langsung membaca. */
  const settles = async (selector: string, wanted: number): Promise<boolean> => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if ((await page.locator(selector).count()) === wanted) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };

  const shot = async (name: string): Promise<void> => {
    if (process.env.GATE_SHOT) await page.screenshot({ path: `${process.env.GATE_SHOT}-${name}.png` });
  };

  const tabs = await page.locator("[data-report-section]").allInnerTexts();
  const totalFindings = view.opened.length + view.resolved.length + view.unlinked.length;
  check("dua tab dengan jumlah", JSON.stringify(tabs) === JSON.stringify(["Ringkasan", `Temuan ${totalFindings}`]), tabs.join(" | "));
  check("verdict terkini tampil", !view.verdict || (await page.locator("[data-report-now-verdict]").innerText()) === view.verdict.text);
  check("semua putaran tampil", (await page.locator("[data-report-round]").count()) === view.rounds.length);
  if (view.rounds.length > 0) {
    check("putaran terbaru di atas", (await page.locator("[data-report-round]").first().innerText()).includes(view.rounds.at(-1)!.title.slice(0, 30)));
    check("hanya putaran terbaru terbuka", (await page.locator('[data-report-round] button[aria-expanded="true"]').count()) === 1);
  }
  await shot("main");

  // Bukti tinggal di putaran asalnya; yang tidak terlacak dikumpulkan di bawah.
  const perRound = view.rounds.map((_, index) => view.evidence.filter((item) => item.round === index).length);
  const chips = await page
    .locator("[data-report-round]")
    .evaluateAll((nodes) => nodes.map((node) => Number(node.querySelector("[data-round-evidence-count]")?.getAttribute("data-round-evidence-count") ?? 0)));
  check("chip bukti per putaran", JSON.stringify(chips) === JSON.stringify([...perRound].reverse()), `${chips.join(",")} vs ${[...perRound].reverse().join(",")}`);
  const newest = view.rounds.length - 1;
  if (newest >= 0 && perRound[newest]) {
    const shown = await page.locator("[data-report-round]").first().locator("[data-round-evidence] [data-evidence-item]").count();
    check("putaran terbuka menampilkan buktinya", shown === perRound[newest], `${shown} vs ${perRound[newest]}`);
  }
  let older = -1;
  for (let index = newest - 1; index >= 0; index -= 1) {
    if (perRound[index]) {
      older = index;
      break;
    }
  }
  if (older >= 0) {
    const card = page.locator("[data-report-round]").nth(newest - older);
    await card.locator("button[aria-expanded]").first().click();
    const names = await card.locator("[data-round-evidence] [data-evidence-item]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-evidence-item")));
    const wanted = view.evidence.filter((item) => item.round === older).map((item) => item.name);
    check("putaran lama menampilkan bukti miliknya", JSON.stringify(names) === JSON.stringify(wanted), names.join(","));
    if (/`(?:\.\/)?assets\/[^`\s]+\.(?:png|jpe?g|webp|gif)`/i.test(view.rounds[older]!.body)) {
      const ref = card.locator("a[data-asset-ref]").first();
      const href = (await ref.getAttribute("href")) ?? "";
      check("sebutan ./assets/… di teks jadi tautan", href.startsWith(`/api/tasks/${TASK}/assets/`), href);
    }
    await shot("evidence-round");
  }
  const untraced = view.evidence.filter((item) => item.round === undefined).length;
  check("bukti tidak terlacak di bawah", (await page.locator("[data-evidence-untraced] [data-evidence-item]").count()) === untraced);
  const listButtons = page.locator('[data-evidence-view="list"]');
  if ((await listButtons.count()) > 1) {
    await listButtons.first().click();
    const pressed = await listButtons.evaluateAll((nodes) => nodes.every((node) => node.getAttribute("aria-pressed") === "true"));
    check("pilihan grid/list berlaku untuk semua galeri", pressed);
    await shot("evidence-list");
    await page.locator('[data-evidence-view="grid"]').first().click();
  }

  await page.locator('[data-report-section="findings"]').click();
  const linkedCount = view.opened.length + view.resolved.length;
  check("kartu papan sesuai temuan tugas", await settles("[data-finding-card]", linkedCount));
  check("alamat menyimpan tab Temuan", page.url().includes("section=findings"));
  check("temuan belum tertaut berlabel", (await page.locator("[data-task-unlinked]").count()) === view.unlinked.length);
  await shot("findings-board");

  const openWithBlock = view.opened.find((item) => item.blocks.length > 0);
  if (openWithBlock) {
    await page.locator(`[data-finding-card="${openWithBlock.finding.id}"]`).getByText(openWithBlock.finding.title).click();
    const drawer = page.getByRole("dialog", { name: "Detail temuan" });
    await drawer.waitFor({ state: "visible" });
    check("drawer memuat detail laporan", (await drawer.innerText()).includes("Dari laporan"));
    await page.keyboard.press("Escape");
  }

  await page.getByRole("button", { name: "Daftar", exact: true }).click();
  check("daftar terbuka tampil", await settles("[data-task-finding]", view.opened.length));
  await page.getByRole("button", { name: `selesai (${view.resolved.length})`, exact: true }).click();
  check("semua temuan selesai tampil", await settles("[data-finding-badge]", view.resolved.length));
  await shot("findings-list");

  await page.reload({ waitUntil: "load" });
  await page.locator("[data-report-section]").first().waitFor({ state: "visible" });
  check("tab bertahan setelah refresh", await settles("[data-finding-card]", linkedCount));

  await page.getByRole("combobox", { name: "Ekspor laporan" }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("option", { name: /Temuan Markdown/ }).click(),
  ]);
  const markdown = readFileSync(await download.path(), "utf8");
  check("nama berkas unduhan", download.suggestedFilename().startsWith(`temuan-${TASK}-`), download.suggestedFilename());
  check("unduhan memuat semua temuan", [...view.opened, ...view.resolved].every(({ finding }) => markdown.includes(finding.id)));
  check("unduhan dibagi dua", markdown.includes(`## Temuan (${view.opened.length + view.unlinked.length})`) && markdown.includes(`## Resolved (${view.resolved.length})`));
  check("tanpa error halaman", errors.length === 0, errors.join("; "));
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} GAGAL` : "\nsemua lolos");
process.exit(failed ? 1 : 0);
