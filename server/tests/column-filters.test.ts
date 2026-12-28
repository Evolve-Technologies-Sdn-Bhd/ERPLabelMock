import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { LIST_FILTERS, type FilterDef, type ListId } from "../../web/src/config/list-filters";
import { addDays, dayKey } from "../src/lib/day";
import { setupDb } from "./db-helpers";

/** Separate filter per column of the server-paged lists (lib/column-filter.ts, web config/list-filters.ts). */
const t = setupDb();
const PATHS: Record<ListId, string> = {
  approvals: "/approvals",
  rawMaterials: "/materials?list=materials",
  finishedGoods: "/materials?list=finished",
  colourStandards: "/colour-standards",
  dieCuts: "/die-cuts",
  printTools: "/print-tools",
  inkBatches: "/ink/batches",
  requisitions: "/material/requisitions",
  movements: "/material/transactions",
  pjos: "/planning/production-job-orders?stage=planned",
  workOrders: "/planning/work-orders",
  inspectionsIQC: "/qc/iqc",
  inspectionsOQC: "/qc/oqc",
  shippingLabels: "/qc/labels",
  deviations: "/qc/deviations",
  ncrs: "/qc/ncrs",
  processInspections: "/qc/process-inspections",
  samples: "/samples",
  downtimes: "/shopfloor/downtimes",
  handovers: "/shopfloor/handovers",
  maintenanceOrders: "/maintenance/orders",
  sessions: "/shopfloor/sessions",
  breakdowns: "/shopfloor/breakdowns",
  machineChanges: "/shopfloor/machine-changes",
  rolls: "/rolls",
  audit: "/audit",
  users: "/users",
};
const add = (path: string, q: Record<string, string>) => `${path}${path.includes("?") ? "&" : "?"}${new URLSearchParams(q)}`;
const asked = (d: FilterDef): Record<string, string>[] =>
  d.type === "text"
    ? [{ [`c.${d.key}`]: "x" }]
    : d.type === "choice"
      ? d.options!.map(([v]) => ({ [`c.${d.key}`]: v }))
      : d.type === "number"
        ? [{ [`c.${d.key}.min`]: "1" }, { [`c.${d.key}.max`]: "9" }, { [`c.${d.key}.min`]: "1", [`c.${d.key}.max`]: d.whole ? "9" : "9.5" }]
        : [{ [`c.${d.key}.from`]: "2026-01-01" }, { [`c.${d.key}.to`]: "2026-12-31" }];

