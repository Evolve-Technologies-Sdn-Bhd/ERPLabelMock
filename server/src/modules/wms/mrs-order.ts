import type { Prisma } from "../../generated/prisma/client";

/** Order of an MRS: through its Job Order, or directly while the order is a draft (user request 2026-12-28). */
export const orderOfMrs = <P>(m: { workOrder: { pjo: P } | null; pjo: P | null }): P => (m.workOrder?.pjo ?? m.pjo)!;
/** MRS whose order matches, released or not. */
export const mrsOfOrder = (pjo: Prisma.ProductionJobOrderWhereInput): Prisma.MaterialRequisitionWhereInput => ({ OR: [{ workOrder: { pjo } }, { pjo }] });
