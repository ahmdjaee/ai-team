import type { ReactNode } from "react";
import {
  EFFORT_LABEL,
  MODE_LABEL,
  MODE_NOTE,
  type AutonomyMode,
  type Effort,
  type EngineId,
  type EngineInfo,
  type ModelKey,
  type RoleInfo,
  type ServiceEngineId,
  type SettingsView,
} from "../api.ts";
import type { SettingsPatch } from "../../server/settings.ts";
import { TONE_CLASSES, roleCodeOf, roleToneOf } from "../lib/role-presentation.ts";
import { builtinModelLabel, isServiceEngine, modelPatchOf, modelSettingOf } from "../lib/engines.ts";
import { engineOptions } from "../lib/settings-bots.ts";
import { LEAD } from "../lib/settings-ui.ts";
import { ENGINE_SHORT, GeminiRiskNote, modelName } from "./EnginePicker.tsx";
import { Select } from "./Select.tsx";

const MODES: AutonomyMode[] = ["auto", "ask", "readonly"];
const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * Kolom tabel. Pecahannya mengikuti lebar tabel sendiri (`@container`), bukan layar, karena sidebar dan panel
 * Tanya ikut memakan lebar.
 */
const ROW = "grid-cols-2 gap-x-4 gap-y-3 @4xl:grid-cols-[minmax(0,1.1fr)_8rem_minmax(0,1fr)_10.5rem_10.5rem] @4xl:items-center";

