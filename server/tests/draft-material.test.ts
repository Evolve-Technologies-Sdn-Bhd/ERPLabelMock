import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, dayKey, dayRange } from "../src/lib/day";
import { setupDb } from "./db-helpers";

/** The MRS is made with the draft order, and the release checks the material again (user request 2026-12-28). */
const t = setupDb();
type Api = Awaited<ReturnType<typeof t.login>>;
let admin: Api, planner: Api, sales: Api, store: Api;
let customerId: string, flexo: string, routineId: string, pp: string;

beforeEach(async () => {
  await t.createAdmin();
  for (const [name, role] of [["planner", "PRODUCTION_PLANNER"], ["sales", "SALES_CS"], ["store", "MATERIAL_CONTROLLER"]] as const) await t.createUser(name, [role]);
  [admin, planner, sales, store] = [await t.login("admin"), await t.login("planner"), await t.login("sales"), await t.login("store")];
  customerId = (await t.db.customer.findUniqueOrThrow({ where: { code: "A012" } })).id;
  const print = (await admin.post("/planning/processes", { code: "PRINT", name: "Printing" }).expect(201)).body.data.id;
  flexo = (await admin.post("/planning/machine-categories", { code: "FLEXO", name: "Flexo press", processIds: [print] }).expect(201)).body.data.id;
  for (const [code, rate] of [["FX-01", 300], ["FX-02", 200]] as const) {
    const id = (await admin.post("/planning/machines", { code, name: `Flexo ${code}`, categoryId: flexo }).expect(201)).body.data.id;
    await admin.put(`/planning/machines/${id}/rates`, { rates: [{ processId: print, rate, rateUom: "PCS", ratePer: "MINUTE", setupMinutes: 0 }] }).expect(200);
  }
  for (const s of [{ code: "DAY", name: "Day", startTime: "06:00", endTime: "18:00" }, { code: "NIGHT", name: "Night", startTime: "18:00", endTime: "06:00" }]) await admin.post("/planning/shifts", { ...s, weekdays: [1, 2, 3, 4, 5, 6, 7] }).expect(201);
  routineId = (await admin.post("/shopfloor/routines", { code: "R1", name: "Print only", processIds: [print] }).expect(201)).body.data.id;
  pp = (await admin.post("/materials", { code: "PP-80", description: "PP white 80", uom: "M2" }).expect(201)).body.data.id;
  await admin.post("/materials", { code: "PET-50", description: "PET clear 50", uom: "M2" }).expect(201);
});

/** A label with a released Master Card: 0.01 m² of its material per piece. */
async function label(material = "PP-80") {
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#f80" } }).png().toBuffer();
  const fileId = (await admin.upload("label.png", png).expect(201)).body.data.file.id;
  const bom = (await admin.post("/boms", { customerCode: "A012", fileId, labelDescription: "Lid label", materials: [material], colourCount: 4, labelHeightMm: 47, labelWidthMm: 47 }).expect(201)).body.data as { id: string };
  const quote = (await admin.post("/sales/quotations", { customerId, quoteDate: "2026-11-10", items: [{ bomId: bom.id, form: "SHEET", uom: "PCS", prices: [{ moq: 1, unitPrice: "0.08" }] }] }).expect(201)).body.data.id;
  await admin.post(`/sales/quotations/${quote}/issue`).expect(200);
  const productId = (await admin.post(`/sales/quotations/${quote}/transfer`).expect(200)).body.data[0].productId;
  const card = (await admin.get(`/products/${productId}`).expect(200)).body.data.draft;
  const spec = { ...card.spec, winding: "3", bomDetail: card.component.lines.map((l: { sonCode: string }) => ({ sonCode: l.sonCode, manualQpa: 0.01 })), processDetail: [{ seq: 1, machineCategoryId: flexo }] };
  await admin.patch(`/products/${productId}/cards/${card.id}`, { spec, routineId }).expect(200);
  await admin.post(`/products/${productId}/cards/${card.id}/release`).expect(200);
  return bom.id;
}
const today = () => dayKey(t.clock.now());
const inDays = (n: number) => addDays(today(), n);
const order = async (bomId: string, extra: object = {}) => (await planner.post("/planning/production-job-orders", { bomId, orderQty: 8000, uom: "PCS", ...extra }).expect(201)).body.data.id as string;
const read = async (id: string) => (await planner.get(`/planning/production-job-orders/${id}`).expect(200)).body.data;
const stock = (lotRef: string, qty: number) => store.post("/wms/stock", { materialId: pp, lotRef, qty, uom: "M2" }).expect(201);
const request = async (id: string) => (await store.get(`/wms/requests/${id}`).expect(200)).body.data;
const checkStock = async (id: string) => (await store.post(`/wms/requests/${id}/check`).expect(200)).body.data.status as string;
const releaseCheck = async (id: string, startDate?: string) => (await planner.get(`/planning/production-job-orders/${id}/release-check${startDate ? `?startDate=${startDate}` : ""}`).expect(200)).body.data;
const release = (id: string, body: object = {}) => planner.post(`/planning/production-job-orders/${id}/release`, body);
const booked = async (lotRef: string) => Number((await t.db.demoStockLot.findFirstOrThrow({ where: { lotRef } })).bookedQty);

