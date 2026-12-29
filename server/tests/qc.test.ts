import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { setupDb } from "./db-helpers";

/** Phase 5: Defect Master, inspection templates, IQC / OQC and shipping labels. */
const t = setupDb();
type Api = Awaited<ReturnType<typeof t.login>>;
const txn = () => randomUUID();

interface World {
  admin: Api;
  insp: Api;
  sup: Api;
  partId: string;
  woId: string;
  woNo: string;
  defects: { scratch: string; colour: string; critical: string };
}
let w: World;

beforeEach(async () => {
  await t.createAdmin();
  const admin = await t.login("admin");
  await t.createUser("insp", ["QC_INSPECTOR"]);
  await t.createUser("qcsup", ["QC_SUPERVISOR"]);

  const stock = (await admin.post("/parts/categories", { code: "LS", name: "Label stock", kind: "LABEL_STOCK" }).expect(201)).body.data.id;
  const part = (await admin.post("/materials", { code: "PP80", description: "PP white 80", uom: "M2", categoryId: stock, supplierName: "Avery" }).expect(201)).body.data.id;
  await admin.post("/qc/inspection-templates", {
    code: "IQC-LS",
    name: "Label stock receiving",
    type: "IQC",
    partCategoryId: stock,
    items: [
      { label: "Roll width", kind: "MEASURE", target: "330", min: 329, max: 331, unit: "mm" },
      { label: "Adhesive tack", kind: "PASS_FAIL" },
      { label: "Core damage", kind: "PASS_FAIL", required: false },
    ],
  }).expect(201);
  await admin.post("/qc/inspection-templates", { code: "OQC-STD", name: "Finished labels", type: "OQC", items: [{ label: "Print vs approved artwork", kind: "PASS_FAIL" }, { label: "Label length", kind: "MEASURE", min: 49.5, max: 50.5, unit: "mm" }] }).expect(201);
  const d = async (code: string, severity: string) => (await admin.post("/qc/defects", { code, name: code, category: "PRINT", severity }).expect(201)).body.data.id as string;

  // A Job Order with 1000 good on its only process.
  const print = (await admin.post("/planning/processes", { code: "PRINT", name: "Printing", sequence: 10 }).expect(201)).body.data.id;
  const cat = (await admin.post("/planning/machine-categories", { code: "FLEXO", name: "Flexo", processIds: [print] }).expect(201)).body.data.id;
  const fx = (await admin.post("/planning/machines", { code: "FX-01", name: "Flexo 1", categoryId: cat }).expect(201)).body.data.id;
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#00a" } }).png().toBuffer();
  const file = (await admin.upload("l.png", png).expect(201)).body.data.file.id;
  const bomId = (await admin.post("/boms", { customerCode: "A012", fileId: file, labelDescription: "Mango juice front" }).expect(201)).body.data.id;
  const pjo = (await admin.post("/planning/production-job-orders", { splitJobs: true, bomId, orderQty: 1000, uom: "PCS", customerRef: "PO-77" }).expect(201)).body.data;
  await admin.post(`/planning/production-job-orders/${pjo.id}/release`).expect(200);
  const wo = (await admin.post("/planning/work-orders", { pjoId: pjo.id, quantity: 1000, processIds: [print] }).expect(201)).body.data;
  await admin.post(`/planning/work-orders/${wo.id}/release`).expect(200);
  const s = (await admin.post("/shopfloor/check-in", { machineId: fx, workOrderId: wo.id, clientTxnId: txn() }).expect(201)).body.data.sessionId;
  await admin.post(`/shopfloor/sessions/${s}/check-out`, { type: "COMPLETED", totalGood: 1000, totalReject: 0, clientTxnId: txn() }).expect(200);

  w = {
    admin,
    insp: await t.login("insp"),
    sup: await t.login("qcsup"),
    partId: part,
    woId: wo.id,
    woNo: wo.woNo,
    defects: { scratch: await d("SCR", "MINOR"), colour: await d("CLR", "MAJOR"), critical: await d("MIX", "CRITICAL") },
  };
});

