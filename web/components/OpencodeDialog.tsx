import { useEffect, useState } from "react";
import { api, type AccountView } from "../api.ts";
import { putAccount } from "../accounts.ts";
import { OPENCODE_TARGETS, opencodeLoginActive, opencodeLoginStatus, opencodeSubmitLabel, type OpencodeTarget } from "../lib/opencode-account.ts";
import { ERROR_NOTE, FIELD_LABEL } from "../lib/settings-ui.ts";
import { Button, buttonClass } from "./Button.tsx";
import { AccountDialog } from "./LoginDialog.tsx";
import { Select } from "./Select.tsx";

/**
 * Tambah akun OpenCode. Tanpa login pun OpenCode punya model gratis; penyedia lain masuk lewat kode perangkat:
 * app menampilkan kode dan halaman loginnya, lalu menunggu sampai CLI melaporkan login selesai.
 *
 * Kunci API belum ada di sini: OpenCode CLI hanya menerimanya lewat terminal interaktif.
 */
export function OpencodeDialog({ account, onClose }: { account?: AccountView; onClose: () => void }) {
  const login = account?.opencodeLogin;
  const connected = account?.state === "ok" || account?.state === "error";
  const [target, setTarget] = useState<OpencodeTarget>(login?.integration ?? (connected ? "opencode" : "free"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const active = opencodeLoginActive(login);

  const dismiss = (): void => {
    // Menutup dialog membatalkan login yang masih menunggu; kodenya tidak berlaku lagi.
    if (login) void api.cancelOpencodeConnect().then(({ account: next }) => putAccount(next)).catch(() => undefined);
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !busy) dismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Login selesai: tutup sendiri.
  useEffect(() => {
    if (login?.phase !== "done") return;
    void api.cancelOpencodeConnect().then(({ account: next }) => putAccount(next)).catch(() => undefined);
    onClose();
  }, [login?.phase, onClose]);

  const submit = async (): Promise<void> => {
    if (busy || active) return;
    setBusy(true);
    setError(undefined);
    try {
      const { account: next } = await api.connectOpencode(target);
      putAccount(next);
      if (target === "free") onClose();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccountDialog
      id="opencode-title"
      title={connected ? "Hubungkan penyedia OpenCode" : "Tambah akun OpenCode"}
      description="Akun ini hanya dipakai app, terpisah dari opencode di terminal. Model yang muncul mengikuti penyedia yang Anda hubungkan."
      onDismiss={dismiss}
      dismissDisabled={busy}
      status={opencodeLoginStatus(login, busy)}
      actions={
        <>
          <Button variant="secondary" size="sm" onClick={dismiss} disabled={busy}>
            {active ? "Batalkan login" : "Batal"}
          </Button>
          {!active && (
            <Button size="sm" onClick={() => void submit()} disabled={busy}>
              {opencodeSubmitLabel(target, connected)}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <span className={FIELD_LABEL}>Penyedia model</span>
          <Select
            value={target}
            onChange={(next) => setTarget(next as OpencodeTarget)}
            ariaLabel="Penyedia model OpenCode"
            size="lg"
            className="mt-1.5 w-full"
            options={OPENCODE_TARGETS.map((item) => ({ value: item.value, label: item.label, description: item.description, disabled: active }))}
          />
        </div>

        {login?.phase === "awaiting" && (
          <div data-opencode-code className="rounded-lg bg-sunken px-4 py-3">
            {login.code && (
              <>
                <p className="text-xs text-muted">Kode login</p>
                <p className="mt-0.5 select-all font-mono text-2xl font-semibold tracking-wider text-ink">{login.code}</p>
              </>
            )}
            <p className="mt-2 text-[13px] leading-5 text-muted">Buka halaman login, masuk, lalu masukkan kode di atas. Dialog ini tertutup sendiri setelah login selesai.</p>
            {login.url && (
              <a href={login.url} target="_blank" rel="noreferrer" className={`mt-3 ${buttonClass({ variant: "secondary", size: "sm" })}`}>
                Buka halaman login
              </a>
            )}
          </div>
        )}

        {error && <p className={ERROR_NOTE}>{error}</p>}
        <p className="text-xs leading-5 text-faint">
          Kunci API belum bisa diisi dari sini: OpenCode CLI hanya menerimanya lewat terminal interaktif.
        </p>
      </div>
    </AccountDialog>
  );
}