describe("the MRS of a draft", () => {
  it("is there as soon as Sales sends the order; the WMS books it, but nothing is issued before the release", async () => {
    const bomId = await label();
    const so = (await sales.post("/sales/orders", { customerId, orderDate: "2026-11-10", customerPoNo: "PO-1", lines: [{ bomId, quantity: 8000, uom: "PCS", deliveryDate: "2027-01-31" }] }).expect(201)).body.data.id;
    const pjoId = (await sales.post(`/sales/orders/${so}/send`).expect(200)).body.data.productionJobOrders[0].id;
    const p = await read(pjoId);
    expect(p).toMatchObject({ status: "DRAFT", material: { waiting: null, mrs: [{ status: "OPEN", wmsStatus: "REQUESTED" }] }, machines: [{ categories: [{ code: "FLEXO", name: "Flexo press" }], assigned: [{ code: "FX-01" }] }] });
    const mrsId = p.material.mrs[0].id;
    expect((await planner.get("/planning/production-job-orders?material=REQUESTED").expect(200)).body.data).toMatchObject([{ id: pjoId, material: "REQUESTED" }]);
    expect((await store.get(`/wms/requests?q=${p.pjoNo}`).expect(200)).body.data).toMatchObject([{ id: mrsId, pjoNo: p.pjoNo, draftOrder: true }]);
    expect((await store.get(`/material/requisitions?q=${p.pjoNo}`).expect(200)).body.data).toMatchObject([{ id: mrsId, workOrder: null, pjoNo: p.pjoNo }]);
    expect((await store.get(`/material/requisitions/${mrsId}`).expect(200)).body.data).toMatchObject({ workOrder: null, pjo: { pjoNo: p.pjoNo, status: "DRAFT" } });
    // The store and purchasing work on it already.
    await stock("L1", 50);
    expect(await checkStock(mrsId)).toBe("SHORT");
    const pr = (await store.post(`/wms/requests/${mrsId}/purchase-request`).expect(201)).body.data.id;
    expect((await store.get(`/wms/purchase-requests/${pr}`).expect(200)).body.data.pjo.pjoNo).toBe(p.pjoNo);
    const lineId = (await request(mrsId)).lines[0].lineId;
    expect((await store.post(`/material/lines/${lineId}/issue`, { qty: 10, lotRef: "L1", clientTxnId: crypto.randomUUID() }).expect(422)).body.code).toBe("PJO_NOT_RELEASED");
    // The printed order has the category and the machine before the release.
    expect((await planner.get(`/planning/production-job-orders/${pjoId}/sheet`).expect(200)).body.data.sheets[0].steps).toEqual([{ seq: 1, process: "Printing", category: "FLEXO", available: ["FX-01", "FX-02"], assigned: ["FX-01"] }]);
    // The same MRS goes to the job at release.
    await release(pjoId, { materialReason: "The rest is on order" }).expect(200);
    expect((await read(pjoId)).material.mrs.map((m: { id: string }) => m.id)).toEqual([mrsId]);
    await store.post(`/material/lines/${lineId}/issue`, { qty: 10, lotRef: "L1", clientTxnId: crypto.randomUUID() }).expect(201);
    expect((await planner.get(`/planning/production-job-orders/${pjoId}/sheet`).expect(200)).body.data.sheets[0].steps[0].category).toBe("FLEXO");
  });

  it("follows the quantity: more is booked, too much goes back; another label makes a new one", async () => {
    const id = await order(await label());
    const mrsId = (await read(id)).material.mrs[0].id;
    await stock("L1", 100);
    expect(await checkStock(mrsId)).toBe("READY");
    expect(await booked("L1")).toBe(80);
    const edit = (body: object) => planner.patch(`/planning/production-job-orders/${id}`, body).expect(200);
    await edit({ orderQty: 5000 });
    expect(await request(mrsId)).toMatchObject({ wmsStatus: "READY", lines: [{ requested: "50", booked: "50" }] });
    expect(await booked("L1")).toBe(50);
    await edit({ orderQty: 12000 });
    expect(await request(mrsId)).toMatchObject({ wmsStatus: "SHORT", lines: [{ requested: "120", booked: "100", short: "20" }] });
    // A change that does not touch the material leaves it alone.
    const changes = () => t.db.auditLog.count({ where: { action: "MRS_QUANTITY_CHANGED" } });
    expect(await changes()).toBe(2);
    await edit({ remarks: "Call first" });
    expect(await changes()).toBe(2);
    await edit({ bomId: await label("PET-50") });
    const mrs = (await read(id)).material.mrs;
    expect(mrs).toHaveLength(1);
    expect(mrs[0].id).not.toBe(mrsId);
    expect(await request(mrsId)).toMatchObject({ status: "CANCELLED", wmsStatus: "RELEASED" });
    expect(await booked("L1")).toBe(0);
  });

  it("gives its stock to the next order when the draft is cancelled", async () => {
    const bom = await label();
    const [a, b] = [await order(bom), await order(bom)];
    const [ma, mb] = [(await read(a)).material.mrs[0].id, (await read(b)).material.mrs[0].id];
    await stock("L1", 80);
    expect([await checkStock(ma), await checkStock(mb)]).toEqual(["READY", "SHORT"]);
    const r = (await planner.post(`/planning/production-job-orders/${a}/cancel`, { reason: "Customer stopped it" }).expect(200)).body.data;
    expect(r.material.cancelled).toHaveLength(1);
    expect((await request(ma)).wmsStatus).toBe("RELEASED");
    expect((await request(mb)).wmsStatus).toBe("READY");
  });
});

