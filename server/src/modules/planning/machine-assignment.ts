import { z } from "zod";
import type { WorkOrder } from "../../generated/prisma/client";
import { errors } from "../../lib/errors";
import type { Db, DbOrTx, Tx } from "../../lib/prisma";
import { recordAudit } from "../audit/audit.service";
import { cardMachines, onCard, plannedMachines } from "../shopfloor/machine-lock";
import type { Actor } from "./orders.service";

/**
 * Machine of each process of a Production Job Order (user request 2026-12-28).
 * A draft gets one from the estimate as soon as Sales sends it, or the planner
 * chooses one (`pjo_machines`). Release confirms them on the job
 * (`assignedMachineId`); after that only a machine change or a cut queue on
 * another machine moves a process.
 */
export const machineChoices = z.array(z.object({ seq: z.number().int().min(1), machineId: z.uuid() })).max(30);
export type MachineChoice = z.infer<typeof machineChoices>[number];

const MACHINE = { id: true, code: true, name: true, status: true } as const;
export interface PjoStep {
  seq: number;
  processId: string;
  process: string;
  /** Machine category of the Master Card; none on the card = the categories that can do the process. */
  categories: { code: string; name: string }[];
  /** Machines the Master Card allows: the ticked ones, else its category. */
  available: { id: string; code: string; name: string; status: string; hasSpeed: boolean }[];
  /** More than one only when the step is split over machines. */
  assigned: { id: string; code: string; name: string; status: string }[];
  /** Chosen by the planner (draft). */
  chosen: boolean;
  /** Confirmed: a plan does not move it. */
  locked: boolean;
}

/** Master Card revision each order runs from: a draft takes the released one at its release (`freezeFor()`), so it counts already. */
export async function usedCards(db: DbOrTx, pjos: { id: string; bomId: string; status: string; kind: string; masterCardRevisionId: string | null }[]) {
  const live = pjos.filter((p) => p.status === "DRAFT" && p.kind !== "SAMPLE");
  const released = new Map(
    (live.length ? await db.masterCardRevision.findMany({ where: { status: "RELEASED", product: { bomId: { in: live.map((p) => p.bomId) } } }, select: { id: true, product: { select: { bomId: true } } } }) : []).map((c) => [c.product.bomId, c.id]),
  );
  return new Map(pjos.flatMap((p) => {
    const id = (live.includes(p) && released.get(p.bomId)) || p.masterCardRevisionId;
    return id ? [[p.id, id] as const] : [];
  }));
}

