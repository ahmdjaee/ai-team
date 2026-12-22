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
      server.middlewares.use("/__refactor", async (_req, res, next) => {
        try {
          const html = await server.transformIndexHtml("/__refactor", `<html><head><link rel="stylesheet" href="/dist/assets/${css}"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/refactor.tsx"></script></body></html>`);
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
  await page.getByRole("button", { name: "Belum dibaca · 2", exact: true }).click();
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
} finally {
  await browser.close();
  await server.close();
}
