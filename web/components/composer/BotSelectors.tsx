import { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { accountForEngine, engineAccount, useAccounts } from "../../accounts.ts";
import { type EngineId, type EngineInfo, type RoleInfo, type RoleId, type SettingsView } from "../../api.ts";
import { modelChipLabel, modelOptions, parseModelChoice, type EngineScope } from "../../lib/engine-options.ts";
import { ENGINE_SHORT, botDefaultModel, modelName } from "../../lib/engines.ts";
import { Combobox } from "../Combobox.tsx";
import { Select } from "../Select.tsx";
import { EngineIcon, RoleAvatar, GlobeIcon, ArrowRightIcon } from "./ComposerIcons.tsx";
import { roleTitle } from "../../lib/composer.ts";
import { settingsPath } from "../../lib/settings-tabs.ts";
import type { BotChoiceState } from "../../hooks/useBotChoice.ts";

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
      className={`h-8 pl-1 pr-2.5 font-semibold text-ink ${highlight ? "bg-accent-soft ring-1 ring-accent" : "hover:bg-hover"}`}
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
 * "Bawaan Tanya") = model kosong, dengan nama model bawaannya di sampingnya; mesin tanpa akun siap punya satu
 * baris yang membuka Pengaturan.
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
  scope = "task",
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
  /** "service" untuk panel Tanya: hanya mesin layanan yang ditawarkan. */
  scope?: EngineScope;
}) {
  const navigate = useNavigate();
  const accounts = useAccounts();
  const options = modelOptions({
    engines,
    engine,
    model,
    defaultModel,
    defaultLabel,
    scope,
    hasAccount: (id) => {
      const account = accountForEngine(accounts, id);
      return account !== undefined && engineAccount(account).state !== "none";
    },
  });
  const info = engines?.find((entry) => entry.id === engine);
  const label = modelChipLabel(engine, modelName(info?.models, model ?? defaultModel(engine, info)));
  return (
    <Combobox
      variant="chip"
      placement="above"
      align={align}
      value={`${engine}:${model ?? ""}`}
      onChange={(next) => {
        const picked = parseModelChoice(next);
        if (picked.kind === "account") navigate(settingsPath("accounts"));
        else onChange(picked.engine, picked.model);
      }}
      ariaLabel="Mesin dan model"
      title={info?.available === false ? info.reason : "Mesin dan model untuk pesan ini"}
      searchPlaceholder="Cari mesin atau model"
      emptyText="Tidak ada mesin atau model yang cocok."
      disabled={disabled}
      className="min-w-0"
      renderGroup={(group) => (
        <>
          <EngineIcon engine={group as EngineId} className="h-3 w-3" />
          {ENGINE_SHORT[group as EngineId]}
        </>
      )}
      trigger={
        <span className="max-w-[11rem] truncate">{label}</span>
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

/** Baris URL uji di puncak kartu kotak chat dan dialog aksi temuan, untuk bot yang memakai browser. */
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
