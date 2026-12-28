import { onCard } from "../shopfloor/machine-lock";
import { dayRange } from "../../lib/day";
import { consume, type WorkWindow } from "./calendar.rules";

/**
 * Finite-capacity forward scheduling (pure, no database).
 *
 * 0. A Job Order waiting for material is left out until it is ready; the next one takes its place.
 * 1. Kept operations go first, in their old order: steps running now (on
 *    their machine, from now), cut queues that stop a running step (the urgent
 *    step, then the rest of the stopped one with a new setup) and steps of the
 *    applied plan inside the frozen window. Only a cut queue the planner chose
 *    interrupts a running step.
 * 2. Every other open route step is dispatched job by job in this order:
 *    the urgent Job Order (cut queue) → priority (URGENT, HIGH, NORMAL, LOW)
 *    → required date (earliest first, none last) → release time → Job Order no.
 *    Each step starts after the previous step ends, on the eligible machine
 *    that finishes it earliest (a step already worked on stays on its machine).
 *    A later job may fill idle time between two others when it fits whole, so
 *    a job placed earlier in the order is never pushed back by a later one.
 *    A broken machine with an expected repair time counts from that time; a step
 *    that was on it then goes where it ends first: waiting or another machine.
 *    Two Job Orders never use the same die (processes marked "uses die") at the
 *    same time.
 *    Supervisor authorisations on the step are followed:
 *    - partial transfer: it may start once the previous step gives output (the
 *      latest of its machines), and ends no earlier than it, so it never runs dry;
 *    - split production: a second machine takes a share at the job's turn in
 *      the order, sized so both end together, when that finishes earlier.
 * 3. Late = last step + QC and packing time (working hours) after the end of the
 *    required date.
 * 4. Duration = setup + quantity ÷ (rate × efficiency), in working time only.
 */

export type Priority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export const PRIORITY_RANK: Record<Priority, number> = { URGENT: 3, HIGH: 2, NORMAL: 1, LOW: 0 };

export interface RateDef {
  rate: number;
  ratePer: "MINUTE" | "HOUR";
  rateUom: string;
  setupMinutes: number;
  efficiencyPct: number;
}

export interface MachineInput {
  id: string;
  code: string;
  categoryId?: string;
  /** Active and not in breakdown / maintenance / offline. */
  available: boolean;
  /** Broken down, expected back at this time (`available` is then true). */
  availableFrom?: Date | null;
  processIds: string[];
  /** Rates by process id. */
  rates: Map<string, RateDef>;
}

export interface StepInput {
  woProcessId: string;
  seq: number;
  processId: string;
  processName: string;
  completed: boolean;
  /** Quantity still to make on this step, in the Job Order unit. */
  remainingQty: number;
  /** Machine of the session running now. */
  runningMachineId: string | null;
  /** Every machine running the step now, when it is split over several. */
  runningMachineIds?: string[];
  allowSplit?: boolean;
  /** Die the step needs (its process uses the die of the Master Card). */
  dieId?: string | null;
  allowPartialTransfer?: boolean;
  /** Machine the step already worked on (paused / partial). */
  assignedMachineId: string | null;
  /** Machine category from the Master Card (none = any machine that can do the process). */
  category?: { id: string; code: string } | null;
  /** Machines ticked on the Master Card; they go before the category (empty = none ticked). */
  machineIds?: string[];
  /** Not started, and its machine was confirmed at release or by a machine change: a plan never moves it. */
  locked?: boolean;
}

/** Machines a step may be planned on: available, able to do the process, and ticked on the Master Card (nothing ticked: in its category). */
export const machinesFor = (machines: MachineInput[], step: Pick<StepInput, "processId" | "category" | "machineIds">) =>
  machines.filter((m) => m.available && m.processIds.includes(step.processId) && onCard({ machineIds: step.machineIds ?? [], categoryId: step.category?.id ?? null }, m));

