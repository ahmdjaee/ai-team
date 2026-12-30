import { randomBytes } from "node:crypto";
import { notifyProject } from "../changes.ts";
import { getProject } from "../projects.ts";
import { control } from "./control.ts";
import { live, type LiveView } from "./live.ts";
import { BrowserSession, saveBrowserSessionFor } from "./mcp.ts";
import { loadProjectSession, safeSessionName, type SessionMeta } from "./sessions.ts";

/** Batas hidup sesi login interaktif tanpa aktivitas agar Chromium tidak tertinggal di latar. */
const CAPTURE_IDLE_MS = 15 * 60_000;

type CaptureEntry = {
  captureId: string;
  projectId: string;
  session: BrowserSession;
  timer: ReturnType<typeof setTimeout>;
};

const captures = new Map<string, CaptureEntry>();

function validHttpUrl(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function resetTimer(entry: CaptureEntry): void {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    void stopSessionCapture(entry.projectId, entry.captureId);
  }, CAPTURE_IDLE_MS);
  entry.timer.unref?.();
}

export function isCaptureSession(id: string): boolean {
  return captures.has(id);
}

export function touchSessionCapture(id: string): void {
  const entry = captures.get(id);
  if (entry) resetTimer(entry);
}

/**
 * Buka browser interaktif milik owner untuk login manual (SSO/2FA/peran) lalu simpan sebagai
 * profil sesi project. Hanya satu sesi capture aktif per project pada satu waktu.
 */
export async function startSessionCapture(
  projectId: string,
  options: { url?: string; profile?: string } = {},
): Promise<{ captureId: string; live: LiveView }> {
  const project = getProject(projectId);
  if (!project) throw new Error("project tidak ditemukan");

  // Tutup sesi capture lama untuk project yang sama supaya Chromium tidak menumpuk.
  for (const existing of [...captures.values()]) {
    if (existing.projectId === projectId) {
      await stopSessionCapture(projectId, existing.captureId);
    }
  }

  const captureId = `cap_${randomBytes(6).toString("hex")}`;
  const session = new BrowserSession(() => captureId, { projectId });
  const entry: CaptureEntry = {
    captureId,
    projectId,
    session,
    timer: setTimeout(() => {
      void stopSessionCapture(projectId, captureId);
    }, CAPTURE_IDLE_MS),
  };
  entry.timer.unref?.();
  captures.set(captureId, entry);

  try {
    let targetUrl = validHttpUrl(options.url) ?? validHttpUrl(project.targetUrl);
    let page;
    if (options.profile?.trim()) {
      const safe = safeSessionName(options.profile);
      const stored = loadProjectSession(projectId, safe);
      if (stored) {
        const loaded = await session.loadSession(safe, "project");
        page = loaded.page;
        if (!targetUrl) targetUrl = validHttpUrl(stored.url);
      }
    }
    if (!page) {
      page = await session.getPage({ width: 1440, height: 900 });
    }
    session.setCastProfile("control");
    if (targetUrl) {
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 25_000 }).catch(() => undefined);
    }
    live.setState(captureId, {
      active: true,
      url: page.url(),
      title: await page.title().catch(() => ""),
      viewport: page.viewportSize() ?? { width: 1440, height: 900 },
    });
    return { captureId, live: live.view(captureId) };
  } catch (error) {
    await stopSessionCapture(projectId, captureId);
    throw error;
  }
}

export async function saveSessionCapture(
  projectId: string,
  captureId: string,
  rawName: string,
  closeAfter = true,
): Promise<SessionMeta> {
  const entry = captures.get(captureId);
  if (!entry || entry.projectId !== projectId) {
    throw new Error("sesi login interaktif sudah berakhir — buka ulang untuk menyimpan sesi");
  }
  const meta = await saveBrowserSessionFor(captureId, rawName);
  notifyProject(projectId);
  if (closeAfter) {
    await stopSessionCapture(projectId, captureId);
  } else {
    resetTimer(entry);
  }
  return meta;
}

export async function stopSessionCapture(projectId: string, captureId: string): Promise<boolean> {
  const entry = captures.get(captureId);
  if (!entry || entry.projectId !== projectId) return false;
  captures.delete(captureId);
  clearTimeout(entry.timer);
  control.release(captureId, undefined, "sesi capture ditutup");
  await entry.session.close().catch(() => undefined);
  live.forget(captureId);
  return true;
}

export async function closeAllSessionCaptures(): Promise<void> {
  await Promise.all([...captures.values()].map((entry) => stopSessionCapture(entry.projectId, entry.captureId)));
}
