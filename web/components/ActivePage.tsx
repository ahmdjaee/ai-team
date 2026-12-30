import { useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useEngines } from "../accounts.ts";
import { deriveActivity, formatElapsed } from "../activity.ts";
import { STATUS_LABEL, STATUS_STYLE, api, type EngineInfo, type ProjectInfo, type Slots, type TaskListItem } from "../api.ts";
import { activeTabContent, groupActiveTasks, slotIndicator, type ActiveTab } from "../lib/active.ts";
import { useNow } from "../lib/clock.ts";
import { ENGINE_SHORT, modelName } from "../lib/engines.ts";
import { taskPath } from "../lib/paths.ts";
import { roleCodeOf, roleShortOf, roleToneOf } from "../lib/role-presentation.ts";
import { useTaskThread } from "../useTaskThread.ts";
import { Button } from "./Button.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { RelativeTime } from "./RelativeTime.tsx";
import { TabBar } from "./TabBar.tsx";

const EMPTY: Record<ActiveTab, string> = {
  running: "Tidak ada agen yang sedang berjalan saat ini.",
  attention: "Tidak ada agen yang menunggu Anda.",
  queued: "Antrean kosong.",
};

/**
 * Halaman Sedang berjalan (`/active`): semua agen aktif, yang menunggu pemilik, dan antrean lintas project,
 * lengkap dengan kapasitas slot agen dan pintasan ke Live / Kerja.
 */
export function ActivePage({
  tasks,
  projects,
  slots,
  onChanged,
}: {
  tasks: TaskListItem[];
  projects: ProjectInfo[];
  slots?: Slots;
  onChanged: () => void;
}) {
  const [tab, setTab] = useState<ActiveTab>("running");
  const { engines } = useEngines();
  const projectsMap = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const groups = useMemo(() => groupActiveTasks(tasks), [tasks]);
  const { main, next } = activeTabContent(groups, tab);
  const indicator = slots && slotIndicator(slots);

  const row = (task: TaskListItem) => (
    <AgentRow key={task.id} task={task} project={projectsMap.get(task.projectId)} engines={engines} onChanged={onChanged} />
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Sedang berjalan"
        meta={
          indicator && (
            <div className="hidden items-baseline gap-3 @xl:flex">
              <span className="flex items-center gap-1 self-center" aria-hidden="true">
                {indicator.bars.map((used, index) => (
                  <span key={index} className={`h-1 w-3.5 rounded-full ${used ? "bg-accent" : "bg-line-strong"}`} />
                ))}
              </span>
              <span className="tabular-nums">{indicator.label}</span>
            </div>
          )
        }
        tabs={
          <TabBar
            ariaLabel="Saringan agen"
            tabs={[
              { id: "running", label: "Berjalan", count: groups.running.length },
              { id: "attention", label: "Butuh Anda", count: groups.attention.length },
              { id: "queued", label: "Antre", count: groups.queued.length },
            ]}
            value={tab}
            onChange={setTab}
          />
        }
      />

      <div className="@container min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-8">
        {main.length === 0 ? <p className="py-16 text-center text-sm text-faint">{EMPTY[tab]}</p> : main.map(row)}
        {next.length > 0 && (
          <section className="pt-8">
            <h2 className="pb-1 text-[11px] font-medium text-muted">Berikutnya</h2>
            {next.map(row)}
          </section>
        )}
      </div>
    </div>
  );
}

