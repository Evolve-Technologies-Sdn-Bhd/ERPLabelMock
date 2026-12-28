import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { setupDb } from "./db-helpers";

/** Machines of a Production Job Order from the draft on, confirmed by the planner's release (user request 2026-12-28). */
const t = setupDb();
type Api = Awaited<ReturnType<typeof t.login>>;
let admin: Api, planner: Api, sales: Api;
let customerId: string, print: string, flexo: string, routineId: string;
let m: Record<"FX-01" | "FX-02" | "FX-03", string>;

beforeEach(async () => {
  await t.createAdmin();
  await t.createUser("planner", ["PRODUCTION_PLANNER"]);
  await t.createUser("sales", ["SALES_CS"]);
  [admin, planner, sales] = [await t.login("admin"), await t.login("planner"), await t.login("sales")];
  customerId = (await t.db.customer.findUniqueOrThrow({ where: { code: "A012" } })).id;
  print = (await admin.post("/planning/processes", { code: "PRINT", name: "Printing" }).expect(201)).body.data.id;
  flexo = (await admin.post("/planning/machine-categories", { code: "FLEXO", name: "Flexo", processIds: [print] }).expect(201)).body.data.id;
  m = { "FX-01": "", "FX-02": "", "FX-03": "" };
  // The first is the fastest.
  for (const [code, rate] of [["FX-01", 300], ["FX-02", 200], ["FX-03", 100]] as const) {
    m[code] = (await admin.post("/planning/machines", { code, name: `Flexo ${code}`, categoryId: flexo }).expect(201)).body.data.id;
    await admin.put(`/planning/machines/${m[code]}/rates`, { rates: [{ processId: print, rate, rateUom: "PCS", ratePer: "MINUTE", setupMinutes: 0 }] }).expect(200);
  }
  for (const s of [{ code: "DAY", name: "Day", startTime: "06:00", endTime: "18:00" }, { code: "NIGHT", name: "Night", startTime: "18:00", endTime: "06:00" }]) await admin.post("/planning/shifts", { ...s, weekdays: [1, 2, 3, 4, 5, 6, 7] }).expect(201);
  routineId = (await admin.post("/shopfloor/routines", { code: "R1", name: "Print only", processIds: [print] }).expect(201)).body.data.id;
  await admin.post("/materials", { code: "PP-80", description: "PP white 80", uom: "M2" }).expect(201);
});