/** Avatar inisial, nama, dan keterangan di kolom pertama. */
function NameCell({
  code,
  tone,
  name,
  title,
  badge,
  children,
}: {
  code: string;
  tone: { ink: string; surface: string };
  name: string;
  title?: string;
  badge?: string;
  children?: ReactNode;
}) {
  return (
    <div className="col-span-2 flex min-w-0 items-center gap-2.5 @4xl:col-span-1">
      <span
        aria-hidden="true"
        className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold ${tone.surface} ${tone.ink}`}
      >
        {code}
      </span>
      <div className="min-w-0">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink" title={title}>
          <span className="truncate">{name}</span>
          {badge && <span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-[10.5px] font-medium text-muted">{badge}</span>}
        </span>
        {children}
      </div>
    </div>
  );
}

/** Satu sel tabel; di layar sempit labelnya tampil di atas isinya. */
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span className="mb-1 block text-[10px] text-faint @4xl:hidden">{label}</span>
      {children}
    </div>
  );
}

function ModelSelect({
  engine,
  info,
  value,
  fallback,
  disabled,
  onChange,
}: {
  engine: EngineId;
  info?: EngineInfo;
  value?: string;
  /** Model yang berlaku kalau kosong: `.env` (Claude) atau bawaan agy (Gemini). */
  fallback?: string;
  disabled?: boolean;
  onChange: (model: string | null) => void;
}) {
  const models = info?.models ?? [];
  const fallbackName = modelName(models, fallback);
  const selected = models.find((item) => item.id === value);
  return (
    <Select
      value={value ?? ""}
      disabled={disabled}
      onChange={(next) => onChange(next || null)}
      ariaLabel={`Model ${ENGINE_SHORT[engine]}`}
      title={selected ? `${selected.description ?? selected.name} — ${selected.id}` : fallback}
      className="w-full"
      options={[
        {
          value: "",
          label: builtinModelLabel(engine, fallbackName),
        },
        ...models.map((item) => ({ value: item.id, label: item.name, description: item.description })),
        ...(value && !selected ? [{ value, label: `${value} (tidak terdaftar di akun)` }] : []),
      ]}
    />
  );
}

function EffortSelect({
  value,
  fallback,
  disabled,
  onChange,
}: {
  value?: Effort;
  fallback: Effort;
  disabled?: boolean;
  onChange: (effort: Effort | null) => void;
}) {
  return (
    <Select
      value={value ?? ""}
      disabled={disabled}
      onChange={(next) => onChange((next || null) as Effort | null)}
      ariaLabel="Tingkat penalaran"
      className="w-full"
      options={[
        { value: "", label: `Bawaan (${EFFORT_LABEL[fallback]})` },
        ...EFFORTS.map((effort) => ({ value: effort, label: EFFORT_LABEL[effort] })),
      ]}
    />
  );
}

function EngineSelect({
  label,
  engine,
  engines,
  disabled,
  onPick,
  scope = "task",
}: {
  label: string;
  engine: EngineId;
  engines?: EngineInfo[];
  disabled?: boolean;
  onPick: (engine: EngineId) => void;
  /** "service" = kurator dan Tanya: hanya mesin yang bisa menjalankannya. */
  scope?: "task" | "service";
}) {
  return (
    <Select
      value={engine}
      disabled={disabled}
      onChange={(next) => onPick(next as EngineId)}
      ariaLabel={`Mesin ${label}`}
      className="w-full"
      options={engineOptions(engine, engines, scope)}
    />
  );
}

/**
 * Baris pembantu tanpa mode (kurator memori, panel Tanya): mesin, model, penalaran. Kalau akun mesin
 * pilihannya belum siap, pembantu ini memakai mesin lain yang siap — dan baris ini menyebutnya.
 */
function HelperRow({
  code,
  label,
  blurb,
  modelKey,
  engine,
  settings,
  engines,
  saving,
  save,
  onPickEngine,
  mode,
}: {
  code: string;
  label: string;
  blurb: string;
  modelKey: "curator" | "ask";
  engine: ServiceEngineId;
  settings: SettingsView;
  engines?: EngineInfo[];
  saving: boolean;
  save: (patch: SettingsPatch) => void;
  onPickEngine: (engine: ServiceEngineId) => void;
  mode: ReactNode;
}) {
  const engineInfo = engines?.find((item) => item.id === engine);
  const blocked = engines && !engineInfo?.available;
  const fallback = blocked ? engines?.find((item) => item.available) : undefined;
  return (
    <div className={`grid ${ROW} py-3`}>
      <NameCell code={code} tone={TONE_CLASSES.gray} name={label}>
        {blocked ? (
          <span className="block text-[11px] text-tag-yellow-ink" title={engineInfo?.reason}>
            {fallback
              ? `Akun ${ENGINE_SHORT[engine]} belum siap — sementara memakai ${ENGINE_SHORT[fallback.id]}`
              : `Akun ${ENGINE_SHORT[engine]} belum siap`}
          </span>
        ) : (
          <span className="block text-[11px] text-faint">{blurb}</span>
        )}
      </NameCell>
      <Cell label="Mesin">
        <EngineSelect
          label={label}
          engine={engine}
          engines={engines}
          disabled={saving}
          scope="service"
          onPick={(next) => isServiceEngine(next) && onPickEngine(next)}
        />
      </Cell>
      <Cell label="Model">
        <ModelSelect
          engine={engine}
          info={engineInfo}
          value={modelSettingOf(settings, modelKey, engine)}
          fallback={engine === "claude" ? settings.defaults.claudeModels[modelKey] : engineInfo?.defaultModel}
          disabled={saving}
          onChange={(model) => save(modelPatchOf(engine, modelKey, model))}
        />
      </Cell>
      <Cell label="Penalaran">
        <EffortSelect
          value={settings.efforts[modelKey]}
          fallback={settings.defaults.efforts[modelKey]}
          disabled={saving}
          onChange={(effort) => save({ efforts: { [modelKey]: effort } })}
        />
      </Cell>
      <Cell label="Mode">{mode}</Cell>
    </div>
  );
}

/**
 * Pengaturan → Bot: mesin, model, tingkat penalaran, dan mode bawaan tiap bot, plus kurator memori dan
 * panel Tanya. Berlaku untuk tugas dan operan baru; tugas yang sudah jalan memakai pilihannya sendiri.
 */
export function BotSettings({
  roles,
  settings,
  engines,
  saving,
  save,
}: {
  roles: RoleInfo[];
  settings: SettingsView;
  engines?: EngineInfo[];
  saving: boolean;
  save: (patch: SettingsPatch) => void;
}) {
  const info = (engine: EngineId) => engines?.find((item) => item.id === engine);
  const usesGemini =
    roles.some((role) => settings.engines[role.id] === "antigravity") ||
    settings.curatorEngine === "antigravity" ||
    settings.askEngine === "antigravity";

  return (
    <section className="@container">
      <p className={LEAD}>
        Bawaan untuk tugas dan operan baru; bisa diganti per pesan lewat pilihan bot dan mesin di kotak chat tugas. Model dan penalaran yang
        dikosongkan memakai nilai <code className="font-mono text-xs">.env</code>.
      </p>

      <div className="mt-4 divide-y divide-line border-b border-line">
        <div className={`hidden ${ROW} pb-2.5 text-[10px] text-muted @4xl:grid`}>
          <span>Bot</span>
          <span>Mesin</span>
          <span>Model</span>
          <span>Penalaran</span>
          <span>Mode</span>
        </div>
        {roles.map((role) => {
          const engine: EngineId = settings.engines[role.id] ?? role.engine ?? "claude";
          const mode: AutonomyMode = settings.modes[role.id] ?? "ask";
          const defaultClaudeModel =
            settings.defaults.claudeModels[role.id as keyof typeof settings.defaults.claudeModels] ?? role.model;
          const defaultEffort =
            settings.defaults.efforts[role.id as keyof typeof settings.defaults.efforts] ?? role.effort ?? "high";
          const engineInfo = info(engine);
          const blocked = engines && !engineInfo?.available;
          return (
            <div key={role.id} className={`grid ${ROW} py-3`}>
              <NameCell
                code={roleCodeOf(role.id)}
                tone={roleToneOf(role.id)}
                name={role.title}
                title={role.blurb}
                badge={role.custom ? "kustom" : undefined}
              >
                {blocked && (
                  <span className="block text-[11px] text-tag-yellow-ink" title={engineInfo?.reason}>
                    Akun {ENGINE_SHORT[engine]} belum siap
                  </span>
                )}
              </NameCell>
              <Cell label="Mesin">
                <EngineSelect
                  label={role.title}
                  engine={engine}
                  engines={engines}
                  disabled={saving}
                  onPick={(id) => save({ engines: { ...settings.engines, [role.id]: id } })}
                />
              </Cell>
              <Cell label="Model">
                <ModelSelect
                  engine={engine}
                  info={engineInfo}
                  value={modelSettingOf(settings, role.id, engine)}
                  fallback={engine === "claude" ? defaultClaudeModel : engineInfo?.defaultModel}
                  disabled={saving}
                  onChange={(model) => save(modelPatchOf(engine, role.id, model))}
                />
              </Cell>
              <Cell label="Penalaran">
                <EffortSelect
                  value={settings.efforts[role.id]}
                  fallback={defaultEffort}
                  disabled={saving}
                  onChange={(effort) => save({ efforts: { [role.id]: effort } })}
                />
              </Cell>
              <Cell label="Mode">
                <Select
                  value={mode}
                  disabled={saving}
                  onChange={(next) => save({ modes: { ...settings.modes, [role.id]: next as AutonomyMode } })}
                  ariaLabel={`Mode ${role.title}`}
                  title={MODE_NOTE[mode]}
                  className="w-full"
                  options={MODES.map((m) => ({ value: m, label: MODE_LABEL[m], description: MODE_NOTE[m] }))}
                />
              </Cell>
            </div>
          );
        })}
        <HelperRow
          code="KM"
          label="Kurator memori"
          blurb="Merangkum temuan ke register project"
          modelKey="curator"
          engine={settings.curatorEngine}
          settings={settings}
          engines={engines}
          saving={saving}
          save={save}
          onPickEngine={(id) => save({ curatorEngine: id })}
          mode={
            <Select
              value={settings.curatorAuto ? "auto" : "manual"}
              disabled={saving}
              onChange={(next) => save({ curatorAuto: next === "auto" })}
              ariaLabel="Mode kurator memori"
              title={
                settings.curatorAuto
                  ? "Kurator berjalan otomatis setelah tugas selesai atau disetujui."
                  : "Kurator hanya berjalan saat Anda menekan tombol Sync di halaman Report project."
              }
              className="w-full"
              options={[
                {
                  value: "auto",
                  label: "Otomatis",
                  description: "Jalan otomatis setelah tugas selesai atau disetujui.",
                },
                {
                  value: "manual",
                  label: "Manual (Sync)",
                  description: "Hanya berjalan saat Anda menekan tombol Sync di halaman Report project.",
                },
              ]}
            />
          }
        />
        <HelperRow
          code="PT"
          label="Panel Tanya"
          blurb="Bawaan saat panel dibuka; bisa diganti per pertanyaan"
          modelKey="ask"
          engine={settings.askEngine}
          settings={settings}
          engines={engines}
          saving={saving}
          save={save}
          onPickEngine={(id) => save({ askEngine: id })}
          mode={<span className="text-xs text-muted">Hanya baca</span>}
        />
      </div>

      <p className="mt-4 max-w-[720px] text-xs leading-5 text-faint">
        Panel Tanya hanya membaca; mesin dan modelnya bisa diganti di panel untuk tiap pertanyaan. Di mode{" "}
        <strong className="font-medium text-muted">Auto</strong>, empat kategori ini tetap memunculkan kartu persetujuan: service &amp;
        container, data &amp; database, kredensial/firewall/akses, hapus berkas &amp; paket. Perintah katastrofik tetap ditolak
        tanpa bisa disetujui.
      </p>
      {usesGemini && <GeminiRiskNote className="mt-3 max-w-[720px]" />}
    </section>
  );
}
