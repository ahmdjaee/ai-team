/** Interaksi komponen dalam browser terisolasi, tanpa server produksi atau akun AI. */
import { readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";
import type { AddressInfo } from "node:net";

const css = readdirSync("dist/assets").find(name => name.endsWith(".css"));
const server = await createServer({
  configFile: false,
  root: process.cwd(),
  server: { host: "127.0.0.1", port: 0, watch: null },
  plugins: [{
    name: "refactor-fixture",
    configureServer(server) {
      for (const [path, script] of [["/__refactor", "refactor"], ["/__guards", "guards"]]) server.middlewares.use(path!, async (_req, res, next) => {
        try {
          const html = await server.transformIndexHtml(path!, `<html><head><link rel="stylesheet" href="/dist/assets/${css}"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/${script}.tsx"></script></body></html>`);
          res.setHeader("content-type", "text/html");
          res.end(html);
        } catch (error) { next(error); }
      });
    },
  }],
});
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { write: async () => {} }, configurable: true,
    });
    if (!localStorage.getItem("ai-team-seen-tasks")) {
      localStorage.setItem("ai-team-seen-tasks", JSON.stringify({ baseline: Date.now() - 86400_000, byId: {} }));
    }
  });
  await page.route("**/api/**", route => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSucAAAAASUVORK5CYII=", "base64") }));
  await page.goto(`http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}/__refactor`);
  await page.getByRole("heading", { name: "Kotak Masuk" }).waitFor();
  assert.equal(await page.locator('#inbox [aria-label="Belum dibaca"]').count(), 2);
  await page.getByRole("tab", { name: "Belum dibaca 2", exact: true }).click();
  await page.getByRole("button", { name: /Balasan baru/ }).click();
  await page.waitForFunction(() => document.querySelector("#route")?.textContent?.includes("/work"));
  await page.waitForFunction(() => document.querySelectorAll('#inbox [aria-label="Belum dibaca"]').length === 1);
  await page.getByRole("button", { name: "Kembali ke inbox" }).click();
  await page.getByRole("button", { name: "Balasan berikutnya" }).click();
  await page.waitForFunction(() => document.querySelectorAll('#inbox [aria-label="Belum dibaca"]').length === 2);
  const input = page.getByPlaceholder("Pesan uji");
  await input.fill("Halo");
  await input.press("Shift+Enter");
  await input.press("h");
  assert.equal(await input.inputValue(), "Halo\nh");
  await input.press("Enter");
  await page.waitForFunction(() => document.querySelector("#sent")?.textContent === "Halo\nh");
  await input.fill("@qa");
  await input.press("Enter");
  await page.waitForFunction(() => document.querySelector("#mention")?.textContent === "qa");
  assert.equal(await input.inputValue(), "");
  await page.locator('#composer input[type="file"]').setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("uji") });
  await page.waitForFunction(() => document.querySelector("#attachments")?.textContent === "1");
  await page.getByRole("combobox", { name: "Mode tugas" }).click();
  await page.getByRole("option", { name: /Hanya baca/ }).click();
  assert.equal(await page.getByRole("combobox", { name: "Mode tugas" }).textContent(), "Hanya baca");
  await page.locator("#evidence").getByTitle("Salin gambar ke clipboard").click({ force: true });
  await page.locator("#evidence").getByText("Tersalin", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Tampilan list", exact: true }).click();
  assert.equal(await page.getByRole("button", { name: "Tampilan list", exact: true }).getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => localStorage.getItem("ai-team.evidence-view")), "list");
  await page.reload();
  await page.getByRole("heading", { name: "Kotak Masuk" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Tampilan list", exact: true }).getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("[data-owner-bubble]").textContent(), "Pesan dengan lampiran");
  assert.deepEqual(errors, []);
  console.log("Browser: filter inbox, status baca, balasan baru, Enter/Shift+Enter, mention, upload, dan preferensi bukti lulus.");

  // Penjaga: tab sempit, bagian gagal dimuat, tempelan di editor Markdown, dan sidebar.
  const guard = await browser.newPage();
  guard.setDefaultTimeout(15000);
  await guard.goto(`http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}/__guards`);
  const tabs = guard.locator("#tabs").getByRole("tab");
  await tabs.first().waitFor();
  const total = await tabs.count();
  await guard.getByRole("button", { name: "Sempitkan" }).click();
  const picker = guard.locator("#tabs").getByRole("combobox", { name: "Tampilan tugas" });
  await picker.waitFor();
  assert.equal(await tabs.count(), 0);
  const box = (await picker.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= 420, "dropdown tab harus utuh di dalam kepala halaman");
  await picker.click();
  assert.equal(await guard.getByRole("option").count(), total);
  await guard.getByRole("option", { name: /Diff/ }).click();
  assert.equal(await guard.locator("#tab").textContent(), "diff");
  for (const width of [420, 250]) {
    await guard.locator("#tabs").evaluate((element, value) => { element.style.width = `${value}px`; }, width);
    assert.ok(await guard.locator("#tabs header").evaluate((element) => element.scrollWidth <= element.clientWidth), `kepala halaman ${width} px tidak melebar keluar`);
  }
  await guard.getByRole("button", { name: "Lebarkan" }).click();
  await tabs.first().waitFor();
  assert.equal(await tabs.count(), total);
  assert.equal(await guard.locator('#tabs [aria-selected="true"]').textContent(), "Diff 12");

  await guard.getByRole("button", { name: "Buka bagian rusak" }).click();
  await guard.locator("#lazy").getByRole("alert").getByRole("button", { name: "Muat ulang" }).waitFor();
  assert.equal(await tabs.count(), total, "bagian lain tetap tampil saat satu bagian gagal dimuat");

  const editor = guard.getByRole("textbox", { name: "Memori uji", exact: true });
  await editor.getByText("isi", { exact: true }).click();
  await editor.press("End");
  await editor.press("Enter");
  await editor.evaluate((element) => {
    const data = new DataTransfer();
    data.setData("text/plain", "> kutip dari chat");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await guard.locator("#editor").getByRole("button", { name: "Simpan" }).click();
  await guard.waitForFunction(() => document.querySelector("#saved")?.textContent?.includes("kutip"));
  assert.equal(
    await guard.locator("#saved").textContent(),
    "## Catatan tim\n\n- [2026-12-29] (T-147) lihat nama_berkas_x.ts\n\nisi\n\n\\> kutip dari chat\n",
  );

  const sidebar = guard.locator("#sidebar");
  const railWidth = () => sidebar.locator("[data-sidebar-rail]").evaluate((element) => element.getBoundingClientRect().width);
  assert.equal(await railWidth(), 50);
  await sidebar.getByRole("button", { name: "Lipat sidebar", exact: true }).click();
  await sidebar.getByRole("button", { name: "Buka sidebar (Ctrl+B)", exact: true }).waitFor();
  await sidebar.getByRole("button", { name: "Tugas baru", exact: true }).first().click();
  assert.equal(await guard.locator("#new-tasks").textContent(), "1");
  await sidebar.getByRole("button", { name: "Buka sidebar (Ctrl+B)", exact: true }).click();
  await sidebar.getByRole("button", { name: "Lipat sidebar", exact: true }).waitFor();
  console.log("Browser: tab sempit, bagian gagal dimuat, tempelan di editor, lipat sidebar, dan tugas baru lulus.");
} finally {
  await browser.close();
  await server.close();
}
