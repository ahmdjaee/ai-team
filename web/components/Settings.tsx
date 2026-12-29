import { useEffect, useState } from "react";
import { api, type RoleInfo, type SettingsView, type TaskListItem } from "../api.ts";
import type { SettingsPatch } from "../../server/settings.ts";
import { useEngines } from "../accounts.ts";
import { AccountsSection } from "./AccountsSection.tsx";
import { BotSettings } from "./BotSettings.tsx";
import { Button } from "./Button.tsx";
import { CustomRolesSection } from "./CustomRolesSection.tsx";
import { GuardrailsSection } from "./GuardrailsSection.tsx";
import { PlaybooksSection } from "./PlaybooksSection.tsx";
import { StorageSection } from "./StorageSection.tsx";
import { Switch } from "./Switch.tsx";
import { isDesktop } from "../desktop.ts";
import { playNotificationSound } from "../lib/sound.ts";
import { permissionState, requestPermission, secureAddresses } from "../notifications.ts";

const NOTIF_ITEMS: Array<{
  key: keyof SettingsView["notifications"];
  label: string;
  description: string;
}> = [
  {
    key: "approval",
    label: "Kartu persetujuan muncul",
    description: "Saat agen meminta izin menjalankan perintah atau perubahan penting.",
  },
  {
    key: "question",
    label: "Agen bertanya",
    description: "Saat agen membutuhkan jawaban Anda sebelum melanjutkan.",
  },
  {
    key: "needsReview",
    label: "Tugas selesai & perlu dibaca",
    description: "Saat hasil tugas siap ditinjau.",
  },
  {
    key: "failed",
    label: "Tugas gagal",
    description: "Saat tugas berhenti karena galat.",
  },
];

