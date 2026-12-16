import { useRef } from "react";
import { type EngineId, type EngineInfo, type RoleInfo, type RoleId, type SettingsView } from "../../api.ts";
import { ENGINE_SHORT, botDefaultModel, modelName } from "../../lib/engines.ts";
import { Combobox, type ComboOption } from "../Combobox.tsx";
import { Select } from "../Select.tsx";
import { EngineIcon, RoleAvatar, GlobeIcon, ArrowRightIcon } from "./ComposerIcons.tsx";
import { roleTitle } from "../../lib/composer.ts";
import type { BotChoiceState } from "../../hooks/useBotChoice.ts";
const ENGINE_IDS: EngineId[] = ["claude", "antigravity"];

/** Nama model tanpa nama mesinnya di depan: "Gemini 4 Hydrogen" → "4 Hydrogen". */
function shortModel(name: string | undefined, engine: EngineId): string | undefined {
  if (!name) return undefined;
  const prefix = new RegExp(`^${engine === "claude" ? "claude" : "gemini"}[\\s-]+`, "i");
  return name.replace(prefix, "") || name;
}

/** Model bawaan bot untuk mesin itu: Pengaturan → Bot, lalu `.env` (Claude) atau bawaan akun agy (Gemini). */
function defaultModelOf(settings: SettingsView | undefined, roleInfo: RoleInfo | undefined, engine: EngineId, info?: EngineInfo): string | undefined {
  if (!roleInfo) return undefined;
  return botDefaultModel(settings, roleInfo.id, engine) ?? (engine === "claude" ? roleInfo.model : info?.defaultModel);
}

/** Chip bot tujuan di toolbar kotak chat: avatar + nama, daftarnya berisi deskripsi tiap bot. */
export function RoleChip({
  roles,
  choice,
  disabled,
  highlight,
}: {
  roles: RoleInfo[];
  choice: BotChoiceState;
  disabled?: boolean;
  /** Pilihan ini berarti oper: chip diberi garis aksen. */
  highlight?: boolean;
}) {
  return (
    <Select
      variant="chip"
      value={choice.role}
      onChange={(next) => choice.setRole(next as RoleId)}
      ariaLabel="Bot tujuan"
      title="Bot yang menerima pesan ini — atau ketik @ di kotak chat"
      disabled={disabled}
      listWidth={360}
      className={`py-1 pl-1 pr-2.5 font-semibold text-ink ${
        highlight ? "bg-accent-soft ring-1 ring-accent" : "bg-hover hover:bg-line-strong"
      }`}
      trigger={
        <>
          <RoleAvatar role={choice.role} />
          <span className="truncate">{roleTitle(roles, choice.role)}</span>
        </>
      }
      options={roles.map((item) => ({
        value: item.id,
        label: item.title,
        description: item.blurb,
        leading: <RoleAvatar role={item.id} size="md" />,
        meta: `@${item.id}`,
      }))}
    />
  );
}

/**
 * Chip mesin + model: satu daftar, dikelompokkan per mesin. Baris pertama tiap mesin ("Bawaan bot",
 * "Bawaan Tanya") = model kosong, dengan nama model bawaannya di kanan; mesin tanpa akun siap tampil
 * nonaktif dengan alasannya.
 */
