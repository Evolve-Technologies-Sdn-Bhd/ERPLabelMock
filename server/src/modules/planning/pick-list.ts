import type { Prisma } from "../../generated/prisma/client";
import { errors } from "../../lib/errors";
import type { DbOrTx } from "../../lib/prisma";
import { q } from "../../lib/qty";
import { BOM_CODE, partCodeOf } from "../bom/art-no";
import { orderOfMrs } from "../wms/mrs-order";
import { ACTIVE_WO, lineBalances } from "./material.service";

/** More MRS than this is refused, never cut off: a list with material missing must not reach the store. */
const MAX_MRS = 500;
const PJO = { select: { pjoNo: true, requiredDate: true, bom: { select: BOM_CODE } } } as const;

/**
 * Raw material still to pick for the MRS that match `where`: the total per Material Code and unit, then each MRS line
 * it is for. Nothing is stored or booked. A draft order and a job on hold are on it and marked, because nothing can be
 * issued to them yet; `later` is that part of a total. Lots are the ones the WMS booked for the line.
 * `material` = the Material Code filter of the list: the other materials of those MRS stay off.
 */
export async function mrsPickList(db: DbOrTx, where: Prisma.MaterialRequisitionWhereInput, material?: string) {
  const open: Prisma.MaterialRequisitionWhereInput = {
    AND: [where, { status: { in: ["OPEN", "PARTIALLY_ISSUED"] } }, { OR: [{ workOrderId: null }, { workOrder: { status: { in: [...ACTIVE_WO, "ON_HOLD"] as never } } }] }],
  };
  const [matching, count] = await Promise.all([db.materialRequisition.count({ where }), db.materialRequisition.count({ where: open })]);
  if (count > MAX_MRS) throw errors.rule("TOO_MANY_MRS", `${count} MRS have material to pick; one pick list takes up to ${MAX_MRS}. Filter the list first.`);
  const rows = await db.materialRequisition.findMany({
    where: open,
    include: {
      lines: { where: material ? { materialCode: { contains: material } } : {}, include: { bookings: { orderBy: { lot: { receivedAt: "asc" } }, select: { qty: true, lot: { select: { lotRef: true } } } } } },
      workOrder: { select: { woNo: true, status: true, pjo: PJO } },
      pjo: PJO,
    },
  });
  const picks = rows
    .flatMap((m) => {
      const order = orderOfMrs(m);
      const hold = !m.workOrder ? ("NOT_RELEASED" as const) : m.workOrder.status === "ON_HOLD" ? ("ON_HOLD" as const) : null;
      return m.lines.map((l) => ({ line: l, left: lineBalances(l).remainingToIssue, mrsNo: m.mrsNo, jobNo: m.workOrder?.woNo ?? order.pjoNo, partCode: partCodeOf(order.bom), requiredDate: order.requiredDate, hold }));
    })
    .filter((x) => x.left.greaterThan(0))
    .sort(
      (a, b) =>
        a.line.materialCode.localeCompare(b.line.materialCode) ||
        a.line.uom.localeCompare(b.line.uom) ||
        (a.requiredDate?.getTime() ?? Infinity) - (b.requiredDate?.getTime() ?? Infinity) ||
        a.mrsNo.localeCompare(b.mrsNo) ||
        a.line.lineNo - b.line.lineNo,
    );

  type Total = { materialCode: string; description: string; uom: string; toPick: Prisma.Decimal; later: Prisma.Decimal; mrs: Set<string>; lots: Map<string, Prisma.Decimal> };
  // One material in two units stays two totals: units are never added together.
  const totals = new Map<string, Total>();
  for (const { line, left, mrsNo, hold } of picks) {
    const key = `${line.materialId}|${line.uom}`;
    const zero = left.minus(left);
    const t: Total = totals.get(key) ?? { materialCode: line.materialCode, description: line.materialDescription, uom: line.uom, toPick: zero, later: zero, mrs: new Set(), lots: new Map() };
    t.toPick = t.toPick.plus(left);
    if (hold) t.later = t.later.plus(left);
    t.mrs.add(mrsNo);
    for (const b of line.bookings) t.lots.set(b.lot.lotRef, (t.lots.get(b.lot.lotRef) ?? zero).plus(b.qty));
    totals.set(key, t);
  }
  return {
    /** MRS the filters match, and how many of them have something to pick. */
    matching,
    toPick: new Set(picks.map((x) => x.mrsNo)).size,
    materials: [...totals.values()].map((t) => ({ materialCode: t.materialCode, description: t.description, uom: t.uom, toPick: q(t.toPick), later: q(t.later), mrsCount: t.mrs.size, lots: [...t.lots].map(([lotRef, qty]) => ({ lotRef, qty: q(qty) })) })),
    lines: picks.map(({ line, left, ...x }) => ({ ...x, materialCode: line.materialCode, uom: line.uom, toPick: q(left), lots: line.bookings.map((b) => ({ lotRef: b.lot.lotRef, qty: q(b.qty) })) })),
  };
}
