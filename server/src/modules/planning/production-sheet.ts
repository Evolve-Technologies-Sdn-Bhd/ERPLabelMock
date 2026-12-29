import type { Db } from "../../lib/prisma";
import { dateColumnKey, dayKey } from "../../lib/day";
import { errors } from "../../lib/errors";
import { D, q } from "../../lib/qty";
import { BOM_CODE, partCodeOf } from "../bom/art-no";
import { cardRequirement, type CardSpec } from "../bom/product.service";
import { dec } from "../masterdata/fields";
import { cardMachines as onCard, plannedMachines } from "../shopfloor/machine-lock";
import { appliedDates } from "./estimate.service";
import { pjoMachines } from "./machine-assignment";
import { roundUp } from "./material.service";

/**
 * What the printed Production Order holds (the customer's own form, user
 * request 2026-12-24): the order, the label from the Master Card of the order,
 * and the pick list, route and single barcode of its job. A draft prints the
 * same from its Master Card. Read only; nothing here is stored.
 */
export async function productionSheet(db: Db, pjoId: string) {
  const p = await db.productionJobOrder.findUnique({
    where: { id: pjoId },
    include: {
      bom: { select: BOM_CODE },
      artworkRevision: true,
      componentRevision: { select: { lines: { orderBy: { lineNo: "asc" }, include: { sonCode: { select: { sonCode: true } }, material: { select: { uom: true } } } } } },
      product: { select: { customerName: true, part: { select: { pcsPerRoll: true, packQty: true, cartonsPerPallet: true } } } },
      masterCardRevision: { select: { spec: true, status: true, routine: { select: { steps: { orderBy: { seq: "asc" }, select: { seq: true, processId: true, process: { select: { name: true } } } } } } } },
      salesOrderLine: { select: { quantity: true, uom: true, salesOrder: { select: { customer: { select: { name: true, area: true } } } } } },
      workOrders: { where: { status: { not: "CANCELLED" } }, orderBy: { woNo: "asc" }, include: { processes: { orderBy: { seq: "asc" }, include: { process: { select: { name: true } } } } } },
    },
  });
  if (!p) throw errors.notFound("Production Job Order");
  const spec = (p.masterCardRevision?.spec ?? {}) as CardSpec;
  const partCode = partCodeOf(p.bom);
  const customerCode = spec.customerCode ?? /^(.+)-\d+$/.exec(partCode)?.[1];
  const dieCode = spec.dieRef?.trim().toUpperCase();
  const [codeCustomer, die, preparedBy, units] = await Promise.all([
    customerCode ? db.customer.findUnique({ where: { code: customerCode.toUpperCase() }, select: { name: true, area: true } }) : null,
    dieCode ? db.dieCut.findUnique({ where: { code: dieCode }, select: { location: true } }) : spec.dieCutId ? db.dieCut.findUnique({ where: { id: spec.dieCutId }, select: { location: true } }) : null,
    db.user.findUnique({ where: { id: p.createdById }, select: { fullName: true } }),
    db.unitOfMeasure.findMany({ select: { code: true, kind: true, decimals: true } }),
  ]);
  const customer = p.salesOrderLine?.salesOrder.customer ?? codeCustomer;

  // Per step: the machines it may run on, and the one it is assigned to (else planned on). Not assigned yet = blank, never a guess.
  const route = p.masterCardRevision?.routine?.steps ?? [];
  const cardMachines = (seq: number, processId: string) => onCard(p.masterCardRevision, seq, processId).machineIds;
  const own = (await pjoMachines(db, [pjoId])).get(pjoId) ?? [];
  const draft = p.workOrders.length ? [] : own;
  /** Machine category of a step, as on the order's page. */
  const category = (seq: number, processId: string) => own.find((m) => m.seq === seq && m.processId === processId)?.categories.map((c) => c.code).join(", ") ?? "";
  /** Same rule as the order's page: the machines ticked on the Master Card, else its category. A split order has only the ticked ones here. */
  const available = (seq: number, processId: string) => own.find((m) => m.seq === seq && m.processId === processId)?.available.map((m) => m.code) ?? codes(cardMachines(seq, processId));
  const assigned = (processId: string, seq: number) => draft.find((m) => m.seq === seq && m.processId === processId)?.assigned.map((m) => m.code) ?? [];
  const jobSteps = p.workOrders.flatMap((w) => w.processes);
  const planned = await plannedMachines(db, jobSteps.map((s) => s.id));
  const machineIds = [...jobSteps.flatMap((s) => s.assignedMachineId ?? []), ...[...jobSteps, ...route].flatMap((s) => cardMachines(s.seq, s.processId))];
  const codeOf = new Map((await db.machine.findMany({ where: { id: { in: machineIds } }, select: { id: true, code: true } })).map((m) => [m.id, m.code]));
  const codes = (ids: string[]) => ids.flatMap((id) => codeOf.get(id) ?? []);

  // Whole units as on the MRS; packs (rolls) to one decimal, e.g. 0.2 roll.
  const unitOf = new Map(units.map((u) => [u.code, u]));
  const decimals = (uom: string) => {
    const u = unitOf.get(uom);
    return u?.kind === "PACK" ? Math.max(1, u.decimals) : u?.decimals;
  };
  /** Calculated need (Master Card, waste included), rounded up; null = the card lacks the data to calculate it. */
  const materialsFor = async (quantity: string) => {
    const need = p.masterCardRevisionId ? await cardRequirement(db, p.masterCardRevisionId, { qty: quantity, uom: p.uom }) : null;
    const totals = new Map(need?.lines.map((l) => [l.sonCode, l.total]));
    return (p.componentRevision?.lines ?? []).map((l) => {
      const uom = l.uom ?? l.material.uom;
      const total = totals.get(l.sonCode.sonCode);
      return { materialCode: l.materialCode, description: l.materialDescription, uom, required: total ? q(roundUp(D(total), decimals(uom))) : null };
    });
  };

  const sheets = [];
  for (const w of p.workOrders) {
    const plan = await appliedDates(db, [w.id]);
    sheets.push({
      woNo: w.woNo as string | null,
      quantity: q(w.quantity),
      productionDate: w.plannedDate ? dateColumnKey(w.plannedDate) : plan ? dayKey(plan.start) : p.estimatedStart ? dayKey(p.estimatedStart) : null,
      remarks: w.remarks,
      steps: w.processes.map((s) => ({ seq: s.seq, process: s.process.name, category: category(s.seq, s.processId), available: available(s.seq, s.processId), assigned: s.assignedMachineId ? codes([s.assignedMachineId]) : (planned.get(s.id)?.map((m) => m.code) ?? []) })),
      materials: await materialsFor(q(w.quantity)),
    });
  }
  if (!sheets.length)
    sheets.push({
      // The one job of an order takes the order's number at release, so a draft already has its barcode.
      woNo: p.splitJobs ? null : p.pjoNo,
      quantity: q(p.orderQty),
      productionDate: p.estimatedStart ? dayKey(p.estimatedStart) : null,
      remarks: null,
      steps: route.map((s) => ({ seq: s.seq, process: s.process.name, category: category(s.seq, s.processId), available: available(s.seq, s.processId), assigned: assigned(s.processId, s.seq) })),
      materials: await materialsFor(q(p.orderQty)),
    });

  const num = (v: Parameters<typeof dec>[0]) => (v == null ? null : Number(v));
  const draftCard = p.masterCardRevision?.status === "DRAFT";
  const part = p.product?.part;
  return {
    pjoNo: p.pjoNo,
    customerName: customer?.name ?? p.product?.customerName ?? p.customerRef,
    area: customer?.area ?? null,
    salesOrderRef: p.salesOrderRef,
    // An order made by hand has its customer PO in the reference; one from Sales has the customer's name there.
    customerPoRef: p.customerPoRef ?? (p.salesOrderLine ? null : p.customerRef),
    createdAt: p.createdAt,
    requiredDate: p.requiredDate,
    uom: p.uom,
    soQty: q(p.salesOrderLine?.quantity ?? p.orderQty),
    soUom: p.salesOrderLine?.uom ?? p.uom,
    soItemRemark: p.soItemRemark,
    orderType: p.orderType,
    remarks: p.remarks,
    preparedBy: preparedBy?.fullName ?? null,
    partCode,
    description: p.artworkRevision.labelDescription,
    artworkFileId: p.artworkRevision.fileId,
    heightMm: spec.labelHeightMm ?? num(p.artworkRevision.labelHeightMm),
    widthMm: spec.labelWidthMm ?? num(p.artworkRevision.labelWidthMm),
    colours: spec.afrfColor || spec.colourSpec?.map((c) => c.name).join(", ") || spec.colours || (p.artworkRevision.colourCount ? `${p.artworkRevision.colourCount}C` : null),
    pcsPerRoll: (draftCard ? null : spec.labelsPerRoll) ?? num(part?.pcsPerRoll ?? null),
    packQty: (draftCard ? null : spec.rollsPerCarton) ?? num(part?.packQty ?? null),
    form: spec.afrfForm ?? null,
    cartonsPerPallet: num(part?.cartonsPerPallet ?? null),
    winding: spec.winding ? Number(spec.winding) : null,
    printingDirection: spec.printingDirection ?? null,
    dieLocation: die?.location ?? null,
    sheets,
  };
}
