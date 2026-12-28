import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { createSdkMcpServer, tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright";
import { z } from "zod";
import { CONFIG } from "../config.ts";
import { bus } from "../agent/bus.ts";
import { assetsDir, getTask, taskDir } from "../tasks.ts";
import { control, type OwnerInput } from "./control.ts";
import { describeDownload, DownloadTracker } from "./downloads.ts";
import { live, type Box, type BrowserAction } from "./live.ts";
import { KINDS, kindFromName, makeTestFile, type TestFileKind } from "./files.ts";
import { DialogWatcher, formatInspect, formatScroll, inspect, readText, scroll } from "./ops.ts";
import {
  deleteProjectSession,
  formatSessionMeta,
  listProjectSessions,
  loadProjectSession,
  safeSessionName,
  saveProjectSession,
  summarizeSession,
  type BrowserStorageState,
  type SessionMeta,
  type SessionScope,
  type StoredSession,
} from "./sessions.ts";
import {
  clip,
  compactSnapshot,
  diffSnapshots,
  focusedElement,
  formatChanges,
  formatNetwork,
  formatSettle,
  hasTransientUi,
  inlineSnapshotForOpen,
  isHeavy,
  NetworkTracker,
  pageOverview,
  PopupTracker,
  refName,
  scrollInfo,
  sharedRefCount,
  SETTLE_CONTROL,
  SETTLE_FULL,
  SETTLE_HOVER,
  SETTLE_LIGHT,
  SETTLE_OPEN,
  SETTLE_SUGGEST,
  secretSnapshot,
  takeSnapshot,
  within,
  type NetworkFilter,
  type SettleOptions,
  type SettleResult,
  type Snapshot,
} from "./outcome.ts";
import { assertActionable, cleanRef, failureText, resolveTarget, safeCount, TargetError, targetLabel, type TargetArgs } from "./targets.ts";

type CallResult = Awaited<ReturnType<Parameters<typeof tool>[3]>>;

const ok = (text: string): CallResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): CallResult => ({ content: [{ type: "text", text: `ERROR: ${text}` }], isError: true });

function viewportLabel(page: Page): string {
  const size = page.viewportSize();
  return size ? `${size.width}×${size.height}` : "(tidak diketahui)";
}

/** Elemen target sebuah aksi, untuk overlay tab Live. */
type Target = { box: Box; name: string; secret: boolean };

/** Batas mengukur elemen untuk overlay — jauh di bawah timeout aksi supaya tool tidak terasa melambat. */
const PROBE_TIMEOUT_MS = 1_000;

/**
 * Dijalankan DI halaman (diserialisasi Playwright), jadi harus mandiri. Nilai input tidak pernah
 * dibaca: nama diambil dari aria-label, <label>, placeholder, teks, atau atribut name.
 */
function describeElement(el: Element): Target {
  const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
  const rect = el.getBoundingClientRect();
  const input = el instanceof HTMLInputElement ? el : null;
  const field = input !== null || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  const labelled = (el as HTMLInputElement).labels?.[0];
  // Teks <label> tanpa kontrol di dalamnya: label yang membungkus <select> ikut memuat semua teks
  // opsinya ("Kota Bandung Jakarta"), dan yang membungkus <textarea> memuat isinya.
  const labelText = (label: HTMLLabelElement): string => {
    const copy = label.cloneNode(true) as HTMLElement;
    for (const control of copy.querySelectorAll("input, select, textarea, button")) control.remove();
    return clean(copy.textContent);
  };
  const name =
    clean(el.getAttribute("aria-label")) ||
    (labelled ? labelText(labelled) : "") ||
    clean(el.getAttribute("placeholder")) ||
    (field ? "" : clean((el as HTMLElement).innerText)) ||
    clean(el.getAttribute("name")) ||
    clean(el.getAttribute("title")) ||
    el.tagName.toLowerCase();
  return {
    box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    name: name.slice(0, 60),
    secret: input?.type === "password",
  };
}

type FieldState = { value: string; secret: boolean; rich: boolean; suggest: boolean };

/** Dijalankan DI halaman: isi field setelah `fill`, untuk dibandingkan dengan yang dikirim. */
function readField(el: Element): FieldState {
  const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  const autocomplete = el.getAttribute("aria-autocomplete") ?? "";
  return {
    value: field ? (el as HTMLInputElement).value : ((el as HTMLElement).innerText ?? ""),
    secret: el instanceof HTMLInputElement && el.type === "password",
    rich: !field,
    suggest: el.getAttribute("role") === "combobox" || el.hasAttribute("list") || autocomplete === "list" || autocomplete === "both",
  };
}

/**
 * Catatan kalau isi field berbeda dari yang diisi — maxlength, mask, atau format otomatis diam-diam
 * mengubahnya, dan itu sering justru yang sedang diuji. Isi field password tidak pernah ditulis.
 */
function fillNote(sent: string, field: FieldState | undefined): string | undefined {
  if (!field) return undefined;
  const length = (text: string) => [...text].length;
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();
  const same = field.rich ? squash(field.value) === squash(sent) : field.value === sent;
  const notes: string[] = [];
  if (!same) {
    notes.push(
      field.secret
        ? `Catatan: isi field sekarang ${length(field.value)} karakter, bukan ${length(sent)} yang diisi — ada maxlength atau format?`
        : `Catatan: nilai field sekarang ${JSON.stringify(clip(field.value, 120))} (${length(field.value)} karakter), bukan yang diisi (${length(sent)} karakter) — maxlength, mask, atau format otomatis?`,
    );
  }
  if (field.suggest) notes.push("Field ini autocomplete/combobox: pilih sarannya dari daftar perubahan di bawah dengan click ref — jangan menekan Enter.");
  return notes.length > 0 ? notes.join("\n") : undefined;
}

type Special = { kind?: "select" | "file"; options: string[]; control?: boolean; ariaDisabled?: boolean };

/** Dijalankan DI halaman: elemen yang tidak dipakai lewat klik biasa, atau kontrol ringan. */
function specialElement(el: Element): Special | undefined {
  const ariaDisabled = el.getAttribute("aria-disabled") === "true";
  if (el instanceof HTMLSelectElement) {
    return { kind: "select", options: Array.from(el.options).slice(0, 20).map((option) => option.label || option.value), ariaDisabled };
  }
  if (el instanceof HTMLInputElement && el.type === "file") return { kind: "file", options: [], ariaDisabled };
  if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
    return { options: [], control: true, ariaDisabled };
  }
  return ariaDisabled ? { options: [], ariaDisabled } : undefined;
}

function clickNote(special: Special | undefined): string | undefined {
  if (special?.kind === "select") {
    return `Catatan: ini <select> native — daftar opsinya tidak tampil di browser headless. Pakai select_option; opsinya: ${special.options.join(" | ") || "(kosong)"}`;
  }
  if (special?.kind === "file") return "Catatan: ini input berkas — pakai upload (berkas uji dibuat dengan make_file).";
  return undefined;
}

/** Sesi browser yang sedang hidup, supaya bisa ditutup dari luar saat tugas berakhir. */
const sessions = new Map<string, BrowserSession>();

// Kendali owner → keadaan Live (tombol & banner di UI), adaptive screencast quality, dan catatan di thread tugas.
control.onChange((taskId, since) => {
  live.setState(taskId, { controlledSince: since });
  sessions.get(taskId)?.setCastProfile(since !== undefined ? "control" : "passive");
  const role = getTask(taskId)?.role;
  if (!role) return;
  bus.emit(taskId, role, {
    type: "notice",
    text: since ? "Owner mengambil alih browser — tool browser agen menunggu." : "Kendali browser dikembalikan ke agen.",
  });
});

/** Ada browser hidup untuk tugas ini (syarat ambil alih)? */
export function browserActiveFor(taskId: string): boolean {
  return sessions.get(taskId)?.hasPage() ?? false;
}

/** Profil kualitas screencast saat ini untuk tugas ini (untuk diagnostik & pengujian). */
export function castProfileFor(taskId: string): "passive" | "control" | undefined {
  return sessions.get(taskId)?.currentCastProfile();
}

/** Simpan profil sesi login browser aktif tugas ini ke project (dipanggil endpoint toolbar takeover owner). */
export async function saveBrowserSessionFor(taskId: string, name: string): Promise<SessionMeta> {
  const session = sessions.get(taskId);
  if (!session?.hasPage()) throw new Error("browser bot sedang tidak berjalan");
  // Sengaja tidak lewat `session.serialize()`: saat owner memegang kendali, tool agen mungkin sedang
  // menunggu di dalam antrean serial, sedangkan `context.storageState()` aman dibaca langsung.
  return await session.saveSession(name, "project");
}

/** Teruskan input owner ke browser tugas. `false` kalau tidak ada browser yang hidup. */
export function ownerInput(taskId: string, input: OwnerInput): boolean {
  const session = sessions.get(taskId);
  if (!session?.hasPage()) return false;
  session.ownerInput(input);
  return true;
}

