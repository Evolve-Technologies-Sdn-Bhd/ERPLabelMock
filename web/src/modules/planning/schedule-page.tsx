import { useUrlFilters, withParams } from "@/components/forms";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronLeft, ChevronRight, Lock, Settings2, Siren, Wand2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { DataTable, ErrorState, LoadingState, Paged, PageHeader, SearchInput, type Column } from "@/components/common";
import { StatusBadge } from "@/components/status";
import { Badge, Button, Card, Dialog, Field, Input, Select, Textarea } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { useFormError } from "@/lib/use-form-error";
import { cn, formatDate, formatDateTime, formatQty } from "@/lib/utils";
import { useAuth } from "@/stores/auth";
import { useToast } from "@/stores/toast";
import { usePlanningMutation, type Priority, type WoRow, type WoView } from "./api";
import { DeliveryCheck } from "./delivery-check";
import { localDay, shiftDay } from "./ops-api";
import type { CutDrop } from "./queue-drag";
import { hours, REASON_LABEL, useScheduleBoard, useScheduleRun, useScheduleSettings, type ScheduleOp, type ScheduleRun, type ScheduleSettings } from "./schedule-api";
import { moved, ms, Timeline, when } from "./schedule-timeline";
import { WipDialog } from "./wip-dialog";

/**
 * Planning › Machine Schedule: the applied
 * production plan as a timeline per machine, Replan and Put first.
 * Every calculation is a draft the planner reviews before applying.
 */

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit", hour12: false });
const lateText = (min: number | null) => (min ? `${hours(min)} late` : null);
const shiftText = (min: number | null) => (min === null ? "—" : min === 0 ? "No change" : `${min > 0 ? "+" : "−"}${hours(Math.abs(min))}`);

export function MachineSchedulePage() {
  return (
    <>
      <PageHeader
        title="Machine Schedule"
        description="What each machine made, runs now and runs next. Click a machine to see all its jobs, or a bar to see the progress of its Job Order."
        crumbs={[{ label: "Planning" }, { label: "Machine Schedule" }]}
      />
      <ScheduleBoard />
    </>
  );
}

