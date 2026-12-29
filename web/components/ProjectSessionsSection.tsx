import { useCallback, useEffect, useState } from "react";
import { api, type BrowserSessionMeta, type ProjectInfo } from "../api.ts";
import { formatRelativeAge } from "../lib/sidebar.ts";
import { Button } from "./Button.tsx";
import { SessionCaptureDialog } from "./SessionCaptureDialog.tsx";

function expirySummary(session: BrowserSessionMeta): { text: string; tone: "warn" | "muted" } | undefined {
  if (session.expiredCookies && session.expiredCookies > 0) {
    return {
      text: `${session.expiredCookies} cookie kedaluwarsa`,
      tone: "warn",
    };
  }
  if (session.earliestExpiry) {
    const ms = Date.parse(session.earliestExpiry) - Date.now();
    if (Number.isFinite(ms) && ms > 0 && ms < 24 * 60 * 60 * 1_000) {
      const hours = Math.max(1, Math.round(ms / (60 * 60 * 1_000)));
      return { text: `berakhir dalam ~${hours}j`, tone: "warn" };
    }
  }
  return undefined;
}

/**
 * Manajemen profil sesi login browser (Playwright storageState) per project.
 * Tampil di tab Setelan project agar owner bisa melihat, memperbarui, membuat, atau menghapus profil
 * tanpa harus membuka tugas QA dulu.
 */
export function ProjectSessionsSection({ project }: { project: ProjectInfo }) {
  const [sessions, setSessions] = useState<BrowserSessionMeta[]>();
  const [error, setError] = useState<string>();
  const [deleting, setDeleting] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<string>();
  const [capture, setCapture] = useState<{ url?: string; profile?: string } | null>(null);
  const [notice, setNotice] = useState<string>();

  const load = useCallback(() => {
    void api
      .projectSessions(project.id)
      .then((res) => {
        setSessions(res.sessions);
        setError(undefined);
      })
      .catch((cause: Error) => setError(cause.message));
  }, [project.id]);

  useEffect(() => {
    setSessions(undefined);
    setConfirmDelete(undefined);
    setNotice(undefined);
    load();
  }, [load]);

  const remove = async (name: string) => {
    setDeleting(name);
    setError(undefined);
    try {
      await api.deleteProjectSession(project.id, name);
      setConfirmDelete(undefined);
      setNotice(`Profil “${name}” dihapus.`);
      load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setDeleting(undefined);
    }
  };

  return (
    <section data-project-sessions className="mt-8 border-t border-line pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Profil sesi browser</h3>
          <p className="mt-1 text-xs text-faint">
            Sesi login (cookie &amp; localStorage) yang dipakai ulang bot QA &amp; UI/UX lintas tugas tanpa login ulang.
            Disimpan terpisah di disk (0600) dan tidak bisa dibaca langsung oleh agen.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setNotice(undefined);
            setCapture({ url: project.targetUrl });
          }}
        >
          + Login &amp; simpan sesi
        </Button>
      </div>

      {notice && (
        <p className="mt-3 rounded-lg border border-line bg-tag-green px-3 py-2 text-xs text-tag-green-ink">{notice}</p>
      )}
      {error && (
        <p className="mt-3 rounded-lg border border-line bg-tag-red px-3 py-2 text-xs text-tag-red-ink">{error}</p>
      )}

      <div className="mt-3">
        {!sessions ? (
          <p className="text-xs text-faint">Memuat profil sesi…</p>
        ) : sessions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-panel/60 px-4 py-5 text-xs text-muted">
            Belum ada profil sesi tersimpan untuk project ini. Klik{" "}
            <span className="font-medium text-ink">+ Login &amp; simpan sesi</span> untuk login manual (termasuk SSO/2FA)
            lalu menyimpannya sebagai profil.
          </div>
        ) : (
          <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
            {sessions.map((session) => {
              const expiry = expirySummary(session);
              const isConfirming = confirmDelete === session.name;
              const isDeleting = deleting === session.name;
              return (
                <div
                  key={session.name}
                  data-session-row={session.name}
                  className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[12.5px] font-semibold text-ink">{session.name}</span>
                      <span className="text-faint">
                        {session.cookies} cookie · {session.origins} origin
                      </span>
                      <span className="text-faint" title={new Date(session.savedAt).toLocaleString("id-ID")}>
                        · disimpan {formatRelativeAge(session.savedAt)} lalu
                      </span>
                      {expiry && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                            expiry.tone === "warn" ? "bg-tag-yellow text-tag-yellow-ink" : "bg-hover text-muted"
                          }`}
                        >
                          {expiry.text}
                        </span>
                      )}
                    </div>
                    {(session.domains.length > 0 || session.url) && (
                      <p className="mt-0.5 truncate font-mono text-[11px] text-faint" title={session.url ?? session.domains.join(", ")}>
                        {session.domains.length > 0 ? session.domains.join(", ") : session.url}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void remove(session.name)}
                          className="rounded-md bg-tag-red px-2.5 py-1 text-xs font-medium text-tag-red-ink hover:opacity-90 disabled:opacity-40"
                        >
                          {isDeleting ? "Menghapus…" : "Ya, hapus"}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDelete(undefined)}
                          className="rounded-md px-2 py-1 text-xs text-muted hover:bg-hover hover:text-ink"
                        >
                          Batal
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setNotice(undefined);
                            setCapture({ url: session.url || project.targetUrl, profile: session.name });
                          }}
                          className="rounded-md border border-line bg-page px-2.5 py-1 text-xs text-ink hover:bg-hover"
                        >
                          Perbarui login
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(session.name)}
                          className="rounded-md px-2 py-1 text-xs text-muted hover:bg-hover hover:text-tag-red-ink"
                        >
                          Hapus
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {capture && (
        <SessionCaptureDialog
          projectId={project.id}
          initialUrl={capture.url}
          initialProfile={capture.profile}
          onClose={() => setCapture(null)}
          onSaved={(saved) => {
            setCapture(null);
            setNotice(`Profil “${saved.name}” tersimpan (${saved.cookies} cookie, ${saved.origins} origin).`);
            load();
          }}
        />
      )}
    </section>
  );
}
