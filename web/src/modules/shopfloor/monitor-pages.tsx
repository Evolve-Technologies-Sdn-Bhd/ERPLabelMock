import { useColumnFilters } from "@/components/list-filters";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { DataTable, ErrorState, LoadingState, PageHeader, SearchInput, Tabs, type Column } from "@/components/common";
import { withParams } from "@/components/forms";
import { checkoutLabel, StatusBadge } from "@/components/status";
import { Button, Checkbox, Dialog, Field, Input, Select } from "@/components/ui";
import { api, qs } from "@/lib/api";
import { useFormError } from "@/lib/use-form-error";
import { formatDateTime, cn, formatQty } from "@/lib/utils";
import { useAuth } from "@/stores/auth";
import { useToast } from "@/stores/toast";
import { ChangeMachineDialog, type MovableStep } from "@/modules/planning/order-dialogs";
import { useMachines, usePlanningMutation, type MachineStatus } from "@/modules/planning/api";
import { DowntimeList, type OpenStop } from "./downtime";
import { ReportBreakdownDialog } from "./report-breakdown";

export interface BoardMachine {
  stop: OpenStop | null;
  id: string;
  code: string;
  name: string;
  category: { code: string; name: string };
  status: MachineStatus;
  statusChangedAt: string;
  openBreakdown: { id: string; breakdownNo: string; reason: string; status: string; reportedAt: string } | null;
  session: { id: string; sessionNo: string; woNo: string; workOrderId: string; process: string; operator: string | null; checkInAt: string; machineGood: string; machineReject: string; processGood: string; target: string; uom: string } | null;
}
export interface Breakdown {
  id: string;
  breakdownNo: string;
  machine: { id: string; code: string; name: string };
  woNo: string | null;
  workOrderId: string | null;
  reason: string;
  remarks: string | null;
  status: "OPEN" | "UNDER_MAINTENANCE" | "RESOLVED";
  reportedAt: string;
  reportedBy: string | null;
  lastConfirmedGood: string | null;
  expectedReadyAt: string | null;
  maintenanceNote: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
  downtimeMinutes: number;
}
export interface Change {
  id: string;
  workOrderId: string;
  woNo: string;
  process: string;
  from: { code: string } | null;
  to: { id: string; code: string } | null;
  prevMachineGood: string;
  prevMachineReject: string;
  outstandingQty: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedBy: string | null;
  requestedAt: string;
  decidedBy: string | null;
  decisionNote: string | null;
}

const reasonLabel = (r: string) => r.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
const minutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

interface Summary {
  machinesByStatus: Record<string, number>;
  pendingMachineChanges: number;
  activeWorkOrders: number;
}

/** Shopfloor › Machine Output Control: what every machine does now, then what it made in a period. One page, no tabs (user request 2026-12-28). */
export function MachineOutputControlPage() {
  const summary = useQuery({ queryKey: ["shopfloor", "summary"], queryFn: () => api.get<Summary>("/shopfloor/summary"), refetchInterval: 30_000 });
  const s = summary.data;
  const figures: { label: string; n: number; tone?: "danger" | "warning"; to?: string }[] = s
    ? [
        { label: "Running", n: s.machinesByStatus.RUNNING ?? 0 },
        { label: "Available", n: s.machinesByStatus.AVAILABLE ?? 0 },
        { label: "Idle (work paused)", n: s.machinesByStatus.IDLE ?? 0 },
        { label: "Breakdown / Maintenance", n: (s.machinesByStatus.BREAKDOWN ?? 0) + (s.machinesByStatus.MAINTENANCE ?? 0), tone: "danger", to: "/shopfloor/machine-downtime" },
        { label: "Machine changes waiting", n: s.pendingMachineChanges, tone: "warning", to: "/shopfloor/machine-change" },
        { label: "Active Job Orders", n: s.activeWorkOrders },
      ]
    : [];
  return (
    <>
      <PageHeader
        title="Machine Output Control"
        description="What every machine is doing now, and what it has produced."
        crumbs={[{ label: "Shopfloor" }, { label: "Machine Output Control" }]}
      />
      {s && (
        <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {figures.map(({ label, n, tone, to }) => {
            const look = cn("rounded-md edge px-3 py-2", n > 0 && tone === "danger" ? "bg-danger-fill text-on-fill" : n > 0 && tone === "warning" ? "bg-warning-fill text-on-fill" : "bg-surface");
            const body = (
              <>
                <p className="text-xs">{label}</p>
                <p className="text-2xl font-bold tabular-nums">{n}</p>
              </>
            );
            return to ? (
              <Link key={label} to={to} className={cn(look, "hover:underline")}>
                {body}
              </Link>
            ) : (
              <div key={label} className={look}>
                {body}
              </div>
            );
          })}
        </div>
      )}
      <MachineBoard />
      <h2 className="mt-8 mb-2 font-display text-lg font-semibold">Output and utilisation</h2>
      <OutputSummary />
    </>
  );
}