/** A label whose released Master Card has these machines ticked. */
async function label(ticked: string[]) {
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#f80" } }).png().toBuffer();
  const fileId = (await admin.upload("label.png", png).expect(201)).body.data.file.id;
  const bom = (await admin.post("/boms", { customerCode: "A012", fileId, labelDescription: "Lid label", materials: ["PP-80"], colourCount: 4, labelHeightMm: 47, labelWidthMm: 47 }).expect(201)).body.data as { id: string };
  const quote = (await admin.post("/sales/quotations", { customerId, quoteDate: "2026-11-10", items: [{ bomId: bom.id, form: "SHEET", uom: "PCS", prices: [{ moq: 1, unitPrice: "0.08" }] }] }).expect(201)).body.data.id;
  await admin.post(`/sales/quotations/${quote}/issue`).expect(200);
  const productId = (await admin.post(`/sales/quotations/${quote}/transfer`).expect(200)).body.data[0].productId;
  const card = (await admin.get(`/products/${productId}`).expect(200)).body.data.draft;
  const spec = { ...card.spec, winding: "3", bomDetail: card.component.lines.map((l: { sonCode: string }) => ({ sonCode: l.sonCode, manualQpa: 0.01 })), processDetail: [{ seq: 1, machineCategoryId: flexo, defaultMachineIds: ticked }] };
  await admin.patch(`/products/${productId}/cards/${card.id}`, { spec, routineId }).expect(200);
  await admin.post(`/products/${productId}/cards/${card.id}/release`).expect(200);
  return bom.id;
}
const read = async (id: string) => (await planner.get(`/planning/production-job-orders/${id}`).expect(200)).body.data;
const codes = (list: { code: string }[]) => list.map((x) => x.code);
const step = async (id: string) => {
  const s = (await read(id)).machines[0];
  return { available: codes(s.available), assigned: codes(s.assigned), chosen: s.chosen, locked: s.locked };
};
const order = async (bomId: string, orderQty = 6000) => (await planner.post("/planning/production-job-orders", { bomId, orderQty, uom: "PCS" }).expect(201)).body.data.id as string;
const assign = (id: string, machineId: string | null, by = planner) => by.put(`/planning/production-job-orders/${id}/machines`, { machines: [{ seq: 1, machineId }] });
const release = (id: string, body: object = {}) => planner.post(`/planning/production-job-orders/${id}/release`, { materialReason: "Material follows", ...body });
/** A new plan, as Replan makes it: the machine of the job. */
async function replan(pjoId: string) {
  // The plan only takes orders whose material is out.
  await t.db.materialRequisition.updateMany({ where: { workOrder: { pjoId } }, data: { wmsStatus: null } });
  const id = (await planner.post("/planning/schedule/runs", {}).expect(201)).body.data.id;
  await planner.post(`/planning/schedule/runs/${id}/apply`).expect(200);
  const run = await t.db.scheduleRun.findUniqueOrThrow({ where: { id }, include: { operations: { where: { workOrder: { pjoId } }, include: { machine: true } } } });
  return { machines: run.operations.map((o) => o.machine.code), unscheduled: (run.summary as { unscheduled: { detail: string }[] }).unscheduled };
}

describe("a draft order", () => {
  it("has its machine as soon as Sales sends the order: a ticked one, or any of the category", async () => {
    const [ticked, open] = [await label([m["FX-02"], m["FX-03"]]), await label([])];
    const so = (await sales.post("/sales/orders", { customerId, orderDate: "2026-11-10", customerPoNo: "PO-1", lines: [ticked, open].map((bomId) => ({ bomId, quantity: 6000, uom: "PCS", deliveryDate: "2027-01-31" })) }).expect(201)).body.data.id;
    const [a, b] = (await sales.post(`/sales/orders/${so}/send`).expect(200)).body.data.productionJobOrders as { id: string }[];
    // FX-01 is the fastest, but not ticked for the first label.
    expect(await step(a!.id)).toEqual({ available: ["FX-02", "FX-03"], assigned: ["FX-02"], chosen: false, locked: false });
    expect(await step(b!.id)).toEqual({ available: ["FX-01", "FX-02", "FX-03"], assigned: ["FX-01"], chosen: false, locked: false });
    // The list shows both and filters by either.
    const list = async (qs: string) => (await planner.get(`/planning/production-job-orders?stage=planned${qs}`).expect(200)).body.data as { id: string; machines: { assigned: { code: string }[] }[] }[];
    expect((await list("")).find((p) => p.id === a!.id)!.machines[0]!.assigned).toMatchObject([{ code: "FX-02" }]);
    expect((await list(`&machineId=${m["FX-01"]}`)).map((p) => p.id)).toEqual([b!.id]);
    expect((await list(`&availableMachineId=${m["FX-01"]}`)).map((p) => p.id)).toEqual([b!.id]);
    expect(await list(`&availableMachineId=${m["FX-03"]}`)).toHaveLength(2);
    // Nothing is on the shop floor yet.
    expect(await t.db.workOrder.count()).toBe(0);
  });

  it("keeps the planner's choice while the queue changes, and can go back to automatic", async () => {
    const bom = await label([m["FX-01"], m["FX-02"]]);
    const id = await order(bom);
    expect((await step(id)).assigned).toEqual(["FX-01"]);
    await assign(id, m["FX-02"]).expect(200);
    await order(bom);
    expect(await step(id)).toMatchObject({ assigned: ["FX-02"], chosen: true });
    expect((await assign(id, m["FX-03"]).expect(422)).body.issues[0].message).toContain("Master Card allows");
    await assign(id, m["FX-01"], sales).expect(403);
    await assign(id, null).expect(200);
    expect(await step(id)).toMatchObject({ assigned: ["FX-01"], chosen: false });
  });
});

