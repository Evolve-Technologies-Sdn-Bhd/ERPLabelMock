import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { setupDb } from "./db-helpers";

/** One pick list for every MRS of the filtered list, whatever its Job Order (user request 2026-12-28). */
const t = setupDb();
type Api = Awaited<ReturnType<typeof t.login>>;
let admin: Api, planner: Api, store: Api;
let pp: string, ink: string, print: string;
const LIST = "/material/requisitions/pick-list";

beforeEach(async () => {
  await t.createAdmin();
  await t.createUser("planner", ["PRODUCTION_PLANNER"]);
  await t.createUser("store", ["MATERIAL_CONTROLLER"]);
  [admin, planner, store] = [await t.login("admin"), await t.login("planner"), await t.login("store")];
  print = (await admin.post("/planning/processes", { code: "PRINT", name: "Printing" }).expect(201)).body.data.id;
  const flexo = (await admin.post("/planning/machine-categories", { code: "FLEXO", name: "Flexo press", processIds: [print] }).expect(201)).body.data.id;
  await admin.post("/planning/machines", { code: "FX-01", name: "Flexo 1", categoryId: flexo }).expect(201);
  pp = (await admin.post("/materials", { code: "PP-80", description: "PP white 80", uom: "M2" }).expect(201)).body.data.id;
  ink = (await admin.post("/materials", { code: "INK-C", description: "Ink cyan", uom: "KG" }).expect(201)).body.data.id;
});

/** A released Job Order of its own label with an MRS for `qty` M2 of PP-80 and 2 KG of ink. */
async function job(qty: number, requiredDate: string) {
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#0a0" } }).png().toBuffer();
  const fileId = (await admin.upload("label.png", png).expect(201)).body.data.file.id;
  const bomId = (await admin.post("/boms", { customerCode: "A012", fileId, labelDescription: "Lid label" }).expect(201)).body.data.id;
  await admin.post(`/boms/${bomId}/son-codes`, { lines: [{ materialId: pp, quantity: 1 }, { materialId: ink, quantity: 1 }] }).expect(201);
  const sons = (await admin.get(`/boms/${bomId}`).expect(200)).body.data.components as { sonCodeId: string }[];
  const pjoId = (await admin.post("/planning/production-job-orders", { splitJobs: true, bomId, orderQty: 1000, uom: "PCS", requiredDate }).expect(201)).body.data.id;
  await admin.post(`/planning/production-job-orders/${pjoId}/release`).expect(200);
  const wo = (await admin.post("/planning/work-orders", { pjoId, quantity: 1000, processIds: [print] }).expect(201)).body.data as { id: string; woNo: string };
  await admin.post(`/planning/work-orders/${wo.id}/release`).expect(200);
  const mrs = (await planner.post("/material/requisitions", { workOrderId: wo.id, lines: [{ sonCodeId: sons[0]!.sonCodeId, requestedQty: qty }, { sonCodeId: sons[1]!.sonCodeId, requestedQty: 2 }] }).expect(201)).body.data as { id: string; mrsNo: string };
  const lines = (await store.get(`/material/requisitions/${mrs.id}`).expect(200)).body.data.lines as { id: string; materialCode: string }[];
  return { wo, ...mrs, lineOf: (code: string) => lines.find((l) => l.materialCode === code)!.id };
}
const pick = async (query = "") => (await store.get(`${LIST}${query}`).expect(200)).body.data;
const issue = (lineId: string, qty: number) => store.post(`/material/lines/${lineId}/issue`, { qty, clientTxnId: crypto.randomUUID() }).expect(201);

