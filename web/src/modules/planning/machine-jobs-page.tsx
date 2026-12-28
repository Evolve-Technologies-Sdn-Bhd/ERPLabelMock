import { GripVertical } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { DataTable, ErrorState, PageHeader, SearchInput, type Column } from "@/components/common";
import { useUrlFilters } from "@/components/forms";
import { StatusBadge, statusLabel } from "@/components/status";
import { FilterText } from "@/components/list-filters";
import { Filter } from "@/components/table-tools";
import { Badge, Button, Input, Select } from "@/components/ui";
import { cn, formatDate, formatDateTime, formatQty } from "@/lib/utils";
import { useAuth } from "@/stores/auth";
import { PRIORITIES } from "./api";
import { DragLabel, useQueueDrag } from "./queue-drag";
import { MACHINE_JOB_FILTERS, useMachineJobs, useScheduleBoard, type MachineJob, type MachineJobFilter } from "./schedule-api";
import { PutFirst, type FirstJob } from "./schedule-page";
import { LOOK } from "./schedule-timeline";
import { WipDialog } from "./wip-dialog";

const STATUSES = [
  ["PENDING", statusLabel("process", "PENDING")],
  ["RUNNING", statusLabel("process", "RUNNING")],
  ["PAUSED", statusLabel("process", "PAUSED")],
  ["COMPLETED", statusLabel("process", "COMPLETED")],
  ["ON_HOLD", statusLabel("wo", "ON_HOLD")],
  ["CANCELLED", statusLabel("wo", "CANCELLED")],
] as const;

/**
 * Planning › Machine Schedule › one machine: every job assigned to it, on any day
 * (a page instead of a window since 2026-12-28, user request: it must hold 1000+ jobs).
 * Shows what is still to do; finished jobs only when asked for. With the permission to
 * cut the queue, a job is put first by dragging its handle to the top or pressing it.
 */
