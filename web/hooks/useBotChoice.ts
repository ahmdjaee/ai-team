import { useEffect, useRef, useState } from "react";
import { api, type EngineId, type RoleId, type SettingsView } from "../api.ts";
import { usableEngine, useEngines } from "../accounts.ts";
import type { BotChoice } from "../components/composer/types.ts";

/**
 * Bot, mesin, dan model yang dipilih di kotak chat. `baseline` = penugasan yang sedang berjalan (tugas
 * yang sudah ada); memilih role itu lagi kembali ke mesin dan modelnya, jadi kirim tidak berarti oper.
 * Role lain mengikuti setelan bot di Pengaturan sampai Anda memilih mesin sendiri.
 */
export function useBotChoice(baseline: BotChoice | undefined, resetKey: string, initialRole: RoleId = "qa") {
  const { engines } = useEngines();
  const [settings, setSettings] = useState<SettingsView>();
  const [role, setRoleState] = useState<RoleId>(baseline?.role ?? initialRole);
  const [engine, setEngine] = useState<EngineId>(baseline?.engine ?? "claude");
  const [model, setModel] = useState<string | undefined>(baseline?.model);
  const [touched, setTouched] = useState(false);
  const base = useRef(baseline);
  base.current = baseline;

  useEffect(() => {
    void api.settings().then(setSettings, () => undefined);
  }, []);

  const reset = () => {
    setRoleState(base.current?.role ?? initialRole);
    setEngine(base.current?.engine ?? "claude");
    setModel(base.current?.model);
    setTouched(false);
  };

  // Tugas lain atau penugasan baru (sesudah oper): kembali ke penugasan yang berjalan.
  useEffect(reset, [resetKey]);

  useEffect(() => {
    if (touched) return;
    const current = base.current;
    if (current && role === current.role) {
      setEngine(current.engine);
      setModel(current.model);
      return;
    }
    if (!settings) return;
    setEngine(usableEngine(settings.engines[role] ?? "claude", engines));
    setModel(undefined);
  }, [role, settings, engines, touched, resetKey]);

  /** Ganti bot: mesin dan modelnya kembali ke bawaan bot itu. */
  const setRole = (next: RoleId) => {
    setRoleState(next);
    setTouched(false);
  };
  const pickEngine = (next: EngineId, nextModel?: string) => {
    setTouched(true);
    setEngine(next);
    setModel(nextModel);
  };

  const current = baseline;
  const handoff = Boolean(
    current && (role !== current.role || engine !== current.engine || (model ?? "") !== (current.model ?? "")),
  );
  const engineReady = engines?.find((item) => item.id === engine)?.available ?? false;
  const switched = Boolean(
    settings && !touched && engines && !(current && role === current.role) && engine !== (settings.engines[role] ?? "claude"),
  );

  return { role, engine, model, setRole, pickEngine, reset, settings, engines, engineReady, switched, handoff };
}

export type BotChoiceState = ReturnType<typeof useBotChoice>;