/** The processes of each order with their machines. Older orders split into several jobs have none here. */
export async function pjoMachines(db: DbOrTx, pjoIds: string[]): Promise<Map<string, PjoStep[]>> {
  const pjos = pjoIds.length
    ? await db.productionJobOrder.findMany({
        where: { id: { in: pjoIds }, splitJobs: false },
        select: {
          id: true, bomId: true, status: true, kind: true, masterCardRevisionId: true,
          machines: { select: { seq: true, processId: true, chosenById: true, machine: { select: MACHINE } } },
          workOrders: { select: { processes: { orderBy: { seq: "asc" }, select: { id: true, seq: true, processId: true, allowSplit: true, assignedMachineId: true, process: { select: { name: true } } } } } },
        },
      })
    : [];
  if (!pjos.length) return new Map();
  const cardOf = await usedCards(db, pjos);
  const [cards, machines, planned] = await Promise.all([
    db.masterCardRevision.findMany({ where: { id: { in: [...new Set(cardOf.values())] } }, select: { id: true, spec: true, routine: { select: { status: true, steps: { orderBy: { seq: "asc" }, select: { seq: true, processId: true, process: { select: { name: true } } } } } } } }),
    db.machine.findMany({ orderBy: { code: "asc" }, select: { ...MACHINE, isActive: true, categoryId: true, category: { select: { status: true, processes: { select: { processId: true } } } }, processRates: { select: { processId: true } } } }),
    plannedMachines(db, pjos.flatMap((p) => p.workOrders.flatMap((w) => w.processes.map((s) => s.id)))),
  ]);
  const categoryById = new Map((await db.machineCategory.findMany({ select: { id: true, code: true, name: true } })).map((c) => [c.id, c]));
  const cardById = new Map(cards.map((c) => [c.id, c]));
  const machineById = new Map(machines.map((m) => [m.id, m]));
  const view = ({ id, code, name, status }: { id: string; code: string; name: string; status: string }) => ({ id, code, name, status });
  return new Map(
    pjos.map((p): readonly [string, PjoStep[]] => {
      const card = cardById.get(cardOf.get(p.id) ?? "") ?? null;
      const available = (seq: number, processId: string) => {
        const rule = cardMachines(card, seq, processId);
        return machines
          .filter((m) => m.isActive && m.category.status === "ACTIVE" && m.category.processes.some((x) => x.processId === processId) && onCard(rule, m))
          .map((m) => ({ ...view(m), hasSpeed: m.processRates.some((r) => r.processId === processId) }));
      };
      const categories = (seq: number, processId: string) => {
        const { categoryId } = cardMachines(card, seq, processId);
        const ids = new Set(available(seq, processId).map((m) => m.id));
        const found = categoryId ? [categoryById.get(categoryId)] : machines.filter((m) => ids.has(m.id)).map((m) => categoryById.get(m.categoryId));
        return [...new Set(found)].flatMap((c) => (c ? [{ code: c.code, name: c.name }] : []));
      };
      const job = p.workOrders[0];
      if (job)
        return [
          p.id,
          job.processes.map((s) => {
            const own = s.assignedMachineId ? machineById.get(s.assignedMachineId) : undefined;
            const plan = (own && !s.allowSplit ? [] : (planned.get(s.id) ?? [])).filter((m) => m.id !== own?.id);
            return { seq: s.seq, processId: s.processId, process: s.process.name, categories: categories(s.seq, s.processId), available: available(s.seq, s.processId), assigned: [...(own ? [own] : []), ...plan].map(view), chosen: false, locked: !!own };
          }),
        ];
      const steps = card?.routine?.status === "ACTIVE" ? card.routine.steps : [];
      return [
        p.id,
        steps.map((s) => {
          const list = available(s.seq, s.processId);
          const row = p.machines.find((m) => m.seq === s.seq && m.processId === s.processId && list.some((x) => x.id === m.machine.id));
          return { seq: s.seq, processId: s.processId, process: s.process.name, categories: categories(s.seq, s.processId), available: list, assigned: row ? [view(row.machine)] : [], chosen: !!row?.chosenById, locked: false };
        }),
      ];
    }),
  );
}

/** Open orders with a process that is assigned to / may run on a machine. */
export async function pjosWithMachine(db: DbOrTx, by: { assigned?: string; available?: string }) {
  const open = await db.productionJobOrder.findMany({ where: { status: { in: ["DRAFT", "RELEASED"] }, splitJobs: false }, select: { id: true } });
  const steps = await pjoMachines(db, open.map((p) => p.id));
  return [...steps].filter(([, list]) => (!by.assigned || list.some((s) => s.assigned.some((m) => m.id === by.assigned))) && (!by.available || list.some((s) => s.available.some((m) => m.id === by.available)))).map(([id]) => id);
}