export function Settings({
  roles,
  tasks,
  onSaved,
  onRolesChanged,
}: {
  roles: RoleInfo[];
  tasks: TaskListItem[];
  onSaved: (settings: SettingsView) => void;
  onRolesChanged?: () => void;
}) {
  const [settings, setSettings] = useState<SettingsView>();
  const [permission, setPermission] = useState(permissionState());
  const [saving, setSaving] = useState(false);
  const { engines } = useEngines();

  useEffect(() => {
    void api.settings().then(setSettings);
  }, []);

  const save = async (patch: SettingsPatch) => {
    setSaving(true);
    try {
      const next = await api.saveSettings(patch);
      setSettings(next);
      onSaved(next);
    } catch (error) {
      alert((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return <p className="p-6 text-sm text-faint">Memuat pengaturan…</p>;

  return (
    <div className="h-full overflow-y-auto px-4 py-5 sm:px-6">
      <h2 className="text-sm font-semibold text-ink">Pengaturan</h2>

      <div className="mt-5">
        <AccountsSection tasks={tasks} />
      </div>

      <div className="mt-7">
        <BotSettings roles={roles} settings={settings} engines={engines} saving={saving} save={(patch) => void save(patch)} />
      </div>

      <CustomRolesSection roles={roles} onRolesChanged={() => onRolesChanged?.()} />

      <GuardrailsSection guardrails={settings.guardrails} saving={saving} save={(patch) => void save(patch)} />

      <PlaybooksSection scope="global" roles={roles} />

      <section className="mt-7 pb-6">
        <div className="flex items-center gap-2.5">
          <h3 className="text-xs uppercase tracking-wide text-muted">{isDesktop ? "Notifikasi desktop" : "Notifikasi browser"}</h3>
          {permission === "granted" ? (
            <span className="inline-flex items-center gap-1.5 rounded bg-tag-green px-2 py-0.5 text-[11px] font-medium text-tag-green-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-tag-green-ink" aria-hidden="true" />
              Izin diberikan
            </span>
          ) : permission === "unsupported" ? (
            <span className="rounded bg-tag-gray px-2 py-0.5 text-[11px] text-tag-gray-ink">Tidak didukung browser</span>
          ) : permission === "insecure" ? (
            <span className="rounded bg-tag-gray px-2 py-0.5 text-[11px] text-tag-gray-ink">Butuh alamat aman</span>
          ) : permission === "denied" ? (
            <span className="rounded bg-tag-gray px-2 py-0.5 text-[11px] text-tag-gray-ink">Diblokir di browser</span>
          ) : (
            <Button size="xs" onClick={async () => setPermission(await requestPermission())}>
              Izinkan notifikasi
            </Button>
          )}
        </div>
        {permission === "insecure" && (
          <p className="mt-2 text-xs text-muted">
            Browser memblokir notifikasi di <span className="font-mono">{location.host}</span> karena alamat ini bukan
            HTTPS atau localhost. Buka AI Team lewat{" "}
            {secureAddresses().map((address, index) => (
              <span key={address.href}>
                {index > 0 && " atau "}
                <a href={address.href} className="font-mono text-accent hover:underline">
                  {address.label}
                </a>
              </span>
            ))}
            , lalu izinkan notifikasi di sana.
          </p>
        )}
        {permission === "denied" && (
          <p className="mt-2 text-xs text-muted">
            Izin notifikasi untuk situs ini pernah ditolak, dan browser tidak akan bertanya lagi. Klik ikon di kiri
            address bar, ubah Notifikasi menjadi Izinkan, lalu muat ulang halaman.
          </p>
        )}

        <div data-notif-card className="mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
          {NOTIF_ITEMS.map(({ key, label, description }) => {
            const id = `notif-${key}`;
            const checked = settings.notifications[key];
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-4 px-3.5 py-2.5 transition-colors hover:bg-hover/40"
              >
                <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block text-[13px] font-medium text-ink">{label}</span>
                  <span className="mt-0.5 block text-xs text-faint">{description}</span>
                </label>
                <Switch
                  id={id}
                  checked={checked}
                  disabled={saving}
                  onChange={(next) => void save({ notifications: { ...settings.notifications, [key]: next } })}
                />
              </div>
            );
          })}

          <div className="flex items-center justify-between gap-4 bg-sunken/50 px-3.5 py-2.5 transition-colors hover:bg-hover/40">
            <label htmlFor="notif-sound" className="min-w-0 flex-1 cursor-pointer">
              <span className="block text-[13px] font-medium text-ink">Suara notifikasi</span>
              <span className="mt-0.5 block text-xs text-faint">
                Putar bunyi singkat saat notifikasi masuk (nada berbeda untuk permintaan, selesai, dan gagal).
              </span>
            </label>
            <div className="flex shrink-0 items-center gap-2.5">
              <Button
                size="xs"
                variant="secondary"
                disabled={!settings.notifications.sound}
                onClick={() => playNotificationSound("approval", { force: true })}
              >
                Tes suara
              </Button>
              <Switch
                id="notif-sound"
                checked={settings.notifications.sound}
                disabled={saving}
                onChange={(next) => {
                  if (next) playNotificationSound("approval", { force: true });
                  void save({ notifications: { ...settings.notifications, sound: next } });
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 bg-sunken/50 px-3.5 py-2.5 transition-colors hover:bg-hover/40">
            <label htmlFor="notif-onlyWhenHidden" className="min-w-0 flex-1 cursor-pointer">
              <span className="block text-[13px] font-medium text-ink">Hanya saat AI Team tidak sedang dilihat</span>
              <span className="mt-0.5 block text-xs text-faint">
                Kirim notifikasi hanya ketika jendela atau tab sedang tidak aktif.
              </span>
            </label>
            <Switch
              id="notif-onlyWhenHidden"
              checked={settings.notifications.onlyWhenHidden}
              disabled={saving}
              onChange={(next) => void save({ notifications: { ...settings.notifications, onlyWhenHidden: next } })}
            />
          </div>
        </div>
        <p className="mt-2 text-xs text-faint">
          Jumlah tugas yang menunggu keputusan Anda selalu tampil di judul tab, mis. “(2) AI Team”.
        </p>
      </section>

      <StorageSection />
    </div>
  );
}
