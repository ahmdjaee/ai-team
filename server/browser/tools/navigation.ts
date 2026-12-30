/**
 * Kelompok tool MCP browser: navigasi, pembacaan struktur/DOM, inspeksi, jaringan, dan penutupan
 * (`open`, `snapshot`, `wait`, `scroll`, `inspect`, `text`, `console`, `network`, `close`).
 */
import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import type { Page } from "playwright";
import { z } from "zod";
import { describeDownload } from "../downloads.ts";
import { live } from "../live.ts";
import { formatInspect, formatScroll, inspect, readText, scroll } from "../ops.ts";
import {
  compactSnapshot,
  formatNetwork,
  formatSettle,
  inlineSnapshotForOpen,
  scrollInfo,
  secretSnapshot,
  SETTLE_OPEN,
} from "../outcome.ts";
import { fail, ok, viewportLabel, type ToolContext } from "../shared.ts";
import { cleanRef, failureText, targetLabel, webUrl, type TargetArgs } from "../targets.ts";

export function navigationTools(ctx: ToolContext): Array<SdkMcpToolDefinition<any>> {
  const { session, getTaskId, announce, probe, named, armInlineDialog, finishWithShot } = ctx;

  return [
    tool(
      "open",
      "Buka URL di browser dan kembalikan judul, status halaman, viewport, ringkasan isi, serta snapshot ringkas ber-ref (otomatis untuk halaman kecil/sedang agar tidak perlu memanggil snapshot terpisah). Tool menunggu sampai halaman tenang (data SPA ikut termuat). " +
        "URL yang langsung mengunduh berkas (ekspor) dilaporkan sebagai unduhan di ./downloads/. Isi `width` dan `height` berdua untuk mengganti ukuran viewport. Opsi `newTab: true` membuka URL di tab baru (maks 4 tab). Opsi `screenshot` langsung menyimpan bukti begitu halaman tenang.",
      {
        url: z.string().describe("URL lengkap termasuk http/https"),
        width: z.number().int().min(320).max(3840).optional(),
        height: z.number().int().min(320).max(2160).optional(),
        newTab: z.boolean().optional().describe("buka di tab baru lalu aktifkan tab tersebut (maks 4 tab)"),
        includeSnapshot: z.boolean().optional().describe("sertakan snapshot ringkas ber-ref bila muat (bawaan true)"),
        dialog: z.enum(["accept", "dismiss"]).optional().describe("perlakuan untuk dialog native yang muncul saat membuka halaman"),
        promptText: z.string().optional(),
        screenshot: z.string().optional().describe("nama bukti screenshot (tanpa ekstensi) yang langsung disimpan sesudah halaman tenang"),
        fullPage: z.boolean().optional().describe("berlaku bila `screenshot` diisi"),
      },
      async (args) => {
        try {
          const url = webUrl(args.url);
          const vp = args.width && args.height ? { width: args.width, height: args.height } : undefined;
          const page = args.newTab ? await session.openNewTab(vp) : await session.getPage(vp);
          armInlineDialog(args.dialog, args.promptText);
          announce({ kind: "open", label: `Membuka ${url}` });
          const downloadsBefore = session.downloads.count();
          const began = Date.now();
          let response: Awaited<ReturnType<Page["goto"]>> = null;
          try {
            response = await session.goto(page, url, { waitUntil: "domcontentloaded", timeout: 30_000 });
          } catch (error) {
            if (!/Download is starting/i.test(error instanceof Error ? error.message : String(error))) throw error;
            await session.downloads.started(downloadsBefore, 5_000);
            const downloads = await session.downloads.since(downloadsBefore);
            return ok(
              [
                `URL ini langsung mengunduh berkas, bukan membuka halaman. Browser tetap di ${page.url() || "halaman kosong"}.`,
                ...downloads.map(describeDownload),
              ].join("\n"),
            );
          }
          const settled = await session.settle(page, SETTLE_OPEN, began);
          await session.flushNetworkBodies(200);
          const summary = await session.overviewWithSnapshot(page);
          const downloads = await session.downloads.since(downloadsBefore);
          const title = await page.title();
          const taskId = getTaskId();
          if (taskId) live.setState(taskId, { url: page.url(), title });

          const inline =
            args.includeSnapshot !== false && summary && !summary.overview.includes("tampak kosong")
              ? inlineSnapshotForOpen(summary.snapshot.text)
              : undefined;
          const overviewLine = summary
            ? inline
              ? summary.overview.replace(" Panggil snapshot untuk ref-nya.", "")
              : summary.overview
            : undefined;

          const lines = [
            `Terbuka: ${page.url()}`,
            `Status HTTP: ${response?.status() ?? "(tidak ada respons)"}`,
            `Judul: ${title}`,
            `Viewport: ${viewportLabel(page)}`,
            `Halaman ${formatSettle(settled)}.`,
            ...(overviewLine ? [overviewLine] : []),
            ...downloads.map(describeDownload),
            ...(inline
              ? [
                  "",
                  inline.compacted
                    ? "Struktur halaman (ringkas interaktif — pakai snapshot({ selector }) untuk detail):"
                    : "Struktur halaman (ref langsung bisa dipakai):",
                  inline.text,
                ]
              : []),
          ];
          return await finishWithShot(page, lines, args.screenshot, args.fullPage);
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "snapshot",
      "Struktur halaman untuk beraksi: setiap elemen punya [ref=…] (mis. e12 atau f2e7) — pakai ref itu di click/fill/hover/press/select_option/batch/inspect/text/scroll. Lebih tepat daripada selector atau teks: tombol kembar di baris tabel pun jelas mana yang dituju. " +
        "Elemen tersembunyi tidak tercantum; [cursor=pointer] menandai elemen kustom yang bisa diklik. `selector` membatasi ke satu bagian (form, tabel, .modal). `compact` meringkas tabel panjang, `interactiveOnly` fokus pada kontrol interaktif & heading agar tombol di bawah halaman tidak terpotong.",
      {
        selector: z.string().optional().describe("batasi ke bagian ini, mis. form, table, .modal"),
        maxChars: z.number().int().min(500).max(40_000).optional(),
        compact: z.boolean().optional().describe("ringkas baris tabel berulang supaya bagian bawah halaman tetap terbaca"),
        interactiveOnly: z.boolean().optional().describe("hanya tampilkan kontrol interaktif, heading, alert, dialog, dan wadahnya"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          announce({ kind: "read", label: "Membaca struktur halaman" });
          const snap = await secretSnapshot(page, args.selector ? page.locator(args.selector).first() : page, 10_000);
          if (!args.selector) await session.cacheSnapshot(page, snap);
          const max = args.maxChars ?? 12_000;
          let body =
            args.compact || args.interactiveOnly
              ? compactSnapshot(snap.text, { interactiveOnly: args.interactiveOnly, maxTableRows: 10 })
              : snap.text;
          let autoMode: string | undefined;
          if (body.length > max && !args.compact && !args.interactiveOnly) {
            const reduced = compactSnapshot(body, { maxTableRows: 8 });
            if (reduced.length < body.length) {
              body = reduced;
              autoMode = "Mode: tabel panjang diringkas otomatis";
            }
            if (body.length > max) {
              const interactive = compactSnapshot(snap.text, { interactiveOnly: true, maxTableRows: 6 });
              if (interactive.trim() && interactive.length < body.length) {
                body = interactive;
                autoMode = "Mode: diringkas otomatis ke kontrol interaktif agar bagian bawah halaman tetap terbaca";
              }
            }
          }
          const position = await scrollInfo(page);
          return ok(
            [
              `URL: ${page.url()}`,
              `Judul: ${await page.title()}`,
              ...(position ? [`Posisi: ${position}`] : []),
              ...(args.selector ? [`Bagian: ${args.selector}`] : []),
              ...(args.interactiveOnly ? ["Mode: interaktif ringkas"] : autoMode ? [autoMode] : []),
              "",
              body.length > max
                ? `${body.slice(0, max)}\n… (dipotong — pakai selector atau interactiveOnly: true untuk membatasi ke bagian yang dibutuhkan)`
                : body,
            ].join("\n"),
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "wait",
      "Tunggu teks atau selector muncul/hilang, atau tunggu sejumlah milidetik. Aksi sudah menunggu halaman tenang sendiri — pakai ini hanya untuk hal yang datang belakangan (toast, proses panjang). " +
        "`text` menunggu teks itu TERLIHAT (atau hilang dengan state hidden).",
      {
        text: z.string().optional().describe("teks yang ditunggu, cocok sebagian"),
        selector: z.string().optional(),
        state: z.enum(["attached", "detached", "visible", "hidden"]).optional(),
        ms: z.number().int().min(100).max(30_000).optional(),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          if (args.text) {
            const shown = page.getByText(args.text, { exact: false }).visible().first();
            const gone = args.state === "hidden" || args.state === "detached";
            await shown.waitFor({ state: gone ? "detached" : "attached", timeout: 15_000 });
            session.invalidateSnapshot();
            return ok(`Teks "${args.text}" sudah ${gone ? "tidak terlihat" : "terlihat"}`);
          }
          if (args.selector) {
            await page.locator(args.selector).first().waitFor({ state: args.state ?? "visible", timeout: 15_000 });
            session.invalidateSnapshot();
            return ok(`Selector ${args.selector} sudah ${args.state ?? "visible"}`);
          }
          await page.waitForTimeout(args.ms ?? 1_000);
          session.invalidateSnapshot();
          return ok(`Menunggu ${args.ms ?? 1_000}ms`);
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    ),
    tool(
      "scroll",
      "Gulung halaman atau isi sebuah container (termasuk HORIZONTAL). Tunjuk `ref` (dari snapshot) atau `selector` elemen yang isinya ingin digeser — tool mencari sendiri elemen yang benar-benar menggulung di atasnya (mis. .table-responsive / .dataTables_scrollBody). Tanpa to/dx/dy ia hanya melaporkan posisi sekarang.",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional().describe("elemen yang isinya ingin digeser (mendukung selector Playwright); kosong = seluruh halaman"),
        to: z.enum(["left", "right", "top", "bottom"]).optional().describe("gulung sampai mentok ke satu sisi"),
        dx: z.number().optional().describe("geser horizontal relatif dalam px (negatif = ke kiri)"),
        dy: z.number().optional().describe("geser vertikal relatif dalam px"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const probeLocator = args.ref
            ? page.locator(`aria-ref=${cleanRef(args.ref)}`)
            : args.selector
              ? page.locator(args.selector).first()
              : undefined;
          const target = probeLocator ? await probe(probeLocator, false) : undefined;
          const where = args.ref || args.selector ? named(target, targetLabel(args)) : "halaman";
          announce({ kind: "scroll", label: `Menggulung ${where}`, box: target?.box });
          const report = await scroll(page, args);
          return ok(formatScroll(report));
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "inspect",
      "WAJIB sebelum melaporkan sesuatu sebagai terpotong/tidak terlihat. Melaporkan ukuran, scrollWidth vs clientWidth, overflow, text-overflow, scroller terdekat, dan TEKS PENUH elemen — sehingga jelas apakah isinya cuma perlu di-scroll atau benar-benar terpotong. " +
        "Juga melaporkan warna, background efektif, tipografi, dan rasio kontras WCAG. Mendukung `ref` dari snapshot maupun selector Playwright (`:has-text()`, `:visible`).",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional().describe("CSS atau selector Playwright; boleh cocok ke beberapa elemen"),
        limit: z.number().int().min(1).max(20).optional().describe("berapa elemen dilaporkan (bawaan 3)"),
      },
      async (args) => {
        try {
          if (!args.ref && !args.selector) return fail("butuh `ref` (dari snapshot) atau `selector`");
          const page = session.requirePage();
          const where: TargetArgs = { ref: args.ref, selector: args.selector };
          const label = targetLabel(where);
          const probeLocator = args.ref ? page.locator(`aria-ref=${cleanRef(args.ref)}`) : page.locator(args.selector!).first();
          const target = await probe(probeLocator, false);
          announce({ kind: "read", label: `Memeriksa ${named(target, label)}`, box: target?.box });
          const reports = await inspect(page, where, args.limit);
          return ok(formatInspect(reports, label));
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "text",
      "Ambil teks penuh elemen-elemen yang cocok — mis. seluruh isi baris tabel — tanpa bergantung pada apa yang terlihat di screenshot. Mendukung `ref` dari snapshot maupun selector Playwright (`:has-text()`, `:visible`); kosong = isi utama halaman (`main`/`body`).",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional().describe("CSS atau selector Playwright; kosong = isi utama halaman"),
        limit: z.number().int().min(1).max(200).optional().describe("bawaan 20"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const where: TargetArgs = { ref: args.ref, selector: args.selector };
          const probeLocator = args.ref
            ? page.locator(`aria-ref=${cleanRef(args.ref)}`)
            : args.selector
              ? page.locator(args.selector).first()
              : undefined;
          const target = probeLocator ? await probe(probeLocator, false) : undefined;
          const labelText = args.ref || args.selector ? targetLabel(where) : "halaman";
          announce({ kind: "read", label: `Membaca teks ${named(target, labelText)}`, box: target?.box });
          const { texts, total, label } = await readText(page, args.ref || args.selector ? where : undefined, args.limit);
          const lines = texts.map((text, index) => `${index + 1}. ${text || "(kosong)"}`);
          return ok(
            `${label} — ${total} elemen cocok${texts.length < total ? `, ${texts.length} ditampilkan` : ""}\n${lines.join("\n")}`,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "console",
      "Ambil error console, page error, request gagal, respons HTTP >= 400 (lengkap dengan method dan cuplikan body error ter-redaksi), serta dialog native yang muncul sejak panggilan terakhir.",
      {},
      async () => {
        await session.flushNetworkBodies(300);
        const logs = [...session.drainLogs(), ...session.dialogs.drain()];
        return ok(logs.length === 0 ? "Tidak ada error console/jaringan/dialog baru." : logs.join("\n"));
      },
    ),
    tool(
      "network",
      "Inspeksi riwayat request jaringan (`xhr`/`fetch`/`document`) halaman saat ini lengkap dengan method, status HTTP, durasi ms, dan cuplikan body respons JSON/teks (nilai sensitif disamarkan). Cocok untuk mengecek error validasi 422, respons API 200 dengan pesan gagal, atau payload tanpa perlu curl.",
      {
        url: z.string().optional().describe("saring URL yang memuat potongan ini, mis. /api/ atau save"),
        status: z
          .union([z.enum(["error", "ok"]), z.number().int().min(100).max(599)])
          .optional()
          .describe("error (>=400/gagal), ok (<400), atau kode status tertentu"),
        method: z.string().optional().describe("saring method HTTP, mis. POST, GET, PUT, DELETE"),
        limit: z.number().int().min(1).max(50).optional().describe("jumlah request terbaru (bawaan 20)"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          await session.flushNetworkBodies(300);
          const entries = session.networkHistory({
            url: args.url,
            status: args.status,
            method: args.method,
            limit: args.limit,
          });
          return ok(formatNetwork(entries, page.url()));
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool("close", "Tutup browser dan bebaskan resource.", {}, async () => {
      await session.close();
      return ok("Browser ditutup.");
    }),
  ];
}
