/**
 * Fasade server MCP Browser in-process (`createBrowserServer`) dan re-export publik sesi browser.
 *
 * Implementasi dipecah menurut tanggung jawab:
 * - `session.ts`           : siklus hidup Chromium, multi-tab, CDP screencast, storageState, `act()`
 * - `shared.ts`            : konstanta, tipe bersama, helper DOM & skala koordinat `view`
 * - `tools/navigation.ts`  : open, snapshot, wait, scroll, inspect, text, console, network, close
 * - `tools/interaction.ts` : click, fill, batch, press, hover, select_option, dialog, make_file, upload
 * - `tools/vision.ts`      : screenshot, discard_screenshot, view, click_at, type_text, scroll_at, drag, move
 * - `tools/tabs.ts`        : tabs
 * - `tools/session.ts`     : session
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createSdkMcpServer, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import type { Locator, Page } from "playwright";
import { CONFIG } from "../config.ts";
import { assetsDir } from "../tasks.ts";
import { control } from "./control.ts";
import { live, type BrowserAction } from "./live.ts";
import { refName, seconds, within, type Snapshot } from "./outcome.ts";
import { BrowserSession } from "./session.ts";
import {
  ACTION_TIMEOUT_MS,
  describeElement,
  fail,
  LLM_PNG_PASSTHROUGH_BYTES,
  ok,
  PROBE_TIMEOUT_MS,
  VIEW_MAX_EDGE,
  type CallResult,
  type EvidenceOptions,
  type Target,
  type ToolContext,
} from "./shared.ts";
import { assertActionable, cleanRef, resolveTarget, safeCount, TargetError, targetLabel, type TargetArgs } from "./targets.ts";
import { interactionTools } from "./tools/interaction.ts";
import { navigationTools } from "./tools/navigation.ts";
import { sessionTools } from "./tools/session.ts";
import { tabsTools } from "./tools/tabs.ts";
import { visionTools } from "./tools/vision.ts";

export {
  browserActiveFor,
  BrowserSession,
  castProfileFor,
  closeBrowserFor,
  ownerInput,
  saveBrowserSessionFor,
} from "./session.ts";
export { viewScale } from "./shared.ts";

/** Batas satu panggilan tool. Jauh di atas aksi terlama yang wajar; hanya supaya antrean tidak terkunci selamanya. */
const TOOL_LIMIT_MS = 5 * 60_000;
/** `close` memberi tool yang sedang berjalan waktu sebentar untuk selesai, lalu tetap menutup. */
const CLOSE_GRACE_MS = 3_000;

const BROWSER_INSTRUCTIONS =
  'Browser Chromium headless untuk pengujian QA dan audit UI/UX. Alur cepat & presisi: `open` (sudah menyertakan snapshot ringkas halaman kecil/sedang) → `batch` (`{ steps: [{ action: "fill", ref: "e4", value: "abc" }, { action: "click", ref: "e9" }] }`) atau `click`/`fill`/`press`/`hover`/`select_option` dengan `ref` → `scroll`/`inspect`/`network` → `console`. ' +
  'Gunakan parameter opsional `dialog: "accept"|"dismiss"` dan `screenshot: "nama-bukti"` langsung pada `open`/`click`/`fill`/`press`/`select_option`/`upload`/`batch` untuk menghemat giliran dan menangkap toast/SweetAlert sebelum sempat hilang. Bila toast sudah hilang setelah aksi, pakai `screenshot({ name, from: "last_action" })`. ' +
  'Multi-tab: `open({ url, newTab: true })`, `click({ ..., keepPopup: true })` (SSO/OAuth popup), dan `tabs({ action: "list"|"new"|"switch"|"close" })` (maks 4 tab). ' +
  'Profil sesi login: `session({ action: "save"|"load"|"list"|"delete"|"clear", name, scope: "memory"|"project" })` untuk pindah peran cepat (memory) atau memakai ulang login SSO/2FA persisten (project). ' +
  "Berkas uji & ekspor: `make_file` mendukung `xlsx` (selain png/jpg/pdf/csv/txt/json/bin) dan unduhan `.xlsx` otomatis menampilkan daftar sheet, jumlah baris, dan cuplikan isinya. " +
  "Hasil setiap aksi sudah menunggu halaman tenang dan mencantumkan perubahan halaman (+ muncul, ~ berubah, − hilang, lengkap dengan ref barunya), dialog, unduhan, dan tab baru. " +
  "Tool `inspect`, `text`, `scroll`, dan `screenshot` mendukung `ref` dari snapshot maupun selector Playwright (`:has-text()`, `:visible`). Tool `network` menampilkan respons API (`xhr`/`fetch`) beserta cuplikan body ter-redaksi. " +
  "Sebelum melaporkan apa pun sebagai terpotong/tidak terlihat/hilang, panggil `inspect` — isi yang bisa di-scroll (scrollWidth > clientWidth dengan overflow auto|scroll) bukan teks terpotong. " +
  'Untuk canvas, widget kustom, drag & drop, atau visual grounding ada `view({ overlay?: "none"|"grid"|"refs" })` lalu `click_at`/`type_text`/`scroll_at`/`drag`/`move` (atau `click({ ref })` dari lencana `overlay: "refs"`). ' +
  "Kalau owner sedang memegang browser, tool menunggu sampai kendali dikembalikan.";