describe("release without material", () => {
  it("asks the planner when the order starts within 24 hours: a reason releases it", async () => {
    const id = await order(await label(), { requiredDate: inDays(10) });
    expect(await releaseCheck(id)).toMatchObject({ soon: true, material: { ready: false, lines: [{ materialCode: "PP-80", need: "80", available: "0", short: "80" }] } });
    const no = await release(id).expect(422);
    expect(no.body.code).toBe("MATERIAL_NOT_READY");
    expect((await read(id)).status).toBe("DRAFT");
    await release(id, { materialReason: "Roll arrives tonight" }).expect(200);
    expect(await t.db.auditLog.findFirstOrThrow({ where: { action: "PJO_RELEASED" } })).toMatchObject({ remarks: "Roll arrives tonight" });
    // It still can't start without material.
    expect((await read(id)).material.waiting).toContain("Waiting for material");
  });

  it("does not ask when the stock is there now, checked by the WMS or not", async () => {
    const id = await order(await label(), { requiredDate: inDays(1) });
    expect(await releaseCheck(id)).toMatchObject({ soon: true, material: { ready: false } });
    await stock("L1", 80);
    expect((await releaseCheck(id)).material).toMatchObject({ ready: true, lines: [{ available: "80", short: "0" }] });
    await release(id).expect(200);
  });

  it("does not ask when it starts and is due later than 24 hours, but asks when only the due date is near", async () => {
    const bom = await label();
    // Both machines are taken for days: these start later.
    for (let i = 0; i < 2; i++) await order(bom, { orderQty: 1_500_000, priority: "HIGH" });
    const later = await order(bom, { requiredDate: inDays(10) });
    expect((await releaseCheck(later)).soon).toBe(false);
    await release(later).expect(200);
    const due = await order(bom, { requiredDate: inDays(1), priority: "LOW" });
    expect((await releaseCheck(due)).soon).toBe(true);
    expect((await release(due).expect(422)).body.code).toBe("MATERIAL_NOT_READY");
  });

  it("starts it on a later day the planner chooses, on the machine that is best then; Put first lifts the day", async () => {
    const id = await order(await label());
    const day = inDays(3);
    const issue = async (startDate: string) => (await release(id, { startDate }).expect(422)).body.issues[0].path;
    expect([await issue(today()), await issue(inDays(40))]).toEqual(["startDate", "startDate"]);
    const suggestion = await releaseCheck(id, day);
    expect(suggestion).toMatchObject({ soon: true, startDates: { from: inDays(1), to: inDays(14) }, estimate: { machines: [{ seq: 1 }] } });
    expect(new Date(suggestion.estimate.start).getTime()).toBeGreaterThanOrEqual(dayRange(day).start.getTime());
    await release(id, { startDate: day, machines: suggestion.estimate.machines }).expect(200);
    const p = await read(id);
    expect(p.startDate.slice(0, 10)).toBe(day);
    // The material comes: it is planned by itself, not before that day.
    await stock("L1", 80);
    await checkStock(p.material.mrs[0].id);
    const planned = (await read(id)).plan;
    expect(new Date(planned.start).getTime()).toBeGreaterThanOrEqual(dayRange(day).start.getTime());
    const workOrderId = p.workOrders[0].id;
    const run = (await planner.post("/planning/schedule/urgent", { workOrderId, reason: "Customer is waiting" }).expect(201)).body.data.id;
    await planner.post(`/planning/schedule/runs/${run}/apply`).expect(200);
    const now = await read(id);
    expect(now.startDate).toBeNull();
    expect(new Date(now.plan.start).getTime()).toBeLessThan(dayRange(day).start.getTime());
  });
});

describe("the pick list", () => {
  it("has the material of a draft with the lots booked for it, marked as not to issue yet", async () => {
    const id = await order(await label());
    const p = await read(id);
    await stock("L1", 50);
    await stock("L2", 100);
    expect(await checkStock(p.material.mrs[0].id)).toBe("READY");
    const list = (await store.get("/material/requisitions/pick-list").expect(200)).body.data;
    const lots = [{ lotRef: "L1", qty: "50" }, { lotRef: "L2", qty: "30" }];
    expect(list.materials).toMatchObject([{ materialCode: "PP-80", toPick: "80", later: "80" }]);
    expect(list.lines).toMatchObject([{ jobNo: p.pjoNo, hold: "NOT_RELEASED", toPick: "80" }]);
    for (const x of [list.materials[0], list.lines[0]]) expect([...x.lots].sort((a, b) => a.lotRef.localeCompare(b.lotRef))).toEqual(lots);
  });
});
