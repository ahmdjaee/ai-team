/**
 * Kelompok tool MCP browser: interaksi DOM, form, dialog, dan unggah berkas
 * (`click`, `fill`, `batch`, `press`, `hover`, `select_option`, `dialog`, `make_file`, `upload`).
 */
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { KINDS, kindFromName, makeTestFile, type TestFileKind } from "../files.ts";
import { SETTLE_CONTROL, SETTLE_FULL, SETTLE_HOVER, SETTLE_LIGHT, SETTLE_SUGGEST } from "../outcome.ts";
import {
  ACTION_TIMEOUT_MS,
  clickNote,
  fail,
  fillNote,
  ok,
  readField,
  sameDocument,
  specialElement,
  type ToolContext,
} from "../shared.ts";
import { assertActionable, failureText, safeCount, TargetError, type TargetArgs } from "../targets.ts";

const batchStepSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("fill"),
    ref: z.string().optional(),
    selector: z.string().optional(),
    value: z.string(),
  }),
  z.object({
    action: z.literal("select_option"),
    ref: z.string().optional(),
    selector: z.string().optional(),
    value: z.string().optional(),
    label: z.string().optional(),
  }),
  z.object({
    action: z.literal("click"),
    ref: z.string().optional(),
    selector: z.string().optional(),
    text: z.string().optional(),
  }),
  z.object({
    action: z.literal("press"),
    key: z.string(),
    ref: z.string().optional(),
    selector: z.string().optional(),
  }),
  z.object({
    action: z.literal("check"),
    ref: z.string().optional(),
    selector: z.string().optional(),
    checked: z.boolean().optional().describe("bawaan true"),
  }),
]);