function ScheduleBoard() {
  const { can } = useAuth();
  // Nothing picked = the working day of now (at 02:00 that is still yesterday's night shift).
  // In the address, so Back from a machine's jobs shows the same days.
  const url = useUrlFilters();
  const navigate = useNavigate();
  const picked = /^\d{4}-\d{2}-\d{2}$/.test(url.get("from")) ? url.get("from") : undefined;
  const days = [3, 7].includes(Number(url.get("days"))) ? Number(url.get("days")) : 1;
  const setFrom = (from?: string) => url.set({ from: from ?? "" });
  const setDays = (n: number) => url.set({ days: n === 1 ? "" : String(n) });
  const board = useScheduleBoard(picked, days);
  const from = picked ?? board.data?.range.from ?? localDay();
  const [review, setReview] = useState<string | null>(null);
  /** The draft Replan made here: leaving it undecided discards it. */
  const [planned, setPlanned] = useState<string | null>(null);
  const replan = useReplan(setPlanned);
  const [settings, setSettings] = useState(false);
  /** From its details, or a bar dropped at the front of its queue. */
  const [first, setFirst] = useState<FirstJob | null>(null);
  const [wip, setWip] = useState<string | null>(null);
  const run = board.data?.run ?? null;
  // Notifications start Replan, or open a draft or a Job Order here.
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    // Only the values this page acts on once; a journey's own values stay.
    if (!["open", "review", "wo"].some((k) => params.has(k))) return;
    if (params.get("open") === "auto" && can("planning.schedule.manage")) replan.start();
    if (params.get("review")) setReview(params.get("review"));
    if (params.get("wo")) setWip(params.get("wo"));
    setParams(withParams({ open: null, review: null, wo: null }), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const onCut = can("planning.schedule.urgent") ? (drop: CutDrop) => setFirst({ workOrderId: drop.workOrderId, woNo: drop.woNo, drop }) : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" icon={<ChevronLeft className="size-4" />} onClick={() => setFrom(shiftDay(from, -days))} aria-label="Earlier" />
        <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-40" aria-label="From" />
        <Button size="sm" icon={<ChevronRight className="size-4" />} onClick={() => setFrom(shiftDay(from, days))} aria-label="Later" />
        <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-28" aria-label="Days shown">
          <option value="1">1 day</option>
          <option value="3">3 days</option>
          <option value="7">7 days</option>
        </Select>
        {picked && (
          <Button size="sm" onClick={() => setFrom(undefined)}>
            Today
          </Button>
        )}
        <div className="flex-1" />
        {can("planning.schedule.manage") && (
          <>
            <Button icon={<Settings2 className="size-4" />} onClick={() => setSettings(true)}>
              Settings
            </Button>
            <Button variant="primary" icon={<Wand2 className="size-4" />} loading={replan.pending} onClick={replan.start}>
              Replan
            </Button>
          </>
        )}
      </div>

      {board.isPending ? (
        <LoadingState />
      ) : board.error ? (
        <ErrorState error={board.error} onRetry={() => void board.refetch()} />
      ) : (
        <>
          <RunStrip run={run} late={board.data?.late ?? []} />
          <DeliveryCheck onOpen={setWip} />
          <Timeline board={board.data!} onOpen={setWip} onMachine={(id) => navigate(`/planning/machine-schedule/${id}`)} onCut={onCut} canMove={can("shopfloor.machine.change.approve")} />
          {run && run.summary.unscheduled.length > 0 && <UnscheduledList run={run} />}
        </>
      )}

      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {planned && <ReviewDialog id={planned} discardOnLeave onClose={() => setPlanned(null)} />}
      {first && <PutFirst job={first} onClose={() => setFirst(null)} />}
      {wip && <WipDialog workOrderId={wip} runId={run?.id ?? null} interruptions={board.data?.interruptions ?? []} onOpen={setWip} onPutFirst={can("planning.schedule.urgent") ? (job) => (setWip(null), setFirst(job)) : undefined} onClose={() => setWip(null)} />}
      {review && <ReviewDialog id={review} onClose={() => setReview(null)} />}
    </div>
  );
}

export function RunStrip({ run, late }: { run: ScheduleRun | null; late: string[] }) {
  if (!run)
    return (
      <div className="rounded-md edge bg-surface p-4 text-sm text-muted">
        No schedule applied yet. Set machine speeds (Master Data › Machine) and shifts (Master Data › Shift Calendar), then press Replan.
      </div>
    );
  const s = run.summary;
  const stat = (label: string, value: ReactNode, hint?: string, title?: string) => (
    <div className="min-w-0 rounded-md edge bg-surface p-3" title={title}>
      <p className="text-xs text-muted">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {hint && <p className="truncate text-xs text-muted">{hint}</p>}
    </div>
  );
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {stat("Applied plan", run.runNo, s.automatic ? `Updated by itself · ${formatDateTime(run.decidedAt)}` : `${run.kind === "URGENT_INSERT" ? "Put first" : "Replan"} · ${formatDateTime(run.decidedAt)}${run.decidedByName ? ` · ${run.decidedByName}` : ""}`, s.automatic ? (run.reason ?? undefined) : undefined)}
      {stat("Steps planned", s.operationCount, `${s.jobCount} Job Orders · ${s.machinesUsed.length} machines`)}
      {stat("Expected late now", <span className={cn(late.length && "text-danger")}>{late.length}</span>, late.slice(0, 3).join(", ") || "All on time")}
      {stat("Not planned", <span className={cn(s.unscheduled.length && "text-warning")}>{s.unscheduled.length}</span>, s.unscheduled.length ? "See the list below" : "Every open step is planned")}
    </div>
  );
}

