import type { ReactNode } from "react";
import { useLoginFlow, type LoginActions } from "ai-agent-auth/react";
import { api, type AccountView, type ProviderId } from "../api.ts";
import { putAccount, useAccount } from "../accounts.ts";
import { ERROR_NOTE, FIELD, SUCCESS_NOTE } from "../lib/settings-ui.ts";
import { Button, buttonClass } from "./Button.tsx";
import { GeminiRiskNote } from "./EnginePicker.tsx";
import { Tooltip } from "./Tooltip.tsx";

const HINT: Record<ProviderId, { page: string; code: string }> = {
  claude: {
    page: "Masuk dengan akun Claude Anda (bisa lewat Google). Pakai akun langganan Pro/Max.",
    code: "Setelah login, halaman Claude menampilkan kode. Salin lalu tempel di sini.",
  },
  gemini: {
    page: "Masuk dengan akun Google yang ingin dipakai bot Gemini.",
    code: "Setelah login, Google membuka halaman Antigravity. Tempel kode yang tampil di sana, atau alamat lengkap halaman itu.",
  },
  // OpenCode tidak memakai dialog ini (kunci API diisi di dialognya sendiri); teks ini hanya cadangan.
  opencode: {
    page: "Masuk dengan akun penyedia model yang ingin dipakai OpenCode.",
    code: "Tempel kode yang ditampilkan halaman login penyedia.",
  },
};

const LOGIN_ACTIONS: LoginActions<AccountView> = {
  startLogin: (provider) => api.startLogin(provider as ProviderId),
  submitCode: (provider, code) => api.submitLoginCode(provider as ProviderId, code),
  dismissLogin: (provider) => api.closeLogin(provider as ProviderId),
};

/** Kerangka dialog akun: 480 px, judul dengan tombol tutup, isi, lalu kaki (status di kiri, aksi di kanan). */
export function AccountDialog({
  id,
  title,
  description,
  onDismiss,
  dismissDisabled,
  status,
  actions,
  children,
}: {
  /** Id judul, dipakai `aria-labelledby`. */
  id: string;
  title: string;
  description: ReactNode;
  onDismiss: () => void;
  dismissDisabled?: boolean;
  status?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-scrim p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="max-h-full w-full max-w-[480px] overflow-y-auto rounded-xl border border-line bg-raised p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id={id} className="text-base font-semibold text-ink">
            {title}
          </h2>
          <Tooltip label="Tutup dialog">
            <button
              type="button"
              onClick={onDismiss}
              disabled={dismissDisabled}
              className="-mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40 disabled:opacity-40"
            >
              <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className="h-4 w-4">
                <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          </Tooltip>
        </div>
        <p className="mt-1 text-[13px] leading-5 text-muted">{description}</p>
        <div className="mt-5">{children}</div>
        <div className="mt-6 flex items-center gap-2">
          <span className="mr-auto text-xs text-faint">{status}</span>
          {actions}
        </div>
      </div>
    </div>
  );
}

function Step({ number, title, hint, children }: { number: number; title: string; hint: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-hover text-[11px] font-medium text-muted">{number}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="mt-0.5 text-[13px] leading-5 text-muted">{hint}</p>
        <div className="mt-2.5">{children}</div>
      </div>
    </li>
  );
}

/**
 * Hubungkan akun lewat alur login resmi CLI-nya, dijalankan server sebagai proses milik app:
 * buka halaman login di tab baru, lalu tempel kode yang ditampilkan halaman itu. Statusnya hidup di
 * server, jadi dialog ini bisa ditutup dan dibuka lagi tanpa kehilangan login yang sedang berjalan.
 */