/** Maintenance › Machine Downtime: machines that broke down, and stops while the job stays checked in; one tab each. */
export function MachineDowntimePage() {
  const { can } = useAuth();
  const [reporting, setReporting] = useState(false);
  const [params, setParams] = useSearchParams();
  const stops = can("shopfloor.downtime.view");
  const tab = stops && params.get("tab") === "stops" ? "stops" : "breakdowns";
  const open = (id: "breakdowns" | "stops") => setParams(withParams({ tab: id === "stops" ? id : null }));
  return (
    <>
      <PageHeader
        title="Machine Downtime"
        description="Why machines were not producing: breakdowns to repair and release, and short stops during a job."
        crumbs={[{ label: "Shopfloor" }, { label: "Machine Downtime" }]}
        actions={
          can("shopfloor.breakdown.report") &&
          can("shopfloor.downtime.view") && (
            <Button variant="primary" onClick={() => setReporting(true)}>
              Report breakdown
            </Button>
          )
        }
      />
      {reporting && <ReportBreakdownDialog onClose={() => setReporting(false)} onReported={() => open("breakdowns")} />}
      {stops && (
        <Tabs
          tabs={[
            { id: "breakdowns", label: "Breakdowns" },
            { id: "stops", label: "Stops during a job" },
          ]}
          value={tab}
          onChange={open}
        />
      )}
      {tab === "stops" ? <DowntimeList /> : <Breakdowns />}
    </>
  );
}

/** Shopfloor › Check In/Check Out: every production session (Check In = start, Check Out = end). */
export function CheckInOutPage() {
  return (
    <>
      <PageHeader
        title="Check In/Check Out"
        description="Every time work started and ended on a machine, with its output. Recorded from the handheld."
        crumbs={[{ label: "Shopfloor" }, { label: "Check In/Check Out" }]}
        actions={
          <a href="/hh" target="_blank" rel="noreferrer">
            <Button>Open handheld app</Button>
          </a>
        }
      />
      <CheckInOutHistory />
    </>
  );
}