/** Steps of a calculated plan, checked before it is applied. The page itself shows them on the timeline only. */
function opColumns(): Column<ScheduleOp>[] {
  return [
    { key: "start", header: "Start", cell: (o) => (
        <span className="whitespace-nowrap tabular-nums">
          {formatDateTime(o.plannedStart)}
          {moved(o) && <span className="block text-xs text-muted">now expected {when(ms(o.expected!.start))}</span>}
          {o.waiting && <span className="block text-xs text-danger">can't run now</span>}
        </span>
      ) },
    { key: "end", header: "End", hideOnMobile: true, cell: (o) => <span className="whitespace-nowrap tabular-nums">{time(o.plannedEnd)}{new Date(o.plannedEnd).toDateString() !== new Date(o.plannedStart).toDateString() ? ` (${formatDate(o.plannedEnd)})` : ""}</span> },
    { key: "seq", header: "#", className: "w-10 tabular-nums", cell: (o) => o.seq },
    { key: "job", header: "Job Order", cell: (o) => <span className="font-medium whitespace-nowrap">{o.woNo}</span> },
    { key: "step", header: "Step", cell: (o) => `${o.stepSeq}. ${o.process}` },
    { key: "machine", header: "Machine", cell: (o) => <span className="whitespace-nowrap">{o.machineCode}</span> },
    { key: "qty", header: "Qty", className: "text-right", hideOnMobile: true, cell: (o) => <span className="whitespace-nowrap tabular-nums">{formatQty(o.qty)} {o.uom}</span> },
    { key: "time", header: "Time", hideOnMobile: true, cell: (o) => <span className="whitespace-nowrap">{hours(o.setupMinutes + o.runMinutes)}</span> },
    { key: "prio", header: "Priority", cell: (o) => <StatusBadge kind="priority" value={o.priority} /> },
    {
      key: "queue",
      header: "Queue",
      hideOnMobile: true,
      cell: (o) =>
        o.queue === "CUT_QUEUE" ? (
          <span title={o.cutQueue?.reason ?? undefined}>
            <Badge tone="danger">Cut queue</Badge>
          </span>
        ) : o.queue === "RESUME" ? (
          <Badge tone="info">Continues after the stop</Badge>
        ) : o.queue === "PUSHED" ? (
          <Badge tone="warning">Pushed later</Badge>
        ) : (
          <Badge tone="primary">Normal</Badge>
        ),
    },
    { key: "req", header: "Required", hideOnMobile: true, cell: (o) => formatDate(o.requiredDate) },
    { key: "kept", header: "", cell: (o) => (o.frozen ? <span title="Kept: running or inside the frozen window"><Lock className="size-4 text-muted" /></span> : null) },
  ];
}

export function UnscheduledList({ run }: { run: ScheduleRun }) {
  return (
    <Card title={`Not planned (${run.summary.unscheduled.length})`}>
      <Paged
        rows={run.summary.unscheduled}
        filters={[
          { key: "job", label: "Job Order", text: (u) => u.woNo },
          { key: "process", label: "Process", text: (u) => u.process },
          { key: "reason", label: "Reason", text: (u) => REASON_LABEL[u.reason] },
          { key: "detail", label: "Detail", text: (u) => u.detail ?? "" },
        ]}
      >{(shown) => (
      <ul className="divide-y divide-line text-sm">
        {shown.map((u) => (
          <li key={u.woProcessId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <Link to={`/planning/job-order/${u.workOrderId}`} className="font-medium text-primary hover:underline">
              {u.woNo}
            </Link>
            <span>{u.process}</span>
            <Badge tone="warning">{REASON_LABEL[u.reason]}</Badge>
            <span className="min-w-0 flex-1 text-muted">{u.detail}</span>
          </li>
        ))}
      </ul>
      )}</Paged>
    </Card>
  );
}

// ----- Dialogs -----------------------------------------------------------------

/** How every plan is calculated. Kept once, not asked at each calculation (user request 2026-12-28). */
function SettingsDialog({ onClose }: { onClose: () => void }) {
  const settings = useScheduleSettings();
  return (
    <Dialog
      open
      onClose={onClose}
      title="Schedule settings"
      description="Used by every plan: Replan, Put first and the plans the system makes by itself. Saving doesn't change the applied plan; press Replan for that."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="schedule-settings-form" disabled={!settings.data}>
            Save
          </Button>
        </>
      }
    >
      {settings.data ? <SettingsForm saved={settings.data} onClose={onClose} /> : settings.error ? <ErrorState error={settings.error} onRetry={() => void settings.refetch()} /> : <LoadingState />}
    </Dialog>
  );
}

function SettingsForm({ saved, onClose }: { saved: ScheduleSettings; onClose: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ horizonDays: String(saved.horizonDays), frozenHours: String(saved.frozenHours), finishHours: String(saved.finishHours) });
  const { field, handle } = useFormError();
  // An empty entry is not 0: the server says what to enter.
  const num = (v: string) => (v.trim() ? Number(v) : null);
  const save = usePlanningMutation(() => api.patch("/planning/schedule/settings", { horizonDays: num(form.horizonDays), frozenHours: num(form.frozenHours), finishHours: num(form.finishHours) }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending) return;
    save.mutate(undefined, { onSuccess: () => (toast.success("Schedule settings saved."), onClose()), onError: handle });
  };
  const entry = (k: keyof typeof form, label: string, hint: string, mode: "numeric" | "decimal") => (
    <Field label={label} required error={field(k)} hint={hint}>
      {(p) => <Input {...p} inputMode={mode} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />}
    </Field>
  );
  return (
    <form id="schedule-settings-form" onSubmit={submit} className="grid gap-4" noValidate>
      {entry("horizonDays", "Plan ahead (days)", "1–60 days of working time.", "numeric")}
      {entry("frozenHours", "Frozen window (hours)", "Replan keeps the machine and order of steps starting within this time. Put first still goes before them.", "decimal")}
      {entry("finishHours", "QC and packing (working hours)", "Time after the last process before a Job Order is ready. Used to decide what is late.", "decimal")}
    </form>
  );
}

