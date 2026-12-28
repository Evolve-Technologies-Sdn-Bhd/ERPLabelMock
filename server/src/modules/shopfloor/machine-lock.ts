import type { Machine, WorkOrder, WorkOrderProcess } from "../../generated/prisma/client";
import type { DbOrTx } from "../../lib/prisma";
import type { CardSpec } from "../bom/product.service";

/**
 * Which machine a Job Order step belongs to (user request 2026-12-09). Any
 * other machine needs an approved machine change:
 *   1. started, confirmed by the planner at release (2026-12-28), or moved by a
 *      machine change -> that machine
 *   2. in the applied plan -> the machine(s) planned for it
 *   3. otherwise -> the machines ticked on the Master Card, else any machine of
 *      its category (none = any machine that can do the process)
 * Split production (authorised by a supervisor) lifts the lock.
 */

export interface CardLike {
  spec: unknown;
  routine: { steps: { seq: number; processId: string }[] } | null;
}

/**
 * Where the Master Card runs a step: the machines ticked on it (user request
 * 2026-12-28), else its category. A Job Order with a changed route keeps it by process.
 */
export interface CardMachines {
  categoryId: string | null;
  /** Empty = nothing ticked. */
  machineIds: string[];
}
export function cardMachines(card: CardLike | null, seq: number, processId: string): CardMachines {
  const steps = card?.routine?.steps ?? [];
  const step = steps.find((s) => s.seq === seq && s.processId === processId) ?? steps.find((s) => s.processId === processId);
  const d = step && (card!.spec as CardSpec | null)?.processDetail?.find((x) => x.seq === step.seq);
  return { categoryId: d?.machineCategoryId || null, machineIds: d?.defaultMachineIds ?? (d?.defaultMachineId ? [d.defaultMachineId] : []) };
}

/** One rule for the schedule, the order and the shop floor. */
export const onCard = (rule: CardMachines, m: { id: string; categoryId?: string }) => (rule.machineIds.length ? rule.machineIds.includes(m.id) : !rule.categoryId || m.categoryId === rule.categoryId);

export async function stepCardMachines(db: DbOrTx, pjoId: string, step: Pick<WorkOrderProcess, "seq" | "processId">) {
  const pjo = await db.productionJobOrder.findUnique({ where: { id: pjoId }, select: { masterCardRevision: { select: { spec: true, routine: { select: { steps: { select: { seq: true, processId: true } } } } } } } });
  return cardMachines(pjo?.masterCardRevision ?? null, step.seq, step.processId);
}

/** Machines of each step in the applied plan, first planned first. */
export async function plannedMachines(db: DbOrTx, woProcessIds: string[]) {
  const out = new Map<string, { id: string; code: string; name: string; status: Machine["status"] }[]>();
  const run = woProcessIds.length ? await db.scheduleRun.findFirst({ where: { status: "APPLIED" }, orderBy: { decidedAt: "desc" }, select: { id: true } }) : null;
  if (!run) return out;
  const ops = await db.scheduleOperation.findMany({ where: { runId: run.id, woProcessId: { in: woProcessIds } }, orderBy: { plannedStart: "asc" }, select: { woProcessId: true, machineId: true } });
  const machines = new Map((await db.machine.findMany({ where: { id: { in: ops.map((o) => o.machineId) } }, select: { id: true, code: true, name: true, status: true } })).map((m) => [m.id, m]));
  for (const o of ops) out.set(o.woProcessId, [...(out.get(o.woProcessId) ?? []), machines.get(o.machineId)!]);
  return out;
}

/** Why this step may not start on this machine without an approved machine change (null = it may). */
export async function lockedElsewhere(db: DbOrTx, wo: Pick<WorkOrder, "pjoId">, step: WorkOrderProcess, machine: Pick<Machine, "id" | "categoryId" | "code">, process: string) {
  if (step.allowSplit) return null;
  if (step.assignedMachineId) {
    if (step.assignedMachineId === machine.id) return null;
    const m = await db.machine.findUniqueOrThrow({ where: { id: step.assignedMachineId }, select: { code: true } });
    return { code: "ASSIGNED_ELSEWHERE", message: `${process} ${step.startedAt ? "was started on" : "is assigned to"} ${m.code}. Running it on ${machine.code} needs an approved machine change.` };
  }
  const planned = (await plannedMachines(db, [step.id])).get(step.id);
  if (planned) return planned.some((m) => m.id === machine.id) ? null : { code: "PLANNED_ELSEWHERE", message: `${process} is planned on ${planned.map((m) => m.code).join(" and ")}. Running it on ${machine.code} needs an approved machine change.` };
  const card = await stepCardMachines(db, wo.pjoId, step);
  if (onCard(card, machine)) return null;
  if (card.machineIds.length) {
    const ticked = await db.machine.findMany({ where: { id: { in: card.machineIds } }, orderBy: { code: "asc" }, select: { code: true } });
    return { code: "NOT_ON_CARD", message: `The Master Card runs ${process} on ${ticked.map((m) => m.code).join(", ")}. Running it on ${machine.code} needs an approved machine change.` };
  }
  const category = await db.machineCategory.findUnique({ where: { id: card.categoryId! }, select: { name: true } });
  return { code: "OTHER_CATEGORY", message: `The Master Card runs ${process} on ${category?.name ?? "another machine category"}. Running it on ${machine.code} needs an approved machine change.` };
}