/**
 * Gambar `view` untuk agen dibatasi supaya API tidak memperkecilnya lagi — kalau diperkecil,
 * koordinat yang agen baca dari gambar tidak lagi cocok dengan halaman.
 */
const VIEW_MAX_EDGE = 1280;
const VIEW_MAX_PIXELS = 1_150_000;

/** Skala viewport → gambar `view`. Ditentukan dari ukuran viewport saja, jadi selalu bisa dihitung ulang. */
export function viewScale(viewport: { width: number; height: number }): number {
  const { width, height } = viewport;
  return Math.min(1, VIEW_MAX_EDGE / Math.max(width, height), Math.sqrt(VIEW_MAX_PIXELS / (width * height)));
}

/** Elemen teratas di sebuah titik viewport, untuk keterangan aksi. Tidak pernah melempar. */
async function describeAt(page: Page, x: number, y: number): Promise<Target | undefined> {
  try {
    const handle = await page.evaluateHandle(([px, py]) => document.elementFromPoint(px, py), [x, y] as const);
    const element = handle.asElement();
    const target = element ? await element.evaluate(describeElement) : undefined;
    await handle.dispose();
    return target;
  } catch {
    return undefined;
  }
}

async function describeFocused(page: Page): Promise<Target | undefined> {
  try {
    const handle = await page.evaluateHandle(() => document.activeElement);
    const element = handle.asElement();
    const target = element ? await element.evaluate(describeElement) : undefined;
    await handle.dispose();
    return target;
  } catch {
    return undefined;
  }
}

const MOUSE_NOTE: Record<string, string> = { left: "klik", right: "klik kanan", middle: "klik tengah" };
/** Tombol non-karakter yang layak dicatat di ringkasan owner (panah, Backspace, dll. terlalu ramai). */
const NOTED_KEYS = new Set(["Enter", "Escape", "Tab"]);

/**
 * Screencast tab Live adaptif:
 * - Mode pasif (menonton bot): kualitas 55, maks 1280×800 — hemat CPU & bandwidth.
 * - Mode takeover (owner memegang kendali): kualitas 78, maks 1440×900 — teks form lebih tajam.
 * `everyNthFrame: 1` selalu dipertahankan supaya frame terakhir animasi tidak pernah jatuh di frame yang dilewati.
 */
const SCREENCAST_PASSIVE = {
  format: "jpeg",
  quality: 55,
  maxWidth: 1280,
  maxHeight: 800,
  everyNthFrame: 1,
} as const;
const SCREENCAST_CONTROL = {
  format: "jpeg",
  quality: 78,
  maxWidth: 1440,
  maxHeight: 900,
  everyNthFrame: 1,
} as const;
/** Batas maksimum tab terbuka dalam satu sesi browser agar memori Chromium tetap terkendali. */
const MAX_TABS = 4;
const VIEW_OVERLAY_ID = "__ai_team_view_overlay";
/** Batas tunggu screenshot penutup saat sesi browser ditutup tanpa penonton. */
const FINAL_FRAME_TIMEOUT_MS = 2_000;
/** Kalau Chromium belum mengirim frame awal setelah `startScreencast` (halaman diam), ambil satu screenshot segar. */
const INITIAL_FRAME_FALLBACK_MS = 400;
/** Halaman yang memuntahkan error terus-menerus tidak boleh menumbuhkan memori tanpa batas. */
const MAX_LOGS = 500;
/** Batas aksi setelah sasarannya sudah ditemukan dan terlihat. */
const ACTION_TIMEOUT_MS = 5_000;
/** Batas ukuran PNG sebelum dikompresi ulang ke JPEG saat dikirim balik ke konteks LLM (disk tetap PNG penuh). */
const LLM_PNG_PASSTHROUGH_BYTES = 160_000;
/** Umur maksimum cache snapshot sebelum dipotret ulang meskipun tidak ada mutasi yang tercatat. */
const SNAPSHOT_CACHE_TTL_MS = 15_000;

/**
 * Penghitung mutasi DOM ringan di dalam halaman: dipakai untuk memastikan cache snapshot hanya
 * dipakai ulang bila DOM benar-benar belum berubah sejak aksi/snapshot terakhir.
 * Mutasi pada overlay sementara `#__ai_team_view_overlay` diabaikan.
 */
const DOM_TRACKER_SCRIPT = `(() => {
  if (globalThis.__aiTeamDomTracked) return;
  globalThis.__aiTeamDomTracked = true;
  globalThis.__aiTeamDomSeq = 1;
  const isOverlay = (n) => n && n.nodeType === 1 && (n.id === "${VIEW_OVERLAY_ID}" || (n.closest && n.closest("#${VIEW_OVERLAY_ID}")));
  const start = () => {
    const target = document.documentElement || document;
    if (!target) return;
    new MutationObserver((records) => {
      const ignorable = records.every((r) => {
        if (isOverlay(r.target)) return true;
        if (r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every(isOverlay)) return true;
        return r.type === "attributes" && (r.attributeName === "style" || r.target instanceof SVGElement);
      });
      if (!ignorable) globalThis.__aiTeamDomSeq = (globalThis.__aiTeamDomSeq || 1) + 1;
    }).observe(target, { subtree: true, childList: true, attributes: true, characterData: true });
  };
  if (document.documentElement) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();`;

const sameDocument = (a: string, b: string): boolean => a.split("#")[0] === b.split("#")[0];

/** Tutup browser milik satu tugas (dipanggil runner saat tugas ditutup/dioper/dibatalkan). */
export async function closeBrowserFor(taskId: string): Promise<void> {
  const session = sessions.get(taskId);
  if (!session) return;
  await session.close();
}

/** Satu sesi browser per tugas, dipakai ulang antar tool call. */
export class BrowserSession {
  private browser?: Browser;
  private context?: BrowserContext;
  private tabs: Page[] = [];
  private page?: Page;
  private cdp?: CDPSession;
  /** Screencast sedang menyala — ada yang menonton tab Live. */
  private casting = false;
  /** Profil kualitas screencast: `control` (tajam) saat owner memegang kendali, `passive` saat menonton bot. */
  private castProfile: "passive" | "control" = "passive";
  /** Tahan pengiriman frame Live sementara overlay annotated `view` terpasang di halaman. */
  private suppressCast = false;
  /** Sedang mengganti BrowserContext (load/clear session) atau menutup sesi — jangan matikan Live saat tab lama ditutup. */
  private switchingContext = false;
  private closing = false;
  /** Sudah ada frame yang keluar sejak `startCast` terakhir. */
  private castHasFrame = false;
  private castFallbackTimer?: ReturnType<typeof setTimeout>;
  private offDemand?: () => void;
  private taskId?: string;
  private logs: string[] = [];
  /** Log lama yang dibuang karena melewati MAX_LOGS sejak drain terakhir. */
  private droppedLogs = 0;
  readonly dialogs = new DialogWatcher();
  readonly downloads = new DownloadTracker(() => this.downloadDir());
  readonly popups = new PopupTracker();
  /** Request jaringan per tab, untuk menunggu halaman tenang dan inspeksi API pada tab aktif. */
  private readonly networks = new WeakMap<Page, NetworkTracker>();
  private readonly wiredPages = new WeakSet<Page>();
  /** Profil sesi in-memory untuk pindah peran cepat di dalam tugas ini. */
  private readonly memorySessions = new Map<string, StoredSession>();
  /** Halaman yang snapshot-nya terlalu berat untuk diambil di setiap aksi; ringkasan perubahannya dimatikan. */
  private heavyUrl?: string;
  /** Cache snapshot terakhir untuk menghindari pemotretan `before` ganda saat DOM belum berubah. */
  private cachedSnapshot?: { url: string; domSeq: number; snapshot: Snapshot; at: number };
  /** Frame PNG terakhir sesudah aksi yang memunculkan UI fana (toast/alert/dialog), siap disimpan `screenshot({ from: "last_action" })`. */
  private lastActionShot?: { buffer: Buffer; url: string; at: number };
  /** Antrean serial untuk tool browser — mencegah balapan saat pemanggilan paralel lewat HTTP MCP. */
  private actionChain: Promise<unknown> = Promise.resolve();
  /** Input owner dijalankan berurutan; gerakan mouse yang menumpuk dibuang. */
  private inputChain: Promise<void> = Promise.resolve();
  private queuedMoves = 0;
  /** Nama field yang sedang diketik owner (direset saat klik/Tab) — hanya untuk menghitung karakter. */
  private typingField?: string;

  constructor(private readonly getTaskId: () => string | undefined) {}

  currentCastProfile(): "passive" | "control" {
    return this.castProfile;
  }

  private screencastParams() {
    return this.castProfile === "control" ? SCREENCAST_CONTROL : SCREENCAST_PASSIVE;
  }

