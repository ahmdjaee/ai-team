import { useEffect, useRef, useState } from "react";
import { api, type PipelineStep, type Playbook, type ProjectInfo, type RoleInfo } from "../api.ts";
import { ATTACHMENT_MAX_BYTES, MAX_ATTACHMENTS, attachmentName, leadingMention } from "../lib/composer.ts";
import { findTrackerUrl, mergeImport, newTaskExamples } from "../lib/new-task.ts";
import { formatPipelineChain } from "../lib/playbooks.ts";
import { Button } from "./Button.tsx";
import { ComposerCard } from "./ChatComposer.tsx";
import { ModelChip, RoleChip, UrlStrip } from "./composer/BotSelectors.tsx";
import { useBotChoice } from "../hooks/useBotChoice.ts";
import { type ComposerAttachment } from "./composer/types.ts";
import { SpinnerIcon } from "./ChatBits.tsx";
import { ENGINE_SHORT } from "./EnginePicker.tsx";
import { Combobox } from "./Combobox.tsx";
import { QuotaFallbackBanner } from "./QuotaFallbackBanner.tsx";

/** Teks yang belum terkirim di chat tugas baru; tugasnya belum ada, jadi disimpan di browser ini. */
const DRAFT_KEY = "ai-team-new-task-draft";

function readDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(text: string): void {
  try {
    if (text) localStorage.setItem(DRAFT_KEY, text);
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    // localStorage bisa diblokir; drafnya cukup hidup selama halaman terbuka.
  }
}

type LocalFile = { key: string; file: File; name: string; preview?: string };

/**
 * Chat utama yang masih kosong: pesan pertama membuat tugasnya. Bot dipilih lewat `@` atau select di
 * kartu yang sama, begitu juga mesin, model, project, dan URL uji untuk bot yang memakai browser.
 * Judul tugas diambil dari pesan ini oleh server; namanya bisa diganti di header tugas.
 */