/** Calculate a new draft for every open Job Order with the schedule settings. */
export function useReplan(onDone: (runId: string) => void) {
  const toast = useToast();
  const run = usePlanningMutation(() => api.post<ScheduleRun>("/planning/schedule/runs", {}));
  // Set at once, so a double click or a repeated effect makes one draft only.
  const busy = useRef(false);
  const start = () => {
    if (busy.current) return;
    busy.current = true;
    run.mutate(undefined, { onSuccess: (r) => onDone(r.id), onError: toast.error, onSettled: () => (busy.current = false) });
  };
  return { start, pending: run.isPending };
}

/** The Job Order to put first. `drop` = chosen by dragging one of its steps (with `fromCode` to another machine). */
export interface FirstJob {
  workOrderId: string;
  woNo: string;
  drop?: CutDrop;
}

/** May this Job Order be put first? It has a step that can still move, and its material is there. */
export const canPutFirst = (w: WoView) =>
  ["RELEASED", "IN_PROGRESS", "PARTIALLY_COMPLETED"].includes(w.status) &&
  w.processes.some((p) => p.status !== "COMPLETED" && p.status !== "RUNNING") &&
  !w.startBlockers.some((b) => b.code === "WAITING_FOR_MATERIAL");

/** Put a Job Order first: the reason, then the impact and the decision. Leaving discards the draft. */
export function PutFirst({ job, onClose }: { job: FirstJob; onClose: () => void }) {
  const [runId, setRunId] = useState<string | null>(null);
  return runId ? <ReviewDialog id={runId} drop={job.drop} discardOnLeave onClose={onClose} /> : <PutFirstDialog job={job} onClose={onClose} onDone={setRunId} />;
}

