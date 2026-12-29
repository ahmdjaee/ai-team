import { useEffect, useState } from "react";
import { api, type GatewayView } from "../api.ts";
import { putAccount } from "../accounts.ts";
import { ERROR_NOTE, FIELD, FIELD_LABEL } from "../lib/settings-ui.ts";
import { Button } from "./Button.tsx";
import { AccountDialog } from "./LoginDialog.tsx";

/**
 * Tambah atau ubah gateway Claude: base URL + token API yang kompatibel dengan Anthropic, sama dengan
 * `ANTHROPIC_BASE_URL` dan `ANTHROPIC_AUTH_TOKEN` di terminal. Server mengujinya ke `/v1/models`
 * (tanpa kuota) sebelum menyimpan. Token tidak pernah dikirim balik ke halaman ini.
 */
export function GatewayDialog({ gateway, onClose }: { gateway?: GatewayView; onClose: () => void }) {
  const editing = gateway !== undefined;
  const [baseUrl, setBaseUrl] = useState(gateway?.baseUrl ?? "");
  const [token, setToken] = useState("");
  const [activate, setActivate] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const ready = baseUrl.trim() !== "" && (editing || token.trim() !== "");

  const submit = async (): Promise<void> => {
    if (!ready || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const { account } = await api.saveGateway({
        baseUrl: baseUrl.trim(),
        token: token.trim() || undefined,
        activate: editing ? undefined : activate,
      });
      putAccount(account);
      onClose();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onEnter = (event: React.KeyboardEvent): void => {
    if (event.key === "Enter") void submit();
  };

  return (
    <AccountDialog
      id="gateway-title"
      title={editing ? "Ubah gateway Claude" : "Tambah gateway Claude"}
      description={
        <>
          Isinya sama dengan <code className="font-mono">ANTHROPIC_BASE_URL</code> dan <code className="font-mono">ANTHROPIC_AUTH_TOKEN</code>{" "}
          yang Anda pakai di terminal. Token disimpan di folder akun app, yang tertutup untuk bot.
        </>
      }
      onDismiss={onClose}
      dismissDisabled={busy}
      status={busy ? "Menguji gateway…" : "Diuji lewat /v1/models, tanpa memakai kuota."}
      actions={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            Batal
          </Button>
          <Button size="sm" onClick={() => void submit()} disabled={!ready || busy}>
            Simpan & uji
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className={FIELD_LABEL}>Base URL</span>
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            onKeyDown={onEnter}
            disabled={busy}
            placeholder="http://host:port"
            autoComplete="off"
            spellCheck={false}
            autoFocus={!editing}
            className={`mt-1.5 ${FIELD} font-mono`}
          />
        </label>
        <label className="block">
          <span className={FIELD_LABEL}>Token</span>
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            onKeyDown={onEnter}
            disabled={busy}
            placeholder={editing ? `Kosongkan untuk tetap memakai token ${gateway.tokenHint}` : "Tempel token di sini"}
            autoComplete="new-password"
            spellCheck={false}
            autoFocus={editing}
            className={`mt-1.5 ${FIELD} font-mono`}
          />
        </label>
        {!editing && (
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              checked={activate}
              onChange={(event) => setActivate(event.target.checked)}
              disabled={busy}
              className="h-4 w-4 accent-primary"
            />
            Langsung pakai untuk bot Claude
          </label>
        )}
        {error && <p className={ERROR_NOTE}>{error}</p>}
      </div>
    </AccountDialog>
  );
}
