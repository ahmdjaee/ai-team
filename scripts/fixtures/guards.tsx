/**
 * Fixture kedua untuk check:refactor-ui: tab di ruang sempit, bagian yang gagal dimuat, editor Markdown yang ditempeli
 * teks, dan sidebar yang dilipat. Tidak masuk entry point aplikasi.
 */
import { lazy, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import type { ProjectInfo } from "../../web/api.ts";
import { LazyView } from "../../web/components/LazyView.tsx";
import { MarkdownEditor, type EditorView } from "../../web/components/MarkdownEditor.tsx";
import { PageHeader } from "../../web/components/PageHeader.tsx";
import { Sidebar } from "../../web/components/Sidebar.tsx";
import { TabBar } from "../../web/components/TabBar.tsx";
import { taskTabs } from "../../web/lib/task-header.ts";

const MEMO = "## Catatan tim\n\n- [2026-12-29] (T-147) lihat nama_berkas_x.ts\n\nisi\n";
const Broken = lazy(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/Settings-lama.js")));
const project = { id: "p", name: "Toko Online", workspaceDir: "/tmp/p", taskCount: 0, waitingCount: 0, reviewCount: 0, costUsd: 0 } as ProjectInfo;
const none = () => undefined;

function Fixture() {
  const [width, setWidth] = useState(1000);
  const [tab, setTab] = useState<string>("work");
  const [broken, setBroken] = useState(false);
  const [view, setView] = useState<EditorView>("editor");
  const [saved, setSaved] = useState(MEMO);
  const [collapsed, setCollapsed] = useState(false);
  const [newTasks, setNewTasks] = useState(0);
  return (
    <>
      <div id="tabs" style={{ width }}>
        <PageHeader
          title="Uji alur login sampai dasbor tampil dengan judul yang cukup panjang"
          meta="T-147"
          tabs={<TabBar ariaLabel="Tampilan tugas" tabs={taskTabs({ live: true, assets: 3, docs: 2, notes: true, diffFiles: 12 })} value={tab as never} onChange={setTab} />}
          actions={<button>Tanya</button>}
        />
      </div>
      <button onClick={() => setWidth(420)}>Sempitkan</button>
      <button onClick={() => setWidth(1000)}>Lebarkan</button>
      <output id="tab">{tab}</output>

      <button onClick={() => setBroken(true)}>Buka bagian rusak</button>
      <div id="lazy">{broken && <LazyView fallback="Memuat…"><Broken /></LazyView>}</div>

      <div id="editor">
        <MarkdownEditor ariaLabel="Memori uji" value={saved} view={view} onView={setView} onSave={async (text) => { setSaved(text); return text; }} />
      </div>
      <output id="saved">{saved}</output>

      <div id="sidebar" style={{ height: 500, display: "flex" }}>
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((value) => !value)}
          pathname="/"
          seenTasks={{ baseline: 0, byId: {} }}
          tasks={[]}
          projects={[project]}
          activeProject={project}
          hubProject={project}
          filterProject="p"
          filterRole=""
          statusTab="all"
          workspaceDir="/tmp/p"
          theme="light"
          inboxUnreadCount={0}
          activeCount={0}
          onNewTask={() => setNewTasks((count) => count + 1)}
          onOpenPalette={none}
          onNavigatePage={none}
          onSelectProject={none}
          onCreateProject={none}
          onSelectTask={none}
          onFilterRole={none}
          onSelectStatusTab={none}
          onCycleTheme={none}
        />
      </div>
      <output id="new-tasks">{newTasks}</output>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<MemoryRouter><Fixture /></MemoryRouter>);
