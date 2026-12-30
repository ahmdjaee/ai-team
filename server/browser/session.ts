/**
 * Manajemen siklus hidup sesi Chromium per tugas (`BrowserSession`):
 * multi-tab, CDP screencast adaptif (Live & takeover), profil sesi login (`storageState`),
 * cache snapshot berbasis mutasi DOM, dan orkestrasi `act()` + ringkasan perubahan halaman.
 */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright";
import { bus } from "../agent/bus.ts";
import { getTask, taskDir } from "../tasks.ts";
import { control, type OwnerInput } from "./control.ts";
import { describeDownload, DownloadTracker } from "./downloads.ts";
import { live } from "./live.ts";
import { DialogWatcher } from "./ops.ts";
import {
  clip,
  diffSnapshots,
  focusedElement,
  formatChanges,
  formatSettle,
  hasTransientUi,
  isHeavy,
  NetworkTracker,
  pageOverview,
  PopupTracker,
  refName,
  SETTLE_FULL,
  sharedRefCount,
  takeSnapshot,
  within,
  type NetworkFilter,
  type SettleOptions,
  type SettleResult,
  type Snapshot,
} from "./outcome.ts";
import {
  deleteProjectSession,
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
  describeAt,
  describeFocused,
  DOM_TRACKER_SCRIPT,
  FINAL_FRAME_TIMEOUT_MS,
  INITIAL_FRAME_FALLBACK_MS,
  MAX_LOGS,
  MAX_TABS,
  MOUSE_NOTE,
  NOTED_KEYS,
  sameDocument,
  SCREENCAST_CONTROL,
  SCREENCAST_PASSIVE,
  SNAPSHOT_CACHE_TTL_MS,
  VIEW_MAX_EDGE,
  VIEW_MAX_PIXELS,
  VIEW_OVERLAY_ID,
  viewScale,
} from "./shared.ts";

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
  /** Tab yang sedang ditutup `closeTab`, yang memilih sendiri tab penggantinya. */
  private readonly closingTabs = new WeakSet<Page>();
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

  private readonly fixedProjectId?: string;

  constructor(private readonly getTaskId: () => string | undefined, options?: { projectId?: string }) {
    this.fixedProjectId = options?.projectId;
  }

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
  serialize<T>(run: () => Promise<T>, graceMs?: number): Promise<T> {
    const prev = this.actionChain;
    let release!: () => void;
    this.actionChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    return (graceMs === undefined ? prev : within(prev, graceMs)).then(run).finally(release);
  }

  /** Seperti `serialize`, tetapi hanya menunggu operasi sebelumnya paling lama `graceMs`. */
  serializeUrgent<T>(run: () => Promise<T>, graceMs: number): Promise<T> {
    return this.serialize(run, graceMs);
  }

  invalidateSnapshot(): void {
    this.cachedSnapshot = undefined;
  }

  private async readDomSeq(page: Page): Promise<number> {
    if (page.frames().length > 1) return -1;
    try {
      const reading = page.evaluate((script) => {
        if (!(globalThis as Record<string, unknown>).__aiTeamDomTracked) {
          // Halaman yang diisi lewat setContent() tanpa navigasi perlu memasang observer sekali.
          // eslint-disable-next-line no-eval
          (0, eval)(script);
        }
        return typeof (globalThis as Record<string, unknown>).__aiTeamDomSeq === "number"
          ? ((globalThis as Record<string, unknown>).__aiTeamDomSeq as number)
          : -1;
      }, DOM_TRACKER_SCRIPT);
      // Halaman yang main thread-nya membeku tidak pernah menjawab.
      const seq = await within(reading, 2_000);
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

  /** Pindah halaman atas permintaan agen. Alamatnya sudah diperiksa `webUrl`. */
  async goto(page: Page, url: string, options: Parameters<Page["goto"]>[1]): ReturnType<Page["goto"]> {
    this.lastActionShot = undefined;
    return await page.goto(url, options);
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
      const box = options.fullPage
        ? { x: 0, y: 0, width: fullWidth, height: Math.min(fullHeight, 6_000) }
        : {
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
    if (this.closing || this.switchingContext || this.closingTabs.has(page)) return;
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
    this.closingTabs.add(target);
    await target.close().catch(() => undefined);
    if (wasActive) await this.activateTab(next);
    else if (this.taskId && this.page) live.setState(this.taskId, this.liveTabFields(this.page));
    return { closedIndex: targetIdx + 1, activeIndex: this.tabs.indexOf(next) + 1, remaining: this.tabs.length };
  }

  private projectIdForTask(): string | undefined {
    if (this.fixedProjectId) return this.fixedProjectId;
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
      if (!projectId) throw new Error('tugas ini tidak terikat ke project — pakai scope: "memory"');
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

  /** Bawaannya hanya salinan di memori; profil project (login SSO/2FA yang disimpan owner) harus diminta eksplisit. */
  deleteSession(rawName: string, scope: SessionScope = "memory"): { removedMemory: boolean; removedProject: boolean; name: string } {
    const name = safeSessionName(rawName);
    const removedMemory = scope === "memory" ? this.memorySessions.delete(name) : false;
    let removedProject = false;
    if (scope === "project") {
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
    const logs =
      this.droppedLogs > 0
        ? [`(${this.droppedLogs} log lama dibuang — hanya ${MAX_LOGS} terakhir yang disimpan)`, ...this.logs]
        : this.logs;
    this.logs = [];
    this.droppedLogs = 0;
    return logs;
  }

  /** Folder unduhan tugas (tampil di tab Lampiran); tanpa tugas, folder sementara di luar data/. */
  private downloadDir(): string {
    const id = this.getTaskId();
    return id && getTask(id) ? join(taskDir(id), "downloads") : join(tmpdir(), "ai-team-downloads");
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
    // Frame dari aksi sebelumnya bukan bukti untuk aksi ini.
    this.lastActionShot = undefined;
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
          report.push(`Tab baru dibuka (${popup.url}) tetapi tidak bisa dipertahankan: ${adopted.reason}.`);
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
