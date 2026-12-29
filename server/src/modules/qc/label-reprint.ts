import type { LabelTemplate, Prisma } from "../../generated/prisma/client";
import type { Tx } from "../../lib/prisma";
import { BOM_CODE } from "../bom/art-no";
import { deliveryAddress } from "../sales/delivery-order.service";
import { LABEL_FIELDS, type ShippingField } from "./label-fields";

/** What the label needs of the Job Order's order (lot → Job Order → PJO). */
export const LABEL_ORDER = {
  bom: { select: BOM_CODE },
  artworkRevision: { select: { labelDescription: true, revisionNo: true } },
  product: { select: { productCode: true, name: true, customerName: true, customerPartNo: true } },
  masterCardRevision: { select: { spec: true } },
  salesOrderLine: { select: { id: true } },
} as const satisfies Prisma.ProductionJobOrderInclude;
type LabelOrder = Prisma.ProductionJobOrderGetPayload<{ include: typeof LABEL_ORDER }>;
type LabelSpec = { customerCode?: string | null };

/** The entries of the customer's form. Labels from before 2026-12-28 don't have them. */
export async function formValues(tx: Tx, lot: { status: string; checkedOutById: string | null }, pjo: LabelOrder, address: () => Promise<string | null>) {
  const checker = lot.checkedOutById ? await tx.user.findUnique({ where: { id: lot.checkedOutById }, select: { employeeNo: true, fullName: true } }) : null;
  // Same PO no. as the Production Order sheet: an order by hand may keep it in customerRef.
  const poNo = pjo.customerPoRef ?? (pjo.salesOrderLine || pjo.kind === "SAMPLE" ? null : pjo.customerRef);
  return {
    poSoNo: poNo || pjo.salesOrderRef ? `${poNo || "-"} / ${pjo.salesOrderRef || "-"}` : null,
    deliveryAddress: await address(),
    soRemark: pjo.soItemRemark,
    // Who checked the lot out of OQC, by employee no.; nobody for a skipped lot.
    qcCheckedBy: lot.status === "SKIPPED" ? null : (checker?.employeeNo ?? checker?.fullName ?? null),
  } satisfies Partial<Record<ShippingField, string | null>>;
}

export const labelCustomer = (pjo: LabelOrder) => ({ code: ((pjo.masterCardRevision?.spec ?? {}) as LabelSpec).customerCode, name: pjo.product?.customerName });

/** How a template prints a label with these values. */
export function labelLook(template: LabelTemplate, values: Record<string, unknown>, labelNo: string) {
  return {
    fields: (template.fields as string[]).filter((k) => (LABEL_FIELDS.SHIPPING as readonly string[]).includes(k)),
    barcode: template.barcode,
    barcodeValue: (values[template.barcodeField] as string | null | undefined) ?? labelNo,
    widthMm: template.widthMm,
    heightMm: template.heightMm,
    options: template.options,
  };
}

export const defaultShippingTemplate = (tx: Tx) => tx.labelTemplate.findFirst({ where: { type: "SHIPPING", status: "ACTIVE", isDefault: true } });

/**
 * What a reprint prints (user request 2026-12-28): the look of the default template of today with
 * the values frozen on the label. Only an entry the label never had is filled from the order; one
 * frozen empty stays empty. The label itself is not changed. A first print, or no default
 * template, keeps the look the label was made with (not in the answer).
 */
export async function reprintData(tx: Tx, ids: string[]) {
  const out = new Map<string, Prisma.JsonObject>();
  const template = await defaultShippingTemplate(tx);
  if (!template) return out;
  const labels = await tx.shippingLabel.findMany({
    where: { id: { in: ids }, printCount: { gt: 0 } },
    include: { deliveryOrder: { select: { address: true } }, inspection: { select: { id: true, status: true, checkedOutById: true, workOrder: { select: { pjo: { include: LABEL_ORDER } } } } } },
  });
  // Cartons of one lot share these values, except the address of the delivery order they are on.
  const known = new Map<string, Awaited<ReturnType<typeof formValues>>>();
  for (const l of labels) {
    const frozen = l.data as Prisma.JsonObject;
    const pjo = l.inspection.workOrder?.pjo;
    let missing: Partial<Record<ShippingField, string | null>> = {};
    if (pjo && !("poSoNo" in frozen)) {
      const key = `${l.inspectionId}/${l.deliveryOrderId ?? ""}`;
      const on = l.deliveryOrder;
      missing = known.get(key) ?? (await formValues(tx, l.inspection, pjo, async () => (on ? on.address : deliveryAddress(tx, "STOCK", pjo.id, labelCustomer(pjo)))));
      known.set(key, missing as Awaited<ReturnType<typeof formValues>>);
    }
    const values = { ...missing, ...frozen };
    out.set(l.id, { ...values, ...labelLook(template, values, l.labelNo) } as Prisma.JsonObject);
  }
  return out;
}