  /** Ganti profil kualitas screencast (adaptif saat owner mengambil alih atau menyerahkan kembali). */
  setCastProfile(profile: "passive" | "control"): void {
    if (this.castProfile === profile) return;
    this.castProfile = profile;
    const client = this.cdp;
    if (!this.casting || !client) return;
    void client
      .send("Page.stopScreencast")
      .catch(() => undefined)
      .then(() => {
        if (this.cdp === client && this.casting) {
          return client.send("Page.startScreencast", this.screencastParams());
        }
      })
      .catch(() => undefined);
  }

  private activeNetwork(): NetworkTracker | undefined {
    return this.page ? this.networks.get(this.page) : undefined;
  }

  /** Jalankan satu operasi tool secara berurutan pada sesi ini. */
  serialize<T>(run: () => Promise<T>): Promise<T> {
    const prev = this.actionChain;
    let release!: () => void;
    this.actionChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    return prev.then(run).finally(release);
  }

  invalidateSnapshot(): void {
    this.cachedSnapshot = undefined;
  }

  private async readDomSeq(page: Page): Promise<number> {
    if (page.frames().length > 1) return -1;
    try {
      const seq = await page.evaluate((script) => {
        if (!(globalThis as Record<string, unknown>).__aiTeamDomTracked) {
          // Halaman yang diisi lewat setContent() tanpa navigasi perlu memasang observer sekali.
          // eslint-disable-next-line no-eval
          (0, eval)(script);
        }
        return typeof (globalThis as Record<string, unknown>).__aiTeamDomSeq === "number"
          ? ((globalThis as Record<string, unknown>).__aiTeamDomSeq as number)
          : -1;
      }, DOM_TRACKER_SCRIPT);
      return typeof seq === "number" ? seq : -1;
    } catch {
      return -1;
    }
  }

  async cacheSnapshot(page: Page, snapshot: Snapshot): Promise<void> {
    if (isHeavy(snapshot)) {
      this.cachedSnapshot = undefined;
      return;
    }
    const domSeq = await this.readDomSeq(page);
    if (domSeq < 0) {
      this.cachedSnapshot = undefined;
      return;
    }
    this.cachedSnapshot = { url: page.url(), domSeq, snapshot, at: Date.now() };
  }

  private async reusableSnapshot(page: Page, url: string): Promise<Snapshot | undefined> {
    const cached = this.cachedSnapshot;
    if (!cached || cached.url !== url || Date.now() - cached.at > SNAPSHOT_CACHE_TTL_MS) return undefined;
    const domSeq = await this.readDomSeq(page);
    if (domSeq < 0 || domSeq !== cached.domSeq) return undefined;
    return cached.snapshot;
  }

  getLastActionShot(): { buffer: Buffer; url: string; at: number } | undefined {
    return this.lastActionShot;
  }

  async flushNetworkBodies(ms = 300): Promise<void> {
    await this.activeNetwork()?.flushBodies(ms);
  }

  networkHistory(filter?: NetworkFilter) {
    return this.activeNetwork()?.history(filter) ?? [];
  }

  networkCount(): number {
    return this.activeNetwork()?.count() ?? 0;
  }

  networkSince(seq: number) {
    return this.activeNetwork()?.since(seq) ?? [];
  }

  hasPage(): boolean {
    return Boolean(this.page && !this.page.isClosed());
  }

  ownerInput(input: OwnerInput): void {
    if (!this.hasPage()) return;
    if (input.t === "move") {
      if (this.queuedMoves >= 2) return;
      this.queuedMoves += 1;
    }
    this.inputChain = this.inputChain
      .then(() => this.applyInput(input))
      .catch(() => undefined)
      .finally(() => {
        if (input.t === "move") this.queuedMoves -= 1;
      });
  }

  private async applyInput(input: OwnerInput): Promise<void> {
    const page = this.page;
    const taskId = this.taskId;
    if (!page || page.isClosed() || !taskId) return;
    if (input.t !== "move") this.invalidateSnapshot();
    const size = page.viewportSize() ?? { width: 1_000_000, height: 1_000_000 };
    const clampX = (x: number) => Math.min(Math.max(0, x), size.width - 1);
    const clampY = (y: number) => Math.min(Math.max(0, y), size.height - 1);

    switch (input.t) {
      case "move":
        await page.mouse.move(clampX(input.x), clampY(input.y));
        return;
      case "down": {
        const x = clampX(input.x);
        const y = clampY(input.y);
        await page.mouse.move(x, y);
        const target = await describeAt(page, x, y);
        const verb = input.clicks > 1 && input.button === "left" ? "klik ganda" : MOUSE_NOTE[input.button];
        control.note(taskId, `${verb} “${target?.name ?? "halaman"}”`);
        this.typingField = undefined;
        await page.mouse.down({ button: input.button, clickCount: input.clicks });
        return;
      }
      case "up":
        await page.mouse.move(clampX(input.x), clampY(input.y));
        await page.mouse.up({ button: input.button, clickCount: input.clicks });
        return;
      case "wheel":
        await page.mouse.move(clampX(input.x), clampY(input.y));
        await page.mouse.wheel(input.dx, input.dy);
        control.note(taskId, "menggulung halaman");
        return;
      case "key": {
        if (input.phase === "up") {
          await page.keyboard.up(input.key).catch(() => undefined);
          return;
        }
        const printable = [...input.key].length === 1 && !input.ctrl && !input.meta;
        if (printable) await this.countTyping(page, taskId, 1);
        else if (NOTED_KEYS.has(input.key)) control.note(taskId, `menekan ${input.key}`);
        if (input.key === "Tab") this.typingField = undefined;
        try {
          await page.keyboard.down(input.key);
        } catch {
          // Karakter di luar tata letak papan ketik Playwright (mis. é): sisipkan sebagai teks.
          if (printable) await page.keyboard.insertText(input.key);
        }
        return;
      }
      case "text":
        await this.countTyping(page, taskId, [...input.text].length);
        await page.keyboard.insertText(input.text);
        return;
      case "nav": {
        this.typingField = undefined;
        if (input.action === "back") {
          await page.goBack({ waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => undefined);
          control.note(taskId, "kembali ke halaman sebelumnya");
        } else if (input.action === "forward") {
          await page.goForward({ waitUntil: "domcontentloaded", timeout: 10_000 }).catch(() => undefined);
          control.note(taskId, "maju ke halaman berikutnya");
        } else {
          await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 }).catch(() => undefined);
          control.note(taskId, "memuat ulang halaman");
        }
        live.setState(taskId, { url: page.url(), title: await page.title().catch(() => "") });
        return;
      }
      case "goto": {
        this.typingField = undefined;
        let parsed: URL;
        try {
          parsed = new URL(input.url);
        } catch {
          return;
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
        await page.goto(parsed.toString(), { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
        control.note(taskId, `membuka ${clip(parsed.toString(), 80)}`);
        live.setState(taskId, { url: page.url(), title: await page.title().catch(() => "") });
        return;
      }
    }
  }

  /** Hanya jumlah karakter yang dicatat, per field — isinya tidak pernah disimpan. */
  private async countTyping(page: Page, taskId: string, characters: number): Promise<void> {
    if (!this.typingField) {
      const focused = await describeFocused(page);
      this.typingField = `“${focused?.name ?? "halaman"}”`;
    }
    control.typed(taskId, this.typingField, characters);
  }

  /**
   * Gambar viewport saat ini untuk agen, diperkecil ke `viewScale`. Lewat CDP karena Playwright
   * tidak bisa memperkecil screenshot; clip memakai koordinat dokumen, jadi geser gulungan ikut dihitung.
   */
  async captureView(options: { fullPage?: boolean; quality?: number } = {}): Promise<{
    data: string;
    width: number;
    height: number;
    scale: number;
    viewport: { width: number; height: number };
  }> {
    const page = this.requirePage();
    const viewport = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    const own = this.cdp;
    const client = own ?? (await page.context().newCDPSession(page));
    try {
      const metrics = (await client.send("Page.getLayoutMetrics")) as {
        cssVisualViewport?: { pageX: number; pageY: number };
        cssContentSize?: { width: number; height: number };
      };
      const fullWidth = Math.max(viewport.width, Math.round(metrics.cssContentSize?.width ?? viewport.width));
      const fullHeight = Math.max(viewport.height, Math.round(metrics.cssContentSize?.height ?? viewport.height));
      const box = options.fullPage ? { x: 0, y: 0, width: fullWidth, height: Math.min(fullHeight, 6_000) } : {
        x: metrics.cssVisualViewport?.pageX ?? 0,
        y: metrics.cssVisualViewport?.pageY ?? 0,
        width: viewport.width,
        height: viewport.height,
      };
      const scale = options.fullPage
        ? Math.min(1, VIEW_MAX_EDGE / Math.max(box.width, Math.min(box.height, 2_400)), Math.sqrt(VIEW_MAX_PIXELS / (box.width * box.height)))
        : viewScale(viewport);
      const shot = await client.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: options.quality ?? 80,
        captureBeyondViewport: options.fullPage ? true : undefined,
        clip: {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          scale,
        },
      });
      return {
        data: shot.data,
        width: Math.round(box.width * scale),
        height: Math.round(box.height * scale),
        scale,
        viewport,
      };
    } finally {
      if (!own) await client.detach().catch(() => undefined);
    }
  }

