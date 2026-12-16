/** Uji logika notifikasi, pengaturan suara, dan pemutar Web Audio tanpa memerlukan perangkat audio sungguhan. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sandbox = mkdtempSync(join(tmpdir(), "ai-team-notif-"));
process.env.DATA_DIR = sandbox;
process.env.WORKSPACE_DIR = join(sandbox, "workspace");

try {
  // 1. Settings default: sound = true, termasuk untuk settings.json lama tanpa kunci sound.
  writeFileSync(
    join(sandbox, "settings.json"),
    JSON.stringify({ notifications: { approval: true, question: true, needsReview: false, failed: true, onlyWhenHidden: true } }),
  );
  const { getSettings, updateSettings } = await import("../server/settings.ts");
  const loaded = getSettings();
  assert.equal(loaded.notifications.sound, true);
  assert.equal(loaded.notifications.needsReview, false);

  const muted = updateSettings({ notifications: { ...loaded.notifications, sound: false } });
  assert.equal(muted.notifications.sound, false);
  const unmuted = updateSettings({ notifications: { ...muted.notifications, sound: true } });
  assert.equal(unmuted.notifications.sound, true);

  // 2. Simulasi window + AudioContext + document untuk menguji maybeNotify & playNotificationSound.
  const playedFreqs: number[] = [];
  const createdNotifications: Array<{ title: string; options?: NotificationOptions }> = [];
  let docHidden = true;
  let docFocused = false;

  let suspendCount = 0;
  let closeCount = 0;

  class FakeAudioContext {
    state: AudioContextState = "running";
    currentTime = 1;
    destination = {};
    async resume(): Promise<void> {
      this.state = "running";
    }
    async suspend(): Promise<void> {
      suspendCount += 1;
      this.state = "suspended";
    }
    async close(): Promise<void> {
      closeCount += 1;
      this.state = "closed";
    }
    createOscillator() {
      return {
        type: "sine" as OscillatorType,
        frequency: {
          setValueAtTime: (freq: number) => {
            playedFreqs.push(freq);
          },
        },
        connect: () => undefined,
        start: () => undefined,
        stop: () => undefined,
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime: () => undefined,
          linearRampToValueAtTime: () => undefined,
          exponentialRampToValueAtTime: () => undefined,
        },
        connect: () => undefined,
      };
    }
  }

  class FakeNotification {
    static permission: NotificationPermission = "granted";
    onclick: (() => void) | null = null;
    constructor(title: string, options?: NotificationOptions) {
      createdNotifications.push({ title, options });
    }
    close(): void {}
  }

  Object.assign(globalThis, {
    window: {
      AudioContext: FakeAudioContext,
      isSecureContext: true,
      focus: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
    document: {
      get hidden() {
        return docHidden;
      },
      hasFocus: () => docFocused,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      title: "AI Team",
    },
    Notification: FakeNotification,
  });

  const { SOUND_PATTERNS, closeNotificationAudio, playNotificationSound } = await import("../web/lib/sound.ts");
  const { maybeNotify, shouldNotify } = await import("../web/notifications.ts");

  const baseEvent = {
    taskId: "T-001",
    role: "engineer" as const,
    title: "Perlu izin",
    detail: "Jalankan test",
    kind: "approval" as const,
    at: new Date().toISOString(),
  };
  const basePrefs = { approval: true, question: true, needsReview: true, failed: true, onlyWhenHidden: true, sound: true };

  assert.equal(shouldNotify({ ...baseEvent, silent: true }, basePrefs, false), false);
  assert.equal(shouldNotify(baseEvent, { ...basePrefs, approval: false }, false), false);
  assert.equal(shouldNotify(baseEvent, basePrefs, true), false);
  assert.equal(shouldNotify(baseEvent, { ...basePrefs, onlyWhenHidden: false }, true), true);
  assert.equal(shouldNotify(baseEvent, basePrefs, false), true);

  // Notifikasi dengan sound=true memainkan pola nada & menandai Notification OS silent=true agar tidak ganda.
  maybeNotify(baseEvent, basePrefs, () => undefined);
  assert.deepEqual(playedFreqs, SOUND_PATTERNS.approval.map((tone) => tone.freq));
  assert.equal(createdNotifications.length, 1);
  assert.equal(createdNotifications[0]?.options?.silent, true);

  // Saat sound=false, tidak memutar bunyi sama sekali.
  playedFreqs.length = 0;
  maybeNotify({ ...baseEvent, kind: "failed" }, { ...basePrefs, sound: false }, () => undefined);
  assert.equal(playedFreqs.length, 0);
  assert.equal(createdNotifications.length, 2);

  // Saat izin Notification browser belum granted, bunyi tetap berbunyi (force atau lewat jarak waktu).
  FakeNotification.permission = "denied";
  assert.equal(playNotificationSound("failed", { force: true }), true);
  assert.deepEqual(playedFreqs, SOUND_PATTERNS.failed.map((tone) => tone.freq));

  // Saat tab terlihat & onlyWhenHidden=true, tidak ada bunyi maupun notifikasi.
  docHidden = false;
  docFocused = true;
  playedFreqs.length = 0;
  maybeNotify(baseEvent, basePrefs, () => undefined);
  assert.equal(playedFreqs.length, 0);

  // AudioContext otomatis suspend setelah jeda diam dan ditutup bersih lewat closeNotificationAudio().
  await new Promise((resolve) => setTimeout(resolve, 1300));
  assert.ok(suspendCount >= 1, "AudioContext harus auto-suspend setelah bunyi selesai");
  closeNotificationAudio();
  assert.equal(closeCount, 1);

  console.log("OK pengaturan suara notifikasi, auto-suspend audio, aturan pemutaran, dan pola nada");
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
