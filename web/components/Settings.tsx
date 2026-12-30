import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type RoleInfo, type SettingsView, type TaskListItem } from "../api.ts";
import type { SettingsPatch } from "../../server/settings.ts";
import { useEngines } from "../accounts.ts";
import { AccountsSection } from "./AccountsSection.tsx";
import { BotSettings } from "./BotSettings.tsx";
import { Button } from "./Button.tsx";
import { CustomRolesSection } from "./CustomRolesSection.tsx";
import { GuardrailsSection } from "./GuardrailsSection.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { PlaybooksSection } from "./PlaybooksSection.tsx";
import { StorageSection } from "./StorageSection.tsx";
import { Switch } from "./Switch.tsx";
import { TabBar } from "./TabBar.tsx";
import { isDesktop } from "../desktop.ts";
import { SETTINGS_TABS, settingsTabNote, settingsTabOf, withSettingsTab, type SettingsTab } from "../lib/settings-tabs.ts";
import { LINE_LIST, SECTION_TITLE, TAG, TEXT_BUTTON } from "../lib/settings-ui.ts";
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
  {
    key: "sound",
    label: "Suara notifikasi",
    description: "Putar bunyi singkat saat notifikasi masuk (nada berbeda untuk permintaan, selesai, dan gagal).",
  },
  {
    key: "onlyWhenHidden",
    label: "Hanya saat AI Team tidak sedang dilihat",
    description: "Kirim notifikasi hanya ketika jendela atau tab sedang tidak aktif.",
  },
];

/** Pengaturan → Notifikasi: izin browser/desktop, lalu saklar per kejadian. */
function NotificationsSection({
  notifications,
  saving,
  save,
}: {
  notifications: SettingsView["notifications"];
  saving: boolean;
  save: (patch: SettingsPatch) => void;
}) {
  const [permission, setPermission] = useState(permissionState());

  return (
    <section>
      <div className="flex min-h-7 flex-wrap items-center gap-2.5">
        <h2 className={SECTION_TITLE}>{isDesktop ? "Notifikasi desktop" : "Notifikasi browser"}</h2>
        {permission === "granted" ? (
          <span className={`${TAG} bg-tag-green text-tag-green-ink`}>Izin diberikan</span>
        ) : permission === "unsupported" ? (
          <span className={`${TAG} bg-tag-gray text-tag-gray-ink`}>Tidak didukung browser</span>
        ) : permission === "insecure" ? (
          <span className={`${TAG} bg-tag-gray text-tag-gray-ink`}>Butuh alamat aman</span>
        ) : permission === "denied" ? (
          <span className={`${TAG} bg-tag-gray text-tag-gray-ink`}>Diblokir di browser</span>
        ) : (
          <Button size="xs" onClick={async () => setPermission(await requestPermission())}>
            Izinkan notifikasi
          </Button>
        )}
      </div>
      <p className="mt-1 text-xs leading-5 text-muted">
        Jumlah tugas yang menunggu keputusan Anda selalu tampil di judul tab, mis. “(2) AI Team”.
      </p>
      {permission === "insecure" && (
        <p className="mt-2 text-xs leading-5 text-muted">
          Browser memblokir notifikasi di <span className="font-mono">{location.host}</span> karena alamat ini bukan HTTPS
          atau localhost. Buka AI Team lewat{" "}
          {secureAddresses().map((address, index) => (
            <span key={address.href}>
              {index > 0 && " atau "}
              <a href={address.href} className="font-mono text-accent-ink hover:underline">
                {address.label}
              </a>
            </span>
          ))}
          , lalu izinkan notifikasi di sana.
        </p>
      )}
      {permission === "denied" && (
        <p className="mt-2 text-xs leading-5 text-muted">
          Izin notifikasi untuk situs ini pernah ditolak, dan browser tidak akan bertanya lagi. Klik ikon di kiri address
          bar, ubah Notifikasi menjadi Izinkan, lalu muat ulang halaman.
        </p>
      )}

      <div data-notif-card className={`mt-4 ${LINE_LIST}`}>
        {NOTIF_ITEMS.map(({ key, label, description }) => {
          const id = `notif-${key}`;
          return (
            <div key={key} className="flex items-center justify-between gap-6 py-3.5">
              <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-[13px] font-medium text-ink">{label}</span>
                <span className="mt-0.5 block text-xs leading-5 text-muted">{description}</span>
              </label>
              <div className="flex shrink-0 items-center gap-6">
                {key === "sound" && (
                  <button
                    type="button"
                    className={TEXT_BUTTON}
                    disabled={!notifications.sound}
                    onClick={() => playNotificationSound("approval", { force: true })}
                  >
                    Tes suara
                  </button>
                )}
                <Switch
                  id={id}
                  checked={notifications[key]}
                  disabled={saving}
                  onChange={(next) => {
                    if (key === "sound" && next) playNotificationSound("approval", { force: true });
                    save({ notifications: { ...notifications, [key]: next } });
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Halaman Pengaturan: tujuh tab lewat `?tab=` (lihat `lib/settings-tabs.ts`). Tab yang pernah dibuka tetap
 * terpasang tetapi tersembunyi, jadi isian yang belum disimpan tidak hilang saat berpindah tab.
 */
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
  const [saving, setSaving] = useState(false);
  const { engines } = useEngines();
  const [search, setSearch] = useSearchParams();
  const tab = settingsTabOf(search.get("tab"));
  const opened = useRef(new Set<SettingsTab>());
  opened.current.add(tab);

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

  const loading = <p className="text-[13px] text-faint">Memuat pengaturan…</p>;

  const content: Record<SettingsTab, () => ReactNode> = {
    accounts: () => <AccountsSection tasks={tasks} />,
    bots: () =>
      settings ? (
        <BotSettings roles={roles} settings={settings} engines={engines} saving={saving} save={(patch) => void save(patch)} />
      ) : (
        loading
      ),
    roles: () => <CustomRolesSection roles={roles} onRolesChanged={() => onRolesChanged?.()} />,
    guardrails: () =>
      settings ? (
        <GuardrailsSection guardrails={settings.guardrails} saving={saving} save={(patch) => void save(patch)} />
      ) : (
        loading
      ),
    playbooks: () => <PlaybooksSection scope="global" roles={roles} />,
    notifications: () =>
      settings ? (
        <NotificationsSection notifications={settings.notifications} saving={saving} save={(patch) => void save(patch)} />
      ) : (
        loading
      ),
    storage: () => <StorageSection />,
  };

  const note = settingsTabNote(tab);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Pengaturan"
        meta={note && <span className="hidden @4xl:inline">{note}</span>}
        tabs={
          <TabBar
            ariaLabel="Bagian pengaturan"
            tabs={SETTINGS_TABS}
            value={tab}
            onChange={(next) => setSearch(withSettingsTab(search, next), { replace: true })}
          />
        }
      />
      {SETTINGS_TABS.filter(({ id }) => opened.current.has(id)).map(({ id, label }) => (
        <div
          key={id}
          role="tabpanel"
          aria-label={label}
          hidden={id !== tab}
          className={`min-h-0 flex-1 overflow-y-auto px-6 pb-10 ${id === "bots" ? "pt-6" : "pt-8"}`}
        >
          <div className={id === "bots" ? "" : "mx-auto max-w-[720px]"}>{content[id]()}</div>
        </div>
      ))}
    </div>
  );
}