  /**
   * Ambil tangkapan `view` dengan overlay bantu opsional (`grid` koordinat atau `refs` Set-of-Marks).
   * Overlay dipasang di dalam Shadow DOM `#__ai_team_view_overlay` (diabaikan MutationObserver &
   * screencast Live ditahan sementara) lalu selalu dihapus di blok `finally`.
   */
  async captureAnnotatedView(overlay: "none" | "grid" | "refs" = "none"): Promise<{
    shot: Awaited<ReturnType<BrowserSession["captureView"]>>;
    legend: string[];
  }> {
    if (overlay === "none") {
      return { shot: await this.captureView(), legend: [] };
    }
    const page = this.requirePage();
    const viewport = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
    const scale = viewScale(viewport);
    const legend: string[] = [];

    const removeOverlay = async () => {
      await page
        .evaluate((id) => {
          document.getElementById(id)?.remove();
        }, VIEW_OVERLAY_ID)
        .catch(() => undefined);
    };

    this.suppressCast = true;
    try {
      if (overlay === "grid") {
        await page.evaluate(
          ({ id, scale: s, width, height }) => {
            document.getElementById(id)?.remove();
            const host = document.createElement("div");
            host.id = id;
            host.style.cssText =
              "position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;";
            const shadow = host.attachShadow({ mode: "open" });
            const stepCss = 100 / s;
            const lines: string[] = [];
            const labels: string[] = [];
            for (let imgX = 100; imgX * (1 / s) < width; imgX += 100) {
              const x = imgX / s;
              lines.push(`<div style="position:fixed;top:0;bottom:0;left:${x}px;width:1px;background:rgba(37,99,235,0.28)"></div>`);
              labels.push(
                `<div style="position:fixed;top:2px;left:${x + 2}px;background:rgba(15,23,42,0.82);color:#fff;font:600 10px/1.2 monospace;padding:1px 3px;border-radius:2px">${imgX}</div>`,
              );
            }
            for (let imgY = 100; imgY * (1 / s) < height; imgY += 100) {
              const y = imgY / s;
              lines.push(`<div style="position:fixed;left:0;right:0;top:${y}px;height:1px;background:rgba(37,99,235,0.28)"></div>`);
              labels.push(
                `<div style="position:fixed;left:2px;top:${y + 2}px;background:rgba(15,23,42,0.82);color:#fff;font:600 10px/1.2 monospace;padding:1px 3px;border-radius:2px">${imgY}</div>`,
              );
            }
            shadow.innerHTML =
              `<div style="position:fixed;inset:0;pointer-events:none">` +
              `${lines.join("")}${labels.join("")}` +
              `<div style="position:fixed;top:2px;left:2px;background:rgba(15,23,42,0.85);color:#fff;font:600 10px/1.2 monospace;padding:1px 4px;border-radius:2px">0,0 (step ${Math.round(stepCss * s)}px)</div>` +
              `</div>`;
            (document.documentElement ?? document.body).appendChild(host);
          },
          { id: VIEW_OVERLAY_ID, scale, width: viewport.width, height: viewport.height },
        );
      } else {
        // Mode "refs": ambil ref interaktif dari snapshot aktif lalu beri lencana [e12] di atas layar.
        const snap = (await this.reusableSnapshot(page, page.url())) ?? (await takeSnapshot(page));
        if (snap) await this.cacheSnapshot(page, snap);
        const candidates: Array<{ ref: string; desc: string }> = [];
        const seen = new Set<string>();
        const interactiveRe =
          /^\s*- (?:button|link|textbox|searchbox|combobox|checkbox|radio|spinbutton|slider|switch|tab|menuitem|option|listbox)\b|\[cursor=pointer\]/;
        for (const line of (snap?.text ?? "").split("\n")) {
          if (!interactiveRe.test(line)) continue;
          const ref = /\[ref=((?:f\d+)?e\d+)\]/.exec(line)?.[1];
          if (!ref || seen.has(ref)) continue;
          seen.add(ref);
          candidates.push({ ref, desc: refName(snap?.text, ref) ?? ref });
          if (candidates.length >= 60) break;
        }

        const measured = await Promise.all(
          candidates.map(async (item) => {
            const box = await page
              .locator(`aria-ref=${item.ref}`)
              .boundingBox({ timeout: 600 })
              .catch(() => null);
            return box ? { ...item, box } : null;
          }),
        );

        const placed: Array<{ ref: string; desc: string; x: number; y: number; w: number; h: number; lx: number; ly: number }> = [];
        for (const entry of measured) {
          if (!entry) continue;
          const { box } = entry;
          if (box.width < 4 || box.height < 4) continue;
          if (box.x + box.width <= 0 || box.y + box.height <= 0 || box.x >= viewport.width || box.y >= viewport.height) continue;
          const x = Math.max(0, box.x);
          const y = Math.max(0, box.y);
          const w = Math.min(viewport.width - x, box.width - (x - box.x));
          const h = Math.min(viewport.height - y, box.height - (y - box.y));
          if (w < 4 || h < 4) continue;
          const lx = Math.min(Math.max(2, x), Math.max(2, viewport.width - 42));
          const ly = Math.min(Math.max(2, y > 16 ? y - 15 : y + 1), Math.max(2, viewport.height - 16));
          // Hindari tumpukan badge terlalu rapat agar setiap label tetap terbaca jelas.
          const collides = placed.some((other) => Math.abs(other.lx - lx) < 28 && Math.abs(other.ly - ly) < 14);
          if (collides) continue;
          placed.push({ ref: entry.ref, desc: entry.desc, x, y, w, h, lx, ly });
          legend.push(`${entry.ref}: ${entry.desc}`);
          if (placed.length >= 45) break;
        }

        await page.evaluate(
          ({ id, items }) => {
            document.getElementById(id)?.remove();
            const host = document.createElement("div");
            host.id = id;
            host.style.cssText =
              "position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;";
            const shadow = host.attachShadow({ mode: "open" });
            const marks = items
              .map(
                (item) =>
                  `<div style="position:fixed;left:${item.x}px;top:${item.y}px;width:${item.w}px;height:${item.h}px;border:1.5px solid rgba(37,99,235,0.85);background:rgba(37,99,235,0.06);box-sizing:border-box;border-radius:3px"></div>` +
                  `<div style="position:fixed;left:${item.lx}px;top:${item.ly}px;background:#111827;color:#fff;border:1px solid #60a5fa;font:700 10px/1.2 monospace;padding:1px 4px;border-radius:3px;white-space:nowrap">${item.ref}</div>`,
              )
              .join("");
            shadow.innerHTML = `<div style="position:fixed;inset:0;pointer-events:none">${marks}</div>`;
            (document.documentElement ?? document.body).appendChild(host);
          },
          { id: VIEW_OVERLAY_ID, items: placed },
        );
      }

      const shot = await this.captureView();
      return { shot, legend };
    } finally {
      await removeOverlay();
      this.suppressCast = false;
    }
  }

  private liveTabFields(page: Page): { tabCount?: number; tabIndex?: number } {
    if (this.tabs.length <= 1) return { tabCount: undefined, tabIndex: undefined };
    const idx = this.tabs.indexOf(page);
    return { tabCount: this.tabs.length, tabIndex: idx >= 0 ? idx + 1 : 1 };
  }