function MachineBoard() {
  const { can } = useAuth();
  const board = useQuery({ queryKey: ["shopfloor", "board"], queryFn: () => api.get<BoardMachine[]>("/shopfloor/machine-board"), refetchInterval: 15_000 });
  const [statusFor, setStatusFor] = useState<BoardMachine | null>(null);
  if (board.isPending) return <LoadingState />;
  if (board.error) return <ErrorState error={board.error} onRetry={() => void board.refetch()} />;
  if (!board.data.length) return <p className="py-10 text-center text-sm text-muted">No active machines. Add machines under Master Data › Machine.</p>;
  // Machines with something to follow get a full card; the others only a small one, so the output below stays near.
  const active = board.data.filter((m) => m.session || m.openBreakdown);
  const free = board.data.filter((m) => !m.session && !m.openBreakdown);
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">Machines now</h2>
        <span className="flex items-center gap-2 text-xs text-muted">
          Refreshes every 15 seconds
          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} onClick={() => void board.refetch()} aria-label="Refresh now" />
        </span>
      </div>
      {active.length > 0 && <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {active.map((m) => {
          const pct = m.session && Number(m.session.target) ? Math.min(100, Math.round((Number(m.session.processGood) / Number(m.session.target)) * 100)) : 0;
          return (
            <div key={m.id} className="flex min-w-0 flex-col rounded-md edge lift bg-surface p-3 sm:p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-lg leading-tight font-bold">{m.code}</p>
                  <p className="truncate text-xs text-muted">{m.name}</p>
                </div>
                <StatusBadge kind="machine" value={m.status} />
              </div>
              {m.session ? (
                <div className="mt-3 space-y-1 text-sm">
                  <p>
                    <Link to={`/planning/job-order/${m.session.workOrderId}`} className="font-medium text-primary hover:underline">
                      {m.session.woNo}
                    </Link>
                    , {m.session.process}
                  </p>
                  <p className="text-xs text-muted">
                    {m.session.operator}, since {formatDateTime(m.session.checkInAt)}
                  </p>
                  {m.stop && (
                    <p className="text-xs font-medium text-warning">
                      Stopped since {formatDateTime(m.stop.startedAt)}: {m.stop.reason}
                    </p>
                  )}
                  <p className="text-xs">
                    This machine: <span className="font-semibold tabular-nums">{formatQty(m.session.machineGood)}</span> good / {formatQty(m.session.machineReject)} reject
                  </p>
                  <p className="text-xs text-muted">
                    {formatQty(m.session.processGood)} of {formatQty(m.session.target)} {m.session.uom}
                  </p>
                  <div className="h-3 overflow-hidden rounded-sm edge bg-surface">
                    <div className="h-full bg-action" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              ) : (
                m.openBreakdown && (
                  <p className="mt-3 text-sm text-danger">
                    {reasonLabel(m.openBreakdown.reason)} since {formatDateTime(m.openBreakdown.reportedAt)} (
                    <Link to="/shopfloor/machine-downtime" className="hover:underline">
                      {m.openBreakdown.breakdownNo}
                    </Link>
                    )
                  </p>
                )
              )}
            </div>
          );
        })}
      </div>}
      {free.length > 0 && (
        <>
          <p className="mb-1.5 text-sm text-muted">No job running ({free.length})</p>
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
            {free.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-col gap-1.5 rounded-md edge bg-surface px-3 py-2">
                <div className="min-w-0">
                  <p className="font-semibold">{m.code}</p>
                  <p className="truncate text-xs text-muted" title={m.name}>{m.name}</p>
                </div>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-1">
                  <StatusBadge kind="machine" value={m.status} />
                  {can("shopfloor.machine.status") && (
                    <Button size="sm" variant="ghost" onClick={() => setStatusFor(m)} aria-label={`Set status of ${m.code}`}>
                      Set status
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {statusFor && <MachineStatusDialog machine={statusFor} onClose={() => setStatusFor(null)} />}
    </>
  );
}

export function MachineStatusDialog({ machine, onClose }: { machine: BoardMachine; onClose: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<"OFFLINE" | "MAINTENANCE" | "AVAILABLE">(machine.status === "AVAILABLE" || machine.status === "IDLE" ? "MAINTENANCE" : "AVAILABLE");
  const [note, setNote] = useState("");
  const [safety, setSafety] = useState(false);
  const { field, handle } = useFormError();
  const save = usePlanningMutation(() => api.put(`/shopfloor/machines/${machine.id}/status`, { status, note, safetyConfirmed: safety }));
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Machine status – ${machine.code}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => (toast.success("Machine status updated."), onClose()), onError: handle })}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm">
          Now: <StatusBadge kind="machine" value={machine.status} />
        </p>
        <Field label="New status">
          {(p) => (
            <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="MAINTENANCE">Maintenance (planned)</option>
              <option value="OFFLINE">Offline</option>
              <option value="AVAILABLE">Available</option>
            </Select>
          )}
        </Field>
        <Field label="Reason" required error={field("note")}>{(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {status === "AVAILABLE" && machine.status === "MAINTENANCE" && (
          <div>
            <Checkbox label="Physical inspection and safety clearance are done under the factory's procedure" checked={safety} onChange={(e) => setSafety(e.target.checked)} />
            {field("safetyConfirmed") && <p className="mt-1 text-xs text-danger">{field("safetyConfirmed")}</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function useRange() {
  const [params, setParams] = useSearchParams();
  const from = params.get("from") ?? daysAgo(7);
  const to = params.get("to") ?? today();
  const set = useCallback(
    (k: "from" | "to", v: string) =>
      setParams((prev) => {
        const n = new URLSearchParams(prev);
        n.set(k, v);
        return n;
      }),
    [setParams],
  );
  const iso = { from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59.999`).toISOString() };
  const controls = (
    <div className="flex items-center gap-2">
      <Input type="date" value={from} onChange={(e) => set("from", e.target.value)} className="sm:w-40" aria-label="From" />
      <span className="text-muted">–</span>
      <Input type="date" value={to} onChange={(e) => set("to", e.target.value)} className="sm:w-40" aria-label="To" />
    </div>
  );
  return { iso, controls };
}

interface OutputRow {
  key: string;
  label: string;
  sub: string | null;
  good: string;
  reject: string;
  entries: number;
  /** Per machine only; a machine no longer active has output but no hours. */
  hours?: MachineHours;
}
interface MachineHours {
  id: string;
  code: string;
  name: string;
  runningHours: number;
  downtimeHours: number;
  breakdowns: number;
  utilizationPct: number | null;
}

/** Output in a period; per machine also its running hours, breakdown downtime and utilisation. */
export function OutputSummary() {
  const { iso, controls } = useRange();
  const [groupBy, setGroupBy] = useState<"machine" | "workOrder" | "process" | "operator">("machine");
  const perMachine = groupBy === "machine";
  const output = useQuery({ queryKey: ["shopfloor", "output", groupBy, iso], queryFn: () => api.get<OutputRow[]>(`/shopfloor/output-summary${qs({ groupBy, ...iso })}`) });
  const hours = useQuery({
    enabled: perMachine,
    queryKey: ["shopfloor", "utilization", iso],
    queryFn: () => api.get<{ periodHours: number; basis: string; machines: MachineHours[] }>(`/shopfloor/utilization${qs(iso)}`),
  });
  const pending = output.isPending || (perMachine && hours.isPending);
  const rows = useMemo(() => {
    if (!output.data || !perMachine) return output.data;
    if (!hours.data) return undefined;
    const made = new Map(output.data.map((r) => [r.key, r]));
    const machines = hours.data.machines.map((h): OutputRow => ({ key: h.id, label: h.code, sub: h.name, good: "0", reject: "0", entries: 0, ...made.get(h.id), hours: h }));
    const listed = new Set(machines.map((m) => m.key));
    return [...machines, ...output.data.filter((r) => !listed.has(r.key))].sort((a, b) => a.label.localeCompare(b.label));
  }, [output.data, hours.data, perMachine]);
  const label = { machine: "Machine", workOrder: "Job Order", process: "Process", operator: "Operator" }[groupBy];
  const columns: Column<OutputRow>[] = [
    {
      key: "label",
      header: label,
      cell: (r) => (
        <div>
          <p className="font-medium">{r.label}</p>
          {r.sub && <p className="text-xs text-muted">{r.sub}</p>}
        </div>
      ),
    },
    { key: "good", header: "Good output", className: "text-right", cell: (r) => <span className="tabular-nums">{formatQty(r.good)}</span> },
    { key: "reject", header: "Reject", className: "text-right", cell: (r) => <span className="tabular-nums">{formatQty(r.reject)}</span> },
    {
      key: "rate",
      header: "Reject %",
      className: "text-right",
      cell: (r) => {
        const total = Number(r.good) + Number(r.reject);
        return <span className="tabular-nums">{total ? `${((Number(r.reject) / total) * 100).toFixed(1)}%` : "—"}</span>;
      },
    },
    { key: "entries", header: "Entries", hideOnMobile: true, className: "text-right", cell: (r) => r.entries },
    ...(perMachine
      ? ([
          { key: "run", header: "Running hours", className: "text-right", cell: (r) => <span className="tabular-nums">{r.hours?.runningHours ?? "—"}</span> },
          { key: "down", header: "Breakdown hours", className: "text-right", cell: (r) => <span className="tabular-nums">{r.hours?.downtimeHours ?? "—"}</span> },
          { key: "bd", header: "Breakdowns", className: "text-right", hideOnMobile: true, cell: (r) => r.hours?.breakdowns ?? "—" },
          {
            key: "u",
            header: "Utilisation",
            cell: (r) => (
              <div className="flex min-w-20 items-center gap-1.5">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-soft">
                  <div className="h-full bg-action" style={{ width: `${Math.min(100, r.hours?.utilizationPct ?? 0)}%` }} />
                </div>
                <span className="text-right text-xs tabular-nums">{r.hours?.utilizationPct == null ? "—" : `${r.hours.utilizationPct}%`}</span>
              </div>
            ),
          },
        ] satisfies Column<OutputRow>[])
      : []),
  ];
  return (
    <>
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      loading={pending}
      error={output.error ?? (perMachine ? hours.error : null)}
      onRetry={() => (void output.refetch(), perMachine && void hours.refetch())}
      toolbar={
        <>
          <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} className="sm:w-48" aria-label="Group by">
            <option value="machine">Machine-wise</option>
            <option value="workOrder">Job Order-wise</option>
            <option value="process">Process-wise</option>
            <option value="operator">Operator-wise</option>
          </Select>
          {controls}
        </>
      }
      empty={<p className="px-4 py-12 text-center text-sm text-muted">No output recorded in this period.</p>}
    />
    <p className="mt-2 text-xs text-muted">
      Output entries recorded in the period.
      {groupBy === "workOrder" && " Job Order rows add up every process."}
      {perMachine && hours.data && ` Utilisation is out of ${hours.data.periodHours} h. ${hours.data.basis}`}
    </p>
    </>
  );
}

function Breakdowns() {
  const { can, canAny } = useAuth();
  const [status, setStatus] = useState("open");
  const [page, setPage] = useState(1);
  const filters = useColumnFilters("breakdowns", () => setPage(1));
  const list = useQuery({ queryKey: ["shopfloor", "breakdowns", status, page, filters.query], queryFn: () => api.list<Breakdown>(`/shopfloor/breakdowns${qs({ page, ...filters.query, ...(status === "open" ? { open: "1" } : { status }) })}`), placeholderData: (prev) => prev });
  const [acting, setActing] = useState<{ b: Breakdown; kind: BreakdownAction } | null>(null);
  const columns: Column<Breakdown>[] = [
    {
      key: "no",
      header: "Breakdown",
      cell: (b) => (
        <div>
          <p className="font-medium whitespace-nowrap">{b.breakdownNo}</p>
          <p className="text-xs text-muted">{formatDateTime(b.reportedAt)}</p>
        </div>
      ),
    },
    { key: "m", header: "Machine", cell: (b) => b.machine.code },
    {
      key: "r",
      header: "Reason",
      cell: (b) => (
        <div>
          <p>{reasonLabel(b.reason)}</p>
          {b.remarks && <p className="text-xs text-muted">{b.remarks}</p>}
        </div>
      ),
    },
    { key: "wo", header: "Job Order", hideOnMobile: true, cell: (b) => (b.workOrderId ? <Link className="text-primary hover:underline" to={`/planning/job-order/${b.workOrderId}`}>{b.woNo}</Link> : "—") },
    { key: "down", header: "Downtime", hideOnMobile: true, cell: (b) => minutes(b.downtimeMinutes) },
    {
      key: "st",
      header: "Status",
      cell: (b) => (
        <div>
          <StatusBadge kind="breakdown" value={b.status} />
          {b.status !== "RESOLVED" && b.expectedReadyAt && <p className="mt-0.5 text-xs text-muted">Expected back {formatDateTime(b.expectedReadyAt)}</p>}
          {b.resolutionNote && <p className="mt-0.5 text-xs text-muted">{b.resolutionNote} · {b.resolvedBy}</p>}
        </div>
      ),
    },
    ...(canAny("shopfloor.breakdown.expected", "shopfloor.breakdown.repair", "shopfloor.breakdown.release")
      ? [
          {
            key: "a",
            header: "",
            className: "text-right",
            cell: (b: Breakdown) =>
              b.status === "RESOLVED" ? null : (
                <div className="flex flex-wrap justify-end gap-1">
                  {can("shopfloor.breakdown.expected") && (
                    <Button size="sm" onClick={() => setActing({ b, kind: "estimate" })}>
                      Repair time
                    </Button>
                  )}
                  {can("shopfloor.breakdown.repair") && b.status === "OPEN" && (
                    <Button size="sm" onClick={() => setActing({ b, kind: "maintenance" })}>
                      Start maintenance
                    </Button>
                  )}
                  {can("shopfloor.breakdown.release") && (
                    <Button size="sm" variant="primary" onClick={() => setActing({ b, kind: "release" })}>
                      Release machine
                    </Button>
                  )}
                </div>
              ),
          },
        ]
      : []),
  ];
  return (
    <>
      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(b) => b.id}
        page={page}
        pageCount={list.data?.meta.pageCount}
        total={list.data?.meta.total}
        onPage={setPage}
        filters={filters}
        loading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        toolbar={
          <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="sm:w-64" aria-label="Status">
            <option value="open">Open + under maintenance</option>
            <option value="RESOLVED">Resolved</option>
            <option value="">All</option>
          </Select>
        }
        empty={<p className="px-4 py-12 text-center text-sm text-muted">No breakdowns.</p>}
      />
      {acting && <BreakdownActionDialog {...acting} onClose={() => setActing(null)} />}
    </>
  );
}

type BreakdownAction = "maintenance" | "release" | "estimate";
const ACTION_TEXT: Record<BreakdownAction, { title: (code: string) => string; button: string; done: string }> = {
  maintenance: { title: (c) => `Start maintenance – ${c}`, button: "Start maintenance", done: "Machine is under maintenance." },
  release: { title: (c) => `Release ${c}`, button: "Release machine", done: "Machine released for production." },
  estimate: { title: (c) => `Repair time – ${c}`, button: "Save repair time", done: "Repair time saved. Press Replan on the Machine Schedule to use it." },
};
/** ISO time -> value of a datetime-local input (browser time). */
const localInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");

export function BreakdownActionDialog({ b, kind, onClose }: { b: Pick<Breakdown, "id" | "breakdownNo" | "reason" | "expectedReadyAt"> & { machine: { code: string } }; kind: BreakdownAction; onClose: () => void }) {
  const toast = useToast();
  const text = ACTION_TEXT[kind];
  // An expected time that has passed has to be entered again.
  const [ready, setReady] = useState(() => (b.expectedReadyAt && new Date(b.expectedReadyAt) > new Date() ? localInput(b.expectedReadyAt) : ""));
  const [note, setNote] = useState("");
  const [safety, setSafety] = useState(false);
  const { field, handle } = useFormError();
  const save = usePlanningMutation(() =>
    kind === "estimate"
      ? api.put(`/shopfloor/breakdowns/${b.id}/expected-ready`, { expectedReadyAt: ready ? new Date(ready).toISOString() : null })
      : kind === "maintenance"
        ? api.post(`/shopfloor/breakdowns/${b.id}/maintenance`, { note, expectedReadyAt: ready ? new Date(ready).toISOString() : undefined })
        : api.post(`/shopfloor/breakdowns/${b.id}/release`, { resolutionNote: note, safetyConfirmed: safety }),
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={text.title(b.machine.code)}
      description={`${b.breakdownNo}: ${reasonLabel(b.reason)}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: () => (toast.success(text.done), onClose()), onError: handle })}
          >
            {text.button}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {kind !== "estimate" && (
          <Field label={kind === "maintenance" ? "Maintenance note" : "Repair / inspection done"} required={kind === "release"} error={field("resolutionNote") ?? field("note")}>
            {(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} />}
          </Field>
        )}
        {kind !== "release" && (
          <Field label="Expected back in production" error={field("expectedReadyAt")} hint="The schedule plans on this machine from then, and compares waiting with moving the job. Leave empty if not known.">
            {(p) => <Input {...p} type="datetime-local" value={ready} onChange={(e) => setReady(e.target.value)} />}
          </Field>
        )}
        {kind === "release" && (
          <div className="rounded-lg edge bg-warning-soft p-3 text-sm">
            <Checkbox label="The physical inspection and safety clearance are done under the factory's procedure." checked={safety} onChange={(e) => setSafety(e.target.checked)} />
            <p className="mt-2 text-xs text-muted">The system records your confirmation. It does not replace the factory's machine safety procedure.</p>
            {field("safetyConfirmed") && <p className="mt-1 text-xs text-danger">{field("safetyConfirmed")}</p>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export type Candidate = MovableStep & { woNo: string; uom: string; good: string; down: boolean; started: boolean; assignedMachine: { id: string; code: string; name: string } };

/** Pick the step to move (stopped, or planned and not started), then the new machine. */
function RequestChange({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const [step, setStep] = useState<Candidate | null>(null);
  const [find, setFind] = useState("");
  const list = useQuery({ queryKey: ["shopfloor", "changes", "candidates"], queryFn: () => api.get<Candidate[]>("/shopfloor/machine-changes/candidates") });
  const rows = list.data?.filter((s) => `${s.woNo} ${s.process.name} ${s.assignedMachine.code}`.toLowerCase().includes(find.trim().toLowerCase()));
  if (step) return <ChangeMachineDialog step={step} canApprove={can("shopfloor.machine.change.approve")} why={step.down ? `${step.assignedMachine.code} is down` : ""} onClose={onClose} />;
  return (
    <Dialog open onClose={onClose} title="Which job has to move?" description="Stopped jobs and jobs planned next. A running job must be checked out first (type Machine Change).">
      {list.isPending ? (
        <LoadingState />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data.length ? (
        <p className="py-6 text-center text-sm text-muted">No job can be moved now.</p>
      ) : (
        <>
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a Job Order, process or machine" aria-label="Find a job" className="mb-2" />
        {!rows!.length && <p className="py-6 text-center text-sm text-muted">No job matches.</p>}
        <ul className="divide-y divide-line">
          {rows!.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => setStep(s)} className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2.5 text-left text-sm hover:bg-neutral-soft">
                <span className="min-w-0">
                  <span className="block font-semibold">
                    {s.woNo}, {s.process.name}
                  </span>
                  <span className="block text-muted">
                    {s.started ? `${formatQty(s.good)} ${s.uom} made, ${formatQty(s.quantities.outstanding)} left` : `Not started, ${formatQty(s.quantities.outstanding)} ${s.uom} to make`}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  {s.assignedMachine.code}
                  {s.down && <span className="block font-semibold text-danger">Machine down</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        </>
      )}
    </Dialog>
  );
}

/** Shopfloor › Machine Change: requests to move a job to another machine, and their decisions. */
export function MachineChangePage() {
  const { can } = useAuth();
  const [requesting, setRequesting] = useState(false);
  const toast = useToast();
  const [status, setStatus] = useState("PENDING");
  const [page, setPage] = useState(1);
  const filters = useColumnFilters("machineChanges", () => setPage(1));
  const list = useQuery({ queryKey: ["shopfloor", "changes", status, page, filters.query], queryFn: () => api.list<Change>(`/shopfloor/machine-changes${qs({ status, page, ...filters.query })}`), placeholderData: (prev) => prev });
  const decide = usePlanningMutation((v: { id: string; approve: boolean }) => api.post(`/shopfloor/machine-changes/${v.id}/decision`, { approve: v.approve }));
  const columns: Column<Change>[] = [
    {
      key: "wo",
      header: "Job Order",
      cell: (c) => (
        <div>
          <Link to={`/planning/job-order/${c.workOrderId}`} className="font-medium text-primary hover:underline">
            {c.woNo}
          </Link>
          <p className="text-xs text-muted">{c.process}</p>
        </div>
      ),
    },
    { key: "mv", header: "Machine", cell: (c) => `${c.from?.code ?? "—"} → ${c.to?.code ?? "—"}` },
    { key: "out", header: "Previous machine output", hideOnMobile: true, cell: (c) => `${formatQty(c.prevMachineGood)} good / ${formatQty(c.prevMachineReject)} reject` },
    { key: "os", header: "Outstanding", className: "text-right", cell: (c) => <span className="tabular-nums">{formatQty(c.outstandingQty)}</span> },
    {
      key: "why",
      header: "Reason",
      cell: (c) => (
        <div>
          <p>{c.reason}</p>
          <p className="text-xs text-muted">
            {c.requestedBy} · {formatDateTime(c.requestedAt)}
          </p>
        </div>
      ),
    },
    { key: "st", header: "Status", cell: (c) => <StatusBadge kind="change" value={c.status} /> },
    ...(can("shopfloor.machine.change.approve")
      ? [
          {
            key: "a",
            header: "",
            className: "text-right",
            cell: (c: Change) =>
              c.status === "PENDING" ? (
                <div className="flex justify-end gap-1">
                  <Button size="sm" onClick={() => decide.mutate({ id: c.id, approve: false }, { onSuccess: () => toast.success("Request rejected."), onError: toast.error })}>
                    Reject
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => decide.mutate({ id: c.id, approve: true }, { onSuccess: () => toast.success(`Approved. ${c.woNo} can start on ${c.to?.code}.`), onError: toast.error })}>
                    Approve
                  </Button>
                </div>
              ) : (
                <span className="text-xs text-muted">{c.decidedBy}</span>
              ),
          },
        ]
      : []),
  ];
  return (
    <>
    <PageHeader
      title="Machine Change"
      description="Jobs asked to move to another machine. Only what is still to be made moves."
      crumbs={[{ label: "Shopfloor" }, { label: "Machine Change" }]}
      actions={
        can("shopfloor.machine.change") && (
          <Button variant="primary" onClick={() => setRequesting(true)}>
            {can("shopfloor.machine.change.approve") ? "Change machine" : "Request machine change"}
          </Button>
        )
      }
    />
    <DataTable
      columns={columns}
      rows={list.data?.data}
      rowKey={(c) => c.id}
      page={page}
      pageCount={list.data?.meta.pageCount}
      total={list.data?.meta.total}
      onPage={setPage}
      filters={filters}
      loading={list.isPending}
      error={list.error}
      onRetry={() => void list.refetch()}
      toolbar={
        <>
          <Select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="sm:w-48" aria-label="Status">
            <option value="PENDING">Waiting approval</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="">All</option>
          </Select>
        </>
      }
      empty={<p className="px-4 py-12 text-center text-sm text-muted">No machine changes.</p>}
    />
    {requesting && <RequestChange onClose={() => setRequesting(false)} />}
    </>
  );
}

interface SessionRow {
  id: string;
  sessionNo: string;
  workOrderId: string;
  woNo: string;
  process: string;
  machine: { code: string; name: string };
  operator: string | null;
  checkInAt: string;
  checkOutAt: string | null;
  durationMinutes: number;
  status: string;
  checkOutType: string | null;
  goodQty: string;
  rejectQty: string;
  uom: string;
  remarks: string | null;
}

function CheckInOutHistory() {
  const [params, setParams] = useSearchParams();
  const page = Number(params.get("page") ?? 1);
  const q = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const machineId = params.get("machineId") ?? "";
  const machines = useMachines();
  const set = useCallback(
    (patch: Record<string, string>) =>
      setParams((prev) => {
        const n = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k);
        if (!("page" in patch)) n.delete("page");
        return n;
      }),
    [setParams],
  );
  const filters = useColumnFilters("sessions");
  const list = useQuery({
    queryKey: ["shopfloor", "sessions", page, q, status, machineId, filters.query],
    queryFn: () => api.list<SessionRow>(`/shopfloor/sessions${qs({ page, q, status, machineId, ...filters.query })}`),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });
  const columns: Column<SessionRow>[] = [
    {
      key: "s",
      header: "Session",
      cell: (s) => (
        <div>
          <p className="font-medium whitespace-nowrap">{s.sessionNo}</p>
          <p className="text-xs text-muted">{s.operator}</p>
        </div>
      ),
    },
    {
      key: "wo",
      header: "Job Order / Process",
      cell: (s) => (
        <div>
          <Link to={`/planning/job-order/${s.workOrderId}`} className="font-medium text-primary hover:underline">
            {s.woNo}
          </Link>
          <p className="text-xs text-muted">{s.process}</p>
        </div>
      ),
    },
    { key: "m", header: "Machine", cell: (s) => s.machine.code },
    {
      key: "t",
      header: "Check In → Check Out",
      hideOnMobile: true,
      cell: (s) => (
        <div className="text-xs whitespace-nowrap">
          <p>{formatDateTime(s.checkInAt)}</p>
          <p className="text-muted">{s.checkOutAt ? `${formatDateTime(s.checkOutAt)} · ${minutes(s.durationMinutes)} worked` : `running, ${minutes(s.durationMinutes)} worked`}</p>
        </div>
      ),
    },
    { key: "g", header: "Good", className: "text-right", cell: (s) => <span className="tabular-nums">{formatQty(s.goodQty)}</span> },
    { key: "r", header: "Reject", className: "text-right", cell: (s) => <span className="tabular-nums">{formatQty(s.rejectQty)}</span> },
    {
      key: "st",
      header: "Status",
      cell: (s) => (
        <div>
          <StatusBadge kind="session" value={s.status} />
          {s.checkOutType && <p className="mt-0.5 text-xs text-muted">{checkoutLabel(s.checkOutType)}</p>}
        </div>
      ),
    },
  ];
  return (
    <>
      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(s) => s.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        page={page}
        pageCount={list.data?.meta.pageCount}
        total={list.data?.meta.total}
        onPage={(p) => set({ page: String(p) })}
        filters={filters}
        toolbar={
          <>
            <SearchInput value={q} onChange={(v) => set({ q: v })} placeholder="Session or Job Order no." />
            <Select value={machineId} onChange={(e) => set({ machineId: e.target.value })} className="sm:w-44" aria-label="Machine">
              <option value="">All machines</option>
              {machines.data?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.code}
                </option>
              ))}
            </Select>
            <Select value={status} onChange={(e) => set({ status: e.target.value })} className="sm:w-44" aria-label="Status">
              <option value="">All sessions</option>
              {["RUNNING", "COMPLETED", "PAUSED", "CLOSED", "TRANSFERRED", "BREAKDOWN"].map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0) + s.slice(1).toLowerCase()}
                </option>
              ))}
            </Select>
          </>
        }
        empty={<p className="px-4 py-12 text-center text-sm text-muted">No sessions yet. Operators Check In with the handheld app.</p>}
      />
    </>
  );
}