function AgentRow({ task, project, engines, onChanged }: {
  task: TaskListItem;
  project?: ProjectInfo;
  engines?: EngineInfo[];
  onChanged: () => void;
}) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const tone = roleToneOf(task.role);
  const latest = task.assignments.at(-1);
  const engine = latest?.engine ?? "claude";
  const model = modelName(engines?.find((item) => item.id === engine)?.models, latest?.model) ?? ENGINE_SHORT[engine];
  const running = task.status === "running";
  const open = () => navigate(taskPath(task.id, "work", search));
  const stop = () => void api.interrupt(task.id).then(onChanged);

  const details: ReactNode[] = [task.id, roleShortOf(task.role)];
  if (project) details.push(<span title={project.workspaceDir}>{project.name}</span>);
  if (running) {
    details.push(model);
    if (task.assetCount > 0) details.push(`${task.assetCount} bukti`);
    if (task.costUsd > 0) details.push(`$${task.costUsd.toFixed(4)}`);
  } else if (task.status === "waiting") {
    details.push(<>menunggu keputusan Anda · <RelativeTime value={task.updatedAt} /></>);
  } else {
    details.push("menunggu giliran slot / kunci workspace");
  }

  return (
    <div className="flex min-h-[72px] flex-wrap items-center gap-x-4 gap-y-2 border-b border-line py-3.5">
      <span
        aria-hidden="true"
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10.5px] font-semibold ${tone.surface} ${tone.ink}`}
      >
        {roleCodeOf(task.role)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={open}
            title={task.title}
            className={`min-w-0 truncate rounded-sm text-left text-[13px] text-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent/40 ${running ? "font-semibold" : ""}`}
          >
            {task.title}
          </button>
          {running && task.live && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-tag-red-ink">
              <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-live-dot" />
              live browser
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-[11px] text-faint">
          {details.map((detail, index) => (
            <span key={index}>
              {index > 0 && " · "}
              {detail}
            </span>
          ))}
        </p>
      </div>

      {running && <RunningStep taskId={task.id} savedPercent={latest?.context?.percentage} />}

      <div className="flex shrink-0 items-center gap-2">
        {running && (
          <>
            {task.live ? (
              <Button variant="secondary" size="xs" className="min-w-16" onClick={() => navigate(taskPath(task.id, "live", search))}>
                Tonton
              </Button>
            ) : (
              <Button variant="secondary" size="xs" className="min-w-16" onClick={open}>
                Buka
              </Button>
            )}
            <Button variant="ghost" size="xs" onClick={stop}>
              Hentikan
            </Button>
          </>
        )}
        {task.status === "waiting" && (
          <>
            <StatusTag task={task} />
            <Button size="xs" onClick={open}>
              Tinjau persetujuan
            </Button>
          </>
        )}
        {task.status === "queued" && (
          <>
            <StatusTag task={task} />
            <Button variant="ghost" size="xs" onClick={stop}>
              Batalkan
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function StatusTag({ task }: { task: TaskListItem }) {
  return (
    <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[task.status]}`}>
      {STATUS_LABEL[task.status]}
    </span>
  );
}

/**
 * Langkah yang sedang dilakukan, lama giliran, dan pemakaian konteks satu agen. Daftar tugas tidak memuat langkahnya,
 * jadi baris yang berjalan menyimak event tugasnya sendiri; jumlahnya dibatasi slot agen. Dipisah dari barisnya supaya
 * teks yang mengalir hanya merender ulang bagian ini.
 */
function RunningStep({ taskId, savedPercent }: { taskId: string; savedPercent?: number }) {
  const { events, status, streaming, context } = useTaskThread(taskId, 0);
  const activity = deriveActivity({ status, streaming: streaming.text.length > 0, events });
  const percent = context?.percentage ?? savedPercent;
  return (
    // Di wadah sempit bagian ini turun ke baris kedua, di bawah judul.
    <div className="order-last flex min-w-0 basis-full items-center gap-4 pl-12 @4xl:order-none @4xl:flex-1 @4xl:basis-0 @4xl:pl-0">
      <span className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted">
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full border-2 border-accent" />
        <span className="truncate" title={activity?.label}>
          {activity?.label ?? "Agen sedang bekerja"}
        </span>
      </span>
      {activity?.since && <Elapsed since={activity.since} />}
      {percent !== undefined && (
        <span className="w-20 shrink-0 text-right text-[11px] tabular-nums text-faint">{Math.round(percent)}% konteks</span>
      )}
    </div>
  );
}

function Elapsed({ since }: { since: string }) {
  const now = useNow(true);
  return <span className="shrink-0 text-xs tabular-nums text-ink">{formatElapsed(now - Date.parse(since))}</span>;
}