  private wirePage(page: Page): void {
    if (this.wiredPages.has(page)) return;
    this.wiredPages.add(page);
    const tag = () => (this.tabs.length > 1 ? `[tab ${Math.max(1, this.tabs.indexOf(page) + 1)}] ` : "");
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") {
        this.log(`${tag()}[console.${message.type()}] ${message.text()}`);
      }
    });
    page.on("pageerror", (error) => this.log(`${tag()}[pageerror] ${error.message}`));
    page.on("requestfailed", (request) =>
      this.log(`${tag()}[requestfailed] ${request.method()} ${request.url()} — ${request.failure()?.errorText ?? "?"}`),
    );
    page.on("framenavigated", (frame) => {
      if (page === this.page) {
        this.invalidateSnapshot();
        if (frame === page.mainFrame() && this.taskId) {
          live.setState(this.taskId, { url: frame.url(), ...this.liveTabFields(page) });
        }
      }
    });
    this.dialogs.attach(page);
    const tracker = new NetworkTracker((line) => this.log(`${tag()}${line}`));
    tracker.attach(page);
    this.networks.set(page, tracker);
    this.downloads.attach(page);
    this.popups.attach(page);
    page.on("close", () => this.onTabClosed(page));
  }

  private onTabClosed(page: Page): void {
    const idx = this.tabs.indexOf(page);
    if (idx >= 0) this.tabs.splice(idx, 1);
    if (this.closing || this.switchingContext) return;
    if (this.tabs.length === 0) {
      this.page = undefined;
      if (this.taskId) live.stop(this.taskId);
      return;
    }
    if (page === this.page) {
      const next = this.tabs[Math.max(0, Math.min(idx - 1, this.tabs.length - 1))] ?? this.tabs[0]!;
      void this.activateTab(next).catch(() => undefined);
    } else if (this.taskId && this.page) {
      live.setState(this.taskId, this.liveTabFields(this.page));
    }
  }

  private async detachCdp(): Promise<void> {
    const prev = this.cdp;
    this.cdp = undefined;
    this.casting = false;
    this.castHasFrame = false;
    this.clearCastFallback();
    if (prev) {
      await prev.send("Page.stopScreencast").catch(() => undefined);
      await prev.detach().catch(() => undefined);
    }
  }

  private async activateTab(page: Page): Promise<void> {
    if (page.isClosed()) throw new Error("tab tujuan sudah tertutup");
    if (this.page === page && this.cdp) {
      if (this.taskId) {
        live.setState(this.taskId, {
          active: true,
          url: page.url(),
          title: await page.title().catch(() => ""),
          viewport: page.viewportSize() ?? undefined,
          ...this.liveTabFields(page),
        });
      }
      return;
    }
    await this.detachCdp();
    this.page = page;
    this.heavyUrl = undefined;
    this.cachedSnapshot = undefined;
    await page.bringToFront().catch(() => undefined);
    await this.startLive(page);
  }

  async openNewTab(viewport?: { width: number; height: number }): Promise<Page> {
    if (!this.context || !this.hasPage()) return await this.getPage(viewport);
    if (this.tabs.length >= MAX_TABS) {
      throw new Error(`maksimal ${MAX_TABS} tab terbuka bersamaan — tutup tab lain dulu dengan tabs({ action: "close" })`);
    }
    const page = await this.context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    this.tabs.push(page);
    this.wirePage(page);
    await this.activateTab(page);
    return page;
  }

  async adoptPopup(popup: Page): Promise<{ adopted: boolean; index?: number; reason?: string }> {
    if (popup.isClosed()) return { adopted: false, reason: "popup sudah menutup sendiri" };
    if (this.tabs.includes(popup)) return { adopted: true, index: this.tabs.indexOf(popup) + 1 };
    if (this.tabs.length >= MAX_TABS) {
      await popup.close().catch(() => undefined);
      return { adopted: false, reason: `batas maksimal ${MAX_TABS} tab tercapai` };
    }
    this.tabs.push(popup);
    this.wirePage(popup);
    await this.activateTab(popup);
    return { adopted: true, index: this.tabs.indexOf(popup) + 1 };
  }

  async listTabs(): Promise<Array<{ index: number; active: boolean; url: string; title: string }>> {
    this.tabs = this.tabs.filter((tab) => !tab.isClosed());
    return await Promise.all(
      this.tabs.map(async (tab, i) => ({
        index: i + 1,
        active: tab === this.page,
        url: tab.url(),
        title: await tab.title().catch(() => ""),
      })),
    );
  }

  async switchTab(index: number): Promise<Page> {
    this.tabs = this.tabs.filter((tab) => !tab.isClosed());
    const target = this.tabs[index - 1];
    if (!target) {
      throw new Error(`tab #${index} tidak ada (saat ini terbuka ${this.tabs.length} tab)`);
    }
    await this.activateTab(target);
    return target;
  }

  async closeTab(index?: number): Promise<{ closedIndex: number; activeIndex: number; remaining: number }> {
    this.tabs = this.tabs.filter((tab) => !tab.isClosed());
    if (this.tabs.length <= 1) {
      throw new Error("hanya ada 1 tab tersisa — pakai tool `close` kalau ingin menutup seluruh browser");
    }
    const targetIdx = index !== undefined ? index - 1 : this.page ? this.tabs.indexOf(this.page) : 0;
    const target = this.tabs[targetIdx];
    if (!target) throw new Error(`tab #${index} tidak ada (saat ini terbuka ${this.tabs.length} tab)`);
    const wasActive = target === this.page;
    this.tabs.splice(targetIdx, 1);
    const next = wasActive ? this.tabs[Math.max(0, targetIdx - 1)] ?? this.tabs[0]! : this.page!;
    await target.close().catch(() => undefined);
    if (wasActive) await this.activateTab(next);
    else if (this.taskId && this.page) live.setState(this.taskId, this.liveTabFields(this.page));
    return { closedIndex: targetIdx + 1, activeIndex: this.tabs.indexOf(next) + 1, remaining: this.tabs.length };
  }

  private projectIdForTask(): string | undefined {
    const taskId = this.getTaskId();
    return taskId ? getTask(taskId)?.projectId : undefined;
  }

  private async replaceContext(storageState?: BrowserStorageState, viewport?: { width: number; height: number }): Promise<Page> {
    if (!this.browser) this.browser = await chromium.launch({ headless: true });
    const vp = viewport ?? this.page?.viewportSize() ?? { width: 1440, height: 900 };
    this.switchingContext = true;
    try {
      await this.detachCdp();
      const oldContext = this.context;
      this.tabs = [];
      this.page = undefined;
      this.context = undefined;
      await oldContext?.close().catch(() => undefined);

      const context = await this.browser.newContext({
        viewport: vp,
        ignoreHTTPSErrors: true,
        ...(storageState ? { storageState } : {}),
      });
      await context.addInitScript(DOM_TRACKER_SCRIPT);
      const page = await context.newPage();
      this.context = context;
      this.tabs = [page];
      this.wirePage(page);
      this.heavyUrl = undefined;
      this.cachedSnapshot = undefined;
      this.lastActionShot = undefined;
      this.page = page;
      await this.startLive(page);
      return page;
    } finally {
      this.switchingContext = false;
    }
  }

  async saveSession(rawName: string, scope: SessionScope = "memory"): Promise<SessionMeta> {
    if (!this.context || !this.hasPage()) {
      throw new Error("belum ada sesi browser aktif — buka halaman dan login dulu sebelum menyimpan sesi");
    }
    const name = safeSessionName(rawName);
    const state = await this.context.storageState();
    const url = this.page?.url();
    if (scope === "project") {
      const projectId = this.projectIdForTask();
      if (!projectId) throw new Error("tugas ini tidak terikat ke project — pakai scope: \"memory\"");
      return saveProjectSession(projectId, name, state, url);
    }
    const savedAt = new Date().toISOString();
    this.memorySessions.set(name, { name, savedAt, url, state });
    return summarizeSession(name, "memory", state, url, savedAt);
  }

  async loadSession(rawName: string, scope?: SessionScope): Promise<{ meta: SessionMeta; page: Page }> {
    const name = safeSessionName(rawName);
    let found: { stored: StoredSession; scope: SessionScope } | undefined;
    if (!scope || scope === "memory") {
      const mem = this.memorySessions.get(name);
      if (mem) found = { stored: mem, scope: "memory" };
    }
    if (!found && (!scope || scope === "project")) {
      const projectId = this.projectIdForTask();
      if (projectId) {
        const disk = loadProjectSession(projectId, name);
        if (disk) found = { stored: disk, scope: "project" };
      } else if (scope === "project") {
        throw new Error("tugas ini tidak terikat ke project");
      }
    }
    if (!found) {
      const available = this.listSessions();
      const names = [...available.memory.map((s) => `${s.name} (memory)`), ...available.project.map((s) => `${s.name} (project)`)];
      throw new Error(
        `profil sesi “${name}” tidak ditemukan.${names.length > 0 ? ` Profil yang tersedia: ${names.join(", ")}` : " Belum ada profil tersimpan."}`,
      );
    }
    const page = await this.replaceContext(found.stored.state);
    const meta = summarizeSession(found.stored.name, found.scope, found.stored.state, found.stored.url, found.stored.savedAt);
    return { meta, page };
  }

  listSessions(): { memory: SessionMeta[]; project: SessionMeta[] } {
    const memory = [...this.memorySessions.values()]
      .map((item) => summarizeSession(item.name, "memory", item.state, item.url, item.savedAt))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    const projectId = this.projectIdForTask();
    const project = projectId ? listProjectSessions(projectId) : [];
    return { memory, project };
  }

  deleteSession(rawName: string, scope?: SessionScope): { removedMemory: boolean; removedProject: boolean; name: string } {
    const name = safeSessionName(rawName);
    const removedMemory = !scope || scope === "memory" ? this.memorySessions.delete(name) : false;
    let removedProject = false;
    if (!scope || scope === "project") {
      const projectId = this.projectIdForTask();
      if (projectId) removedProject = deleteProjectSession(projectId, name);
    }
    return { removedMemory, removedProject, name };
  }

  async clearSession(): Promise<Page> {
    return await this.replaceContext(undefined);
  }

  async getPage(viewport?: { width: number; height: number }): Promise<Page> {
    if (!this.browser) {
      this.browser = await chromium.launch({ headless: true });
    }
    if (!this.page || this.page.isClosed()) {
      await this.replaceContext(undefined, viewport);
    } else if (viewport) {
      // Tanpa ini `open` kedua dengan ukuran lain diam-diam tetap memakai ukuran lama.
      await this.page.setViewportSize(viewport);
      this.invalidateSnapshot();
      if (this.taskId) live.setState(this.taskId, { viewport });
    }
    return this.page!;
  }

  /**
   * Alirkan isi halaman ke panel Live lewat CDP screencast — hanya selama ada yang menonton.
   * Screencast yang menyala memakan ±1 core Chromium selama halaman bergerak, walau tidak ada yang
   * melihat hasilnya; saat penonton datang, frame keadaan sekarang tiba ±25 ms setelah dinyalakan.
   * Kegagalan di sini tidak boleh menjatuhkan pengujian — fitur menonton itu tambahan.
   */
  private async startLive(page: Page): Promise<void> {
    const taskId = this.getTaskId();
    if (!taskId) return;
    this.taskId = taskId;
    this.castProfile = control.isHeld(taskId) ? "control" : "passive";
    sessions.set(taskId, this);
    this.offDemand?.();
    this.offDemand = undefined;
    this.clearCastFallback();
    this.casting = false;
    this.castHasFrame = false;

    try {
      const client = await page.context().newCDPSession(page);
      this.cdp = client;
      client.on("Page.screencastFrame", (frame: { data: string; sessionId: number }) => {
        // ACK langsung = izin untuk frame berikutnya. Menundanya membuat Chromium melewatkan frame
        // terakhir sebuah animasi, sehingga tab Live membeku di keadaan setengah jalan.
        void client.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
        if (this.cdp === client && this.casting && !this.suppressCast) {
          this.castHasFrame = true;
          this.clearCastFallback();
          live.publishFrame(taskId, Buffer.from(frame.data, "base64"));
        }
      });
      live.setState(taskId, {
        active: true,
        url: page.url(),
        title: await page.title().catch(() => ""),
        viewport: page.viewportSize() ?? undefined,
        ...this.liveTabFields(page),
      });
      this.offDemand = live.onDemand(taskId, (watched) => (watched ? this.startCast(client) : this.stopCast(client)));
      if (live.viewerCount(taskId) > 0) this.startCast(client);
    } catch {
      this.cdp = undefined;
      live.setState(taskId, { active: false });
    }
  }

  private clearCastFallback(): void {
    if (this.castFallbackTimer) clearTimeout(this.castFallbackTimer);
    this.castFallbackTimer = undefined;
  }

  private startCast(client: CDPSession): void {
    if (this.cdp !== client || this.casting) return;
    this.casting = true;
    this.castHasFrame = false;
    this.clearCastFallback();
    client
      .send("Page.startScreencast", this.screencastParams())
      .then(() => {
        if (this.cdp !== client || !this.casting || this.castHasFrame) return;
        const timer = setTimeout(() => {
          this.castFallbackTimer = undefined;
          void this.captureInitialFrame(client);
        }, INITIAL_FRAME_FALLBACK_MS);
        timer.unref();
        this.castFallbackTimer = timer;
      })
      .catch(() => {
        if (this.cdp === client) {
          this.casting = false;
          this.clearCastFallback();
        }
      });
  }

  private async captureInitialFrame(client: CDPSession): Promise<void> {
    const taskId = this.taskId;
    if (!taskId || this.cdp !== client || !this.casting || this.castHasFrame || this.suppressCast) return;
    if (!this.page || this.page.isClosed() || live.viewerCount(taskId) === 0) return;
    try {
      const shot = await within(
        client.send("Page.captureScreenshot", { format: "jpeg", quality: this.screencastParams().quality }),
        FINAL_FRAME_TIMEOUT_MS,
      );
      if (shot && this.cdp === client && this.casting && !this.castHasFrame && !this.suppressCast) {
        this.castHasFrame = true;
        live.publishFrame(taskId, Buffer.from(shot.data, "base64"));
      }
    } catch {
      // halaman sedang berpindah/tertutup; screencast tetap berjalan untuk frame berikutnya
    }
  }

  private stopCast(client: CDPSession): void {
    if (this.cdp !== client || !this.casting) return;
    this.casting = false;
    this.castHasFrame = false;
    this.clearCastFallback();
    void client.send("Page.stopScreencast").catch(() => undefined);
  }

  /**
   * Frame yang membeku di tab Live setelah sesi selesai harus keadaan akhir halaman. Selama screencast
   * menyala frame terakhirnya sudah terkini; tanpa penonton, ambil satu screenshot.
   */
  private async captureFinalFrame(taskId: string): Promise<void> {
    const client = this.cdp;
    if (this.casting || !client || !this.page || this.page.isClosed()) return;
    try {
      const shot = await within(
        client.send("Page.captureScreenshot", { format: "jpeg", quality: this.screencastParams().quality }),
        FINAL_FRAME_TIMEOUT_MS,
      );
      if (shot) live.publishFrame(taskId, Buffer.from(shot.data, "base64"));
    } catch {
      // halaman sudah rusak — frame terakhir yang ada tetap dipakai
    }
  }

  requirePage(): Page {
    if (!this.page || this.page.isClosed()) throw new Error("belum ada halaman terbuka — panggil open() dulu");
    return this.page;
  }

  private log(line: string): void {
    this.logs.push(line);
    if (this.logs.length > MAX_LOGS) {
      this.logs.shift();
      this.droppedLogs += 1;
    }
  }

  drainLogs(): string[] {
    const logs = this.droppedLogs > 0 ? [`(${this.droppedLogs} log lama dibuang — hanya ${MAX_LOGS} terakhir yang disimpan)`, ...this.logs] : this.logs;
    this.logs = [];
    this.droppedLogs = 0;
    return logs;
  }

  /** Unduhan tugas tinggal di `<folder tugas>/downloads/`, yang otomatis tampil di tab Lampiran. */
  /** Folder unduhan tugas (tampil di tab Lampiran); tanpa tugas, folder sementara di luar data/. */
  private downloadDir(): string {
    const id = this.getTaskId();
    return id ? join(taskDir(id), "downloads") : join(tmpdir(), "ai-team-downloads");
  }

  async settle(page: Page, options: SettleOptions, since?: number): Promise<SettleResult> {
    const tracker = this.networks.get(page);
    return tracker ? tracker.settle(page, options, since) : { ms: 0, settled: true, pending: [] };
  }

  /** Ringkasan isi halaman (heading, jumlah elemen) beserta snapshot mentahnya — sekaligus mengisi cache. */
  async overviewWithSnapshot(page: Page): Promise<{ overview: string; snapshot: Snapshot } | undefined> {
    const snapshot = await takeSnapshot(page);
    if (!snapshot) return undefined;
    if (isHeavy(snapshot)) this.heavyUrl = page.url();
    else await this.cacheSnapshot(page, snapshot);
    return { overview: pageOverview(snapshot.text), snapshot };
  }

  /** Ringkasan isi halaman (heading, jumlah elemen) — sekaligus mencatat halaman yang terlalu berat. */
  async overview(page: Page): Promise<string | undefined> {
    return (await this.overviewWithSnapshot(page))?.overview;
  }

  /**
   * Jalankan satu aksi lalu susun laporannya: dialog native, unduhan, tab baru, dan perubahan halaman
   * setelah halaman tenang. `run` menerima snapshot sebelum aksi, untuk menamai ref yang dituju.
   */
  async act<T>(
    page: Page,
    run: (before: Snapshot | undefined) => Promise<T>,
    options: {
      settle?: SettleOptions | ((value: T) => SettleOptions);
      focus?: boolean;
      keepPopup?: boolean;
      diagnoseNoChange?: (value: T) => { ariaDisabled?: boolean } | undefined;
    } = {},
  ): Promise<{ value: T; report: string[]; noChange: boolean }> {
    const marks = {
      dialogs: this.dialogs.count(),
      downloads: this.downloads.count(),
      popups: this.popups.count(),
      network: this.networkCount(),
    };
    const startUrl = page.url();
    const before =
      this.heavyUrl === startUrl ? undefined : (await this.reusableSnapshot(page, startUrl)) ?? (await takeSnapshot(page));
    if (before && isHeavy(before)) this.heavyUrl = startUrl;
    const beforeFocus = options.diagnoseNoChange ? focusedElement(before?.text) : undefined;
    const began = Date.now();
    if (options.keepPopup) this.popups.setKeep(true);
    let value!: T;
    let settled!: SettleResult;
    let downloads: Awaited<ReturnType<DownloadTracker["since"]>>;
    let popups: Awaited<ReturnType<PopupTracker["since"]>>;
    try {
      value = await run(before);
      const settle = typeof options.settle === "function" ? options.settle(value) : options.settle;
      settled = await this.settle(page, settle ?? SETTLE_FULL, began);
      await this.flushNetworkBodies(200);
      [downloads, popups] = await Promise.all([this.downloads.since(marks.downloads), this.popups.since(marks.popups)]);
    } finally {
      if (options.keepPopup) this.popups.setKeep(false);
    }
    const dialogs = this.dialogs.takeSince(marks.dialogs);

    // Bila tab aktif menutup dirinya sendiri (mis. popup OAuth memanggil window.close()),
    // pastikan tab pengganti sudah aktif sebelum aksi mengembalikan laporan.
    if (page.isClosed() && this.tabs.length > 0) {
      const fallback = this.tabs.find((tab) => !tab.isClosed());
      if (fallback) await this.activateTab(fallback).catch(() => undefined);
    }

    const report: string[] = [];
    if (dialogs.length > 0) {
      report.push(`Dialog native yang muncul:\n${dialogs.join("\n")}\n(pakai tool \`dialog\` atau opsi \`dialog\` sebelum aksi kalau ingin menekan OK)`);
    }
    report.push(...downloads.map(describeDownload));
    const downloaded = new Set(downloads.map((download) => download.url));
    let switchedToPopup = false;
    for (const popup of popups) {
      if (popup.kept && popup.page) {
        const adopted = await this.adoptPopup(popup.page);
        if (adopted.adopted) {
          switchedToPopup = true;
          const summary = await this.overviewWithSnapshot(popup.page).catch(() => undefined);
          report.push(
            `Tab baru dibuka dan diaktifkan [tab #${adopted.index}]: ${popup.title ? `“${clip(popup.title, 80)}” — ` : ""}${popup.url}. ` +
              `Gunakan tool \`tabs\` untuk berpindah atau menutup tab.` +
              (summary ? `\n${summary.overview}` : ""),
          );
        } else {
          report.push(
            `Tab baru dibuka (${popup.url}) tetapi tidak bisa dipertahankan: ${adopted.reason}.`,
          );
        }
        continue;
      }
      if (!popup.url || popup.url === "about:blank" || downloaded.has(popup.url)) continue;
      report.push(
        `Tab baru dibuka: ${popup.title ? `“${clip(popup.title, 80)}” — ` : ""}${popup.url}. Tool hanya bekerja di tab utama, ` +
          "jadi tab itu sudah ditutup; buka URL-nya dengan open (atau ulangi click dengan keepPopup: true bila perlu tetap di tab baru).",
      );
    }
    if (switchedToPopup) {
      return { value, report, noChange: false };
    }
    const { text, after, noChange, transient } = await this.describeChanges(page, before, startUrl, settled);
    if (after) await this.cacheSnapshot(page, after);
    else this.invalidateSnapshot();

    // Simpan frame PNG di memori jika aksi memunculkan UI fana (toast/alert/dialog/tooltip),
    // supaya tidak hilang selama jeda berpikir LLM bila agen memanggil screenshot({ from: "last_action" }).
    if (transient && !page.isClosed()) {
      const shot = await within(page.screenshot({ fullPage: false }), 2_000).catch(() => undefined);
      if (shot) this.lastActionShot = { buffer: shot, url: page.url(), at: Date.now() };
    }

    // Fokus hanya berarti di dokumen yang sama; setelah submit yang pindah halaman, itu cuma noise.
    const sameDoc = after !== undefined && (!before || sharedRefCount(before.text, after.text) > 0);
    const focus = options.focus && sameDoc ? focusedElement(after.text) : undefined;
    if (focus) report.push(focus);
    report.push(text);

    // Diagnostik ringan saat klik tidak menghasilkan perubahan di ARIA tree.
    if (noChange && options.diagnoseNoChange && dialogs.length === 0 && downloads.length === 0 && popups.length === 0) {
      const diag = options.diagnoseNoChange(value);
      const hints: string[] = [];
      if (diag?.ariaDisabled) hints.push('elemen memiliki aria-disabled="true"');
      const net = this.networkSince(marks.network).filter((entry) => entry.resourceType === "xhr" || entry.resourceType === "fetch");
      if (net.length > 0) {
        const summary = net
          .slice(0, 3)
          .map((e) => `${e.method} ${clip(e.url, 60)} → ${e.error ?? e.status ?? "?"}`)
          .join("; ");
        hints.push(`ada ${net.length} request jaringan (${summary}) — pakai tool network untuk melihat responsnya`);
      }
      const afterFocus = sameDoc ? focusedElement(after?.text) : undefined;
      if (afterFocus && afterFocus !== beforeFocus) hints.push(`fokus berpindah (${afterFocus})`);
      if (hints.length > 0) report.push(`Diagnostik klik tanpa perubahan: ${hints.join(" · ")}.`);
    }

    return { value, report, noChange };
  }

  private async describeChanges(
    page: Page,
    before: Snapshot | undefined,
    startUrl: string,
    settled: SettleResult,
  ): Promise<{ text: string; after?: Snapshot; noChange: boolean; transient: boolean }> {
    const calm = formatSettle(settled);
    if (page.isClosed()) return { text: `Halaman ${calm}.`, noChange: false, transient: false };
    const url = page.url();
    const moved = !sameDocument(url, startUrl);
    if (this.heavyUrl === url && !moved) {
      return {
        text: `Halaman ${calm}. Ringkasan perubahan dilewati: halaman ini terlalu besar untuk dipotret di setiap aksi — pakai snapshot dengan selector.`,
        noChange: false,
        transient: false,
      };
    }
    const after = await takeSnapshot(page);
    if (!after) return { text: `Halaman ${calm}.`, noChange: false, transient: false };
    if (isHeavy(after)) this.heavyUrl = url;
    const summary = await this.changesText(page, before, after, url, moved, calm);
    return { ...summary, after };
  }

  private async changesText(
    page: Page,
    before: Snapshot | undefined,
    after: Snapshot,
    url: string,
    moved: boolean,
    calm: string,
  ): Promise<{ text: string; noChange: boolean; transient: boolean }> {
    const arrived = async (how: string) => ({
      text: `${how} (${calm}): “${clip(await page.title().catch(() => ""), 80)}” — ${url}\n${pageOverview(after.text)}`,
      noChange: false,
      transient: false,
    });
    if (!before) return moved ? arrived("Pindah halaman") : { text: `Halaman ${calm}.`, noChange: false, transient: false };
    // Dokumen baru (navigasi penuh, submit form, muat ulang): tidak ada elemen yang sama, jadi
    // ringkasan halaman lebih berguna daripada "semua hilang, semua muncul".
    if (sharedRefCount(before.text, after.text) === 0) return arrived(moved ? "Pindah halaman" : "Halaman dimuat ulang");
    const changes = diffSnapshots(before.text, after.text);
    if (changes.length === 0) {
      return moved
        ? arrived("Pindah halaman")
        : { text: `Tidak ada perubahan di halaman (${calm}).`, noChange: true, transient: false };
    }
    const { text, omitted } = formatChanges(changes);
    if (moved && omitted > 0) return arrived("Pindah halaman");
    return {
      text: `${moved ? `URL berubah ke ${url}. ` : ""}Perubahan halaman (${calm}; + muncul, ~ berubah, − hilang — ref-nya langsung bisa dipakai):\n${text}`,
      noChange: false,
      transient: hasTransientUi(changes),
    };
  }

  async close(): Promise<void> {
    this.closing = true;
    try {
      if (this.taskId) {
        // Browser hilang: tool agen yang menunggu owner harus bangun, kendali tidak berarti lagi.
        control.release(this.taskId, undefined, "browser ditutup");
        await this.captureFinalFrame(this.taskId);
        this.offDemand?.();
        this.offDemand = undefined;
        live.stop(this.taskId);
        sessions.delete(this.taskId);
      }
      await this.detachCdp();
      await this.context?.close().catch(() => undefined);
      await this.browser?.close().catch(() => undefined);
      this.tabs = [];
      this.page = undefined;
      this.context = undefined;
      this.browser = undefined;
      this.cachedSnapshot = undefined;
      this.lastActionShot = undefined;
    } finally {
      this.closing = false;
    }
  }
}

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

  /** Tugas yang overlay Live-nya sedang ditonton; tanpa penonton aksi tidak diukur sama sekali. */
  const watchedTask = (): string | undefined => {
    const id = getTaskId();
    return id && live.actionWatcherCount(id) > 0 ? id : undefined;
  };

  const announce = (action: Omit<BrowserAction, "at">): void => {
    const id = watchedTask();
    if (id) live.publishAction(id, { ...action, at: Date.now() });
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

  /**
   * Setiap tool browser dijalankan berurutan (anti-balapan paralel) dan menunggu selama owner
   * memegang kendali (tab Live → Ambil alih), lalu hasilnya diawali ringkasan apa yang owner lakukan.
   */
  const gate = (definitions: Array<SdkMcpToolDefinition<any>>): Array<SdkMcpToolDefinition<any>> =>
    definitions.map((definition) => ({
      ...definition,
      handler: async (args: unknown, extra: unknown) => {
        const signal = (extra as { signal?: AbortSignal } | undefined)?.signal;
        return await session.serialize(async () => {
          if (signal?.aborted) return fail("Dibatalkan sebelum tool berjalan.");
          const wait = await control.waitIfHeld(getTaskId(), signal);
          if (wait.kind === "held") return fail(wait.message);
          if (wait.kind === "returned") session.invalidateSnapshot();
          const result = await definition.handler(args as never, extra);
          if (wait.kind !== "returned") return result;
          return { ...result, content: [{ type: "text" as const, text: wait.report }, ...result.content] };
        });
      },
    }));

  const armInlineDialog = (action?: "accept" | "dismiss", promptText?: string): void => {
    if (action) session.dialogs.arm(action, promptText, 1);
  };

  type EvidenceOptions = {
    name: string;
    fullPage?: boolean;
    ref?: string;
    selector?: string;
    crop?: boolean;
    from?: "live" | "last_action";
    returnImage?: boolean;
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
        throw new Error("belum ada frame pasca-aksi fana (toast/dialog) yang tersimpan — panggil screenshot tanpa `from`");
      }
      announce({ kind: "shot", label: `Menyimpan bukti pasca-aksi ${safeName}` });
      writeFileSync(file, saved.buffer);
      return {
        text: `Screenshot pasca-aksi disimpan: ./assets/${safeName}.png (URL: ${saved.url})`,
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

  /** Koordinat gambar `view` → viewport (px CSS). Skalanya dihitung ulang dari viewport sekarang. */
  const fromView = (page: Page, x: number, y: number): { x: number; y: number } => {
    const viewport = page.viewportSize();
    if (!viewport) throw new Error("ukuran viewport tidak diketahui — panggil open() dulu");
    const scale = viewScale(viewport);
    const point = { x: x / scale, y: y / scale };
    if (point.x < 0 || point.y < 0 || point.x > viewport.width || point.y > viewport.height) {
      throw new Error(
        `(${x}, ${y}) di luar gambar ${Math.round(viewport.width * scale)}×${Math.round(viewport.height * scale)} — panggil view untuk melihat layar sekarang`,
      );
    }
    return point;
  };

  const pointSchema = z.object({ x: z.number().min(0), y: z.number().min(0) });

  return createSdkMcpServer({
    name: "browser",
    version: "0.3.0",
    instructions:
      "Browser Chromium headless untuk pengujian QA dan audit UI/UX. Alur cepat & presisi: `open` (sudah menyertakan snapshot ringkas halaman kecil/sedang) → `batch` (`{ steps: [{ action: \"fill\", ref: \"e4\", value: \"abc\" }, { action: \"click\", ref: \"e9\" }] }`) atau `click`/`fill`/`press`/`hover`/`select_option` dengan `ref` → `scroll`/`inspect`/`network` → `console`. " +
      "Gunakan parameter opsional `dialog: \"accept\"|\"dismiss\"` dan `screenshot: \"nama-bukti\"` langsung pada `open`/`click`/`fill`/`press`/`select_option`/`upload`/`batch` untuk menghemat giliran dan menangkap toast/SweetAlert sebelum sempat hilang. Bila toast sudah hilang setelah aksi, pakai `screenshot({ name, from: \"last_action\" })`. " +
      "Multi-tab: `open({ url, newTab: true })`, `click({ ..., keepPopup: true })` (SSO/OAuth popup), dan `tabs({ action: \"list\"|\"new\"|\"switch\"|\"close\" })` (maks 4 tab). " +
      "Profil sesi login: `session({ action: \"save\"|\"load\"|\"list\"|\"delete\"|\"clear\", name, scope: \"memory\"|\"project\" })` untuk pindah peran cepat (memory) atau memakai ulang login SSO/2FA persisten (project). " +
      "Berkas uji & ekspor: `make_file` mendukung `xlsx` (selain png/jpg/pdf/csv/txt/json/bin) dan unduhan `.xlsx` otomatis menampilkan daftar sheet, jumlah baris, dan cuplikan isinya. " +
      "Hasil setiap aksi sudah menunggu halaman tenang dan mencantumkan perubahan halaman (+ muncul, ~ berubah, − hilang, lengkap dengan ref barunya), dialog, unduhan, dan tab baru. " +
      "Tool `inspect`, `text`, `scroll`, dan `screenshot` mendukung `ref` dari snapshot maupun selector Playwright (`:has-text()`, `:visible`). Tool `network` menampilkan respons API (`xhr`/`fetch`) beserta cuplikan body ter-redaksi. " +
      "Sebelum melaporkan apa pun sebagai terpotong/tidak terlihat/hilang, panggil `inspect` — isi yang bisa di-scroll (scrollWidth > clientWidth dengan overflow auto|scroll) bukan teks terpotong. " +
      "Untuk canvas, widget kustom, drag & drop, atau visual grounding ada `view({ overlay?: \"none\"|\"grid\"|\"refs\" })` lalu `click_at`/`type_text`/`scroll_at`/`drag`/`move` (atau `click({ ref })` dari lencana `overlay: \"refs\"`). " +
      "Kalau owner sedang memegang browser, tool menunggu sampai kendali dikembalikan.",
    tools: gate([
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
            const vp = args.width && args.height ? { width: args.width, height: args.height } : undefined;
            const page = args.newTab ? await session.openNewTab(vp) : await session.getPage(vp);
            armInlineDialog(args.dialog, args.promptText);
            announce({ kind: "open", label: `Membuka ${args.url}` });
            const downloadsBefore = session.downloads.count();
            const began = Date.now();
            let response: Awaited<ReturnType<Page["goto"]>> = null;
            try {
              response = await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
            } catch (error) {
              if (!/Download is starting/i.test(error instanceof Error ? error.message : String(error))) throw error;
              await session.downloads.started(downloadsBefore, 5_000);
              const downloads = await session.downloads.since(downloadsBefore);
              return ok(
                [`URL ini langsung mengunduh berkas, bukan membuka halaman. Browser tetap di ${page.url() || "halaman kosong"}.`, ...downloads.map(describeDownload)].join("\n"),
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
                        const hint = hintOf(where, before);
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
                const hint = hintOf(where, before);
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
        "Pilih opsi pada <select> native berdasarkan value (boleh string kosong `\"\"` untuk placeholder) atau label yang terlihat. Pakai `ref` dari snapshot (combobox) atau `selector`. " +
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
          status: z.union([z.enum(["error", "ok"]), z.number().int().min(100).max(599)]).optional().describe("error (>=400/gagal), ok (<400), atau kode status tertentu"),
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
      tool(
        "screenshot",
        "Simpan screenshot PNG resolusi penuh sebagai bukti laporan ke folder `./assets/` dan kembalikan pratinjau ringannya ke Anda. " +
          "Bisa menargetkan `ref`/`selector` (otomatis menggulung elemen ke tengah viewport; `crop: true` memotong khusus elemen/modal itu), atau `from: \"last_action\"` untuk menyimpan momen toast/SweetAlert yang baru muncul dari aksi sebelumnya sebelum sempat hilang. " +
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
              const page = await session.openNewTab();
              if (args.url) {
                announce({ kind: "open", label: `Membuka ${args.url} di tab baru` });
                const began = Date.now();
                await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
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
        },
        async (args) => {
          try {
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
              const meta = await session.saveSession(args.name, args.scope ?? "memory");
              return ok(`Profil sesi disimpan: ${formatSessionMeta(meta)}.`);
            }
            if (args.action === "delete") {
              if (!args.name) return fail("butuh `name` untuk menghapus profil sesi");
              const res = session.deleteSession(args.name, args.scope);
              if (!res.removedMemory && !res.removedProject) return fail(`profil sesi “${res.name}” tidak ditemukan`);
              const where = [res.removedMemory ? "memory" : "", res.removedProject ? "project" : ""].filter(Boolean).join(" & ");
              return ok(`Profil sesi “${res.name}” dihapus dari ${where}.`);
            }
            if (args.action === "clear") {
              const page = await session.clearSession();
              if (args.url) {
                const began = Date.now();
                await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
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
            if (args.url) {
              const began = Date.now();
              await page.goto(args.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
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
              const target = await describeAt(page, point.x, point.y);
              announce({ kind: "click", label: `Mengklik ${named(target, `titik (${args.x}, ${args.y})`)}`, point, box: target?.box });
              await page.mouse.click(point.x, point.y, { button: args.button ?? "left", clickCount: args.double ? 2 : 1 });
              return target;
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
              { settle: (typed) => (typed.suggest ? SETTLE_SUGGEST : SETTLE_LIGHT) },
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
            return fail(error instanceof Error ? error.message : String(error));
          }
        },
      ),
      tool("close", "Tutup browser dan bebaskan resource.", {}, async () => {
        await session.close();
        return ok("Browser ditutup.");
      }),
    ]),
  });
}
