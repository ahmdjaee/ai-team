import type { AttentionEvent } from "../../server/types.ts";

export type SoundTone = { freq: number; start: number; duration: number; gain: number };

/** Pola nada singkat per jenis perhatian: naik untuk menunggu/selesai, turun untuk gagal. */
export const SOUND_PATTERNS: Record<AttentionEvent["kind"], SoundTone[]> = {
  approval: [
    { freq: 659.25, start: 0, duration: 0.16, gain: 0.14 },
    { freq: 880, start: 0.11, duration: 0.24, gain: 0.16 },
  ],
  question: [
    { freq: 659.25, start: 0, duration: 0.16, gain: 0.14 },
    { freq: 880, start: 0.11, duration: 0.24, gain: 0.16 },
  ],
  needs_review: [
    { freq: 523.25, start: 0, duration: 0.15, gain: 0.13 },
    { freq: 783.99, start: 0.1, duration: 0.26, gain: 0.15 },
  ],
  failed: [
    { freq: 440, start: 0, duration: 0.16, gain: 0.14 },
    { freq: 329.63, start: 0.13, duration: 0.26, gain: 0.14 },
  ],
};

const MIN_GAP_MS = 400;
/**
 * WebKitGTK/GStreamer terus menjalankan thread PulseAudio selama AudioContext berstatus "running"
 * dan bisa macet saat penutupan proses. Suspend segera setelah jeda singkat agar idle = 0% CPU.
 */
const UNLOCK_SUSPEND_MS = 250;
const PLAY_SUSPEND_MS = 1_200;

type AudioCtor = new () => AudioContext;

let sharedContext: AudioContext | null = null;
let lastPlayedAt = 0;
let keepAliveUntil = 0;
let suspendTimer: ReturnType<typeof setTimeout> | undefined;
let unlockInstalled = false;

function audioCtor(): AudioCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const host = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return host.AudioContext ?? host.webkitAudioContext;
}

function getContext(): AudioContext | null {
  if (sharedContext && sharedContext.state !== "closed") return sharedContext;
  const Ctor = audioCtor();
  if (!Ctor) return null;
  try {
    sharedContext = new Ctor();
    return sharedContext;
  } catch {
    return null;
  }
}

function scheduleIdleSuspend(ctx: AudioContext, delayMs: number): void {
  if (suspendTimer) clearTimeout(suspendTimer);
  suspendTimer = setTimeout(() => {
    suspendTimer = undefined;
    if (sharedContext !== ctx || ctx.state !== "running") return;
    if (Date.now() < keepAliveUntil) {
      scheduleIdleSuspend(ctx, Math.max(50, keepAliveUntil - Date.now()));
      return;
    }
    if (typeof ctx.suspend === "function") void ctx.suspend().catch(() => undefined);
  }, delayMs);
}

/** Tutup AudioContext dengan bersih sebelum halaman/webview keluar. */
export function closeNotificationAudio(): void {
  if (suspendTimer) {
    clearTimeout(suspendTimer);
    suspendTimer = undefined;
  }
  const ctx = sharedContext;
  sharedContext = null;
  if (ctx && ctx.state !== "closed" && typeof ctx.close === "function") {
    void ctx.close().catch(() => undefined);
  }
}

function scheduleTones(ctx: AudioContext, tones: SoundTone[]): void {
  const base = ctx.currentTime + 0.01;
  for (const tone of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = base + tone.start;
    const end = start + tone.duration;
    osc.type = "sine";
    osc.frequency.setValueAtTime(tone.freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(tone.gain, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.02);
  }
}

/**
 * Browser & WebKitGTK menunda AudioContext sampai ada gestur pengguna pertama.
 * Pada klik/ketikan pertama, AudioContext dibuka sekali lalu segera di-suspend kembali
 * agar izin audio tetap aktif untuk notifikasi latar belakang tanpa membebani CPU/GStreamer.
 */
export function installSoundUnlock(): void {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const detach = () => {
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };
  const unlock = () => {
    const ctx = getContext();
    if (!ctx) {
      detach();
      return;
    }
    if (ctx.state === "running") {
      detach();
      scheduleIdleSuspend(ctx, UNLOCK_SUSPEND_MS);
      return;
    }
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === "running") {
          detach();
          scheduleIdleSuspend(ctx, UNLOCK_SUSPEND_MS);
        }
      })
      .catch(() => undefined);
  };
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });
  window.addEventListener("pagehide", closeNotificationAudio);
  window.addEventListener("beforeunload", closeNotificationAudio);
}

/** Putar bunyi notifikasi singkat tanpa ketergantungan berkas audio eksternal. */
export function playNotificationSound(
  kind: AttentionEvent["kind"],
  options?: { force?: boolean },
): boolean {
  const now = Date.now();
  if (!options?.force && now - lastPlayedAt < MIN_GAP_MS) return false;
  const ctx = getContext();
  if (!ctx) return false;
  const tones = SOUND_PATTERNS[kind] ?? SOUND_PATTERNS.approval;
  lastPlayedAt = now;
  keepAliveUntil = now + PLAY_SUSPEND_MS;
  if (suspendTimer) {
    clearTimeout(suspendTimer);
    suspendTimer = undefined;
  }
  try {
    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === "running") {
            scheduleTones(ctx, tones);
            scheduleIdleSuspend(ctx, PLAY_SUSPEND_MS);
          }
        })
        .catch(() => undefined);
      return true;
    }
    scheduleTones(ctx, tones);
    scheduleIdleSuspend(ctx, PLAY_SUSPEND_MS);
    return true;
  } catch {
    return false;
  }
}