export function NewTaskChat({
  roles,
  projects,
  defaultProjectId,
  defaultTargetUrl,
  onCreated,
}: {
  roles: RoleInfo[];
  projects: ProjectInfo[];
  defaultProjectId: string;
  defaultTargetUrl: string;
  /** `opening` = pesan pembuka, ditampilkan halaman tugas selama tugasnya dimuat. */
  onCreated: (id: string, opening: string) => void;
}) {
  const [text, setText] = useState(readDraft);
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [sending, setSending] = useState(false);
  /** Langkah pengiriman yang sedang berjalan, untuk petunjuk di bawah kotak chat. */
  const [phase, setPhase] = useState("Membuat tugas…");
  const [projectId, setProjectId] = useState(defaultProjectId);
  const project = projects.find((item) => item.id === projectId);
  const [targetUrl, setTargetUrl] = useState(project?.targetUrl || defaultTargetUrl);
  const [touchedTarget, setTouchedTarget] = useState(false);
  const [useWorktree, setUseWorktree] = useState(Boolean(project?.useWorktree));
  const [touchedWorktree, setTouchedWorktree] = useState(false);
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [pipeline, setPipeline] = useState<{ name?: string; steps: PipelineStep[] }>();
  const [importOpen, setImportOpen] = useState(false);
  const [importInput, setImportInput] = useState("");
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string>();
  const [importedBanner, setImportedBanner] = useState<string>();
  const [imported, setImported] = useState(false);
  const choice = useBotChoice(undefined, "new");
  const input = useRef<HTMLTextAreaElement>(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  // Filter project di sidebar berganti (atau daftar project baru dimuat) → ikut, selama belum dipilih di sini.
  const [touchedProject, setTouchedProject] = useState(false);
  useEffect(() => {
    if (!touchedProject && defaultProjectId) setProjectId(defaultProjectId);
  }, [defaultProjectId, touchedProject]);

  // Ganti project → URL uji & bawaan worktree ikut berganti, selama Anda belum mengubahnya sendiri.
  useEffect(() => {
    if (!touchedTarget) setTargetUrl(project?.targetUrl || defaultTargetUrl);
  }, [projectId, project?.targetUrl, defaultTargetUrl, touchedTarget]);

  useEffect(() => {
    if (!touchedWorktree) setUseWorktree(Boolean(project?.useWorktree));
  }, [projectId, project?.useWorktree, touchedWorktree]);

  useEffect(() => {
    let active = true;
    void api
      .playbooks(projectId ? { projectId } : undefined)
      .then((res) => {
        if (active) setPlaybooks(res.playbooks);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    input.current?.focus();
    // Pratinjau `blob:` dilepas saat chat ini ditutup.
    return () => filesRef.current.forEach((item) => item.preview && URL.revokeObjectURL(item.preview));
  }, []);

  const textRef = useRef(text);
  textRef.current = text;

  const onText = (value: string) => {
    setText(value);
    writeDraft(value);
    if (!value.trim()) setImported(false);
  };

  const addFiles = (incoming: File[]) => {
    const room = MAX_ATTACHMENTS - files.length;
    if (incoming.length > room) alert(`Maksimal ${MAX_ATTACHMENTS} lampiran per pesan.`);
    const accepted: LocalFile[] = [];
    for (const file of incoming.slice(0, Math.max(0, room))) {
      const name = attachmentName(file);
      if (file.size > ATTACHMENT_MAX_BYTES) {
        alert(`${name} lebih dari 25 MB.`);
        continue;
      }
      const named = name === file.name ? file : new File([file], name, { type: file.type });
      accepted.push({
        key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file: named,
        name,
        preview: file.type.startsWith("image/") ? URL.createObjectURL(named) : undefined,
      });
    }
    if (accepted.length > 0) setFiles((current) => [...current, ...accepted]);
  };

  const removeFile = (key: string) =>
    setFiles((current) => {
      const gone = current.find((item) => item.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return current.filter((item) => item.key !== key);
    });

  const selected = roles.find((item) => item.id === choice.role);
  const examples = newTaskExamples(roles);
  const canSubmit = !sending && choice.engineReady && Boolean(projectId) && text.trim() !== "";
  const isCodeRole =
    choice.role === "engineer" || choice.role === "devops" || selected?.capability === "write_code";

  // Deteksi otomatis bila pengguna menempel langsung tautan GitHub PR/Issue ke kotak chat. Sekali diimpor, tidak
  // ditawarkan lagi: tautannya ikut tertulis di prompt hasil impor.
  const pastedTrackerUrl = imported ? undefined : findTrackerUrl(text);

  const runTrackerImport = async (raw: string) => {
    const clean = raw.trim();
    if (!clean || importing) return;
    setImporting(true);
    setImportError(undefined);
    try {
      const res = await api.importTracker({ input: clean, projectId: projectId || undefined });
      // Pemilik mungkin terus mengetik selama impor berjalan, jadi yang digabung teks terbaru.
      const merged = mergeImport(textRef.current, res.prompt, clean);
      // Bot hanya ikut saran kalau pesannya memang murni hasil impor; perubahannya disebut di banner.
      const bot = merged.replaced && res.suggestedRole !== choice.role ? roles.find((r) => r.id === res.suggestedRole) : undefined;
      if (bot) choice.setRole(bot.id);
      onText(merged.text);
      setImported(true);
      setImportedBanner(
        `Diimpor dari ${res.item.tracker === "github" ? "GitHub" : "Promag"} ${res.item.id}: ${res.item.title}${bot ? ` · bot diganti ke ${bot.title}` : ""}`,
      );
      setImportInput("");
      setImportOpen(false);
      input.current?.focus();
    } catch (cause) {
      setImportError((cause as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const send = async () => {
    if (!canSubmit) return;
    // `@qa …` yang ditempel penuh: bot dipilih dulu, Anda yang menekan Kirim lagi.
    const lead = leadingMention(roles, text.trim());
    if (lead && lead.role !== choice.role) {
      choice.setRole(lead.role);
      onText(lead.text);
      return;
    }
    const description = (lead ? lead.text : text).trim();
    if (!description) return;
    setSending(true);
    setPhase("Membuat tugas…");
    try {
      const { task } = await api.createTask({
        description,
        role: choice.role,
        projectId,
        targetUrl: selected?.usesBrowser ? targetUrl.trim() || undefined : undefined,
        engine: choice.engine,
        model: choice.model,
        ...(isCodeRole && useWorktree ? { useWorktree: true } : {}),
        ...(pipeline && pipeline.steps.length >= 2 ? { pipeline } : {}),
        hold: files.length > 0,
      });
      if (files.length > 0) {
        // Lampiran baru bisa diunggah setelah tugasnya ada; pesan pembuka menunggu sampai selesai.
        setPhase(files.length > 1 ? `Mengunggah ${files.length} lampiran…` : "Mengunggah lampiran…");
        const results = await Promise.allSettled(files.map((item) => api.uploadAttachment(task.id, item.file)));
        const stored = results.flatMap((result) => (result.status === "fulfilled" ? [result.value.file] : []));
        await api.startTask(task.id, stored);
        const failed = results.length - stored.length;
        if (failed > 0) alert(`${failed} lampiran gagal diunggah; tugas tetap dijalankan tanpa lampiran itu.`);
      }
      writeDraft("");
      onCreated(task.id, description);
    } catch (error) {
      alert((error as Error).message);
      setSending(false);
    }
  };

  const attachments: ComposerAttachment[] = files.map((item) => ({
    key: item.key,
    name: item.name,
    image: Boolean(item.preview),
    preview: item.preview,
    state: "ready",
  }));

  return (
    <div data-new-task-chat className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-8">
        <h1 className="text-center text-lg font-semibold text-ink">Apa yang ingin dikerjakan?</h1>
        <p className="mt-2 text-center text-sm text-muted">
          Tulis tugasnya, pilih bot, lalu kirim. Sebut bot dengan @, atau ketik / untuk playbook.
        </p>
        <div className="mt-8">
          <QuotaFallbackBanner engine={choice.engine} onSwitchEngine={(next) => choice.pickEngine(next)} />
          <ComposerCard
            roles={roles}
            onMention={choice.setRole}
            playbooks={playbooks}
            onSelectPlaybook={(pb) => {
              if (pb.pipeline && pb.pipeline.length >= 2) {
                setPipeline({ name: pb.title, steps: pb.pipeline });
              }
            }}
            text={text}
            onText={onText}
            attachments={attachments}
            onAddFiles={addFiles}
            onRemoveAttachment={removeFile}
            inputRef={input}
            strips={
              selected?.usesBrowser || pipeline || importOpen || importedBanner || pastedTrackerUrl ? (
                <>
                  {importOpen && (
                    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-sunken/70 px-4 py-2 text-xs">
                      <input
                        autoFocus
                        value={importInput}
                        disabled={importing}
                        onChange={(e) => {
                          setImportInput(e.target.value);
                          setImportError(undefined);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void runTrackerImport(importInput);
                          } else if (e.key === "Escape") {
                            setImportOpen(false);
                          }
                        }}
                        placeholder="Tempel URL GitHub PR/Issue (https://github.com/org/repo/pull/12) atau key Promag (WEB-103)…"
                        className="min-w-0 flex-1 rounded-md border border-line bg-page px-2.5 py-1 text-xs text-ink outline-none focus:border-accent"
                      />
                      <Button size="xs" disabled={importing || !importInput.trim()} onClick={() => void runTrackerImport(importInput)}>
                        {importing ? "Mengimpor…" : "Impor"}
                      </Button>
                      <button
                        type="button"
                        onClick={() => {
                          setImportOpen(false);
                          setImportError(undefined);
                        }}
                        aria-label="Tutup panel impor"
                        className="rounded px-1 text-muted hover:bg-hover hover:text-ink"
                      >
                        ✕
                      </button>
                      {importError && <p className="w-full text-[11px] text-tag-red-ink">{importError}</p>}
                    </div>
                  )}
                  {pastedTrackerUrl && !importOpen && (
                    <div className="flex items-center gap-2 border-b border-line bg-accent-soft/50 px-4 py-1.5 text-xs text-accent-ink">
                      <span className="min-w-0 flex-1 truncate">
                        Tautan GitHub terdeteksi — impor judul, deskripsi, dan daftar file otomatis?
                      </span>
                      <button
                        type="button"
                        disabled={importing}
                        onClick={() => void runTrackerImport(pastedTrackerUrl)}
                        className="shrink-0 rounded-md border border-accent/40 bg-page px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-hover disabled:opacity-40"
                      >
                        {importing ? "Mengimpor…" : "Impor konteks"}
                      </button>
                    </div>
                  )}
                  {importedBanner && (
                    <div className="flex items-center gap-2 border-b border-line bg-tag-green/70 px-4 py-1.5 text-xs text-tag-green-ink">
                      <span className="min-w-0 flex-1 truncate font-medium">{importedBanner}</span>
                      <button
                        type="button"
                        onClick={() => setImportedBanner(undefined)}
                        aria-label="Tutup banner impor"
                        className="rounded px-1 opacity-75 hover:opacity-100"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  {pipeline && (
                    <div className="flex items-center gap-2 border-b border-line bg-accent-soft/60 px-4 py-1.5 text-xs text-accent-ink">
                      <span className="font-medium">Alur tahapan:</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">
                        {formatPipelineChain(pipeline.steps)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPipeline(undefined)}
                        aria-label="Hapus alur tahapan"
                        className="rounded px-1 text-muted hover:bg-hover hover:text-ink"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                  {selected?.usesBrowser && (
                    <UrlStrip
                      value={targetUrl}
                      onChange={(value) => {
                        setTouchedTarget(true);
                        setTargetUrl(value);
                      }}
                    />
                  )}
                </>
              ) : undefined
            }
            toolbarLeft={
              <>
                <RoleChip roles={roles} choice={choice} />
                <Combobox
                  variant="chip"
                  placement="above"
                  value={projectId}
                  options={projects.map((item) => ({
                    value: item.id,
                    label: item.name,
                    hint: item.workspaceDir,
                    badge: String(item.taskCount),
                  }))}
                  onChange={(value) => {
                    setTouchedProject(true);
                    setProjectId(value);
                  }}
                  ariaLabel="Project tugas"
                  title={project ? `Bot membaca konteks & memori ${project.name} dan bekerja di ${project.workspaceDir}` : undefined}
                  searchPlaceholder="Cari project…"
                  trigger={<span className="max-w-[11rem] truncate">{project?.name ?? "Pilih project…"}</span>}
                />
                {isCodeRole && (
                  <button
                    type="button"
                    aria-pressed={useWorktree}
                    onClick={() => {
                      setTouchedWorktree(true);
                      setUseWorktree((v) => !v);
                    }}
                    title="Isolasi perubahan di branch & folder git worktree terpisah agar dapat berjalan paralel"
                    className={`inline-flex h-8 items-center rounded-full px-2.5 text-[11.5px] transition-colors ${
                      useWorktree ? "bg-accent-soft text-accent-ink" : "text-muted hover:bg-hover hover:text-ink"
                    }`}
                  >
                    {useWorktree ? "Worktree aktif" : "Worktree"}
                  </button>
                )}
              </>
            }
            toolbarRight={<ModelChip roles={roles} choice={choice} />}
            canSend
            canSubmit={canSubmit}
            sending={sending}
            onSend={() => void send()}
            placeholder="Jelaskan tugasnya…"
            sendLabel="Buat tugas"
            sendTitle={
              !choice.engineReady
                ? "Mesin ini belum punya akun yang siap — lihat Pengaturan → Akun AI"
                : !projectId
                  ? "Pilih project dulu"
                  : "Buat tugas dan langsung jalankan"
            }
            footerRight={
              <button
                type="button"
                aria-pressed={importOpen}
                onClick={() => {
                  setImportOpen((v) => !v);
                  setImportError(undefined);
                }}
                title="Impor konteks dari tautan GitHub PR/Issue atau key tugas Promag"
                className={`rounded transition-colors hover:text-ink ${importOpen ? "text-accent-ink" : ""}`}
              >
                Impor dari PR atau issue
              </button>
            }
            hint={
              sending ? (
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <SpinnerIcon className="h-3 w-3 text-accent" />
                  {phase}
                </span>
              ) : choice.switched && choice.settings
                  ? `Mesin bawaan bot ini (${ENGINE_SHORT[choice.settings.engines[choice.role] ?? "claude"]}) belum punya akun, jadi tugas ini memakai ${ENGINE_SHORT[choice.engine]}.`
                  : undefined
            }
          />
        </div>
        {/* Hanya untuk kotak yang masih kosong, supaya contoh tidak menimpa tulisan Anda. Tempatnya tetap agar kotak chat tidak bergeser. */}
        {examples.length > 0 && (
          <div
            role="group"
            aria-label="Contoh tugas"
            className={`mt-6 flex flex-wrap justify-center gap-2 ${text.trim() || sending ? "invisible" : ""}`}
          >
            {examples.map((example) => (
              <button
                key={example.label}
                type="button"
                onClick={() => {
                  choice.setRole(example.role);
                  onText(example.text);
                  input.current?.focus();
                }}
                className="rounded-full border border-line-strong px-3 py-1.5 text-xs text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                {example.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
