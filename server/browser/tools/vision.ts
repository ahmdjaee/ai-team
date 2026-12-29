/**
 * Kelompok tool MCP browser: bukti visual & aksi berbasis koordinat layar
 * (`screenshot`, `discard_screenshot`, `view`, `click_at`, `type_text`, `scroll_at`, `drag`, `move`).
 */
import { existsSync, unlinkSync } from "node:fs";
import { basename, resolve } from "node:path";
import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { SETTLE_LIGHT, SETTLE_SUGGEST } from "../outcome.ts";
import {
  describeAt,
  describeFocused,
  fail,
  fromView,
  ok,
  viewScale,
  type CallResult,
  type ToolContext,
} from "../shared.ts";
import { failureText } from "../targets.ts";

const pointSchema = z.object({ x: z.number().min(0), y: z.number().min(0) });

export function visionTools(ctx: ToolContext): Array<SdkMcpToolDefinition<any>> {
  const { session, shotDir, announce, named, captureEvidence } = ctx;

  return [
    tool(
      "screenshot",
      "Simpan screenshot PNG resolusi penuh sebagai bukti laporan ke folder `./assets/` dan kembalikan pratinjau ringannya ke Anda. " +
        'Bisa menargetkan `ref`/`selector` (otomatis menggulung elemen ke tengah viewport; `crop: true` memotong khusus elemen/modal itu), atau `from: "last_action"` untuk menyimpan momen toast/SweetAlert yang baru muncul dari aksi sebelumnya sebelum sempat hilang. ' +
        "`returnImage: false` menyimpan bukti tanpa mengirim gambar ke konteks (hemat token saat gambar tidak perlu dianalisis lagi).",
      {
        name: z.string().describe("nama deskriptif tanpa ekstensi, contoh: login-error-kredensial-salah"),
        fullPage: z.boolean().optional(),
        ref: z.string().optional().describe("gulung elemen ini ke tengah layar sebelum memotret (atau potong bila crop: true)"),
        selector: z.string().optional().describe("selector elemen sasaran untuk digulung/dipotong"),
        crop: z.boolean().optional().describe("hanya berlaku bersama ref/selector: potret elemen itu saja"),
        from: z.enum(["live", "last_action"]).optional().describe("last_action = simpan frame sesaat setelah aksi terakhir yang memunculkan toast/dialog"),
        returnImage: z.boolean().optional().describe("bawaan true; false untuk hanya menyimpan ke ./assets/ tanpa memuat gambar ke konteks"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const evidence = await captureEvidence(page, args);
          const content: CallResult["content"] = [{ type: "text", text: evidence.text }];
          if (evidence.image) content.push(evidence.image);
          return { content };
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "discard_screenshot",
      "Hapus satu screenshot dari folder bukti run ini, untuk bukti yang ternyata tidak valid (mis. salah langkah). Hanya berlaku di folder bukti run yang aktif.",
      {
        name: z.string().describe("nama file tanpa path, dengan atau tanpa .png"),
        reason: z.string().describe("kenapa bukti ini dibuang — sebutkan juga di laporan"),
      },
      async (args) => {
        try {
          const dir = shotDir();
          const file = basename(args.name.endsWith(".png") ? args.name : `${args.name}.png`);
          const target = resolve(dir, file);
          // Penjaga: hanya file di dalam folder bukti run yang aktif yang boleh dihapus.
          if (!target.startsWith(`${resolve(dir)}/`)) return fail("di luar folder bukti run");
          if (!existsSync(target)) return fail(`tidak ada file ${file} di folder bukti`);
          unlinkSync(target);
          return ok(`Bukti ${file} dihapus. Alasan: ${args.reason}`);
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    ),
    tool(
      "view",
      "Lihat layar browser SEKARANG sebagai gambar (bukan bukti laporan — pakai `screenshot` untuk bukti). " +
        "Gambarnya diperkecil ke ukuran tetap; koordinat untuk click_at/type_text/scroll_at/drag/move memakai piksel gambar ini, (0,0) = kiri atas. " +
        "Opsi `overlay`: `none` (bawaan, bersih), `grid` (penggaris koordinat tiap 100 px gambar untuk akurasi click_at/drag), atau `refs` (lencana `[e12]` langsung di elemen interaktif + legenda, sehingga bisa langsung klik dengan `click({ ref })`). Overlay selalu dihapus otomatis sesudah dipotret.",
      {
        overlay: z.enum(["none", "grid", "refs"]).optional().describe("lapisan bantu sementara di atas gambar view (bawaan none)"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const overlay = args.overlay ?? "none";
          announce({ kind: "read", label: overlay === "none" ? "Melihat layar" : `Melihat layar (overlay: ${overlay})` });
          const { shot, legend } = await session.captureAnnotatedView(overlay);
          const lines = [
            `Layar ${shot.width}×${shot.height} px (viewport ${shot.viewport.width}×${shot.viewport.height}, skala ${shot.scale.toFixed(3)})${overlay !== "none" ? ` · overlay: ${overlay}` : ""}`,
            `URL: ${page.url()}`,
            overlay === "refs"
              ? `Lencana [eN] pada gambar bisa langsung dipakai di click/fill/inspect (${legend.length} elemen terlihat):`
              : "Koordinat untuk click_at/scroll_at/drag/move memakai piksel gambar ini.",
            ...(overlay === "refs" ? legend : []),
          ];
          return {
            content: [
              { type: "text", text: lines.join("\n") },
              { type: "image", data: shot.data, mimeType: "image/jpeg" },
            ],
          };
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    ),
    tool(
      "click_at",
      "Klik di titik (x, y) pada gambar `view` terakhir. Panggil `view` dulu dan sesudah halaman berubah — titik dari gambar lama bisa sudah menunjuk elemen lain. " +
        "Hasilnya menyebut elemen yang kena; kalau bukan yang dimaksud, lihat lagi dengan `view`.",
      {
        x: z.number().min(0).describe("piksel horizontal pada gambar view"),
        y: z.number().min(0).describe("piksel vertikal pada gambar view"),
        button: z.enum(["left", "right", "middle"]).optional().describe("bawaan left"),
        double: z.boolean().optional().describe("klik ganda"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const point = fromView(page, args.x, args.y);
          const { value: target, report } = await session.act(page, async () => {
            const hit = await describeAt(page, point.x, point.y);
            announce({ kind: "click", label: `Mengklik ${named(hit, `titik (${args.x}, ${args.y})`)}`, point, box: hit?.box });
            await page.mouse.click(point.x, point.y, { button: args.button ?? "left", clickCount: args.double ? 2 : 1 });
            return hit;
          });
          return ok(
            [`Diklik di (${args.x}, ${args.y}) → ${target ? `“${target.name}”` : "(tidak ada elemen)"}`, `URL sekarang: ${page.url()}`, ...report].join("\n"),
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "type_text",
      "Ketik teks ke elemen yang sedang fokus (klik dulu field-nya dengan click_at atau click). Mengetik per karakter seperti manusia, jadi event keydown/input ikut terpicu. " +
        "Untuk Enter/Tab/Escape pakai `press`.",
      { text: z.string().max(5_000) },
      async (args) => {
        try {
          const page = session.requirePage();
          const { value: typed, report } = await session.act(
            page,
            async () => {
              const focused = await describeFocused(page);
              announce({
                kind: "fill",
                label: `Mengetik di ${named(focused, "halaman")}`,
                box: focused?.box,
                text: focused && !focused.secret ? args.text.slice(0, 120) : "••••••",
              });
              await page.keyboard.type(args.text);
              const suggest = await page
                .evaluate(() => {
                  const el = document.activeElement;
                  const autocomplete = el?.getAttribute("aria-autocomplete") ?? "";
                  return Boolean(el && (el.getAttribute("role") === "combobox" || el.hasAttribute("list") || autocomplete === "list" || autocomplete === "both"));
                })
                .catch(() => false);
              return { focused, suggest };
            },
            { settle: (res) => (res.suggest ? SETTLE_SUGGEST : SETTLE_LIGHT) },
          );
          return ok([`Diketik ${[...args.text].length} karakter ke ${named(typed.focused, "elemen yang fokus")}`, ...report].join("\n"));
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "scroll_at",
      "Gulung roda mouse di titik (x, y) pada gambar `view` — menggulung container yang ada di bawah titik itu. dx/dy dalam piksel gambar (dy positif = ke bawah).",
      {
        x: z.number().min(0),
        y: z.number().min(0),
        dx: z.number().optional(),
        dy: z.number().optional(),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const point = fromView(page, args.x, args.y);
          const scale = viewScale(page.viewportSize()!);
          const target = await describeAt(page, point.x, point.y);
          announce({ kind: "scroll", label: `Menggulung ${named(target, "halaman")}`, point, box: target?.box });
          await page.mouse.move(point.x, point.y);
          await page.mouse.wheel((args.dx ?? 0) / scale, (args.dy ?? 0) / scale);
          await page.waitForTimeout(250);
          return ok(`Digulung di (${args.x}, ${args.y}) sebesar (${args.dx ?? 0}, ${args.dy ?? 0}) px gambar. Panggil view untuk melihat hasilnya.`);
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    ),
    tool(
      "drag",
      "Seret dari satu titik ke titik lain pada gambar `view` (slider, drag & drop, menggambar di canvas).",
      { from: pointSchema, to: pointSchema },
      async (args) => {
        try {
          const page = session.requirePage();
          const start = fromView(page, args.from.x, args.from.y);
          const end = fromView(page, args.to.x, args.to.y);
          const { report } = await session.act(page, async () => {
            const source = await describeAt(page, start.x, start.y);
            announce({ kind: "click", label: `Menyeret ${named(source, "titik")} ke (${args.to.x}, ${args.to.y})`, point: end });
            await page.mouse.move(start.x, start.y);
            await page.mouse.down();
            await page.mouse.move(end.x, end.y, { steps: 15 });
            await page.mouse.up();
          });
          return ok(
            [`Diseret dari (${args.from.x}, ${args.from.y}) → (${args.to.x}, ${args.to.y}). Panggil view untuk melihat posisinya.`, ...report].join("\n"),
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "move",
      "Pindahkan kursor ke titik (x, y) pada gambar `view` tanpa mengklik (tooltip, menu hover).",
      { x: z.number().min(0), y: z.number().min(0) },
      async (args) => {
        try {
          const page = session.requirePage();
          const point = fromView(page, args.x, args.y);
          const target = await describeAt(page, point.x, point.y);
          announce({ kind: "hover", label: `Mengarahkan kursor ke ${named(target, "titik")}`, point, box: target?.box });
          await page.mouse.move(point.x, point.y);
          return ok(`Kursor di (${args.x}, ${args.y}) → ${target ? `“${target.name}”` : "(tidak ada elemen)"}`);
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
  ];
}