export function EngineModelChip({
  engines,
  engine,
  model,
  defaultModel,
  defaultLabel = "Bawaan bot",
  onChange,
  disabled,
  align = "end",
}: {
  engines: EngineInfo[] | undefined;
  engine: EngineId;
  model: string | undefined;
  /** Model yang dipakai kalau "Bawaan" dipilih, per mesin. */
  defaultModel: (engine: EngineId, info: EngineInfo | undefined) => string | undefined;
  defaultLabel?: string;
  onChange: (engine: EngineId, model?: string) => void;
  disabled?: boolean;
  /** Sisi panel daftar terhadap chip; "end" untuk chip di sisi kanan toolbar. */
  align?: "start" | "end";
}) {
  const options: ComboOption[] = ENGINE_IDS.flatMap((id) => {
    const info = engines?.find((entry) => entry.id === id);
    const keywords = `${ENGINE_SHORT[id]} ${id}`;
    if (!info?.available) {
      return [{ value: `${id}:`, label: "Akun belum siap", hint: info?.reason ?? "Memeriksa akun…", group: id, disabled: true, keywords }];
    }
    const models = info.models ?? [];
    const list: ComboOption[] = [
      { value: `${id}:`, label: defaultLabel, meta: shortModel(modelName(models, defaultModel(id, info)), id), group: id, keywords },
      ...models.map((item) => ({
        value: `${id}:${item.id}`,
        label: shortModel(item.name, id) ?? item.id,
        hint: item.description,
        group: id,
        keywords: `${keywords} ${item.id} ${item.name}`,
      })),
    ];
    if (id === engine && model && !models.some((item) => item.id === model)) {
      list.push({ value: `${id}:${model}`, label: model, meta: "tidak terdaftar", group: id, keywords });
    }
    return list;
  });
  const info = engines?.find((entry) => entry.id === engine);
  const shown = shortModel(modelName(info?.models, model ?? defaultModel(engine, info)), engine);
  return (
    <Combobox
      variant="chip"
      placement="above"
      align={align}
      value={`${engine}:${model ?? ""}`}
      onChange={(next) => {
        const [id, ...rest] = next.split(":");
        onChange(id as EngineId, rest.join(":") || undefined);
      }}
      ariaLabel="Mesin dan model"
      title={info?.available === false ? info.reason : "Mesin dan model untuk pesan ini"}
      searchPlaceholder="Cari model…"
      emptyText="Tidak ada model yang cocok."
      disabled={disabled}
      className="min-w-0"
      renderGroup={(group) => (
        <>
          <EngineIcon engine={group as EngineId} className="h-3 w-3" />
          {ENGINE_SHORT[group as EngineId]}
        </>
      )}
      trigger={
        <>
          <EngineIcon engine={engine} />
          <span className="font-semibold text-ink">{ENGINE_SHORT[engine]}</span>
          {shown && <span className="truncate">{shown}</span>}
        </>
      }
      options={options}
    />
  );
}

/** Mesin + model untuk pesan di kotak chat tugas; "Bawaan bot" mengikuti Pengaturan → Bot. */
export function ModelChip({ roles, choice, disabled }: { roles: RoleInfo[]; choice: BotChoiceState; disabled?: boolean }) {
  const roleInfo = roles.find((item) => item.id === choice.role);
  return (
    <EngineModelChip
      engines={choice.engines}
      engine={choice.engine}
      model={choice.model}
      defaultModel={(id, info) => defaultModelOf(choice.settings, roleInfo, id, info)}
      onChange={choice.pickEngine}
      disabled={disabled}
    />
  );
}

/** Strip tipis di atas kotak ketik untuk bot yang memakai browser: URL yang diuji, bisa disunting di tempat. */
export function UrlStrip({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div data-url-strip className="flex items-center gap-2 border-b border-line bg-panel px-4 py-2 text-xs">
      <GlobeIcon className="h-3.5 w-3.5 shrink-0 text-faint" />
      <span className="shrink-0 text-faint">Diuji di</span>
      <input
        ref={input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-label="URL yang diuji"
        placeholder="isi URL yang diuji, mis. https://staging.contoh.com/login"
        className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-faint"
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          input.current?.focus();
          input.current?.select();
        }}
        className="shrink-0 text-accent-ink hover:underline disabled:opacity-40"
      >
        Ubah
      </button>
    </div>
  );
}

/** Strip biru di puncak kartu: kirim berarti oper. "Batal" kembali ke bot yang memegang. */
export function HandoffStrip({ target, from, onCancel }: { target: string; from: string; onCancel: () => void }) {
  return (
    <div data-handoff-hint className="flex items-center gap-2 bg-accent-soft px-4 py-2 text-xs">
      <ArrowRightIcon className="h-3.5 w-3.5 shrink-0 text-accent-ink" />
      <span className="shrink-0 font-semibold text-accent-ink">Oper ke {target}</span>
      <span className="min-w-0 flex-1 truncate text-muted">· pesan ini jadi catatan operan, {from} berhenti</span>
      <button type="button" onClick={onCancel} className="shrink-0 text-muted hover:text-ink">
        Batal
      </button>
    </div>
  );
}

// ---------- kartu kotak chat ----------
