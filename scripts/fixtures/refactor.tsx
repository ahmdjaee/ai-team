/** Fixture lokal untuk check:refactor-ui; tidak masuk entry point aplikasi. */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { AutonomyMode, EvidenceItem, RoleInfo, TaskListItem } from "../../web/api.ts";
import { InboxPage } from "../../web/components/InboxPage.tsx";
import { ComposerCard } from "../../web/components/ChatComposer.tsx";
import { EvidenceGallery, EvidenceHeader, useEvidenceView } from "../../web/components/report/EvidenceGallery.tsx";
import { ModeChip } from "../../web/components/thread/ModeChip.tsx";
import { OwnerMessage } from "../../web/components/thread/ThreadMessages.tsx";
import { useTaskReadState } from "../../web/hooks/useTaskReadState.ts";
import type { ComposerAttachment } from "../../web/components/composer/types.ts";


const roles = [
  { id: "qa", title: "QA", blurb: "Pengujian" },
  { id: "engineer", title: "Engineer", blurb: "Implementasi" },
].map(role => ({ ...role, model: "test", effort: "high", engine: "claude", producesReport: true, usesBrowser: false })) as RoleInfo[];
const sample = (id: string, status: TaskListItem["status"], offset: number): TaskListItem => ({
  id, title: id, status, projectId: "p", role: "engineer",
  createdAt: new Date(Date.now() - 100_000).toISOString(),
  updatedAt: new Date(Date.now() + offset).toISOString(),
  assignments: [], costUsd: 0, assetCount: 0, hasReport: false,
});
const initial = [sample("Chat lama", "done", -2000), sample("Balasan baru", "needs_review", -1000)];
const evidence: EvidenceItem[] = [{ name: "shot.png", findings: ["F-1"], via: "mention" }];

function Fixture() {
  const [tasks, setTasks] = useState(initial);
  const location = useLocation();
  const navigate = useNavigate();
  const selected = location.pathname.startsWith("/tasks/") ? decodeURIComponent(location.pathname.split("/")[2]!) : undefined;
  const { seenTasks } = useTaskReadState(tasks, selected, true);
  const [text, setText] = useState("");
  const [sent, setSent] = useState("");
  const [mention, setMention] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [mode, setMode] = useState<AutonomyMode>("auto");
  const view = useEvidenceView();

  return <>
    <div id="inbox" className="h-[400px]">
      <InboxPage tasks={tasks} projects={[]} seenTasks={seenTasks} />
    </div>
    <output id="route">{location.pathname}</output>
    <button onClick={() => navigate("/inbox")}>Kembali ke inbox</button>
    <button onClick={() => setTasks(items => items.map(t => t.id === "Balasan baru" ? { ...t, updatedAt: new Date(Date.now() + 5000).toISOString() } : t))}>Balasan berikutnya</button>
    <div id="composer">
      <ComposerCard roles={roles} text={text} onText={setText} onMention={setMention}
        attachments={attachments} onAddFiles={files => setAttachments(files.map(file => ({ key: file.name, name: file.name, image: false, state: "ready" })))}
        onRemoveAttachment={key => setAttachments(items => items.filter(item => item.key !== key))}
        canSend canSubmit={text.trim().length > 0} onSend={() => { setSent(text); setText(""); }}
        placeholder="Pesan uji" />
      <output id="sent">{sent}</output>
      <output id="mention">{mention}</output>
      <output id="attachments">{attachments.length}</output>
    </div>
    <div id="mode"><ModeChip mode={mode} onChange={setMode} /></div>
    <div id="evidence">
      <EvidenceHeader title="Bukti uji" view={view} />
      <EvidenceGallery taskId="T-1" items={evidence} mode={view.mode} />
    </div>
    <OwnerMessage taskId="T-1" text="Pesan dengan lampiran" attachments={["notes.txt", "shot.png"]} />
  </>;
}
createRoot(document.getElementById("root")!).render(<MemoryRouter initialEntries={["/inbox"]}><Fixture /></MemoryRouter>);