describe("pick list of several MRS", () => {
  it("adds up what is left to issue per material over Job Orders, and says which MRS each quantity is for", async () => {
    const late = await job(100.5, "2026-12-20");
    const soon = await job(50, "2026-12-10");
    await issue(late.lineOf("PP-80"), 30.25);
    const all = await pick();
    expect(all).toMatchObject({ matching: 2, toPick: 2 });
    expect(all.materials).toMatchObject([
      { materialCode: "INK-C", uom: "KG", toPick: "4", later: "0", mrsCount: 2 },
      { materialCode: "PP-80", description: "PP white 80", uom: "M2", toPick: "120.25", later: "0", mrsCount: 2 },
    ]);
    // Per material, the order required first comes first.
    expect(all.lines.filter((l: { materialCode: string }) => l.materialCode === "PP-80")).toMatchObject([
      { mrsNo: soon.mrsNo, jobNo: soon.wo.woNo, toPick: "50", hold: null },
      { mrsNo: late.mrsNo, jobNo: late.wo.woNo, toPick: "70.25", hold: null },
    ]);
  });

  it("follows the filters of the list, and leaves out what is issued, cancelled or finished", async () => {
    const a = await job(100, "2026-12-10");
    const b = await job(40, "2026-12-11");
    for (const query of [`?q=${b.mrsNo}`, `?c.no=${b.mrsNo}`, `?c.job=${b.wo.woNo}`]) {
      expect(await pick(query)).toMatchObject({ matching: 1, toPick: 1, materials: [{ materialCode: "INK-C", toPick: "2" }, { materialCode: "PP-80", toPick: "40" }] });
    }
    await store.get(`${LIST}?c.nothing=1`).expect(422);
    // A material issued in full is off the list; the rest of its MRS stays.
    await issue(a.lineOf("INK-C"), 2);
    expect(await pick("?status=PARTIALLY_ISSUED")).toMatchObject({ matching: 1, toPick: 1, materials: [{ materialCode: "PP-80", toPick: "100" }] });
    await issue(a.lineOf("PP-80"), 100);
    await planner.post(`/material/requisitions/${b.id}/cancel`, { reason: "Raised twice" }).expect(200);
    expect(await pick()).toEqual({ matching: 2, toPick: 0, materials: [], lines: [] });
  });

  it("marks a job on hold: its part of the total can't be issued yet", async () => {
    const a = await job(100, "2026-12-10");
    const b = await job(40, "2026-12-11");
    await admin.post(`/planning/work-orders/${a.wo.id}/hold`, { reason: "Artwork query" }).expect(200);
    const list = await pick("?c.material=PP-80");
    // Filtered by material: the ink of the same MRS is not on it.
    expect(list.materials).toMatchObject([{ materialCode: "PP-80", toPick: "140", later: "100" }]);
    expect(list.lines).toMatchObject([{ mrsNo: a.mrsNo, hold: "ON_HOLD" }, { mrsNo: b.mrsNo, hold: null }]);
  });

  it("needs a material permission, and takes a template of its own", async () => {
    await t.createUser("nobody", []);
    await (await t.login("nobody")).get(LIST).expect(403);
    const layout = {
      page: { size: "A4", orientation: "portrait", marginMm: 10, fontSizePt: 10, accent: "neutral", density: "compact" },
      header: { showLogo: true, logoAlign: "left", showCompanyName: true, showAddress: true, showContact: true, showRegistration: true, title: "MATERIAL PICK LIST", subtitle: "", showDocNo: false, showDocDate: false, showBarcode: false, repeat: "all", divider: true, extraText: "" },
      sections: [{ key: "totals", enabled: true, title: "Total to pick", columns: ["materialCode", "toPick"] }],
      notes: { title: "", text: "" },
      signatures: [{ label: "Picked by" }],
      footer: { left: "", center: "", right: "", showPageNumbers: true, divider: true },
    };
    await admin.post("/documents/templates", { code: "PICK", name: "Pick list", docType: "MRS_PICK_LIST", layout }).expect(201);
    expect((await store.get("/documents/templates?docType=MRS_PICK_LIST").expect(200)).body.data).toMatchObject([{ code: "PICK", isDefault: true }]);
  });
});