describe("IQC", () => {
  it("checks in a lot with the category template, judges measurements, and needs a supervisor disposition on fail", async () => {
    const lot = (await w.insp.post("/qc/iqc", { materialId: w.partId, lotRef: "R-1001", qty: 5000, deliveryRef: "DO-55" }).expect(201)).body.data;
    expect(lot.inspNo).toMatch(/^IQC-\d{4}-00001$/);
    const dup = await w.insp.post("/qc/iqc", { materialId: w.partId, lotRef: "R-1001", qty: 1 }).expect(422);
    expect(dup.body.issues[0].message).toContain("already in inspection");
    let detail = (await w.insp.get(`/qc/inspections/${lot.id}`).expect(200)).body.data;
    expect(detail).toMatchObject({ status: "IN_INSPECTION", supplierName: "Avery", uom: "M2", template: { code: "IQC-LS" } });
    expect(detail.checks).toHaveLength(3);

    const missing = await w.insp.post(`/qc/inspections/${lot.id}/check-out`, { results: [{ index: 0, value: 330 }] }).expect(422);
    expect(missing.body.issues[0].message).toContain("Adhesive tack");
    // 332 mm is out of 329–331: fail.
    const out = (await w.insp.post(`/qc/inspections/${lot.id}/check-out`, { results: [{ index: 0, value: 332 }, { index: 1, pass: true }], defects: [{ defectCodeId: w.defects.scratch, qty: 2 }] }).expect(200)).body.data;
    expect(out).toEqual({ status: "PENDING_DISPOSITION", result: "FAIL" });
    detail = (await w.insp.get(`/qc/inspections/${lot.id}`).expect(200)).body.data;
    expect(detail.checks[0]).toMatchObject({ value: 332, pass: false });

    // Inspector can't dispose; supervisor can, with a reason; REWORK isn't an IQC option.
    await w.insp.post(`/qc/inspections/${lot.id}/disposition`, { disposition: "USE_AS_IS", note: "ok" }).expect(403);
    await w.sup.post(`/qc/inspections/${lot.id}/disposition`, { disposition: "REWORK", note: "x" }).expect(422);
    await w.sup.post(`/qc/inspections/${lot.id}/disposition`, { disposition: "USE_AS_IS", note: "" }).expect(422);
    expect((await w.sup.post(`/qc/inspections/${lot.id}/disposition`, { disposition: "USE_AS_IS", note: "1 mm over, slitter can trim" }).expect(200)).body.data).toEqual({ status: "ACCEPTED" });

    const list = (await w.insp.get("/qc/iqc?view=closed").expect(200)).body;
    expect(list.data.map((i: { status: string }) => i.status)).toEqual(["ACCEPTED"]);
    const audit = await t.db.auditLog.findMany({ where: { entityType: "qc_inspection" }, orderBy: { id: "asc" } });
    expect(audit.map((a) => a.action)).toEqual(["IQC_CHECKED_IN", "IQC_CHECKED_OUT", "IQC_DISPOSITION"]);
  });
});