export interface JobInput {
  workOrderId: string;
  woNo: string;
  priority: Priority;
  /** Required date of the order (day key) or null. */
  requiredDate: string | null;
  releasedAt: Date | null;
  uom: string;
  /** Millimetres of web per unit (from the Master Card die spec), for PCS → metres. */
  webMmPerUnit: number | null;
  /** The planner released it with a later start date: it does not start before (a started job goes on). */
  notBefore?: Date | null;
  /** Can't start for want of material: not planned, with this reason. */
  waitingFor?: string | null;
  steps: StepInput[];
}

/** Operation of the applied plan inside the frozen window. */
export interface KeptOp {
  woProcessId: string;
  machineId: string;
  start: Date;
}

/** A running (or already stopped) step that makes way for an urgent step on its machine. */
export interface InterruptInput {
  woProcessId: string;
  urgentWoProcessId: string;
  machineId: string;
  /** Where the stopped step continues (same machine = pause). */
  resumeMachineId: string;
  /** The step still runs and is to be stopped now. */
  stopping: boolean;
}

export interface ScheduleInput {
  now: Date;
  windows: WorkWindow[];
  machines: MachineInput[];
  jobs: JobInput[];
  kept: KeptOp[];
  /** Newest first. */
  interrupts?: InterruptInput[];
  urgentWorkOrderId?: string | null;
  /** Working minutes for QC and packing after the last step. */
  finishMinutes?: number;
  /** Forecast: nobody changes a machine, so a step waits for the one it was started on. */
  stay?: boolean;
}

export interface PlannedOp {
  workOrderId: string;
  woProcessId: string;
  machineId: string;
  seq: number;
  start: Date;
  end: Date;
  setupMinutes: number;
  runMinutes: number;
  qty: number;
  uom: string;
  frozen: boolean;
}

export type UnscheduledReason = "NO_MACHINE" | "NO_RATE" | "UNIT_MISMATCH" | "BEYOND_HORIZON" | "PREVIOUS_STEP" | "WAITING_FOR_MATERIAL";

export interface Unscheduled {
  workOrderId: string;
  woNo: string;
  woProcessId: string;
  process: string;
  reason: UnscheduledReason;
  detail: string;
}

export interface JobPlan {
  workOrderId: string;
  woNo: string;
  priority: Priority;
  requiredDate: string | null;
  /** End of the last open step, null when a step could not be scheduled. */
  plannedEnd: Date | null;
  /** plannedEnd plus QC and packing. */
  readyAt: Date | null;
  /** Minutes after the end of the required date (0 = on time), null = unknown. */
  lateMinutes: number | null;
}

export interface ScheduleResult {
  operations: PlannedOp[];
  unscheduled: Unscheduled[];
  jobs: JobPlan[];
}

const LENGTH_UOMS = new Set(["M", "RM"]);

/** Quantity in the rate's unit, or null when it can't be converted. */
export function qtyInRateUnit(qty: number, jobUom: string, rateUom: string, webMmPerUnit: number | null): number | null {
  const from = jobUom.toUpperCase();
  const to = rateUom.toUpperCase();
  if (from === to || (LENGTH_UOMS.has(from) && LENGTH_UOMS.has(to))) return qty;
  if (from === "PCS" && LENGTH_UOMS.has(to) && webMmPerUnit && webMmPerUnit > 0) return (qty * webMmPerUnit) / 1000;
  return null;
}

/** Run minutes (without setup) for a quantity already in the rate unit. */
export function runMinutes(qty: number, rate: RateDef) {
  const perMinute = (rate.ratePer === "HOUR" ? rate.rate / 60 : rate.rate) * (rate.efficiencyPct / 100);
  if (perMinute <= 0) return null;
  return Math.ceil(qty / perMinute);
}

