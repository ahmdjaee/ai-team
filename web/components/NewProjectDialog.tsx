import { useState } from "react";
import { api } from "../api.ts";
import { FIELD_HELP, FIELD_INPUT, FIELD_INPUT_MONO, FIELD_LABEL, noticeClass } from "../lib/project-form.ts";
import { Button } from "./Button.tsx";
import { Tooltip } from "./Tooltip.tsx";

/** Project baru: hanya nama yang wajib; target & workspace bisa diisi belakangan di halaman Project. */
export function NewProjectDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (projectId: string) => void;
}) {
  const [name, setName] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [workspaceDir, setWorkspaceDir] = useState("");
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!name.trim() || sending) return;
    setSending(true);
    setError(undefined);
    try {
      const { project } = await api.createProject({
        name: name.trim(),
        targetUrl: targetUrl.trim() || undefined,
        workspaceDir: workspaceDir.trim() || undefined,
      });
      onCreated(project.id);
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-20 grid place-items-center bg-scrim p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-project-title"
        className="w-full max-w-[480px] rounded-xl border border-line bg-raised p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h3 id="new-project-title" className="text-sm font-semibold text-ink">Project baru</h3>
          <Tooltip label="Tutup">
            <button
              type="button"
              onClick={onClose}
              className="-mr-1.5 grid h-7 w-7 place-items-center rounded-md text-muted outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <svg viewBox="0 0 12 12" fill="none" aria-hidden="true" className="h-3 w-3">
                <path d="m2 2 8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </button>
          </Tooltip>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted">
          Konteks, memori, URL target, dan folder workspace-nya dipakai bersama semua tugas di dalamnya.
        </p>

        <label className="mt-5 block">
          <span className={FIELD_LABEL}>Nama</span>
          <input
            autoFocus
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void submit()}
            placeholder="RDMS Staging"
            className={FIELD_INPUT}
          />
        </label>

        <label className="mt-4 block">
          <span className={FIELD_LABEL}>
            Folder workspace <span className="font-normal text-faint">(opsional)</span>
          </span>
          <input
            value={workspaceDir}
            onChange={(e) => setWorkspaceDir(e.target.value)}
            spellCheck={false}
            placeholder="kosong = pakai folder bawaan aplikasi"
            className={`${FIELD_INPUT_MONO} !text-[13px]`}
          />
          <span className={FIELD_HELP}>Folder yang dipegang Engineer dan DevOps.</span>
        </label>

        <label className="mt-4 block">
          <span className={FIELD_LABEL}>
            URL target <span className="font-normal text-faint">(opsional)</span>
          </span>
          <input
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="http://localhost:3000"
            className={FIELD_INPUT}
          />
          <span className={FIELD_HELP}>Dipakai tugas QA dan UI/UX.</span>
        </label>

        {error && <p className={`mt-4 ${noticeClass("err")}`}>{error}</p>}

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={() => void submit()} disabled={sending || !name.trim()}>
            {sending ? "Membuat…" : "Buat project"}
          </Button>
        </div>
      </div>
    </div>
  );
}