describe("OQC and shipping labels", () => {
  it("limits OQC to finished output, reinspects after rework, and labels only released quantity", async () => {
    const cands = (await w.insp.get("/qc/oqc-candidates").expect(200)).body.data;
    expect(cands[0]).toMatchObject({ woNo: w.woNo, finishedQty: "1000", availableQty: "1000" });
    await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 1001 }).expect(422);
    const a = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 600, sampleSize: 50 }).expect(201)).body.data;
    const b = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 400 }).expect(201)).body.data;
    expect((await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 1 }).expect(422)).body.issues[0].message).toContain("no finished output");

    // Lot A passes with 10 rejects? No: any reject fails. Pass clean.
    expect((await w.insp.post(`/qc/inspections/${a.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50 }], defects: [{ defectCodeId: w.defects.scratch, qty: 1 }] }).expect(200)).body.data.result).toBe("PASS");
    // Lot B: critical defect -> fail -> rework -> reinspection passes.
    expect((await w.insp.post(`/qc/inspections/${b.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50 }], defects: [{ defectCodeId: w.defects.critical, qty: 1 }] }).expect(200)).body.data.result).toBe("FAIL");
    await w.insp.post(`/qc/inspections/${b.id}/reinspect`, {}).expect(422);
    await w.sup.post(`/qc/inspections/${b.id}/disposition`, { disposition: "REWORK", note: "Mixed labels: sort the rolls" }).expect(200);
    const b2 = (await w.insp.post(`/qc/inspections/${b.id}/reinspect`, { qty: 380 }).expect(201)).body.data;
    await w.insp.post(`/qc/inspections/${b.id}/reinspect`, {}).expect(422);
    await w.insp.post(`/qc/inspections/${b2.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50.2 }] }).expect(200);
    const b2detail = (await w.insp.get(`/qc/inspections/${b2.id}`).expect(200)).body.data;
    expect(b2detail).toMatchObject({ status: "PASSED", releasedQty: "380", reinspectionOf: { id: b.id } });

    // Labels: 600 released on A, 250 per carton = 3 cartons (250, 250, 100).
    const tpl = (await w.admin.post("/qc/label-templates", { code: "CTN-100", name: "Carton 100 x 75", widthMm: 100, heightMm: 75, fields: ["customerRef", "fatherCode", "woNo", "lotNo", "qty", "cartonNo"], barcode: "CODE128", barcodeField: "labelNo" }).expect(201)).body.data.id;
    const ready = (await w.insp.get("/qc/labels/ready").expect(200)).body.data;
    expect(ready.map((x: { remainingQty: string }) => x.remainingQty).sort()).toEqual(["380", "600"]);
    await w.insp.post("/qc/labels", { inspectionId: a.id, templateId: tpl, totalQty: 601, qtyPerCarton: 250, destination: "STOCK" }).expect(422);
    await w.insp.post("/qc/labels", { inspectionId: b.id, templateId: tpl, totalQty: 10, qtyPerCarton: 10, destination: "STOCK" }).expect(422);
    const gen = (await w.insp.post("/qc/labels", { inspectionId: a.id, templateId: tpl, totalQty: 600, qtyPerCarton: 250, destination: "STOCK" }).expect(201)).body.data;
    expect(gen.cartons).toBe(3);
    const labels = (await w.insp.get(`/qc/inspections/${a.id}`).expect(200)).body.data.labels;
    expect(labels.map((l: { qty: string }) => l.qty)).toEqual(["250", "250", "100"]);
    const listed = (await w.insp.get("/qc/labels").expect(200)).body.data;
    expect(listed[0].data).toMatchObject({ customerRef: "PO-77", woNo: w.woNo, cartonNo: expect.stringMatching(/\/ 3$/) });

    // First print is free; a reprint needs the permission and a reason.
    await w.insp.post("/qc/labels/print", { ids: gen.ids }).expect(200);
    await w.insp.post("/qc/labels/print", { ids: [gen.ids[0]] }).expect(403);
    await w.sup.post("/qc/labels/print", { ids: [gen.ids[0]] }).expect(422);
    expect((await w.sup.post("/qc/labels/print", { ids: [gen.ids[0]], reason: "Carton label torn" }).expect(200)).body.data).toEqual({ printed: 1, reprinted: 1 });

    // Voiding frees the quantity for relabelling.
    await w.insp.post(`/qc/labels/${gen.ids[2]}/void`, { reason: "Wrong carton count" }).expect(200);
    await w.insp.post("/qc/labels/print", { ids: [gen.ids[2]] }).expect(422);
    const again = (await w.insp.get("/qc/labels/ready").expect(200)).body.data.find((x: { id: string }) => x.id === a.id);
    expect(again.remainingQty).toBe("100");
  });
});

describe("Shipping Label page", () => {
  const good = { results: [{ index: 0, pass: true }, { index: 1, value: 50 }] };
  const oqc = async (qty: number) => (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty }).expect(201)).body.data.id as string;
  const template = async () => (await w.admin.post("/qc/label-templates", { code: "CTN", name: "Carton", widthMm: 100, heightMm: 75, fields: ["woNo", "qty", "cartonNo"], barcode: "CODE128", barcodeField: "labelNo" }).expect(201)).body.data.id as string;
  const summary = async (api: Api) => (await api.get("/qc/labels/summary").expect(200)).body.data;

  it("counts lots to label, labels to print and held lots, and filters labels by printed", async () => {
    const tpl = await template();
    expect(await summary(w.insp)).toEqual({ ready: 0, toPrint: 0, held: 0, heldLots: [] });
    const a = await oqc(300);
    const b = await oqc(200);
    const c = await oqc(100);
    await w.insp.post(`/qc/inspections/${a}/check-out`, good).expect(200);
    await w.insp.post(`/qc/inspections/${b}/check-out`, { results: [{ index: 0, pass: false }, { index: 1, value: 50 }] }).expect(200);
    let s = await summary(w.insp);
    expect(s).toMatchObject({ ready: 1, toPrint: 0, held: 2 });
    expect(s.heldLots.map((l: { id: string; status: string }) => [l.id, l.status]).sort()).toEqual([[b, "PENDING_DISPOSITION"], [c, "IN_INSPECTION"]].sort());

    // Rework is held until it is reinspected; then the reinspection is the held lot.
    await w.sup.post(`/qc/inspections/${b}/disposition`, { disposition: "REWORK", note: "Sort the rolls" }).expect(200);
    expect((await summary(w.insp)).heldLots.map((l: { id: string }) => l.id)).toContain(b);
    const b2 = (await w.insp.post(`/qc/inspections/${b}/reinspect`, {}).expect(201)).body.data.id;
    s = await summary(w.insp);
    expect(s.held).toBe(2);
    expect(s.heldLots.map((l: { id: string }) => l.id).sort()).toEqual([b2, c].sort());

    // Partly labelled still counts as ready; print one, void one, leave one.
    const ids = (await w.insp.post("/qc/labels", { inspectionId: a, templateId: tpl, totalQty: 300, qtyPerCarton: 100, destination: "STOCK" }).expect(201)).body.data.ids;
    expect(await summary(w.insp)).toMatchObject({ ready: 0, toPrint: 3 });
    await w.insp.post("/qc/labels/print", { ids: [ids[0]] }).expect(200);
    await w.insp.post(`/qc/labels/${ids[1]}/void`, { reason: "Wrong carton" }).expect(200);
    expect(await summary(w.insp)).toMatchObject({ ready: 1, toPrint: 1 });
    const list = async (f: string) => (await w.insp.get(`/qc/labels?${f}`).expect(200)).body.data.map((l: { id: string }) => l.id);
    expect(await list("printed=no")).toEqual([ids[2]]);
    expect(await list("printed=yes")).toEqual([ids[0]]);
    expect(await list("status=VOID")).toEqual([ids[1]]);
    expect(await list("")).toHaveLength(3);
    await w.insp.get("/qc/labels?printed=maybe").expect(422);
  });

  it("gives no ready count without permission to make labels, and nothing without label access", async () => {
    const role = await t.db.role.create({ data: { code: "LABEL_VIEW", name: "Label viewer", permissions: { create: [{ permission: { connect: { key: "qc.label.view" } } }] } } });
    await t.createUser("viewer", [role.code]);
    expect(await summary(await t.login("viewer"))).toMatchObject({ ready: null, toPrint: 0, held: 0 });
    await t.createUser("planner", []);
    await (await t.login("planner")).get("/qc/labels/summary").expect(403);
  });

  it("keeps an old partly labelled lot in the list behind more than 50 newer labelled ones", async () => {
    const tpl = await template();
    const old = await oqc(100);
    await w.insp.post(`/qc/inspections/${old}/check-out`, good).expect(200);
    await w.insp.post("/qc/labels", { inspectionId: old, templateId: tpl, totalQty: 60, qtyPerCarton: 60, destination: "STOCK" }).expect(201);
    const { id: _id, inspNo: _no, createdAt: _c, updatedAt: _u, checks, ...row } = await t.db.qcInspection.findUniqueOrThrow({ where: { id: old } });
    const { id: _l, labelNo: _ln, createdAt: _lc, data, ...label } = await t.db.shippingLabel.findFirstOrThrow({ where: { inspectionId: old } });
    for (let i = 0; i < 51; i++) {
      const lot = await t.db.qcInspection.create({ data: { ...row, inspNo: `OQC-X-${i}`, checks: checks as object, checkedOutAt: new Date(row.checkedOutAt!.getTime() + (i + 1) * 60_000) } });
      await t.db.shippingLabel.create({ data: { ...label, labelNo: `LBL-X-${i}`, inspectionId: lot.id, qty: 100, data: data as object } });
    }
    const ready = (await w.insp.get("/qc/labels/ready").expect(200)).body.data;
    expect(ready).toEqual([expect.objectContaining({ id: old, releasedQty: "100", labelledQty: "60", remainingQty: "40", woNo: w.woNo })]);
    expect((await summary(w.insp)).ready).toBe(1);
  });
});

describe("Skip OQC", () => {
  const skip = (api: Api, qty: number, extra: object = {}) => api.post("/qc/oqc/skip", { workOrderId: w.woId, qty, reason: "Customer asked for no OQC", ...extra });

  it("releases the quantity for labels as skipped, never as passed, and names no inspector", async () => {
    await skip(w.insp, 400, { reason: " " }).expect(422);
    await skip(w.insp, 1001).expect(422);
    const clientTxnId = txn();
    const a = (await skip(w.insp, 400, { clientTxnId }).expect(201)).body.data;
    expect((await skip(w.insp, 400, { clientTxnId }).expect(201)).body.data.id).toBe(a.id);
    expect((await w.insp.get(`/qc/inspections/${a.id}`).expect(200)).body.data).toMatchObject({ status: "SKIPPED", result: null, checkedOutAt: null, remarks: "Customer asked for no OQC", releasedQty: "400", checks: [] });
    // It counts as offered; the rest can still go through OQC. A skipped lot is never checked out.
    expect((await w.insp.get("/qc/oqc-candidates").expect(200)).body.data[0]).toMatchObject({ offeredQty: "400", availableQty: "600" });
    await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 600 }).expect(201);
    await w.insp.post(`/qc/inspections/${a.id}/check-out`, { results: [] }).expect(422);
    await skip(w.insp, 1).expect(422);

    const tpl = (await w.admin.post("/qc/label-templates", { code: "CTN", name: "Carton", widthMm: 100, heightMm: 75, fields: ["lotNo", "qty", "inspector"], barcode: "CODE128", barcodeField: "labelNo" }).expect(201)).body.data.id;
    expect((await w.insp.get("/qc/labels/ready").expect(200)).body.data).toEqual([expect.objectContaining({ id: a.id, status: "SKIPPED", remainingQty: "400" })]);
    await w.insp.post("/qc/labels", { inspectionId: a.id, templateId: tpl, totalQty: 401, qtyPerCarton: 200, destination: "STOCK" }).expect(422);
    await w.insp.post("/qc/labels", { inspectionId: a.id, templateId: tpl, totalQty: 400, qtyPerCarton: 200, destination: "STOCK" }).expect(201);
    const labels = (await w.insp.get("/qc/labels").expect(200)).body.data;
    expect(labels).toHaveLength(2);
    expect(labels[0].data).toMatchObject({ lotNo: a.inspNo, inspector: null });
    const log = await t.db.auditLog.findMany({ where: { action: "OQC_SKIPPED" } });
    expect(log).toHaveLength(1);
    expect(log[0]!.remarks).toBe("Customer asked for no OQC");
  });

  it("is refused while a lot of the job failed, until its reinspection passes", async () => {
    const good = { results: [{ index: 0, pass: true }, { index: 1, value: 50 }] };
    const lot = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 300 }).expect(201)).body.data.id;
    await w.insp.post(`/qc/inspections/${lot}/check-out`, { results: [{ index: 0, pass: false }, { index: 1, value: 50 }] }).expect(200);
    expect((await skip(w.sup, 100).expect(422)).body.code).toBe("OQC_SKIP_FAILED_LOT");
    await w.sup.post(`/qc/inspections/${lot}/disposition`, { disposition: "REWORK", note: "Sort the rolls" }).expect(200);
    await skip(w.sup, 100).expect(422);
    const again = (await w.insp.post(`/qc/inspections/${lot}/reinspect`, {}).expect(201)).body.data.id;
    await w.insp.post(`/qc/inspections/${again}/check-out`, good).expect(200);
    await skip(w.sup, 100).expect(201);
    // A rejected lot keeps the rest of the job in OQC.
    const bad = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 100 }).expect(201)).body.data.id;
    await w.insp.post(`/qc/inspections/${bad}/check-out`, { results: [{ index: 0, pass: false }, { index: 1, value: 50 }] }).expect(200);
    await w.sup.post(`/qc/inspections/${bad}/disposition`, { disposition: "REJECT", note: "Wrong colour" }).expect(200);
    await skip(w.sup, 100).expect(422);
  });

  it("needs its own permission", async () => {
    const role = await t.db.role.create({ data: { code: "OQC_ONLY", name: "Inspect only", permissions: { create: [{ permission: { connect: { key: "qc.oqc.inspect" } } }] } } });
    await t.createUser("nolabel", [role.code]);
    await skip(await t.login("nolabel"), 100).expect(403);
  });
});

describe("accept number", () => {
  it("passes a lot with rejects up to the number frozen at Check In", async () => {
    const tpl = (await w.admin.get("/qc/inspection-templates?type=IQC").expect(200)).body.data[0];
    await w.admin.post("/qc/inspection-templates", { code: "IP-X", name: "x", type: "IPQC", acceptRejectQty: 1, items: [{ label: "Text", kind: "PASS_FAIL" }] }).expect(422);
    await w.admin.patch(`/qc/inspection-templates/${tpl.id}`, { acceptRejectQty: 2 }).expect(200);
    const results = [{ index: 0, value: 330 }, { index: 1, pass: true }];
    const lot = async (lotRef: string) => (await w.insp.post("/qc/iqc", { materialId: w.partId, lotRef, qty: 500 }).expect(201)).body.data.id as string;
    const a = await lot("R-A");
    const b = await lot("R-B");
    // A template change after Check In never changes a lot already in inspection.
    await w.admin.patch(`/qc/inspection-templates/${tpl.id}`, { acceptRejectQty: null }).expect(200);
    const c = await lot("R-C");
    expect((await w.insp.post(`/qc/inspections/${a}/check-out`, { results, rejectQty: 2 }).expect(200)).body.data).toEqual({ status: "PASSED", result: "PASS" });
    expect((await w.insp.post(`/qc/inspections/${b}/check-out`, { results, rejectQty: 3 }).expect(200)).body.data.result).toBe("FAIL");
    expect((await w.insp.post(`/qc/inspections/${c}/check-out`, { results, rejectQty: 1 }).expect(200)).body.data.result).toBe("FAIL");
  });
});

describe("QC masters", () => {
  it("validates templates and keeps defect scope", async () => {
    const bad = await w.admin.post("/qc/inspection-templates", { code: "X", name: "x", type: "OQC", items: [{ label: "Length", kind: "MEASURE" }] }).expect(422);
    expect(bad.body.issues[0].path).toContain("min");
    await w.admin.post("/qc/defects", { code: "N", name: "n", category: "OTHER", appliesIqc: false, appliesOqc: false, appliesProduction: false }).expect(422);
    const iqcOnly = (await w.admin.post("/qc/defects", { code: "WET", name: "Wet roll", category: "MATERIAL", appliesOqc: false }).expect(201)).body.data.id;
    const oqcList = (await w.insp.get("/qc/defects?type=OQC").expect(200)).body.data;
    expect(oqcList.find((d: { id: string }) => d.id === iqcOnly)).toBeUndefined();
    const lot = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 10 }).expect(201)).body.data;
    const wrong = await w.insp.post(`/qc/inspections/${lot.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50 }], defects: [{ defectCodeId: iqcOnly, qty: 1 }] }).expect(422);
    expect(wrong.body.issues[0].path).toBe("defects.0.defectCodeId");
    await w.insp.post("/qc/defects", { code: "Z", name: "z", category: "OTHER" }).expect(403);
  });
});