/** Setup and run of what is left of a step on a machine, or null when its speed can't be used. */
export function stepMinutes(machine: MachineInput, job: Pick<JobInput, "uom" | "webMmPerUnit">, step: Pick<StepInput, "processId" | "remainingQty">): number | null {
  const rate = machine.rates.get(step.processId);
  if (!rate) return null;
  const qty = qtyInRateUnit(step.remainingQty, job.uom, rate.rateUom, job.webMmPerUnit);
  const run = qty === null ? null : runMinutes(qty, rate);
  return run === null ? null : rate.setupMinutes + run;
}

/** Dispatch order (urgent Job Order first). */
export function dispatchOrder(jobs: JobInput[], urgentWorkOrderId?: string | null) {
  return [...jobs].sort(
    (a, b) =>
      Number(b.workOrderId === urgentWorkOrderId) - Number(a.workOrderId === urgentWorkOrderId) ||
      PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] ||
      (a.requiredDate ?? "9999").localeCompare(b.requiredDate ?? "9999") ||
      (a.releasedAt?.getTime() ?? Infinity) - (b.releasedAt?.getTime() ?? Infinity) ||
      a.woNo.localeCompare(b.woNo),
  );
}

/** When a job that ends production at `end` is ready to deliver, and how many minutes late that is. */
export function delivery(windows: WorkWindow[], finishMinutes: number, end: Date, requiredDate: string | null) {
  const readyAt = finishMinutes ? (consume(windows, end, finishMinutes)?.end ?? new Date(end.getTime() + finishMinutes * 60_000)) : end;
  const due = requiredDate ? dayRange(requiredDate).end : null;
  return { readyAt, lateMinutes: due ? Math.max(0, Math.round((readyAt.getTime() - due.getTime()) / 60_000)) : null };
}

/**
 * Busy time of one machine or die, as sorted blocks that never touch. Looking a
 * time up is a binary search, so a plan of 1000+ jobs stays quick: going through
 * every operation for every try blocked the server for minutes.
 */