export function interactionTools(ctx: ToolContext): Array<SdkMcpToolDefinition<any>> {
  const {
    session,
    uploadDir,
    resolveUpload,
    aim,
    hintOf,
    nameOf,
    announce,
    probe,
    named,
    armInlineDialog,
    finishWithShot,
    selectOptionOn,
  } = ctx;

  return [
    tool(
      "click",
      "Klik elemen. Pakai `ref` dari snapshot (paling tepat), atau `selector`/`text` — keduanya hanya mengenai elemen yang TERLIHAT. " +
        "Opsi `dialog` langsung menangani confirm/alert/prompt yang muncul dari klik ini, `keepPopup: true` mempertahankan & mengaktifkan tab/popup baru (mis. OAuth/SSO), dan `screenshot` langsung mengambil bukti tepat sesudah halaman tenang (sebelum toast/SweetAlert keburu hilang).",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional(),
        text: z.string().optional().describe("teks yang terlihat, cocok sebagian"),
        keepPopup: z.boolean().optional().describe("pertahankan & aktifkan popup/tab baru yang terbuka dari klik ini (maks 4 tab)"),
        dialog: z.enum(["accept", "dismiss"]).optional().describe("perlakuan untuk dialog native dari klik ini"),
        promptText: z.string().optional().describe("isi bila muncul prompt()"),
        screenshot: z.string().optional().describe("nama bukti screenshot (tanpa ekstensi) langsung sesudah klik tenang"),
        fullPage: z.boolean().optional(),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          armInlineDialog(args.dialog, args.promptText);
          const { value, report } = await session.act(
            page,
            async (before) => {
              const hint = hintOf(args, before);
              const element = await aim(page, args, { kind: "click", label: `Mengklik “${hint}”` });
              const target = await probe(element, true);
              announce({ kind: "click", label: `Mengklik ${named(target, hint)}`, box: target?.box });
              const name = await nameOf(element, args, before, target);
              await assertActionable(element, "click");
              const special = await element.evaluate(specialElement).catch(() => undefined);
              await element.click({ timeout: ACTION_TIMEOUT_MS });
              return {
                name,
                note: clickNote(special),
                control: special?.control === true,
                ariaDisabled: special?.ariaDisabled === true,
              };
            },
            {
              keepPopup: args.keepPopup === true,
              settle: (clicked) => (clicked.control ? SETTLE_CONTROL : SETTLE_FULL),
              diagnoseNoChange: (clicked) => ({ ariaDisabled: clicked.ariaDisabled }),
            },
          );
          const activePage = session.hasPage() ? session.requirePage() : page;
          return await finishWithShot(
            activePage,
            [`Diklik: ${value.name}`, ...(value.note ? [value.note] : []), `URL sekarang: ${activePage.url()}`, ...report],
            args.screenshot,
            args.fullPage,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "fill",
      "Isi input/textarea/contenteditable (isi lama diganti). Pakai `ref` dari snapshot atau `selector`. " +
        "Isi field dibaca ulang: kalau berbeda dari yang diisi (maxlength, mask, format otomatis) hasilnya memberi tahu. Pesan validasi atau saran autocomplete yang muncul tercantum di perubahan halaman. Untuk mengisi banyak field sekaligus, pakai `batch`.",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional(),
        value: z.string(),
        screenshot: z.string().optional().describe("nama bukti screenshot (tanpa ekstensi) langsung sesudah isi tenang"),
        fullPage: z.boolean().optional(),
      },
      async (args) => {
        try {
          if (!args.ref && !args.selector) return fail("butuh `ref` (dari snapshot) atau `selector`");
          const page = session.requirePage();
          const where: TargetArgs = { ref: args.ref, selector: args.selector };
          const { value, report } = await session.act(
            page,
            async (before) => {
              const hint = hintOf(where, before);
              const element = await aim(page, where, { kind: "fill", label: `Mengisi “${hint}”` });
              const target = await probe(element, true);
              // Tanpa target (gagal diukur) isinya tidak ditampilkan: bisa saja itu field password.
              const typed = target && !target.secret ? args.value.slice(0, 120) : target ? "••••••" : undefined;
              announce({ kind: "fill", label: `Mengisi ${named(target, hint)}`, box: target?.box, text: typed });
              const name = await nameOf(element, where, before, target);
              await assertActionable(element, "fill");
              await element.fill(args.value, { timeout: ACTION_TIMEOUT_MS });
              const field = await element.evaluate(readField).catch(() => undefined);
              return { name, note: fillNote(args.value, field), suggest: field?.suggest === true };
            },
            { settle: (filled) => (filled.suggest ? SETTLE_SUGGEST : SETTLE_LIGHT) },
          );
          return await finishWithShot(
            page,
            [`Terisi: ${value.name}`, ...(value.note ? [value.note] : []), ...report],
            args.screenshot,
            args.fullPage,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "batch",
      "Jalankan beberapa langkah form/aksi berurutan dalam SATU panggilan (fill, select_option, check, click, press) dengan 1× tunggu tenang dan 1× diff di akhir. " +
        'Contoh: { steps: [{ action: "fill", ref: "e4", value: "abc" }, { action: "select_option", ref: "e7", label: "Aktif" }, { action: "click", ref: "e9" }], screenshot: "tersimpan" }. ' +
        "Opsi `dialog` menangani confirm/alert pada langkah submit, dan `screenshot` langsung mengambil bukti setelah rangkaian selesai. Berhenti otomatis bila salah satu langkah gagal atau halaman berpindah sebelum langkah selesai.",
      {
        steps: z
          .array(batchStepSchema)
          .min(1)
          .max(25)
          .describe('daftar langkah berurutan (nama field wajib `steps`, mis. [{ action: "fill", ref: "e4", value: "…" }])'),
        dialog: z.enum(["accept", "dismiss"]).optional().describe("perlakuan untuk dialog native yang muncul di rangkaian ini"),
        promptText: z.string().optional(),
        screenshot: z.string().optional().describe("nama bukti screenshot (tanpa ekstensi) langsung sesudah rangkaian tenang"),
        fullPage: z.boolean().optional(),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          armInlineDialog(args.dialog, args.promptText);
          const { value, report } = await session.act(
            page,
            async (before) => {
              const done: string[] = [];
              const notes: string[] = [];
              let heavyAction = false;
              let suggest = false;
              let stoppedEarly: string | undefined;
              let errorDetail: string | undefined;
              const initialUrl = page.url();

              for (let i = 0; i < args.steps.length; i += 1) {
                const step = args.steps[i]!;
                if (i > 0 && !sameDocument(page.url(), initialUrl)) {
                  stoppedEarly = `Langkah ${i + 1}..${args.steps.length} dilewati karena halaman berpindah ke ${page.url()}.`;
                  break;
                }
                try {
                  if (step.action === "fill") {
                    if (!step.ref && !step.selector) throw new TargetError("fill butuh `ref` atau `selector`");
                    const where: TargetArgs = { ref: step.ref, selector: step.selector };
                    const hint = hintOf(where, before);
                    const element = await aim(page, where, { kind: "fill", label: `Mengisi “${hint}”` });
                    const target = await probe(element, true);
                    const typed = target && !target.secret ? step.value.slice(0, 120) : target ? "••••••" : undefined;
                    announce({ kind: "fill", label: `Mengisi ${named(target, hint)}`, box: target?.box, text: typed });
                    const name = await nameOf(element, where, before, target);
                    await assertActionable(element, "fill");
                    await element.fill(step.value, { timeout: ACTION_TIMEOUT_MS });
                    const field = await element.evaluate(readField).catch(() => undefined);
                    const note = fillNote(step.value, field);
                    if (note) notes.push(`${name}: ${note}`);
                    if (field?.suggest) suggest = true;
                    done.push(`${i + 1}. Terisi: ${name}`);
                  } else if (step.action === "select_option") {
                    if (step.value === undefined && step.label === undefined) throw new TargetError("select_option butuh `value` atau `label`");
                    if (!step.ref && !step.selector) throw new TargetError("select_option butuh `ref` atau `selector`");
                    const where: TargetArgs = { ref: step.ref, selector: step.selector };
                    const choice = step.label ?? step.value ?? "";
                    const hint = hintOf(where, before);
                    const element = await aim(page, where, { kind: "select", label: `Memilih “${choice}” di “${hint}”` });
                    const target = await probe(element, false);
                    announce({ kind: "select", label: `Memilih “${choice}” di ${named(target, hint)}`, box: target?.box });
                    const name = await nameOf(element, where, before, target);
                    const selected = await selectOptionOn(element, name, step.value, step.label);
                    heavyAction = true;
                    done.push(`${i + 1}. Terpilih pada ${name}: ${selected.join(", ") || "(kosong)"}`);
                  } else if (step.action === "check") {
                    if (!step.ref && !step.selector) throw new TargetError("check butuh `ref` atau `selector`");
                    const where: TargetArgs = { ref: step.ref, selector: step.selector };
                    const want = step.checked ?? true;
                    const hint = hintOf(where, before);
                    const element = await aim(page, where, { kind: "click", label: `${want ? "Mencentang" : "Menghapus centang"} “${hint}”` });
                    const target = await probe(element, true);
                    announce({ kind: "click", label: `${want ? "Mencentang" : "Menghapus centang"} ${named(target, hint)}`, box: target?.box });
                    const name = await nameOf(element, where, before, target);
                    await assertActionable(element, "click");
                    await element.setChecked(want, { timeout: ACTION_TIMEOUT_MS });
                    done.push(`${i + 1}. ${want ? "Dicentang" : "Tidak dicentang"}: ${name}`);
                  } else if (step.action === "click") {
                    const where: TargetArgs = { ref: step.ref, selector: step.selector, text: step.text };
                    const hint = hintOf(where, before);
                    const element = await aim(page, where, { kind: "click", label: `Mengklik “${hint}”` });
                    const target = await probe(element, true);
                    announce({ kind: "click", label: `Mengklik ${named(target, hint)}`, box: target?.box });
                    const name = await nameOf(element, where, before, target);
                    await assertActionable(element, "click");
                    const special = await element.evaluate(specialElement).catch(() => undefined);
                    const note = clickNote(special);
                    if (note) notes.push(`${name}: ${note}`);
                    await element.click({ timeout: ACTION_TIMEOUT_MS });
                    if (!special?.control) heavyAction = true;
                    done.push(`${i + 1}. Diklik: ${name}`);
                  } else if (step.action === "press") {
                    heavyAction = true;
                    if (!step.ref && !step.selector) {
                      announce({ kind: "press", label: `Menekan ${step.key}`, key: step.key });
                      await page.keyboard.press(step.key);
                      done.push(`${i + 1}. Tombol ${step.key} ditekan`);
                    } else {
                      const where: TargetArgs = { ref: step.ref, selector: step.selector };
                      const element = await aim(page, where, { kind: "press", label: `Menekan ${step.key}`, key: step.key });
                      const target = await probe(element, false);
                      announce({ kind: "press", label: `Menekan ${step.key}`, key: step.key, box: target?.box });
                      const name = await nameOf(element, where, before, target);
                      await element.press(step.key, { timeout: ACTION_TIMEOUT_MS });
                      done.push(`${i + 1}. Tombol ${step.key} ditekan di ${name}`);
                    }
                  }
                } catch (error) {
                  errorDetail = `Gagal pada langkah ${i + 1} (${step.action}): ${failureText(error)}`;
                  break;
                }
              }
              return { done, notes, heavyAction, suggest, stoppedEarly, errorDetail };
            },
            {
              settle: (res) => (res.heavyAction ? SETTLE_FULL : res.suggest ? SETTLE_SUGGEST : SETTLE_LIGHT),
            },
          );

          const lines = [
            `Batch selesai (${value.done.length}/${args.steps.length} langkah):`,
            ...value.done,
            ...value.notes,
            ...(value.stoppedEarly ? [value.stoppedEarly] : []),
            ...(value.errorDetail ? [value.errorDetail] : []),
            `URL sekarang: ${page.url()}`,
            ...report,
          ];
          if (value.errorDetail) return fail(lines.join("\n"));
          return await finishWithShot(page, lines, args.screenshot, args.fullPage);
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "press",
      "Tekan tombol keyboard (contoh: Enter, Tab, Escape, Control+A) — di elemen yang sedang fokus, atau di `ref`/`selector`. Hasilnya menyebut elemen yang fokus sesudahnya (untuk audit urutan Tab) dan perubahan halaman seperti click.",
      {
        key: z.string(),
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional(),
        dialog: z.enum(["accept", "dismiss"]).optional().describe("perlakuan untuk dialog native dari aksi ini"),
        promptText: z.string().optional(),
        screenshot: z.string().optional().describe("nama bukti screenshot (tanpa ekstensi) langsung sesudah tombol ditekan"),
        fullPage: z.boolean().optional(),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          armInlineDialog(args.dialog, args.promptText);
          const where: TargetArgs = { ref: args.ref, selector: args.selector };
          const { value, report } = await session.act(
            page,
            async (before) => {
              if (!where.ref && !where.selector) {
                announce({ kind: "press", label: `Menekan ${args.key}`, key: args.key });
                await page.keyboard.press(args.key);
                return undefined;
              }
              const element = await aim(page, where, { kind: "press", label: `Menekan ${args.key}`, key: args.key });
              const target = await probe(element, false);
              announce({ kind: "press", label: `Menekan ${args.key}`, key: args.key, box: target?.box });
              const name = await nameOf(element, where, before, target);
              await element.press(args.key, { timeout: ACTION_TIMEOUT_MS });
              return name;
            },
            { focus: true },
          );
          return await finishWithShot(
            page,
            [`Tombol ${args.key} ditekan${value ? ` di ${value}` : ""}`, `URL sekarang: ${page.url()}`, ...report],
            args.screenshot,
            args.fullPage,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "hover",
      "Taruh kursor di atas elemen (untuk tooltip, menu, atau tombol yang baru muncul saat di-hover). Pakai `ref` dari snapshot, atau `selector`/`text`. Isi yang muncul tercantum di perubahan halaman, lengkap dengan ref-nya.",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional(),
        text: z.string().optional(),
        screenshot: z.string().optional().describe("nama bukti screenshot (tanpa ekstensi) tepat saat hover aktif"),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          const { value, report } = await session.act(
            page,
            async (before) => {
              const hint = hintOf(args, before);
              const element = await aim(page, args, { kind: "hover", label: `Mengarahkan kursor ke “${hint}”` });
              const target = await probe(element, true);
              announce({ kind: "hover", label: `Mengarahkan kursor ke ${named(target, hint)}`, box: target?.box });
              const name = await nameOf(element, args, before, target);
              await element.hover({ timeout: ACTION_TIMEOUT_MS });
              return name;
            },
            { settle: SETTLE_HOVER },
          );
          return await finishWithShot(page, [`Hover di: ${value}`, ...report], args.screenshot);
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "select_option",
      'Pilih opsi pada <select> native berdasarkan value (boleh string kosong `""` untuk placeholder) atau label yang terlihat. Pakai `ref` dari snapshot (combobox) atau `selector`. ' +
        "Opsi yang tidak ada dilaporkan beserta daftar opsi yang tersedia. Dropdown kustom (bukan <select>): click untuk membukanya, lalu click opsinya.",
      {
        ref: z.string().optional().describe("ref dari snapshot, mis. e12"),
        selector: z.string().optional(),
        value: z.string().optional(),
        label: z.string().optional(),
        dialog: z.enum(["accept", "dismiss"]).optional(),
        promptText: z.string().optional(),
        screenshot: z.string().optional(),
        fullPage: z.boolean().optional(),
      },
      async (args) => {
        try {
          if (args.value === undefined && args.label === undefined) return fail("butuh `value` atau `label`");
          if (!args.ref && !args.selector) return fail("butuh `ref` (dari snapshot) atau `selector`");
          const page = session.requirePage();
          armInlineDialog(args.dialog, args.promptText);
          const where: TargetArgs = { ref: args.ref, selector: args.selector };
          const choice = args.label ?? args.value ?? "";
          const { value, report } = await session.act(page, async (before) => {
            const hint = hintOf(where, before);
            const element = await aim(page, where, { kind: "select", label: `Memilih “${choice}” di “${hint}”` });
            const target = await probe(element, false);
            announce({ kind: "select", label: `Memilih “${choice}” di ${named(target, hint)}`, box: target?.box });
            const name = await nameOf(element, where, before, target);
            const selected = await selectOptionOn(element, name, args.value, args.label);
            return { name, selected };
          });
          return await finishWithShot(
            page,
            [`Terpilih pada ${value.name}: ${value.selected.join(", ") || "(tidak ada)"}`, ...report],
            args.screenshot,
            args.fullPage,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
    tool(
      "dialog",
      "Tentukan apa yang dilakukan pada dialog native (confirm/alert/prompt) BERIKUTNYA, lalu baru panggil click (atau pakai opsi `dialog` langsung di `click`/`batch`). Tanpa ini dialog selalu dibatalkan (dismiss). Jangan ganti klik konfirmasi dengan curl.",
      {
        action: z.enum(["accept", "dismiss"]).describe("accept = tekan OK, dismiss = tekan Cancel"),
        promptText: z.string().optional().describe("isi untuk dialog prompt()"),
        forNext: z.number().int().min(1).max(20).optional().describe("berlaku untuk N dialog berikutnya (bawaan 1)"),
      },
      async (args) => {
        const count = args.forNext ?? 1;
        session.dialogs.arm(args.action, args.promptText, count);
        const seen = session.dialogs.drain();
        return ok(
          `${count} dialog berikutnya akan di-${args.action}${args.promptText ? ` dengan teks "${args.promptText}"` : ""}. Sekarang panggil click pada tombol yang memunculkannya.${
            seen.length > 0 ? `\n\nDialog sebelum ini:\n${seen.join("\n")}` : ""
          }`,
        );
      },
    ),
    tool(
      "make_file",
      "Buat berkas uji dummy di folder ./uploads/ tugas untuk dipakai `upload`. PNG/JPG/PDF/XLSX valid, CSV/TXT/JSON berisi contoh, `bin` acak untuk uji tipe tak didukung. " +
        "`sizeKb` memadatkan berkas ke ukuran itu (uji batas ukuran) tanpa merusak formatnya. Untuk `xlsx`, `text` opsional berisi baris CSV/TSV untuk mengisi tabel Excel.",
      {
        name: z.string().describe("nama berkas dengan ekstensi, mis. foto.png, data.csv, laporan.xlsx, besar.pdf"),
        kind: z.enum(KINDS as [TestFileKind, ...TestFileKind[]]).optional().describe("bawaan: dari ekstensi nama"),
        sizeKb: z.number().int().min(1).max(50_000).optional().describe("ukuran akhir dalam KB"),
        text: z.string().optional().describe("isi untuk csv/xlsx/txt/json (bawaan: contoh kecil yang valid)"),
        width: z.number().int().min(1).max(4096).optional().describe("png/jpg, bawaan 320"),
        height: z.number().int().min(1).max(4096).optional().describe("png/jpg, bawaan 240"),
      },
      async (args) => {
        try {
          const kind = args.kind ?? kindFromName(args.name);
          if (!kind) return fail(`ekstensi ${args.name} tidak dikenal — isi \`kind\` (${KINDS.join("/")})`);
          const safeName = basename(args.name).replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 80) || `uji.${kind}`;
          let jpeg: Buffer | undefined;
          if (kind === "jpg") {
            // Node tidak punya encoder JPEG; render halaman polos lewat Chromium.
            const page = await session.getPage();
            const scratch = await page.context().newPage();
            try {
              await scratch.setViewportSize({ width: args.width ?? 320, height: args.height ?? 240 });
              await scratch.setContent(
                `<body style="margin:0;background:linear-gradient(135deg,#dbeafe,#2383e2);font:20px sans-serif;color:#fff;display:grid;place-items:center">${safeName}</body>`,
              );
              jpeg = await scratch.screenshot({ type: "jpeg", quality: 80 });
            } finally {
              await scratch.close().catch(() => undefined);
            }
          }
          const { buffer, mime } = makeTestFile({ ...args, name: safeName, kind, jpeg });
          const file = join(uploadDir(), safeName);
          writeFileSync(file, buffer);
          return ok(`Berkas uji dibuat: ./uploads/${safeName} (${buffer.length} byte, ${mime}). Pakai \`upload\` dengan files: ["${safeName}"].`);
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      },
    ),
    tool(
      "upload",
      "Serahkan berkas dari ./uploads/ (buat dulu dengan make_file) ke input file halaman. Beri `selector` <input type=file> (boleh tersembunyi), " +
        "ATAU `clickRef`/`clickSelector`/`clickText` tombol kustom yang membuka dialog pilih berkas. Tanpa keduanya dipakai input file pertama di halaman. `files: []` mengosongkan pilihan. " +
        "Hasilnya menunggu unggahan yang langsung berjalan dan mencantumkan perubahan halaman (nama berkas, pratinjau, pesan galat).",
      {
        files: z.array(z.string()).max(20).describe("nama berkas di ./uploads/"),
        selector: z.string().optional(),
        clickRef: z.string().optional().describe("ref tombol unggah dari snapshot"),
        clickSelector: z.string().optional(),
        clickText: z.string().optional(),
        dialog: z.enum(["accept", "dismiss"]).optional(),
        promptText: z.string().optional(),
        screenshot: z.string().optional(),
        fullPage: z.boolean().optional(),
      },
      async (args) => {
        try {
          const page = session.requirePage();
          armInlineDialog(args.dialog, args.promptText);
          const paths = args.files.map(resolveUpload);
          const button: TargetArgs = { ref: args.clickRef, selector: args.clickSelector, text: args.clickText };
          const clicking = Boolean(button.ref || button.selector || button.text);
          const label = paths.length === 0 ? "Mengosongkan pilihan berkas" : `Mengunggah ${args.files.join(", ")}`;
          const { value: target, report } = await session.act(page, async (before) => {
            const element = clicking
              ? await aim(page, button, { kind: "upload", label })
              : page.locator(args.selector ?? 'input[type="file"]').first();
            const probed = await probe(element, false);
            announce({ kind: "upload", label, box: probed?.box });
            if (clicking) {
              const [chooser] = await Promise.all([
                page.waitForEvent("filechooser", { timeout: 10_000 }),
                element.click({ timeout: 10_000 }),
              ]);
              if (paths.length > 1 && !chooser.isMultiple()) {
                throw new TargetError("input ini hanya menerima satu berkas (tanpa atribut multiple) — kirim satu nama saja");
              }
              await chooser.setFiles(paths);
              return `dialog pilih berkas dari ${await nameOf(element, button, before, probed)}`;
            }
            const selector = args.selector ?? 'input[type="file"]';
            if ((await safeCount(element)) === 0) {
              throw new TargetError(
                args.selector
                  ? `tidak ada elemen ${selector}`
                  : "tidak ada <input type=file> di halaman — pakai clickRef/clickSelector/clickText pada tombol unggahnya",
              );
            }
            await element.setInputFiles(paths, { timeout: 10_000 });
            return selector;
          });
          return await finishWithShot(
            page,
            [
              paths.length === 0 ? "Pilihan berkas dikosongkan" : `Terunggah ke ${target}: ${args.files.join(", ")}`,
              `URL sekarang: ${page.url()}`,
              ...report,
            ],
            args.screenshot,
            args.fullPage,
          );
        } catch (error) {
          return fail(failureText(error));
        }
      },
    ),
  ];
}