/** Asks only the reason; without `job` (the user journey) also which Job Order. */
export function PutFirstDialog({ onClose, onDone, job }: { onClose: () => void; onDone: (id: string) => void; job?: FirstJob }) {
  const drop = job?.drop;
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({ workOrderId: job?.workOrderId ?? "", reason: "" });
  const wos = useQuery({
    queryKey: ["planning", "wos", "urgent-pick", search],
    queryFn: () => api.list<WoRow>(`/planning/work-orders${qs({ status: "RELEASED,IN_PROGRESS,PARTIALLY_COMPLETED", q: search, pageSize: 50 })}`),
    enabled: !job,
  });
  const { field, handle } = useFormError();
  const run = usePlanningMutation(() => api.post<ScheduleRun>("/planning/schedule/urgent", { ...form, ...(drop?.fromCode && { move: { woProcessId: drop.woProcessId, machineId: drop.machineId } }) }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (run.isPending) return;
    run.mutate(undefined, { onSuccess: (r) => onDone(r.id), onError: handle });
  };
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={!job ? "Put a Job Order first" : drop?.fromCode ? `Move ${job.woNo} to ${drop.machineCode} and put it first?` : `Put ${job.woNo} first?`}
      description="It goes right after the job running now, and everything after it is planned again. A running job is never stopped. You see which Job Orders move or become late before you apply; applying also sets the Job Order to Urgent."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="urgent-form" loading={run.isPending} icon={<Siren className="size-4" />}>
            Preview impact
          </Button>
        </>
      }
    >
      <form id="urgent-form" onSubmit={submit} className="grid gap-4" noValidate>
        {drop && (
          <p className="text-sm">
            <b>{drop.woNo}</b>, {drop.process} {drop.fromCode ? `from ${drop.fromCode} to ${drop.machineCode}` : `on ${drop.machineCode}`}. All its open steps are planned first.
            {drop.fromCode && ` ${drop.process} then stays on ${drop.machineCode}: Replan does not move it. Only Change Machine does.`}
          </p>
        )}
        {job && field("workOrderId") && <p className="text-sm text-danger">{field("workOrderId")}</p>}
        {!job && (
          <>
            <SearchInput value={search} onChange={setSearch} placeholder="Search Job Order, order, Part Code" />
            <Field label="Job Order" required error={field("workOrderId")}>
              {(p) => (
                <Select {...p} value={form.workOrderId} onChange={(e) => setForm((f) => ({ ...f, workOrderId: e.target.value }))}>
                  <option value="">Choose…</option>
                  {wos.data?.data.map((w) => (
                    <option key={w.id} value={w.id}>
                      {[w.woNo, w.pjoNo !== w.woNo && w.pjoNo, w.fatherCode].filter(Boolean).join(" · ")} ({w.status.toLowerCase().replace(/_/g, " ")})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </>
        )}
        <Field label="Reason" required error={field("reason")}>
          {(p) => <Textarea {...p} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder="e.g. Customer line stopped, needs labels by tomorrow 08:00" />}
        </Field>
      </form>
    </Dialog>
  );
}

/** An empty machine can still be the slower one: say so before it is applied. */
function SlowerMachine({ move }: { move: ScheduleRun["summary"]["move"] }) {
  const from = move?.from;
  if (!move?.minutes || !from?.minutes || move.minutes <= from.minutes) return null;
  return (
    <p className="rounded-md bg-warning-soft p-3 text-sm">
      <b>{move.machineCode}</b> is slower for this job: {move.process} takes {hours(move.minutes)} there and {hours(from.minutes)} on {from.machineCode}. Speeds are set in Master Data › Machine.
    </p>
  );
}

/** Where the dropped step really goes: the scheduler takes the machine that finishes it earliest, and its earlier steps come first. */
function DropResult({ run, drop }: { run: ScheduleRun; drop: CutDrop }) {
  const ops = run.operations.filter((o) => o.woProcessId === drop.woProcessId).sort((a, b) => a.plannedStart.localeCompare(b.plannedStart));
  // A step split over two machines: the one it was dropped on.
  const op = ops.find((o) => o.machineId === drop.machineId) ?? ops[0];
  if (!op) return <p className="rounded-md bg-warning-soft p-3 text-sm">{drop.process} of {drop.woNo} can't be planned. See the reason under "Not planned".</p>;
  const elsewhere = op.machineId !== drop.machineId;
  return (
    <p className={cn("rounded-md p-3 text-sm", elsewhere ? "bg-warning-soft" : "bg-info-soft")}>
      {drop.process} of <b>{drop.woNo}</b> starts {formatDateTime(op.plannedStart)} on <b>{op.machineCode}</b> and ends {formatDateTime(op.plannedEnd)}.
      {drop.fromCode && !elsewhere && ` It moves from ${drop.fromCode} and stays on ${op.machineCode}.`}
      {elsewhere && ` You dropped it on ${drop.machineCode}, but it finishes earlier on ${op.machineCode}.`}
    </p>
  );
}

/** `discardOnLeave` = made just now with one press: leaving without a decision discards the draft, so none are left behind. */
export function ReviewDialog({ id, onClose, drop, discardOnLeave }: { id: string; onClose: () => void; drop?: CutDrop; discardOnLeave?: boolean }) {
  const { can } = useAuth();
  const toast = useToast();
  const run = useScheduleRun(id);
  const apply = usePlanningMutation(() => api.post(`/planning/schedule/runs/${id}/apply`));
  const discard = usePlanningMutation(() => api.post(`/planning/schedule/runs/${id}/discard`));
  const r = run.data;
  const mayDecide = r && (r.kind === "URGENT_INSERT" ? can("planning.schedule.urgent") && (!r.summary.move || can("shopfloor.machine.change.approve")) : can("planning.schedule.manage"));
  const s = r?.summary;
  const discardDraft = () => discard.mutate(undefined, { onSuccess: () => (toast.success(`${r!.runNo} discarded.`), onClose()), onError: toast.error });
  const leave = () => {
    if (!discardOnLeave || r?.status !== "DRAFT") return onClose();
    if (!discard.isPending && !apply.isPending) discardDraft();
  };
  return (
    <Dialog
      open
      size="xl"
      onClose={leave}
      title={r ? `${r.kind === "URGENT_INSERT" ? "Put first" : "Replan"} ${r.runNo}` : "Schedule"}
      description={r ? `Calculated ${formatDateTime(r.createdAt)}${r.createdByName ? ` by ${r.createdByName}` : ""} · plans to ${formatDateTime(r.horizonEnd)} · frozen until ${time(r.frozenUntil)}${r.reason ? ` · Reason: ${r.reason}` : ""}` : undefined}
      footer={
        r?.status === "DRAFT" && mayDecide ? (
          <>
            <Button onClick={discardDraft} loading={discard.isPending}>
              Discard
            </Button>
            <Button variant="primary" onClick={() => apply.mutate(undefined, { onSuccess: () => (toast.success(`${r.runNo} applied. Handhelds follow the new order.`), onClose()), onError: toast.error })} loading={apply.isPending}>
              Apply schedule
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      {run.isPending ? (
        <LoadingState />
      ) : run.error ? (
        <ErrorState error={run.error} onRetry={() => void run.refetch()} />
      ) : (
        // Read from the top: without it the focus goes to a choice under the tables.
        <div data-autofocus tabIndex={-1} className="space-y-4 outline-none">
          {r!.status !== "DRAFT" && <Badge tone="neutral">This run is {r!.status.toLowerCase()}</Badge>}
          {drop && <DropResult run={r!} drop={drop} />}
          {!drop && s!.move && <p className="rounded-md bg-info-soft p-3 text-sm">{s!.move.process} of the urgent Job Order moves to <b>{s!.move.machineCode}</b> and stays there.</p>}
          <SlowerMachine move={s!.move} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                ["Steps planned", s!.operationCount],
                ["Kept (running / frozen)", s!.frozenCount],
                ["Late", s!.late.length],
                ["Not planned", s!.unscheduled.length],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="rounded-lg border border-line p-3">
                <p className="text-xs text-muted">{label}</p>
                <p className="text-lg font-semibold tabular-nums">{n}</p>
              </div>
            ))}
          </div>
          {s!.impact && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">Impact on other Job Orders</h3>
              <DataTable
                columns={[
                  { key: "wo", header: "Job Order", cell: (x) => <span className={cn("font-medium", x.workOrderId === r!.urgentWorkOrderId && "text-danger")}>{x.woNo}{x.workOrderId === r!.urgentWorkOrderId ? " (urgent)" : ""}</span> },
                  { key: "req", header: "Required", cell: (x) => formatDate(x.requiredDate) },
                  { key: "before", header: "Finish before", cell: (x) => formatDateTime(x.before) },
                  { key: "after", header: "Finish after", cell: (x) => formatDateTime(x.after) },
                  { key: "shift", header: "Change", cell: (x) => <span className={cn("tabular-nums", (x.shiftMinutes ?? 0) > 0 && "text-warning", (x.shiftMinutes ?? 0) < 0 && "text-success")}>{shiftText(x.shiftMinutes)}</span> },
                  { key: "late", header: "", cell: (x) => (x.becomesLate ? <Badge tone="danger">Becomes late</Badge> : lateText(x.lateAfter) ? <Badge tone="warning">{x.lateBefore ? "Late already" : lateText(x.lateAfter)}</Badge> : null) },
                ]}
                rows={s!.impact}
                rowKey={(x) => x.workOrderId}
                empty={<p className="px-4 py-6 text-center text-sm text-muted">No other Job Order moves.</p>}
              />
            </section>
          )}
          {s!.late.length > 0 && (
            <p className="flex items-start gap-2 rounded-md bg-danger-soft p-3 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />
              <span>Finish after the required date: {s!.late.map((l) => `${l.woNo} (${lateText(l.lateMinutes)}${l.requiredDate && l.requiredDate < localDay(new Date(r!.fromAt)) ? ", the date had already passed" : ""})`).join(", ")}</span>
            </p>
          )}
          <DataTable columns={opColumns()} rows={[...r!.operations].sort((a, b) => a.plannedStart.localeCompare(b.plannedStart))} rowKey={(o) => o.id} empty={<p className="px-4 py-6 text-center text-sm text-muted">Nothing could be planned.</p>} />
          {s!.unscheduled.length > 0 && <UnscheduledList run={r!} />}
        </div>
      )}
    </Dialog>
  );
}

/** Change the priority of an open Job Order (decides its place in auto scheduling). */
export function PriorityDialog({ wo, onClose }: { wo: { id: string; woNo: string; priority: Priority }; onClose: () => void }) {
  const toast = useToast();
  const [priority, setPriority] = useState<Priority>(wo.priority);
  const [reason, setReason] = useState("");
  const { field, handle } = useFormError();
  const save = usePlanningMutation(() => api.put(`/planning/work-orders/${wo.id}/priority`, { priority, reason }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: () => (toast.success(`${wo.woNo} priority saved. Press Replan on the Machine Schedule to use it.`), onClose()), onError: handle });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Priority – ${wo.woNo}`}
      description="Auto scheduling plans higher priorities first. To move one Job Order to the front right away, use Put first."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="prio-form" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="prio-form" onSubmit={submit} className="grid gap-4" noValidate>
        <Field label="Priority" error={field("priority")}>
          {(p) => (
            <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              <option value="LOW">Low</option>
              <option value="NORMAL">Normal</option>
              <option value="HIGH">High</option>
              <option value="URGENT">Urgent</option>
            </Select>
          )}
        </Field>
        <Field label="Reason" required error={field("reason")}>{(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </form>
    </Dialog>
  );
}