describe("label templates", () => {
  it("keeps fields and barcode to the label type, one default per type, and freezes the look on shipping labels", async () => {
    const a = w.admin;
    const machine = { name: "Machine 100 x 50", type: "MACHINE", widthMm: 100, heightMm: 50, fields: ["machineCode", "machineName"], barcode: "QR" };
    // A machine label can't print shipping fields, must keep a barcode and scans its own code.
    expect((await a.post("/qc/label-templates", { ...machine, code: "M1", fields: ["machineCode", "lotNo"] }).expect(422)).body.issues[0].path).toBe("fields");
    await a.post("/qc/label-templates", { ...machine, code: "M1", barcode: "NONE" }).expect(422);
    await a.post("/qc/label-templates", { ...machine, code: "M1", barcodeField: "machineName" }).expect(422);
    await a.post("/qc/label-templates", { ...machine, code: "M1", options: { fields: { lotNo: { size: "full" } } } }).expect(422);

    // The first template of a type is its default; choosing another moves it.
    const m1 = (await a.post("/qc/label-templates", { ...machine, code: "M1" }).expect(201)).body.data;
    expect(m1).toMatchObject({ isDefault: true, barcodeField: "machineCode" });
    const m2 = (await a.post("/qc/label-templates", { ...machine, code: "M2", isDefault: true }).expect(201)).body.data;
    const list = (await a.get("/qc/label-templates?type=MACHINE").expect(200)).body.data;
    expect(list.map((x: { code: string; isDefault: boolean }) => [x.code, x.isDefault])).toEqual([["M2", true], ["M1", false]]);
    await a.put(`/qc/label-templates/${m2.id}/status`, { status: "INACTIVE" }).expect(422);
    await a.patch(`/qc/label-templates/${m2.id}`, { isDefault: false }).expect(422);
    // The type can't be changed afterwards.
    await a.patch(`/qc/label-templates/${m1.id}`, { type: "SHIPPING" }).expect(200);
    expect((await a.get("/qc/label-templates?type=SHIPPING").expect(200)).body.data).toHaveLength(0);

    // Shipping labels come only from shipping templates and keep the look they were made with.
    const lot = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 100 }).expect(201)).body.data;
    const out = await w.insp.post(`/qc/inspections/${lot.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50 }] });
    expect(out.status).toBe(200);
    await w.insp.post("/qc/labels", { inspectionId: lot.id, templateId: m1.id, totalQty: 100, qtyPerCarton: 50, destination: "STOCK" }).expect(422);
    const look = { title: "Fragile", footer: null, showLogo: false, showCompany: true, hideEmpty: true, barcodeText: false, fields: { qty: { size: "fullLarge", caption: "Qty" } } };
    const ship = (await a.post("/qc/label-templates", { code: "S1", name: "Carton", widthMm: 100, heightMm: 75, fields: ["woNo", "artworkRevision", "qty", "cartonNo"], barcode: "CODE128", barcodeField: "labelNo", options: look }).expect(201)).body.data;
    expect(ship.isDefault).toBe(true);
    const gen = await w.insp.post("/qc/labels", { inspectionId: lot.id, templateId: ship.id, totalQty: 100, qtyPerCarton: 50, destination: "STOCK" });
    expect(gen.status).toBe(201);
    const ids = gen.body.data.ids;
    await a.patch(`/qc/label-templates/${ship.id}`, { options: { ...look, title: "Changed" } }).expect(200);
    const made = (await w.insp.get(`/qc/labels?ids=${ids.join(",")}`).expect(200)).body.data[0].data;
    expect(made).toMatchObject({ artworkRevision: "01", options: { title: "Fragile", barcodeText: false, fields: { qty: { size: "fullLarge" } } }, fields: ["woNo", "artworkRevision", "qty", "cartonNo"] });
  });

  it("reprints in the default template of today and keeps the no., quantity and values", async () => {
    const a = w.admin;
    const tpl = async (code: string, heightMm: number, fields: string[], extra = {}) =>
      (await a.post("/qc/label-templates", { code, name: code, widthMm: 100, heightMm, fields, barcode: "QR", barcodeField: "labelNo", ...extra }).expect(201)).body.data;
    const old = await tpl("OLD", 75, ["woNo", "qty"]);
    const lot = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 300 }).expect(201)).body.data;
    await w.insp.post(`/qc/inspections/${lot.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50 }] }).expect(200);
    const { ids } = (await w.insp.post("/qc/labels", { inspectionId: lot.id, templateId: old.id, totalQty: 100, qtyPerCarton: 50, destination: "DELIVERY" }).expect(201)).body.data;
    const look = async (query = "&forPrint=yes") => (await w.sup.get(`/qc/labels?ids=${ids.join(",")}${query}`).expect(200)).body.data.map((l: { data: Record<string, unknown> }) => l.data);
    const [made] = await look("");
    // As a label from before the customer's form: it has no such entries; the first label only.
    const { poSoNo: _p, deliveryAddress: _d, soRemark: _s, qcCheckedBy: _q, ...before } = made;
    await t.db.shippingLabel.update({ where: { id: ids[0] }, data: { data: { ...before, productName: "Old name" } as never } });
    await tpl("NEW", 100, ["productName", "qty", "poSoNo", "deliveryAddress", "soRemark"], { isDefault: true });

    // Not printed yet: the look it was made with.
    expect(await look()).toMatchObject([{ heightMm: 75, fields: ["woNo", "qty"] }, { heightMm: 75 }]);
    await w.insp.post("/qc/labels/print", { ids }).expect(200);

    // Issued on a delivery order, and the order changed since: only what the label never had is filled.
    await t.db.deliveryOrder.updateMany({ data: { address: "Lot 12, Rawang", status: "ISSUED" } });
    await t.db.productionJobOrder.updateMany({ data: { soItemRemark: "Urgent" } });
    const [first, second] = await look();
    expect(first).toMatchObject({ heightMm: 100, fields: ["productName", "qty", "poSoNo", "deliveryAddress", "soRemark"], labelNo: made.labelNo, barcodeValue: made.labelNo, qty: made.qty, cartonNo: "1 / 2", packedDate: made.packedDate, productName: "Old name", poSoNo: "PO-77 / -", deliveryAddress: "Lot 12, Rawang", soRemark: "Urgent" });
    expect(second).toMatchObject({ heightMm: 100, soRemark: null, deliveryAddress: null });

    await w.sup.post("/qc/labels/print", { ids: [ids[0]], reason: "New format" }).expect(200);
    expect((await t.db.auditLog.findFirstOrThrow({ where: { action: "LABEL_REPRINTED" } })).next).toMatchObject({ template: "NEW" });
    // The label itself stays as it was made.
    expect((await look(""))[0]).toMatchObject({ heightMm: 75, fields: ["woNo", "qty"] });
  });

  it("fills the customer's shipping label form: PO / SO no., address, SO remark and who checked the lot", async () => {
    const a = w.admin;
    const fields = ["customerName", "poSoNo", "deliveryAddress", "soRemark", "qcCheckedBy"];
    const options = { layout: "FORM", title: "CHOOEXPRESS LABEL", showCompany: false, hideEmpty: false, barcodeText: false, fields: { soRemark: { size: "half" } } };
    const form = { code: "SHIP", name: "Shipping label", widthMm: 100, heightMm: 100, fields, barcode: "QR", barcodeField: "labelNo", options };
    await a.post("/qc/label-templates", { ...form, options: { ...options, layout: "ROUND" } }).expect(422);
    const tpl = (await a.post("/qc/label-templates", form).expect(201)).body.data;
    const make = async (inspectionId: string, destination = "STOCK") => {
      const { ids } = (await w.insp.post("/qc/labels", { inspectionId, templateId: tpl.id, totalQty: 100, qtyPerCarton: 100, destination }).expect(201)).body.data;
      return (await w.insp.get(`/qc/labels?ids=${ids[0]}`).expect(200)).body.data[0].data;
    };
    const lot = (await w.insp.post("/qc/oqc", { workOrderId: w.woId, qty: 300 }).expect(201)).body.data;
    await w.insp.post(`/qc/inspections/${lot.id}/check-out`, { results: [{ index: 0, pass: true }, { index: 1, value: 50 }] }).expect(200);

    // An order by hand: its customer ref is the PO no.; nothing else is known, so it stays empty.
    const checker = await t.db.user.findUniqueOrThrow({ where: { username: "insp" } });
    await t.db.user.update({ where: { id: checker.id }, data: { employeeNo: null } });
    expect(await make(lot.id)).toMatchObject({ widthMm: 100, heightMm: 100, options: { layout: "FORM" }, poSoNo: "PO-77 / -", deliveryAddress: null, soRemark: null, qcCheckedBy: checker.fullName });

    await t.db.user.update({ where: { id: checker.id }, data: { employeeNo: "ZK287" } });
    await t.db.productionJobOrder.updateMany({ data: { customerRef: null, salesOrderRef: "SO2600016183", soItemRemark: "Urgent" } });
    // Made by somebody else: the label still names who checked the lot out of OQC.
    w.insp = w.sup;
    expect(await make(lot.id, "DELIVERY")).toMatchObject({ poSoNo: "- / SO2600016183", soRemark: "Urgent", qcCheckedBy: "ZK287" });
    // The address changed on the draft delivery order is the one on its next cartons.
    await t.db.deliveryOrder.updateMany({ data: { address: "Lot 12, Rawang" } });
    expect(await make(lot.id, "DELIVERY")).toMatchObject({ deliveryAddress: "Lot 12, Rawang" });

    const skipped = (await w.sup.post("/qc/oqc/skip", { workOrderId: w.woId, qty: 100, reason: "Repeat order", clientTxnId: txn() }).expect(201)).body.data;
    expect((await make(skipped.id)).qcCheckedBy).toBeNull();
  });
});