class BusyTime {
  private blocks: { start: number; end: number }[] = [];
  constructor(ops: Iterable<PlannedOp> = []) {
    for (const o of ops) this.add(o);
  }
  /** End of the last operation. */
  get lastEnd() {
    return this.blocks[this.blocks.length - 1]?.end ?? -Infinity;
  }
  /** Index of the first block that ends after a time (or at it). */
  private after(t: number, orAt = false) {
    let [lo, hi] = [0, this.blocks.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const end = this.blocks[mid]!.end;
      if (orAt ? end < t : end <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  add(op: { start: Date; end: Date }) {
    let [start, end] = [op.start.getTime(), op.end.getTime()];
    const i = this.after(start, true);
    let n = i;
    for (; n < this.blocks.length && this.blocks[n]!.start <= end; n++) {
      start = Math.min(start, this.blocks[n]!.start);
      end = Math.max(end, this.blocks[n]!.end);
    }
    this.blocks.splice(i, n - i, { start, end });
  }
  /** When the busy time inside a slot is over, or null when the slot is free. */
  clash(slot: { start: Date; end: Date }) {
    const end = slot.end.getTime();
    let over: number | null = null;
    for (let i = this.after(slot.start.getTime()); i < this.blocks.length && this.blocks[i]!.start < end; i++) over = this.blocks[i]!.end;
    return over;
  }
  /** Past the gaps that are too short for the minutes even without a break. */
  skip(t: number, minutes: number) {
    // 2 ms: ends are rounded to whole milliseconds.
    const need = minutes * 60_000 - 2;
    for (let i = this.after(t); i < this.blocks.length && this.blocks[i]!.start - t < need; i++) t = this.blocks[i]!.end;
    return t;
  }
}

const pushTo = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

export function buildSchedule(input: ScheduleInput): ScheduleResult {
  const { now, windows } = input;
  const machines = new Map(input.machines.map((m) => [m.id, m]));
  const ops: PlannedOp[] = [];
  const unscheduled: Unscheduled[] = [];
  const stepEnd = new Map<string, Date>(); // woProcessId -> end
  const failed = new Set<string>(); // woProcessIds not scheduled
  const openSteps = new Map(input.jobs.map((j) => [j, [...j.steps].sort((a, b) => a.seq - b.seq).filter((s) => !s.completed && s.remainingQty > 0)]));
  const open = (j: JobInput) => openSteps.get(j)!;
  const all = dispatchOrder(input.jobs, input.urgentWorkOrderId);
  const jobs = all.filter((j) => !j.waitingFor);
  for (const j of all) {
    const first = j.waitingFor && open(j)[0];
    if (first) unscheduled.push({ workOrderId: j.workOrderId, woNo: j.woNo, woProcessId: first.woProcessId, process: first.processName, reason: "WAITING_FOR_MATERIAL", detail: j.waitingFor! });
  }

  const dieOf = new Map(input.jobs.flatMap((j) => j.steps.map((s) => [s.woProcessId, s.dieId ?? null] as const)));
  // The operations again by step, machine and die, and the busy time of the last two (kept by `book`).
  const opsOfStep = new Map<string, PlannedOp[]>();
  const opsOnMachine = new Map<string, PlannedOp[]>();
  const opsOnDie = new Map<string, PlannedOp[]>();
  const machineBusy = new Map<string, BusyTime>();
  const dieBusy = new Map<string, BusyTime>();
  const NEVER = new BusyTime();
  /** Kept operations queue up in their old order; dispatched ones may fill idle time before them. */
  let dispatching = false;
  /** First working time on the machine (with its die free) that fits the minutes in one go. */
  const slotOn = (machineId: string, step: StepInput, from: number, minutes: number, running = false) => {
    const mine = machineBusy.get(machineId) ?? NEVER;
    const die = running ? null : dieOf.get(step.woProcessId);
    if (!running) from = Math.max(from, machines.get(machineId)?.availableFrom?.getTime() ?? 0);
    // The same step on two machines (authorised split) has its own second die.
    const dies = !die ? NEVER : opsOfStep.has(step.woProcessId) ? new BusyTime(opsOnDie.get(die)?.filter((o) => o.woProcessId !== step.woProcessId)) : (dieBusy.get(die) ?? NEVER);
    let t = dispatching ? from : Math.max(from, mine.lastEnd);
    for (;;) {
      t = dies.skip(mine.skip(t, minutes), minutes);
      const s = consume(windows, new Date(t), minutes);
      if (!s) return null;
      const over = Math.max(mine.clash(s) ?? -Infinity, dies.clash(s) ?? -Infinity);
      if (over === -Infinity) return s;
      t = over;
    }
  };

  /** When a step may start; `until` = it can't end before the previous step does. */
  interface Ready {
    from: Date;
    until?: Date;
  }
  const isOp = (x: PlannedOp | Unscheduled): x is PlannedOp => "start" in x;
  /** The operation on one machine (nothing is booked yet), or why it can't be planned there. */
  const fit = (job: JobInput, step: StepInput, machineId: string, ready: Ready, frozen: boolean, withSetup: boolean, stepQty = step.remainingQty, running = false): PlannedOp | Unscheduled => {
    const m = machines.get(machineId);
    const rate = m?.rates.get(step.processId);
    const fail = (reason: UnscheduledReason, detail: string): Unscheduled => ({ workOrderId: job.workOrderId, woNo: job.woNo, woProcessId: step.woProcessId, process: step.processName, reason, detail });
    if (!m || !rate) return fail("NO_RATE", `No speed for ${step.processName} on ${m?.code ?? "the machine"}`);
    const qty = qtyInRateUnit(stepQty, job.uom, rate.rateUom, job.webMmPerUnit);
    if (qty === null) return fail("UNIT_MISMATCH", `${m.code} speed is in ${rate.rateUom}; the Job Order is in ${job.uom}${job.uom.toUpperCase() === "PCS" ? " (Master Card has no die feed length / UPS)" : ""}`);
    const run = runMinutes(qty, rate);
    if (run === null) return fail("NO_RATE", `Speed of ${m.code} for ${step.processName} is zero`);
    const setup = withSetup ? rate.setupMinutes : 0;
    let from = Math.max(ready.from.getTime(), now.getTime());
    const at = (t: number) => slotOn(machineId, step, t, setup + run, running);
    let slot = at(from);
    if (slot && ready.until && slot.end < ready.until) {
      // Faster than the previous step: start later, so it doesn't run out of work.
      let late = ready.until.getTime();
      while (late - from > 60_000) {
        const mid = Math.round((from + late) / 2);
        const s = at(mid);
        if (s && s.end < ready.until) from = mid;
        else late = mid;
      }
      slot = at(late);
    }
    if (!slot) return fail("BEYOND_HORIZON", `Doesn't fit in the working time of the horizon on ${m.code}`);
    return { workOrderId: job.workOrderId, woProcessId: step.woProcessId, machineId, seq: 0, start: slot.start, end: slot.end, setupMinutes: setup, runMinutes: run, qty: stepQty, uom: job.uom, frozen };
  };
  const book = (op: PlannedOp) => {
    ops.push(op);
    pushTo(opsOfStep, op.woProcessId, op);
    pushTo(opsOnMachine, op.machineId, op);
    if (!machineBusy.has(op.machineId)) machineBusy.set(op.machineId, new BusyTime());
    machineBusy.get(op.machineId)!.add(op);
    const die = dieOf.get(op.woProcessId);
    if (die) {
      pushTo(opsOnDie, die, op);
      if (!dieBusy.has(die)) dieBusy.set(die, new BusyTime());
      dieBusy.get(die)!.add(op);
    }
    const end = stepEnd.get(op.woProcessId);
    if (!end || op.end > end) stepEnd.set(op.woProcessId, op.end);
  };
  const place = (job: JobInput, step: StepInput, machineId: string, ready: Ready, frozen: boolean, withSetup: boolean): Unscheduled | null => {
    const x = fit(job, step, machineId, ready, frozen, withSetup);
    if (!isOp(x)) return x;
    book(x);
    return null;
  };
  const readyAt = (job: JobInput, step: StepInput): Ready => {
    const prev = open(job).filter((s) => s.seq < step.seq);
    const end = prev.reduce((t, s) => (stepEnd.get(s.woProcessId)! > t ? stepEnd.get(s.woProcessId)! : t), job.notBefore && job.notBefore > now ? job.notBefore : now);
    const before = prev.length ? (opsOfStep.get(prev[prev.length - 1]!.woProcessId) ?? []) : [];
    if (!step.allowPartialTransfer || !before.length) return { from: end };
    const output = before.map((o) => (consume(windows, o.start, o.setupMinutes)?.end ?? o.end).getTime());
    return { from: new Date(Math.max(...output)), until: end };
  };
  /** Part of a quantity: whole units stay whole. */
  const share = (qty: number, part: number) => (Number.isInteger(qty) ? Math.round(qty * part) : Math.round(qty * part * 10_000) / 10_000);

  /** A step running now: from now on its machine(s), sharing what is left by speed. */
  const placeRunning = (job: JobInput, step: StepInput): Unscheduled | null => {
    const ids = step.runningMachineIds?.length ? step.runningMachineIds : [step.runningMachineId!];
    const tries = ids.map((id) => fit(job, step, id, { from: now }, true, false, step.remainingQty, true));
    const whole = tries.filter(isOp);
    if (!whole.length) return tries.find((x) => !isOp(x)) as Unscheduled;
    const speed = whole.reduce((t, o) => t + 1 / Math.max(1, o.runMinutes), 0);
    const until = readyAt(job, step);
    const prevEnd = until.until ?? until.from;
    let left = step.remainingQty;
    whole.forEach((o, i) => {
      const qty = i === whole.length - 1 ? left : Math.min(left, share(step.remainingQty, 1 / Math.max(1, o.runMinutes) / speed));
      left -= qty;
      if (qty <= 0) return;
      const op = fit(job, step, o.machineId, { from: now }, true, false, qty, true);
      // It can't finish before the step that feeds it.
      if (isOp(op)) book(op.end < prevEnd ? { ...op, end: prevEnd } : op);
    });
    return null;
  };

  /** Split production: give part of a planned step to a second machine when both then end earlier. */
  const addSecondMachine = (job: JobInput, step: StepInput) => {
    const mine = opsOfStep.get(step.woProcessId) ?? [];
    if (!step.allowSplit || mine.length !== 1 || (step.runningMachineIds?.length ?? 0) > 1 || inCutQueue.has(step.woProcessId)) return;
    const first = mine[0]!;
    const ready = readyAt(job, step);
    const total = first.qty;
    const firstWith = (qty: number) => {
      const rate = machines.get(first.machineId)!.rates.get(step.processId)!;
      const run = runMinutes(qtyInRateUnit(qty, job.uom, rate.rateUom, job.webMmPerUnit)!, rate)!;
      return { qty, run, end: consume(windows, first.start, first.setupMinutes + run)!.end };
    };
    let best: { second: PlannedOp; keep: ReturnType<typeof firstWith>; end: Date } | null = null;
    for (const m of machinesFor(input.machines, step)) {
      if (m.id === first.machineId) continue;
      let [lo, hi] = [0, 1];
      for (let i = 0; i < 20; i++) {
        const part = (lo + hi) / 2;
        const qty = share(total, part);
        const second = qty > 0 ? fit(job, step, m.id, { from: ready.from }, first.frozen, true, qty) : null;
        if (second && !isOp(second)) {
          if (second.reason !== "BEYOND_HORIZON") break;
          hi = part;
          continue;
        }
        const keep = firstWith(total - qty);
        if (second && qty < total) {
          const end = second.end > keep.end ? second.end : keep.end;
          if (end < (best?.end ?? first.end) && (!ready.until || end >= ready.until)) best = { second, keep, end };
        }
        if (!second || second.end < keep.end) lo = part;
        else hi = part;
      }
    }
    if (!best) return;
    Object.assign(first, { qty: Math.round(best.keep.qty * 10_000) / 10_000, runMinutes: best.keep.run, end: best.keep.end });
    stepEnd.set(step.woProcessId, best.keep.end);
    // It became shorter: its busy time is worked out again.
    machineBusy.set(first.machineId, new BusyTime(opsOnMachine.get(first.machineId)));
    const die = dieOf.get(step.woProcessId);
    if (die) dieBusy.set(die, new BusyTime(opsOnDie.get(die)));
    // The second machine isn't running yet, so its part is not "kept".
    book({ ...best.second, frozen: false });
  };

  // 1. Kept operations: running now, cut queues, then the frozen part of the plan.
  const interrupts = input.interrupts ?? [];
  const inCutQueue = new Set(interrupts.flatMap((i) => [i.woProcessId, i.urgentWoProcessId]));
  const stopping = new Set(interrupts.filter((i) => i.stopping).map((i) => i.woProcessId));
  const keptStart = new Map(input.kept.map((k) => [k.woProcessId, k]));
  // A broken machine keeps its queue only in a forecast; a new plan compares the machines again.
  const keepsWork = (machineId: string) => {
    const m = machines.get(machineId);
    return !!m?.available && (!m.availableFrom || !!input.stay);
  };
  /** Check In is only possible on the machine the step belongs to. */
  const bound = (step: StepInput) => (!!input.stay || !!step.locked) && !!step.assignedMachineId && !step.allowSplit;
  const keptSteps: { job: JobInput; step: StepInput; machineId: string; order: number; running: boolean }[] = [];
  for (const job of jobs) {
    for (const step of open(job)) {
      if (stopping.has(step.woProcessId)) continue;
      if (step.runningMachineId) keptSteps.push({ job, step, machineId: step.runningMachineId, order: now.getTime(), running: true });
      else if (keptStart.has(step.woProcessId) && keepsWork(keptStart.get(step.woProcessId)!.machineId) && (!bound(step) || step.assignedMachineId === keptStart.get(step.woProcessId)!.machineId)) {
        const k = keptStart.get(step.woProcessId)!;
        keptSteps.push({ job, step, machineId: k.machineId, order: k.start.getTime(), running: false });
      }
    }
  }
  keptSteps.sort((a, b) => Number(b.running) - Number(a.running) || a.order - b.order || a.step.seq - b.step.seq);
  const keptIds = new Set<string>();
  const keep = (k: (typeof keptSteps)[number]) => {
    const prev = open(k.job).filter((s) => s.seq < k.step.seq);
    // A frozen step waits for its earlier steps; if they aren't kept too, it is re-dispatched instead.
    if (!k.running && prev.some((s) => !stepEnd.has(s.woProcessId))) return;
    const err = k.running ? placeRunning(k.job, k.step) : place(k.job, k.step, k.machineId, readyAt(k.job, k.step), true, true);
    if (err) {
      unscheduled.push(err);
      failed.add(k.step.woProcessId);
    }
    keptIds.add(k.step.woProcessId);
  };
  keptSteps.filter((k) => k.running).forEach(keep);

  // Cut queues: the urgent steps first (newest cut first: when C cut B and B
  // cut A, the machine runs C, B, A), then the stopped steps – paused, then moved.
  const stepOf = new Map(jobs.flatMap((job) => open(job).map((step) => [step.woProcessId, { job, step }] as const)));
  const resumeOn = new Map([...interrupts].reverse().map((i) => [i.woProcessId, i.resumeMachineId]));
  const keepOn = (woProcessId: string, machineId: string) => {
    const x = stepOf.get(woProcessId);
    if (!x || keptIds.has(woProcessId) || !keepsWork(machineId)) return;
    const prev = open(x.job).filter((s) => s.seq < x.step.seq);
    if (prev.some((s) => !stepEnd.has(s.woProcessId))) return;
    // Not placeable here: the normal dispatch finds a place or reports why.
    if (!place(x.job, x.step, machineId, readyAt(x.job, x.step), false, true)) keptIds.add(woProcessId);
  };
  for (const i of interrupts) {
    // An urgent step that was itself stopped or moved follows its own machine.
    const own = resumeOn.get(i.urgentWoProcessId) ?? stepOf.get(i.urgentWoProcessId)?.step.assignedMachineId;
    keepOn(i.urgentWoProcessId, own ?? i.machineId);
  }
  for (const i of interrupts) if (i.resumeMachineId === i.machineId) keepOn(i.woProcessId, i.resumeMachineId);
  for (const i of interrupts) if (i.resumeMachineId !== i.machineId) keepOn(i.woProcessId, i.resumeMachineId);

  keptSteps.filter((k) => !k.running && !keptIds.has(k.step.woProcessId)).forEach(keep);

  // 2. Dispatch everything else.
  dispatching = true;
  for (const job of jobs) {
    let blocked = false;
    for (const step of open(job)) {
      if (keptIds.has(step.woProcessId)) {
        if (failed.has(step.woProcessId)) blocked = true;
        else addSecondMachine(job, step);
        continue;
      }
      if (blocked) {
        unscheduled.push({ workOrderId: job.workOrderId, woNo: job.woNo, woProcessId: step.woProcessId, process: step.processName, reason: "PREVIOUS_STEP", detail: "An earlier step could not be scheduled" });
        continue;
      }
      // A step that already has a machine (started, or moved by a person) stays there, whatever its category.
      const pinned = step.assignedMachineId ? machinesFor(input.machines, { processId: step.processId }).filter((m) => m.id === step.assignedMachineId) : [];
      // Its machine is being repaired: wait for it or move, whichever ends first.
      const candidates = bound(step) || (pinned.length && !pinned[0]!.availableFrom) ? pinned : [...pinned, ...machinesFor(input.machines, step).filter((m) => m.id !== pinned[0]?.id)];
      if (!candidates.length) {
        unscheduled.push({ workOrderId: job.workOrderId, woNo: job.woNo, woProcessId: step.woProcessId, process: step.processName, reason: "NO_MACHINE", detail: bound(step) ? `${step.locked ? "Its machine" : "The machine it was started on"} can't be used now` : step.machineIds?.length ? `No machine ticked on the Master Card can do ${step.processName} now` : step.category ? `No available machine in category ${step.category.code} can do ${step.processName}` : `No available machine can do ${step.processName}` });
        blocked = true;
        continue;
      }
      // Try each candidate, keep the earliest finish.
      const ready = readyAt(job, step);
      let best: PlannedOp | null = null;
      let lastErr: Unscheduled | null = null;
      for (const m of candidates) {
        const x = fit(job, step, m.id, ready, false, true);
        if (isOp(x)) {
          if (!best || x.end < best.end) best = x;
        } else if (!lastErr || x.reason !== "NO_RATE") lastErr = x;
      }
      if (!best) {
        unscheduled.push(lastErr!);
        blocked = true;
        continue;
      }
      book(best);
      addSecondMachine(job, step);
    }
  }

  // Machine sequence numbers.
  for (const list of opsOnMachine.values()) list.sort((a, b) => a.start.getTime() - b.start.getTime()).forEach((op, i) => (op.seq = i + 1));

  const badJobs = new Set(unscheduled.map((u) => u.workOrderId));
  const endsOf = new Map<string, number[]>();
  for (const o of ops) pushTo(endsOf, o.workOrderId, o.end.getTime());
  const jobPlans: JobPlan[] = all.map((job) => {
    const ends = endsOf.get(job.workOrderId) ?? [];
    const plannedEnd = badJobs.has(job.workOrderId) || !ends.length ? null : new Date(Math.max(...ends));
    return {
      workOrderId: job.workOrderId,
      woNo: job.woNo,
      priority: job.priority,
      requiredDate: job.requiredDate,
      plannedEnd,
      ...(plannedEnd ? delivery(windows, input.finishMinutes ?? 0, plannedEnd, job.requiredDate) : { readyAt: null, lateMinutes: null }),
    };
  });
  return { operations: ops, unscheduled, jobs: jobPlans };
}

export interface JobImpact {
  workOrderId: string;
  woNo: string;
  priority: Priority;
  requiredDate: string | null;
  before: Date | null;
  after: Date | null;
  /** Minutes later (+) or earlier (−) than before. */
  shiftMinutes: number | null;
  lateBefore: number | null;
  lateAfter: number | null;
  /** On time before, late now. */
  becomesLate: boolean;
}

/** Effect of a new plan on each Job Order's finish. `before` = the finish expected now without it, never the planned times (they can be in the past). */
export function compareJobs(before: Map<string, Date | null>, after: JobPlan[], windows: WorkWindow[] = [], finishMinutes = 0): JobImpact[] {
  return after.map((j) => {
    const prev = before.get(j.workOrderId) ?? null;
    const lateBefore = prev ? delivery(windows, finishMinutes, prev, j.requiredDate).lateMinutes : null;
    return {
      workOrderId: j.workOrderId,
      woNo: j.woNo,
      priority: j.priority,
      requiredDate: j.requiredDate,
      before: prev,
      after: j.plannedEnd,
      shiftMinutes: prev && j.plannedEnd ? Math.round((j.plannedEnd.getTime() - prev.getTime()) / 60_000) : null,
      lateBefore,
      lateAfter: j.lateMinutes,
      becomesLate: lateBefore === 0 && (j.lateMinutes ?? 0) > 0,
    };
  });
}