export function LoginDialog({ provider, onClose }: { provider: ProviderId; onClose: () => void }) {
  const account = useAccount(provider);
  // Mulai login kalau belum ada yang berjalan; login yang masih berjalan dilanjutkan.
  const flow = useLoginFlow({ provider, account, actions: LOGIN_ACTIONS, onAccount: putAccount });
  const { login, phase, active, code, busy, error, copied } = flow;

  const close = async (cancel: boolean) => {
    // Batal menghentikan proses login; Selesai/Tutup cukup melupakan hasilnya.
    await flow.close(cancel);
    onClose();
  };

  const label = account?.label ?? (provider === "claude" ? "Claude" : "Gemini");
  const left = flow.remaining;

  // Tombol × tidak membatalkan: login yang masih berjalan tetap hidup di server dan bisa dilanjutkan.
  const dismiss = () => {
    if (phase === "done" || phase === "failed") void close(false);
    else onClose();
  };

  const failed = phase === "failed" || (!active && Boolean(error));

  return (
    <AccountDialog
      id="login-title"
      title={`Hubungkan akun ${label}`}
      description={
        <>
          Login ini milik app AI Team, terpisah dari <code className="font-mono">{provider === "claude" ? "claude" : "agy"}</code> yang Anda
          pakai di terminal.
        </>
      }
      onDismiss={dismiss}
      status={
        <>
          {phase === "verifying" ? "Memeriksa login…" : phase === "awaiting_code" ? "Menunggu login…" : ""}
          {left ? ` sisa ${left}` : ""}
        </>
      }
      actions={
        active ? (
          <>
            <Button variant="secondary" size="sm" onClick={() => void close(true)}>
              Batal
            </Button>
            <Button size="sm" onClick={() => void flow.submit()} disabled={phase !== "awaiting_code" || busy || !code.trim()}>
              Kirim kode
            </Button>
          </>
        ) : phase === "done" ? (
          <Button size="sm" onClick={() => void close(false)}>
            Selesai
          </Button>
        ) : (
          <>
            <Button variant="secondary" size="sm" onClick={() => void close(false)}>
              Tutup
            </Button>
            <Button size="sm" onClick={() => void flow.start()} disabled={busy}>
              Coba lagi
            </Button>
          </>
        )
      }
    >
      {phase === "done" ? (
        <div className={SUCCESS_NOTE}>
          <p className="font-medium">
            Terhubung{account?.email ? ` sebagai ${account.email}` : ""}
            {account?.plan ? ` (${account.plan})` : ""}
          </p>
          <p className="mt-0.5">Bot yang memakai {label} sekarang bisa dijalankan.</p>
        </div>
      ) : failed ? (
        <div className={ERROR_NOTE}>
          <p className="font-medium">Login belum berhasil.</p>
          <p className="mt-0.5">{login?.error ?? error}</p>
        </div>
      ) : (
        <ol className="space-y-5">
          <Step number={1} title="Masuk di halaman login" hint={HINT[provider].page}>
            {login?.url ? (
              <div className="flex flex-wrap items-center gap-2">
                <a href={login.url} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "secondary", size: "sm" })}>
                  Buka halaman login ↗
                </a>
                <Button variant="ghost" size="sm" onClick={() => void flow.copy()}>
                  {copied ? "Tersalin" : "Salin tautan"}
                </Button>
              </div>
            ) : (
              <span className="text-[13px] text-faint">Menyiapkan halaman login…</span>
            )}
          </Step>
          <Step number={2} title="Tempel kode dari halaman itu" hint={HINT[provider].code}>
            <input
              value={code}
              onChange={(event) => flow.setCode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void flow.submit();
              }}
              disabled={phase !== "awaiting_code" || busy}
              placeholder={phase === "verifying" ? "Memeriksa…" : "Tempel kode di sini"}
              aria-label="Kode login"
              autoComplete="off"
              spellCheck={false}
              className={`${FIELD} font-mono`}
            />
            {error && active && <p className="mt-1.5 text-[13px] text-tag-red-ink">{error}</p>}
          </Step>
        </ol>
      )}

      {provider === "gemini" && <GeminiRiskNote className="mt-5" />}
    </AccountDialog>
  );
}