export function MachineJobsPage() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const { get, set, page } = useUrlFilters();
  const [q, show] = [get("q"), get("show")];
  const filter = Object.fromEntries(MACHINE_JOB_FILTERS.map((k) => [k, get(k)])) as Record<MachineJobFilter, string>;
  const list = useMachineJobs(id, { page, q, show, ...filter });
  const meta = list.data?.meta;
  const [wip, setWip] = useState<string | null>(null);
  const [first, setFirst] = useState<FirstJob | null>(null);

  const mayCut = can("planning.schedule.urgent");
  const putFirst = (j: MachineJob) => meta && setFirst({ workOrderId: j.workOrderId, woNo: j.woNo, drop: { workOrderId: j.workOrderId, woNo: j.woNo, woProcessId: j.id, process: j.process, machineId: id, machineCode: meta.machine.code } });
  const drag = useQueueDrag<MachineJob>(putFirst);
  const anyCut = mayCut && !!list.data?.data.some((j) => j.canPutFirst);
  const filtered = Object.values(filter).some(Boolean);

  const text = (k: MachineJobFilter, label: string, whole = false) => (
    <Filter key={k} label={label} active={!!filter[k]}>
      <FilterText label={label} whole={whole} value={filter[k]} onChange={(v) => set({ [k]: v })} />
    </Filter>
  );
  const date = (k: MachineJobFilter, label: string) => (
    <Filter key={k} label={label} active={!!filter[k]}>
      <Input type="date" value={filter[k]} onChange={(e) => set({ [k]: e.target.value })} aria-label={label} />
    </Filter>
  );
  const choice = (k: MachineJobFilter, label: string, options: readonly (readonly [string, string])[]) => (
    <Filter key={k} label={label} active={!!filter[k]}>
      <Select value={filter[k]} onChange={(e) => set({ [k]: e.target.value })} aria-label={label}>
        <option value="">All</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    </Filter>
  );

  const columns: Column<MachineJob>[] = [
    {
      key: "job",
      header: "Job Order",
      cell: (j) => (
        <span className="flex items-center gap-1">
          {mayCut && j.canPutFirst ? (
            <button type="button" onPointerDown={(e) => drag.start(e, j, id)} onClick={() => !drag.justDragged() && putFirst(j)} aria-label={`Put ${j.woNo} first`} title="Drag to the top to put it first" className="btn btn-ghost btn-sm btn-square -ml-2 shrink-0 cursor-grab text-muted">
              <GripVertical className="size-4" aria-hidden />
            </button>
          ) : (
            anyCut && <span className="-ml-2 w-8 shrink-0" aria-hidden />
          )}
          <button type="button" onClick={() => setWip(j.workOrderId)} className={cn("text-left font-medium whitespace-nowrap text-primary hover:underline", drag.active && drag.active.item.id !== j.id && "opacity-50")}>
            {j.woNo}
            <span className="block text-xs font-normal text-muted">{j.fatherCode}</span>
          </button>
        </span>
      ),
    },
    { key: "step", header: "Step", cell: (j) => <span className="whitespace-nowrap">{j.stepSeq}. {j.process}</span> },
    {
      key: "start",
      header: "Start",
      cell: (j) => (
        <span className="whitespace-nowrap tabular-nums">
          {j.start ? formatDateTime(j.start) : "Not known"}
          {!j.planned && <span className="block text-xs text-muted">not in the plan</span>}
          {j.waiting && <span className="block text-xs text-danger">can't run now</span>}
        </span>
      ),
    },
    { key: "end", header: "End", cell: (j) => <span className="whitespace-nowrap tabular-nums">{j.end ? formatDateTime(j.end) : "Not known"}</span> },
    {
      key: "qty",
      header: "Qty",
      className: "text-right",
      cell: (j) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatQty(j.qty)} {j.uom}
          {Number(j.madeQty) > 0 && <span className="block text-xs text-muted">{formatQty(j.madeQty)} made</span>}
        </span>
      ),
    },
    { key: "prio", header: "Priority", cell: (j) => <StatusBadge kind="priority" value={j.priority} /> },
    {
      key: "required",
      header: "Required",
      cell: (j) => (
        <span className={cn("whitespace-nowrap", j.late && "font-semibold text-danger")}>
          {formatDate(j.requiredDate)}
          {j.late && " (late)"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (j) => (
        <span className="flex flex-wrap gap-1">
          {j.woStatus === "ON_HOLD" || j.woStatus === "CANCELLED" ? <StatusBadge kind="wo" value={j.woStatus} /> : <StatusBadge kind="process" value={j.stepStatus} />}
          {j.open && j.queue === "CUT_QUEUE" && <Badge tone="danger">Cut queue</Badge>}
          {j.open && j.queue === "RESUME" && <Badge tone="info">{LOOK.RESUME.label}</Badge>}
        </span>
      ),
    },
  ];

  const crumbs = [{ label: "Planning" }, { label: "Machine Schedule", to: "/planning/machine-schedule" }, { label: meta?.machine.code ?? "Machine" }];
  if (list.error && !list.data)
    return (
      <>
        <PageHeader title="Jobs of a machine" crumbs={crumbs} />
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      </>
    );
  return (
    <>
      <PageHeader
        title={meta ? `Jobs on ${meta.machine.code}` : "Jobs of a machine"}
        description={meta && [meta.machine.name, `${formatQty(meta.counts.open)} still to do`, meta.counts.late > 0 && `${formatQty(meta.counts.late)} late`].filter(Boolean).join(", ")}
        crumbs={crumbs}
      />
      {anyCut && (
        <div ref={drag.zone(id)} className={cn("mb-3 rounded-md border-2 border-dashed px-3 py-3 text-sm", drag.active?.over ? "border-primary bg-primary text-primary-content" : drag.active ? "border-primary" : "border-line text-muted")}>
          <b>Put first{meta?.running ? `, after ${meta.running} running now` : ""}.</b> Drag a job here by its handle, or press the handle. You give the reason and see the impact before anything changes.
        </div>
      )}
      {drag.active && <DragLabel x={drag.active.x} y={drag.active.y} title={`${drag.active.item.woNo}, ${drag.active.item.process}`} hint={drag.active.over ? "Let go to put it first" : "Drag to the marked place at the top"} />}
      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(j) => j.id}
        loading={list.isPending}
        page={page}
        pageCount={meta?.pageCount}
        total={meta?.total}
        onPage={(p) => set({ page: String(p) })}
        toolbar={
          <>
            <SearchInput value={q} onChange={(v) => set({ q: v })} placeholder="Search Job Order, Part Code, process" />
            <Select value={show || "open"} onChange={(e) => set({ show: e.target.value === "open" ? "" : e.target.value })} className="w-52" aria-label="Jobs shown">
              <option value="open">Still to do</option>
              <option value="done">Finished or cancelled</option>
              <option value="all">All jobs</option>
            </Select>
            {text("woNo", "Job Order")}
            {text("partCode", "Part Code")}
            {text("process", "Process")}
            {date("startFrom", "Start from")}
            {date("startTo", "Start to")}
            {date("endFrom", "End from")}
            {date("endTo", "End to")}
            {text("qtyFrom", "Qty from", true)}
            {text("qtyTo", "Qty to", true)}
            {choice("priority", "Priority", PRIORITIES.map((v) => [v, statusLabel("priority", v)] as const))}
            {date("requiredFrom", "Required from")}
            {date("requiredTo", "Required to")}
            {choice("late", "Late", [["true", "Late only"]])}
            {choice("status", "Status", STATUSES)}
            {filtered && (
              <Filter label={"\u00a0"} active={false}>
                <Button variant="ghost" onClick={() => set(Object.fromEntries(MACHINE_JOB_FILTERS.map((k) => [k, ""])))}>
                  Clear filters
                </Button>
              </Filter>
            )}
          </>
        }
        empty={<p className="px-4 py-12 text-center text-sm text-muted">{q || filtered ? "No job matches your filters." : show ? "No job to show." : "Nothing left to do on this machine. Choose All jobs to see the finished ones."}</p>}
      />
      {first && <PutFirst job={first} onClose={() => setFirst(null)} />}
      {wip && <JobProgress id={wip} onOpen={setWip} onPutFirst={mayCut ? (job) => (setWip(null), setFirst(job)) : undefined} />}
    </>
  );
}

/** Progress of a Job Order, as on the timeline. The board (applied plan, cut queues) is asked for only here. */
function JobProgress({ id, onOpen, onPutFirst }: { id: string; onOpen: (id: string | null) => void; onPutFirst?: (job: FirstJob) => void }) {
  const board = useScheduleBoard(undefined, 1);
  return <WipDialog workOrderId={id} runId={board.data?.run?.id ?? null} interruptions={board.data?.interruptions ?? []} onOpen={onOpen} onPutFirst={onPutFirst} onClose={() => onOpen(null)} />;
}