describe("release", () => {
  it("confirms the machine: a new plan never moves it, a machine change does", async () => {
    const id = await order(await label([m["FX-01"], m["FX-02"]]));
    expect((await release(id, { machines: [{ seq: 1, machineId: m["FX-03"] }] }).expect(422)).body.issues[0].path).toBe("machines.0.machineId");
    await release(id, { machines: [{ seq: 1, machineId: m["FX-02"] }] }).expect(200);
    expect(await step(id)).toEqual({ available: ["FX-01", "FX-02"], assigned: ["FX-02"], chosen: false, locked: true });
    expect((await assign(id, m["FX-01"]).expect(422)).body.code).toBe("PJO_NOT_DRAFT");
    // FX-01 is faster and free.
    expect((await replan(id)).machines).toEqual(["FX-02"]);

    // Down without a repair time: the job waits for a decision.
    await admin.put(`/shopfloor/machines/${m["FX-02"]}/status`, { status: "MAINTENANCE", note: "Gearbox" }).expect(200);
    const waits = await replan(id);
    expect(waits.machines).toEqual([]);
    expect(waits.unscheduled[0]!.detail).toBe("Its machine can't be used now");
    const wo = await t.db.workOrder.findFirstOrThrow({ where: { pjoId: id }, include: { processes: true } });
    const down = (await planner.get("/planning/schedule/delivery").expect(200)).body.data.down[0];
    expect(down.stuck[0]).toMatchObject({ woNo: wo.woNo, started: false, best: { code: "FX-01", move: true } });
    await admin.post("/shopfloor/machine-changes", { woProcessId: wo.processes[0]!.id, toMachineId: m["FX-01"], reason: "FX-02 is down", clientTxnId: crypto.randomUUID() }).expect(201);
    expect(await step(id)).toMatchObject({ assigned: ["FX-01"], locked: true });
    expect((await replan(id)).machines).toEqual(["FX-01"]);
  });

  it("takes the machine of the draft when none is given, and a cut queue still moves it", async () => {
    const id = await order(await label([m["FX-01"], m["FX-02"]]));
    await release(id).expect(200);
    expect(await step(id)).toMatchObject({ assigned: ["FX-01"], locked: true });
    await replan(id);
    const wo = await t.db.workOrder.findFirstOrThrow({ where: { pjoId: id }, include: { processes: true } });
    // Another machine without a machine change is refused on the floor.
    const scan = (await admin.get(`/shopfloor/work-orders/by-number/${wo.woNo}?machineId=${m["FX-02"]}`).expect(200)).body.data.eligibility;
    expect(JSON.stringify(scan)).toContain("is assigned to FX-01");
    const put = async (extra: object) => {
      const run = (await admin.post("/planning/schedule/urgent", { workOrderId: wo.id, reason: "Customer line down", ...extra }).expect(201)).body.data;
      await admin.post(`/planning/schedule/runs/${run.id}/apply`).expect(200);
      return (await step(id)).assigned;
    };
    expect(await put({})).toEqual(["FX-01"]);
    expect(await put({ move: { woProcessId: wo.processes[0]!.id, machineId: m["FX-02"] } })).toEqual(["FX-02"]);
  });

  it("leaves a process without a machine to the schedule", async () => {
    const id = await order(await label([]));
    await t.db.pjoMachine.deleteMany();
    await release(id).expect(200);
    expect((await step(id)).locked).toBe(false);
    expect((await replan(id)).machines).toEqual(["FX-01"]);
  });
});