/** Keep the machines an estimate found. The planner's choice stays while the process may still run there. */
export async function saveAssigned(db: Db, pjoId: string, found: { seq: number; processId: string; machineId: string }[]) {
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM production_job_orders WHERE id = ${pjoId} FOR UPDATE`;
    const pjo = await tx.productionJobOrder.findUnique({ where: { id: pjoId }, select: { status: true } });
    // Released or cancelled while the estimate was worked out.
    if (pjo?.status !== "DRAFT") return;
    const chosen = ((await pjoMachines(tx, [pjoId])).get(pjoId) ?? []).filter((s) => s.chosen).map((s) => s.seq);
    await tx.pjoMachine.deleteMany({ where: { pjoId, seq: { notIn: chosen } } });
    const rows = found.filter((f) => !chosen.includes(f.seq));
    if (rows.length) await tx.pjoMachine.createMany({ data: rows.map((f) => ({ pjoId, ...f })) });
  });
}

function pick(step: PjoStep | undefined, machineId: string, path: string) {
  const m = step?.available.find((x) => x.id === machineId);
  if (!m) throw errors.validation([{ path, message: step ? `Choose a machine the Master Card allows for ${step.process}` : "This process is not part of the order" }]);
  return m;
}

/** The planner's machines for a draft order; null = let the estimate choose again. */
export async function assignMachines(tx: Tx, a: Actor, id: string, choices: { seq: number; machineId: string | null }[]) {
  await tx.$queryRaw`SELECT id FROM production_job_orders WHERE id = ${id} FOR UPDATE`;
  const pjo = await tx.productionJobOrder.findUnique({ where: { id }, select: { pjoNo: true, status: true } });
  if (!pjo) throw errors.notFound("Production Job Order");
  if (pjo.status !== "DRAFT") throw errors.rule("PJO_NOT_DRAFT", "The machines of a released order are confirmed. Use Change machine on its process.");
  const steps = (await pjoMachines(tx, [id])).get(id) ?? [];
  const next: Record<string, string> = {};
  for (const [i, c] of choices.entries()) {
    const step = steps.find((s) => s.seq === c.seq);
    if (!step) throw errors.validation([{ path: `machines.${i}.seq`, message: "This process is not part of the order" }]);
    const m = c.machineId ? pick(step, c.machineId, `machines.${i}.machineId`) : null;
    if (m) {
      const data = { processId: step.processId, machineId: m.id, chosenById: a.user.id };
      await tx.pjoMachine.upsert({ where: { pjoId_seq: { pjoId: id, seq: c.seq } }, create: { pjoId: id, seq: c.seq, ...data }, update: data });
    } else await tx.pjoMachine.updateMany({ where: { pjoId: id, seq: c.seq }, data: { chosenById: null } });
    next[step.process] = m?.code ?? "Automatic";
  }
  await recordAudit(tx, a.ctx, {
    module: "planning", action: "PJO_MACHINES_ASSIGNED", entityType: "production_job_order", entityId: id, recordRef: pjo.pjoNo,
    previous: Object.fromEntries(steps.filter((s) => s.process in next).map((s) => [s.process, s.assigned[0]?.code ?? null])), next,
  });
}

/** At release: the machine chosen now, else the one the draft had, becomes the machine of the process. */
export async function confirmMachines(tx: Tx, a: Actor, wo: Pick<WorkOrder, "id" | "woNo" | "pjoId">, choices: MachineChoice[]) {
  const steps = (await pjoMachines(tx, [wo.pjoId])).get(wo.pjoId) ?? [];
  choices.forEach((c, i) => pick(steps.find((s) => s.seq === c.seq), c.machineId, `machines.${i}.machineId`));
  const kept = await tx.pjoMachine.findMany({ where: { pjoId: wo.pjoId }, select: { seq: true, processId: true, machineId: true } });
  const confirmed: Record<string, string> = {};
  for (const s of steps) {
    const id = choices.find((c) => c.seq === s.seq)?.machineId ?? kept.find((k) => k.seq === s.seq && k.processId === s.processId)?.machineId;
    const m = s.available.find((x) => x.id === id);
    // Nothing to confirm (no speed, no shifts …): the schedule finds a machine later, as for an order without one.
    if (!m) continue;
    await tx.workOrderProcess.update({ where: { workOrderId_seq: { workOrderId: wo.id, seq: s.seq } }, data: { assignedMachineId: m.id } });
    confirmed[`${s.seq}. ${s.process}`] = m.code;
  }
  if (Object.keys(confirmed).length) await recordAudit(tx, a.ctx, { module: "planning", action: "JOB_ORDER_MACHINES_CONFIRMED", entityType: "work_order", entityId: wo.id, recordRef: wo.woNo, next: confirmed });
}