describe("column filters", () => {
  it("the server knows every filter the web offers, alone and all together", async () => {
    await t.createAdmin();
    const admin = await t.login("admin");
    for (const [id, defs] of Object.entries(LIST_FILTERS) as [ListId, FilterDef[]][]) {
      const single = defs.flatMap(asked);
      for (const q of [...single, Object.assign({}, ...single)]) {
        const r = await admin.get(add(PATHS[id], q));
        expect(r.status, `${id} ${JSON.stringify(q)} ${JSON.stringify(r.body)}`).toBe(200);
      }
    }
  });

  it("refuses a filter the list does not have and a value that can't be read", async () => {
    await t.createAdmin();
    const admin = await t.login("admin");
    for (const q of [{ "c.nothing": "x" }, { "c.rev.min": "1.5" }, { "c.updated.from": "2026-02-31" }, { "c.obsolete": "maybe" }] as Record<string, string>[]) await admin.get(add("/materials", q)).expect(422);
  });

  it("narrows by every filter given: words, figures, days, choices, relations", async () => {
    await t.createAdmin();
    const admin = await t.login("admin");
    const codes = async (path: string, q: Record<string, string>, key: string) => {
      const r = await admin.get(add(path, q)).expect(200);
      expect(r.body.meta.total).toBe(r.body.data.length);
      return r.body.data.map((x: Record<string, string>) => x[key]).sort();
    };
    const today = dayKey(t.clock.now());

    const face = (await admin.post("/materials", { code: "PP-80", description: "PP white", uom: "M2", supplierName: "Avery" }).expect(201)).body.data.id;
    await admin.post("/materials", { code: "PP-50", description: "PP clear", uom: "M2", supplierName: "UPM" }).expect(201);
    await admin.post("/materials", { code: "INK-C", description: "Cyan", uom: "KG" }).expect(201);
    expect(await codes("/materials", { "c.code": "pp" }, "code")).toEqual(["PP-50", "PP-80"]);
    expect(await codes("/materials", { "c.code": "pp", "c.supplier": "upm" }, "code")).toEqual(["PP-50"]);
    expect(await codes("/materials", { "c.uom": "KG", "c.code": "pp" }, "code")).toEqual([]);

    const print = (await admin.post("/planning/processes", { code: "PRINT", name: "Printing", sequence: 10 }).expect(201)).body.data.id;
    const slit = (await admin.post("/planning/processes", { code: "SLIT", name: "Slitting", sequence: 20 }).expect(201)).body.data.id;
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#0a0" } }).png().toBuffer();
    const file = (await admin.upload("label.png", png).expect(201)).body.data.file.id;
    const bomId = (await admin.post("/boms", { customerCode: "A012", fileId: file, labelDescription: "Mango juice" }).expect(201)).body.data.id;
    await admin.post(`/boms/${bomId}/son-codes`, { lines: [{ materialId: face, quantity: 1 }] }).expect(201);
    const order = async (orderQty: number, requiredDate: string, priority: string, processIds: string[]) => {
      const pjo = (await admin.post("/planning/production-job-orders", { bomId, orderQty, uom: "PCS", requiredDate, priority }).expect(201)).body.data;
      await admin.post(`/planning/production-job-orders/${pjo.id}/release`).expect(200);
      const wo = (await admin.post("/planning/work-orders", { pjoId: pjo.id, quantity: orderQty, processIds }).expect(201)).body.data;
      return { pjo: pjo.pjoNo as string, wo: wo.woNo as string };
    };
    const a = await order(1000, today, "NORMAL", [print, slit]);
    const b = await order(5000, addDays(today, 10), "URGENT", [slit]);
    const pjos = (q: Record<string, string>) => codes("/planning/production-job-orders", q, "pjoNo");
    expect(await pjos({ "c.qty.min": "1000", "c.qty.max": "1000" })).toEqual([a.pjo]);
    expect(await pjos({ "c.qty.min": "1000.5" })).toEqual([b.pjo]);
    expect(await pjos({ "c.required.from": today, "c.required.to": today })).toEqual([a.pjo]);
    expect(await pjos({ "c.required.from": addDays(today, 1) })).toEqual([b.pjo]);
    expect(await pjos({ "c.priority": "URGENT", "c.label": "mango" })).toEqual([b.pjo]);
    expect(await pjos({ "c.partCode": "A012-" })).toEqual([a.pjo, b.pjo]);
    // The figures on the tabs follow the filters.
    expect((await admin.get("/planning/production-job-orders?stage=planned&c.priority=URGENT").expect(200)).body.meta.stages.planned).toBe(1);

    const wos = (q: Record<string, string>) => codes("/planning/work-orders", q, "woNo");
    // Slitting is a step of both, but the current one of b only.
    expect(await wos({ "c.process": "slit" })).toEqual([b.wo]);
    expect(await wos({ "c.process": "print" })).toEqual([a.wo]);
    expect(await wos({ "c.pjo": a.pjo, "c.priority": "URGENT" })).toEqual([]);

    // A person by name; days are plant days.
    await t.createUser("siti", ["PRODUCTION_PLANNER"]);
    expect(await codes("/users", { "c.username": "sit" }, "username")).toEqual(["siti"]);
    expect(await codes("/users", { "c.locked": "yes" }, "username")).toEqual([]);

    // Only the current revision of a colour standard counts.
    const std = (await admin.post("/colour-standards", { code: "CY-1", name: "Cyan", labL: 55, labA: -37, labB: -50, illuminant: "D50", observer: "2", tolerance: 2 }).expect(201)).body.data.id;
    expect(std).toBeTruthy();
    expect(await codes("/colour-standards", { "c.a.max": "-30", "c.tolerance.min": "2" }, "code")).toEqual(["CY-1"]);
    expect(await codes("/colour-standards", { "c.a.min": "-30" }, "code")).toEqual([]);
  });
});