/**
 * MCP server in-process berisi tool browser untuk QA.
 * `getTaskId` dievaluasi saat tool dipanggil, sehingga screenshot selalu
 * mendarat di folder tugas yang sedang dikerjakan.
 */
export function createBrowserServer(session: BrowserSession, getTaskId: () => string | undefined) {
  const shotDir = (): string => {
    const id = getTaskId();
    const dir = id ? assetsDir(id) : join(CONFIG.tasksDir, "_adhoc", "assets");
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  /** Berkas uji unggahan hidup di run_dir/uploads — ikut tampil di tab Lampiran sebagai bukti. */
  const uploadDir = (): string => {
    const id = getTaskId();
    const dir = id ? join(assetsDir(id), "..", "uploads") : join(CONFIG.tasksDir, "_adhoc", "uploads");
    mkdirSync(dir, { recursive: true });
    return resolve(dir);
  };

  /** Hanya berkas di dalam folder uploads yang boleh diserahkan ke halaman (penutup path traversal). */
  const resolveUpload = (name: string): string => {
    const dir = uploadDir();
    const target = resolve(dir, basename(name));
    if (!target.startsWith(`${dir}/`)) throw new Error(`${name}: di luar folder uploads`);
    if (!existsSync(target)) throw new Error(`${name}: tidak ada di ./uploads/ — buat dulu dengan make_file`);
    return target;
  };

  /** Tugas yang overlay Live-nya sedang ditonton; tanpa penonton aksi tidak diukur sama sekali. */
  const watchedTask = (): string | undefined => {
    const id = getTaskId();
    return id && live.actionWatcherCount(id) > 0 ? id : undefined;
  };

  const announce = (action: Omit<BrowserAction, "at">): void => {
    const id = watchedTask();
    if (id) live.publishAction(id, { ...action, at: Date.now() });
  };

  /** Cari sasaran aksi. Kalau gagal, aksinya tetap disiarkan ke overlay Live (tanpa kotak) sebelum tool gagal. */
  const aim = async (page: Page, args: TargetArgs, failed: Omit<BrowserAction, "at">): Promise<Locator> => {
    try {
      return await resolveTarget(page, args);
    } catch (error) {
      announce(failed);
      throw error;
    }
  };

  /** Nama sasaran sebelum ditemukan: dari snapshot untuk ref, selain itu selector/teksnya. */
  const hintOf = (args: TargetArgs, before: Snapshot | undefined): string =>
    (args.ref ? refName(before?.text, cleanRef(args.ref)) : undefined) ?? targetLabel(args);

  /** Nama sasaran di hasil tool, supaya agen bisa memastikan yang kena memang yang dimaksud. */
  const nameOf = async (element: Locator, args: TargetArgs, before: Snapshot | undefined, probed: Target | undefined): Promise<string> => {
    const ref = args.ref ? cleanRef(args.ref) : undefined;
    const known = ref ? refName(before?.text, ref) : undefined;
    if (ref && known) return `${known} [${ref}]`;
    const hit = probed ?? (await element.evaluate(describeElement).catch(() => undefined));
    if (ref) return `“${hit?.name ?? "?"}” [${ref}]`;
    return hit ? `“${hit.name}” (${targetLabel(args)})` : targetLabel(args);
  };

  /**
   * Posisi & nama elemen target untuk overlay. Tidak pernah menggagalkan tool.
   * `scrollFirst` hanya untuk aksi yang memang menggulung elemennya ke layar sendiri (click, hover,
   * fill), jadi keadaan akhir halaman sama persis — ditonton atau tidak.
   */
  const probe = async (locator: Locator, scrollFirst: boolean): Promise<Target | undefined> => {
    if (!watchedTask()) return undefined;
    try {
      if ((await safeCount(locator)) === 0) return undefined;
      if (scrollFirst) await locator.scrollIntoViewIfNeeded({ timeout: PROBE_TIMEOUT_MS });
      return await locator.evaluate(describeElement, undefined, { timeout: PROBE_TIMEOUT_MS });
    } catch {
      return undefined;
    }
  };

  const named = (target: Target | undefined, fallback: string): string => `“${target?.name || fallback}”`;

  const armInlineDialog = (action?: "accept" | "dismiss", promptText?: string): void => {
    if (action) session.dialogs.armInline(action, promptText);
  };

  /**
   * Simpan bukti PNG penuh ke `./assets/<nama>.png`, lalu kembalikan pratinjau ringan (JPEG ≤1280px
   * bila PNG besar atau viewport lebar) untuk konteks LLM supaya hemat token dan cepat.
   */
  const captureEvidence = async (
    page: Page,
    opts: EvidenceOptions,
  ): Promise<{ text: string; image?: { type: "image"; data: string; mimeType: string } }> => {
    const safeName = opts.name.replace(/[^a-zA-Z0-9-_]/g, "-").slice(0, 60) || "shot";
    const file = join(shotDir(), `${safeName}.png`);
    const includeImage = opts.returnImage !== false;

    if (opts.from === "last_action") {
      const saved = session.getLastActionShot();
      if (!saved) {
        throw new Error("aksi terakhir tidak memunculkan UI fana (toast/dialog), jadi tidak ada frame yang disimpan — panggil screenshot tanpa `from`");
      }
      announce({ kind: "shot", label: `Menyimpan bukti pasca-aksi ${safeName}` });
      writeFileSync(file, saved.buffer);
      return {
        text: `Screenshot pasca-aksi disimpan: ./assets/${safeName}.png (URL: ${saved.url}, diambil ${seconds(Date.now() - saved.at)} lalu)`,
        ...(includeImage ? { image: { type: "image" as const, data: saved.buffer.toString("base64"), mimeType: "image/png" } } : {}),
      };
    }

    announce({ kind: "shot", label: `Mengambil screenshot ${safeName}` });

    if (opts.ref || opts.selector) {
      const element = await resolveTarget(page, { ref: opts.ref, selector: opts.selector });
      await element
        .evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }))
        .catch(() => element.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined));
      if (opts.crop) {
        const png = await element.screenshot({ timeout: 20_000 });
        writeFileSync(file, png);
        let image: { type: "image"; data: string; mimeType: string } | undefined;
        if (includeImage) {
          if (png.length > LLM_PNG_PASSTHROUGH_BYTES) {
            const jpg = await element.screenshot({ type: "jpeg", quality: 78, timeout: 10_000 }).catch(() => undefined);
            image = jpg
              ? { type: "image", data: jpg.toString("base64"), mimeType: "image/jpeg" }
              : { type: "image", data: png.toString("base64"), mimeType: "image/png" };
          } else {
            image = { type: "image", data: png.toString("base64"), mimeType: "image/png" };
          }
        }
        return { text: `Screenshot elemen disimpan: ./assets/${safeName}.png (URL: ${page.url()})`, ...(image ? { image } : {}) };
      }
    }

    const fullPage = opts.fullPage ?? false;
    const png = await page.screenshot({ fullPage, timeout: 20_000 });
    writeFileSync(file, png);
    let image: { type: "image"; data: string; mimeType: string } | undefined;
    if (includeImage) {
      const viewport = page.viewportSize();
      const needsScale =
        fullPage ||
        png.length > LLM_PNG_PASSTHROUGH_BYTES ||
        (viewport !== null && Math.max(viewport.width, viewport.height) > VIEW_MAX_EDGE);
      if (needsScale) {
        const preview = await session.captureView({ fullPage, quality: 78 }).catch(() => undefined);
        image = preview
          ? { type: "image", data: preview.data, mimeType: "image/jpeg" }
          : { type: "image", data: png.toString("base64"), mimeType: "image/png" };
      } else {
        image = { type: "image", data: png.toString("base64"), mimeType: "image/png" };
      }
    }
    return { text: `Screenshot disimpan: ./assets/${safeName}.png (URL: ${page.url()})`, ...(image ? { image } : {}) };
  };

  /** Kembalikan hasil teks, ditambah bukti screenshot inline bila `screenshot` diminta. */
  const finishWithShot = async (
    page: Page,
    lines: string[],
    shotName?: string,
    fullPage?: boolean,
  ): Promise<CallResult> => {
    if (!shotName || page.isClosed()) return ok(lines.join("\n"));
    const evidence = await captureEvidence(page, { name: shotName, fullPage });
    const content: CallResult["content"] = [{ type: "text", text: [...lines, evidence.text].join("\n") }];
    if (evidence.image) content.push(evidence.image);
    return { content };
  };

  /** Pilih opsi `<select>` native (mendukung value kosong `""`), dengan pesan daftar opsi saat gagal. */
  const selectOptionOn = async (
    element: Locator,
    name: string,
    value: string | undefined,
    label: string | undefined,
  ): Promise<string[]> => {
    await assertActionable(element, "select");
    const choice = label ?? value ?? "";
    try {
      return await element.selectOption(value !== undefined ? { value } : { label: label as string }, {
        timeout: ACTION_TIMEOUT_MS,
      });
    } catch (error) {
      if (!/did not find some options/.test(error instanceof Error ? error.message : String(error))) throw error;
      const options = await element
        .evaluate((el) =>
          el instanceof HTMLSelectElement
            ? Array.from(el.options)
                .slice(0, 40)
                .map((option) => (option.label === option.value ? option.label : `${option.label} (value=${option.value})`))
            : [],
        )
        .catch(() => [] as string[]);
      throw new TargetError(`opsi ${JSON.stringify(choice)} tidak ada di ${name}. Opsi yang tersedia: ${options.join(" | ") || "(kosong)"}`);
    }
  };

  /**
   * Setiap tool browser dijalankan berurutan (anti-balapan paralel) dan menunggu selama owner
   * memegang kendali (tab Live → Ambil alih), lalu hasilnya diawali ringkasan apa yang owner lakukan.
   *
   * Menunggu owner dilakukan di luar antrean, supaya panggilan paralel menunggu serentak, bukan bergiliran. `close` tidak
   * menunggu tool yang macet: menutup browser justru satu-satunya cara melepas halaman yang membeku.
   */
  const gate = (definitions: Array<SdkMcpToolDefinition<any>>): Array<SdkMcpToolDefinition<any>> =>
    definitions.map((definition) => ({
      ...definition,
      handler: async (args: unknown, extra: unknown) => {
        const signal = (extra as { signal?: AbortSignal } | undefined)?.signal;
        const first = await control.waitIfHeld(getTaskId(), signal);
        if (first.kind === "held") return fail(first.message);
        const run = async (): Promise<CallResult> => {
          if (signal?.aborted) return fail("Dibatalkan sebelum tool berjalan.");
          // Owner bisa mengambil alih selama panggilan ini mengantre.
          const again = await control.waitIfHeld(getTaskId(), signal);
          if (again.kind === "held") return fail(again.message);
          const wait = again.kind === "returned" ? again : first;
          if (wait.kind === "returned") session.invalidateSnapshot();
          let result: CallResult | undefined;
          try {
            result = (await within(definition.handler(args as never, extra), TOOL_LIMIT_MS)) as CallResult | undefined;
          } finally {
            session.dialogs.clearInline();
          }
          result ??= fail(`Tool ${definition.name} belum selesai setelah ${TOOL_LIMIT_MS / 60_000} menit, kemungkinan halamannya membeku. Panggil close lalu open lagi; kalau berulang, itu temuan.`);
          if (wait.kind !== "returned") return result;
          return { ...result, content: [{ type: "text" as const, text: wait.report }, ...result.content] };
        };
        return definition.name === "close" ? await session.serializeUrgent(run, CLOSE_GRACE_MS) : await session.serialize(run);
      },
    }));

  const ctx: ToolContext = {
    session,
    getTaskId,
    shotDir,
    uploadDir,
    resolveUpload,
    aim,
    hintOf,
    nameOf,
    announce,
    probe,
    named,
    armInlineDialog,
    captureEvidence,
    finishWithShot,
    selectOptionOn,
  };

  return createSdkMcpServer({
    name: "browser",
    version: "0.3.0",
    instructions: BROWSER_INSTRUCTIONS,
    tools: gate([
      ...navigationTools(ctx),
      ...interactionTools(ctx),
      ...visionTools(ctx),
      ...tabsTools(ctx),
      ...sessionTools(ctx),
    ]),
  });
}
