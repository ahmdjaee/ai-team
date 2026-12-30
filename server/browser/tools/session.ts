/**
 * Kelompok tool MCP browser: penyimpanan, pemuatan, dan pembersihan profil sesi login (`session`).
 */
import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { live } from "../live.ts";
import { formatSettle, SETTLE_OPEN } from "../outcome.ts";
import { formatSessionMeta, safeSessionName } from "../sessions.ts";
import { fail, ok, type ToolContext } from "../shared.ts";
import { failureText, webUrl } from "../targets.ts";

export function sessionTools(ctx: ToolContext): Array<SdkMcpToolDefinition<any>> {
  const { session, getTaskId } = ctx;

  return [
    tool(
      "session",
      "Simpan, muat, daftar, hapus, atau bersihkan profil sesi login browser (cookies + localStorage / Playwright storageState). " +
        "Cakupan `memory` (bawaan): instan di memori tugas ini untuk pindah peran cepat (Admin → Approver → Admin). " +
        "Cakupan `project`: tersimpan persisten & terlindung lintas tugas di project ini (cocok untuk memakai ulang login SSO/2FA yang disimpan owner). " +
        "Nilai cookie/token tidak pernah dicetak.",
      {
        action: z.enum(["save", "load", "list", "delete", "clear"]),
        name: z.string().optional().describe("nama profil sesi, mis. admin, reviewer, sso (wajib untuk save/load/delete)"),
        scope: z.enum(["memory", "project"]).optional().describe("memory = tugas ini saja; project = persisten lintas tugas"),
        url: z.string().optional().describe("URL opsional yang langsung dibuka setelah load/clear"),
        overwrite: z.boolean().optional().describe("save scope project: timpa profil bernama sama"),
      },
      async (args) => {
        try {
          const url = args.url && (args.action === "load" || args.action === "clear") ? webUrl(args.url) : undefined;
          if (args.action === "list") {
            const { memory, project } = session.listSessions();
            const lines = [
              ...memory.map((item) => `- ${formatSessionMeta(item)}`),
              ...project.map((item) => `- ${formatSessionMeta(item)}`),
            ];
            return ok(lines.length === 0 ? "Belum ada profil sesi tersimpan." : `Profil sesi tersedia (${lines.length}):\n${lines.join("\n")}`);
          }
          if (args.action === "save") {
            if (!args.name) return fail("butuh `name` untuk menyimpan profil sesi");
            const existing = args.scope === "project" ? session.listSessions().project.find((item) => item.name === safeSessionName(args.name as string)) : undefined;
            if (existing && !args.overwrite) {
              return fail(`profil project sudah ada: ${formatSessionMeta(existing)}. Pakai nama lain, atau overwrite: true kalau login lamanya memang sudah tidak berlaku.`);
            }
            const meta = await session.saveSession(args.name, args.scope ?? "memory");
            return ok(`Profil sesi disimpan: ${formatSessionMeta(meta)}.`);
          }
          if (args.action === "delete") {
            if (!args.name) return fail("butuh `name` untuk menghapus profil sesi");
            const res = session.deleteSession(args.name, args.scope);
            if (!res.removedMemory && !res.removedProject) {
              const kept = args.scope !== "project" && session.listSessions().project.some((item) => item.name === res.name);
              return fail(
                kept
                  ? `“${res.name}” hanya ada sebagai profil project, yang dipakai tugas lain juga. Pakai scope: "project" kalau memang itu yang ingin dihapus.`
                  : `profil sesi “${res.name}” tidak ditemukan`,
              );
            }
            const where = [res.removedMemory ? "memory" : "", res.removedProject ? "project" : ""].filter(Boolean).join(" & ");
            return ok(`Profil sesi “${res.name}” dihapus dari ${where}.`);
          }
          if (args.action === "clear") {
            const page = await session.clearSession();
            if (url) {
              const began = Date.now();
              await session.goto(page, url, { waitUntil: "domcontentloaded", timeout: 30_000 });
              const settled = await session.settle(page, SETTLE_OPEN, began);
              const summary = await session.overviewWithSnapshot(page);
              return ok(
                [
                  `Sesi browser dibersihkan (cookie & storage kosong) dan membuka ${page.url()}.`,
                  `Halaman ${formatSettle(settled)}.`,
                  ...(summary ? [summary.overview] : []),
                ].join("\n"),
              );
            }
            return ok("Sesi browser dibersihkan (cookie & localStorage kosong). Panggil open untuk membuka halaman.");
          }
          // load
          if (!args.name) return fail("butuh `name` untuk memuat profil sesi");
          const { meta, page } = await session.loadSession(args.name, args.scope);
          if (url) {
            const began = Date.now();
            await session.goto(page, url, { waitUntil: "domcontentloaded", timeout: 30_000 });
            const settled = await session.settle(page, SETTLE_OPEN, began);
            const summary = await session.overviewWithSnapshot(page);
            const title = await page.title();
            const taskId = getTaskId();
            if (taskId) live.setState(taskId, { url: page.url(), title });
            return ok(
              [
                `Profil sesi dimuat: ${formatSessionMeta(meta)}.`,
                `Terbuka: ${page.url()} (“${title}”), ${formatSettle(settled)}.`,
                ...(summary ? [summary.overview] : []),
              ].join("\n"),
            );
          }
          return ok(`Profil sesi dimuat: ${formatSessionMeta(meta)}. Panggil open(url) untuk membuka halaman dengan sesi ini.`);
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
  ];
}
