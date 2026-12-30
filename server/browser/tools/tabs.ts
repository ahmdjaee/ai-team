/**
 * Kelompok tool MCP browser: manajemen multi-tab (`tabs`).
 */
import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { live } from "../live.ts";
import { clip, formatSettle, SETTLE_OPEN } from "../outcome.ts";
import { fail, MAX_TABS, ok, type ToolContext } from "../shared.ts";
import { failureText, webUrl } from "../targets.ts";

export function tabsTools(ctx: ToolContext): Array<SdkMcpToolDefinition<any>> {
  const { session, getTaskId, announce } = ctx;

  return [
    tool(
      "tabs",
      "Kelola tab browser (maksimal 4 tab terbuka bersamaan). Screencast tab Live dan semua tool otomatis mengikuti tab aktif. " +
        "Gunakan `list` untuk melihat daftar tab, `new` untuk membuka tab baru (opsional langsung buka `url`), `switch` untuk pindah ke tab nomor `index` (1-based), dan `close` untuk menutup satu tab.",
      {
        action: z.enum(["list", "new", "switch", "close"]),
        index: z.number().int().min(1).max(MAX_TABS).optional().describe("nomor tab 1-based untuk switch/close"),
        url: z.string().optional().describe("URL opsional saat membuka tab baru (action: new)"),
      },
      async (args) => {
        try {
          if (args.action === "list") {
            if (!session.hasPage()) return ok("Belum ada tab terbuka.");
            const list = await session.listTabs();
            const lines = list.map(
              (t) => `[${t.index}]${t.active ? " (aktif)" : ""} ${t.title ? `“${clip(t.title, 70)}” — ` : ""}${t.url}`,
            );
            return ok(`${list.length} tab terbuka:\n${lines.join("\n")}`);
          }
          if (args.action === "new") {
            const url = args.url ? webUrl(args.url) : undefined;
            const page = await session.openNewTab();
            if (url) {
              announce({ kind: "open", label: `Membuka ${url} di tab baru` });
              const began = Date.now();
              await session.goto(page, url, { waitUntil: "domcontentloaded", timeout: 30_000 });
              const settled = await session.settle(page, SETTLE_OPEN, began);
              const summary = await session.overviewWithSnapshot(page);
              const title = await page.title();
              const list = await session.listTabs();
              const active = list.find((t) => t.active);
              const taskId = getTaskId();
              if (taskId) live.setState(taskId, { url: page.url(), title });
              return ok(
                [
                  `Tab baru #${active?.index ?? list.length} aktif: ${page.url()} (${title || "tanpa judul"})`,
                  `Halaman ${formatSettle(settled)}.`,
                  ...(summary ? [summary.overview] : []),
                ].join("\n"),
              );
            }
            const list = await session.listTabs();
            return ok(`Tab baru #${list.length} dibuka dan aktif (about:blank). Panggil open untuk membuka URL.`);
          }
          if (args.action === "switch") {
            if (!args.index) return fail("butuh `index` (1-based) untuk berpindah tab");
            const page = await session.switchTab(args.index);
            const title = await page.title().catch(() => "");
            const summary = await session.overviewWithSnapshot(page).catch(() => undefined);
            return ok(
              [
                `Pindah ke tab #${args.index}: ${title ? `“${clip(title, 80)}” — ` : ""}${page.url()}`,
                ...(summary ? [summary.overview] : []),
              ].join("\n"),
            );
          }
          const closed = await session.closeTab(args.index);
          const activePage = session.requirePage();
          return ok(
            `Tab #${closed.closedIndex} ditutup. Tab aktif sekarang #${closed.activeIndex} (${closed.remaining} tersisa): ${activePage.url()}`,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
  ];
}
