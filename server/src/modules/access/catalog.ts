/**
 * Permission catalog - the single list of capabilities. Every route checks a
 * key from here; nothing checks role names. The seed mirrors this list into
 * the `permissions` table and creates the suggested role templates, which
 * administrators may then change (except the Administrator role, which always
 * holds every key).
 *
 * The role editor shows it as it stands here (user request 2026-12-28): module =
 * the menu, area = the page, description = what it allows in a few plain words,
 * the key never. Every page has its own "View", first in its area.
 * A task of the handheld names its place there too (`handheld`): the Handheld tab
 * lists it again, with the same key, because both screens use one backend rule.
 */
export type ModuleKey = "core" | "bom" | "planning" | "material" | "shopfloor" | "qc" | "sample" | "reports" | "handheld" | "sales" | "wms" | "system";

interface Extra {
  /** Where the handheld uses it: [group on the Handheld tab, what it allows there]. */
  handheld?: [area: string, description: string];
  /** Split off from this older key: every role that holds that key gets this one when it is new (`syncReferenceData`). */
  from?: string;
}
export interface PermissionDef extends Extra {
  key: string;
  module: ModuleKey;
  area: string;
  description: string;
}

const p = (module: ModuleKey, area: string, key: string, description: string, extra: Extra = {}): PermissionDef => ({ key, module, area, description, ...extra });
/** View and maintain of one master page, split off from the shared keys the masters had before. */
const master = (area: string, name: string, view: string, manage: string) => [
  p("core", area, `core.${name}.view`, "View", { from: view }),
  p("core", area, `core.${name}.manage`, "Add and edit", { from: manage }),
];
const REFS = ["bom.view", "bom.material.manage"] as const;
/** No longer in the catalog; roles that held them keep the rows, which is what the split below reads. */
const PLANT = ["planning.master.view", "planning.master.manage"] as const;

export const PERMISSIONS: readonly PermissionDef[] = [
  // Core: master data
  p("core", "Product Master", "core.product.view", "View", { from: "bom.view" }),
  p("core", "Product Master", "bom.material.manage", "Add and edit"),
  ...master("Unit of Measure", "unit", ...REFS),
  p("core", "EPC", "planning.epc.view", "View"),
  p("core", "EPC", "planning.epc.manage", "Create, print and void"),
  ...master("Print Tooling Master", "tooling", ...PLANT),
  ...master("Process", "process", ...PLANT),
  p("core", "Routine Master", "shopfloor.routine.view", "View"),
  p("core", "Routine Master", "shopfloor.routine.manage", "Add and edit"),
  ...master("Machine and Machine Category", "machine", ...PLANT),
  p("core", "Handheld Device", "core.device.view", "View", { from: "planning.master.view" }),
  p("core", "Handheld Device", "shopfloor.device.manage", "Assign to a machine"),
  ...master("Shift Calendar", "calendar", ...PLANT),
  p("core", "Defect Master", "qc.defect.view", "View"),
  p("core", "Defect Master", "qc.defect.manage", "Add and edit"),
  p("core", "Inspection Template", "qc.template.view", "View", { from: "qc.iqc.view" }),
  p("core", "Inspection Template", "qc.template.manage", "Add and edit"),
  p("core", "Reason Code", "planning.reason.view", "View", { from: "planning.mrs.view" }),
  p("core", "Reason Code", "planning.reason.manage", "Add and edit"),
  p("core", "Colour Standard Master", "qc.colour.view", "View"),
  p("core", "Colour Standard Master", "qc.colour.manage", "Add and edit"),
  ...master("Customer Master", "customer", ...REFS),
  ...master("End User Master", "enduser", ...REFS),
  ...master("Supplier Master", "supplier", ...REFS),
  ...master("Warehouse Master", "warehouse", ...REFS),

  // Master Card (Part Code -> materials -> released card)
  p("bom", "Master Card", "bom.view", "View"),
  p("bom", "Master Card", "bom.product.manage", "Create and edit drafts"),
  p("bom", "Master Card", "bom.mastercard.release", "Release for production"),
  p("bom", "Part Code", "bom.create", "Create"),
  p("bom", "Part Code", "bom.edit", "Edit the details"),
  p("bom", "Part Code", "bom.status", "Activate and deactivate"),
  p("bom", "Artwork", "bom.artwork.upload", "Upload and replace"),
  p("bom", "Artwork", "bom.artwork.revise", "Go back to an earlier version"),
  p("bom", "Materials of a Part Code", "bom.son.add", "Add"),
  p("bom", "Materials of a Part Code", "bom.son.edit", "Edit"),
  p("bom", "Materials of a Part Code", "bom.son.remove", "Remove"),
  p("bom", "Materials of a Part Code", "bom.revision.manage", "Go back to an earlier list"),
  p("bom", "Customer Approval", "bom.approval.manage", "Send to the customer and record the answer"),

  // Planning
  p("planning", "Production Job Order", "planning.pjo.view", "View"),
  p("planning", "Production Job Order", "planning.pjo.create", "Create and edit"),
  p("planning", "Production Job Order", "planning.pjo.release", "Release to production"),
  p("planning", "Production Job Order", "planning.completion.complete", "Finish an order"),
  p("planning", "Production Job Order", "planning.completion.override", "Finish an order that has warnings"),
  p("planning", "Job Order", "planning.jo.view", "View"),
  p("planning", "Job Order", "planning.jo.create", "Create and edit"),
  p("planning", "Job Order", "planning.jo.release", "Release, set priority and cancel"),
  p("planning", "Job Order", "planning.jo.hold", "Hold and release the hold"),
  p("planning", "Job Order", "planning.jo.complete", "Confirm it is completed"),
  p("planning", "Machine Schedule", "planning.schedule.view", "View"),
  p("planning", "Machine Schedule", "planning.schedule.manage", "Replan and change the settings"),
  p("planning", "Machine Schedule", "planning.schedule.urgent", "Put a job first"),

  // Material
  p("material", "Material Requisition Sheet", "planning.mrs.view", "View"),
  p("material", "Material Requisition Sheet", "planning.mrs.issue", "Create, cancel and issue"),
  p("material", "Material Movement", "shopfloor.material.issue", "Issue material to a job", { handheld: ["Material", "Issue material to a job"] }),
  p("material", "Material Movement", "planning.mrs.additional", "Issue additional material", { handheld: ["Material", "Issue additional material"] }),
  p("material", "Material Movement", "shopfloor.mrs.return", "Return material", { handheld: ["Material", "Return material"] }),
  p("material", "Material Movement", "shopfloor.mrs.reject", "Reject material", { handheld: ["Material", "Reject material"] }),
  p("material", "Material Movement", "shopfloor.scrap.record", "Scrap material", { handheld: ["Material", "Scrap material"] }),
  p("material", "Ink Batch", "planning.ink.view", "View"),
  p("material", "Ink Batch", "planning.ink.manage", "Mix, issue, return and scrap", { handheld: ["Material", "Issue ink to a job"] }),

  // Shopfloor
  p("shopfloor", "Machine Output Control", "shopfloor.output.view", "View machines, output and downtime"),
  p("shopfloor", "Check In/Check Out", "shopfloor.wip.view", "View"),
  p("shopfloor", "Check In/Check Out", "shopfloor.output.record", "Check In, record output and Check Out", { handheld: ["Job on a machine", "Check In, record output and Check Out"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.session.supervise", "Work on another operator's job", { handheld: ["Job on a machine", "Work on another operator's job"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.machine.any", "Use any machine", { handheld: ["Job on a machine", "Use any machine"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.output.correct", "Correct recorded output"),
  p("shopfloor", "Supervisor approval", "shopfloor.start.early", "Start a job before its planned day", { handheld: ["Supervisor approval", "Start a job before its planned day"] }),
  p("shopfloor", "Supervisor approval", "shopfloor.process.authorize", "Allow partial transfer, split and extra quantity", { handheld: ["Supervisor approval", "Allow partial transfer, split and extra quantity"] }),
  p("shopfloor", "Supervisor approval", "shopfloor.reject.approve", "Allow work above the reject limit"),
  p("shopfloor", "Machine Downtime", "shopfloor.breakdown.report", "Report a breakdown", { handheld: ["Machine", "Report a breakdown"] }),
  p("shopfloor", "Machine Downtime", "shopfloor.breakdown.release", "Put a machine back to work"),
  p("shopfloor", "Machine Change", "shopfloor.machine.change", "Ask for a machine change", { handheld: ["Machine", "Ask for a machine change"] }),
  p("shopfloor", "Machine Change", "shopfloor.machine.change.approve", "Approve a machine change", { handheld: ["Machine", "Approve a machine change"] }),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.view", "View"),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.manage", "Plan the maintenance"),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.perform", "Start and finish the work"),
  p("shopfloor", "Shift Handover", "shopfloor.handover.view", "View", { handheld: ["Shift handover", "View"] }),
  p("shopfloor", "Shift Handover", "shopfloor.handover.record", "Write and receive", { handheld: ["Shift handover", "Write and receive"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.view", "View", { handheld: ["Rolls", "View"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.manage", "Register, split, join, move, hold and use", { handheld: ["Rolls", "Register, move, hold and use"] }),

  // QC
  p("qc", "IQC (received material)", "qc.iqc.view", "View"),
  p("qc", "IQC (received material)", "qc.iqc.inspect", "Inspect", { handheld: ["IQC (received material)", "Inspect"] }),
  p("qc", "IQC (received material)", "qc.iqc.disposition", "Decide on failed or held lots", { handheld: ["IQC (received material)", "Decide on failed or held lots"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.view", "View"),
  p("qc", "OQC (finished labels)", "qc.oqc.inspect", "Inspect", { handheld: ["OQC (finished labels)", "Inspect"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.skip", "Skip the inspection", { handheld: ["OQC (finished labels)", "Skip the inspection"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.disposition", "Decide on failed or held lots", { handheld: ["OQC (finished labels)", "Decide on failed or held lots"] }),
  p("qc", "Shipping Label", "qc.label.view", "View"),
  p("qc", "Shipping Label", "qc.label.generate", "Create and print", { handheld: ["OQC (finished labels)", "Print shipping labels"] }),
  p("qc", "Shipping Label", "qc.label.reprint", "Reprint"),
  p("qc", "In-Process Inspection", "qc.ipqc.view", "View"),
  p("qc", "In-Process Inspection", "qc.ipqc.inspect", "Inspect", { handheld: ["Job on a machine", "First article and in-process inspection"] }),
  p("qc", "NCR / CAPA", "qc.ncr.view", "View and complete own actions"),
  p("qc", "NCR / CAPA", "qc.ncr.manage", "Raise and follow up"),
  p("qc", "NCR / CAPA", "qc.ncr.close", "Close and cancel"),
  p("qc", "Deviation", "qc.deviation.request", "Ask for a deviation"),
  p("qc", "Deviation", "qc.deviation.approve", "Approve or reject"),

  // Sample management
  p("sample", "Sample Request", "sample.view", "View"),
  p("sample", "Sample Request", "sample.manage", "Create, make and send samples"),
  p("sample", "Sample Request", "sample.accept", "Accept or decline a request"),
  p("sample", "Sample Request", "sample.approve", "Pass or fail a sample"),

  // Reports
  p("reports", "Reports", "reports.view", "View"),
  p("reports", "Reports", "reports.export", "Download"),
  p("reports", "Traceability", "reports.trace.view", "View", { from: "reports.view" }),

  // Handheld: the screens themselves; what may be done there = the entries with `handheld`
  p("handheld", "Handheld", "shopfloor.handheld", "Sign in to the handheld"),

  // Demo Sales (stands in for the real Sales module)
  p("sales", "Quotation", "sales.quotation.view", "View with prices"),
  p("sales", "Quotation", "sales.quotation.manage", "Create, issue and revise"),
  p("sales", "Sales order", "sales.order.view", "View with prices"),
  p("sales", "Sales order", "sales.order.manage", "Create and send to production"),
  p("sales", "Delivery order", "sales.delivery.view", "View"),
  p("sales", "Delivery order", "sales.delivery.manage", "Complete, issue and cancel"),

  // Demo WMS (stands in for the real WMS and Purchase modules)
  p("wms", "All WMS pages", "wms.view", "View"),
  p("wms", "Material request and stock", "wms.stock.manage", "Check, book, add and receive stock"),
  p("wms", "Purchase request", "wms.pr.manage", "Create and cancel"),

  // Configuration
  p("system", "Users", "system.users.view", "View"),
  p("system", "Users", "system.users.manage", "Add, edit and reset passwords"),
  p("system", "Roles & Permissions", "system.roles.view", "View"),
  p("system", "Roles & Permissions", "system.roles.manage", "Add and edit"),
  p("system", "Document Templates", "system.documents.manage", "View and edit"),
  p("system", "Label Templates", "qc.label.template.view", "View", { from: "qc.label.view" }),
  p("system", "Label Templates", "qc.label.template.manage", "Add and edit"),
  p("system", "Audit Trail", "system.audit.view", "View"),
];

export const PERMISSION_KEYS = new Set(PERMISSIONS.map((x) => x.key));

const all = (prefix: string) => PERMISSIONS.filter((x) => x.key.startsWith(prefix)).map((x) => x.key);
/** Prices are for Sales and Management only, so the sales views are not in every role. */
const views = PERMISSIONS.filter((x) => /\.view$/.test(x.key) && !x.key.startsWith("system.") && x.module !== "sales").map((x) => x.key);
/** Products, units, customers, end users, suppliers and warehouses: one keeper. */
const references = ["core.product.view", "bom.material.manage", ...["unit", "customer", "enduser", "supplier", "warehouse"].flatMap((x) => [`core.${x}.view`, `core.${x}.manage`])];

export interface RoleTemplate {
  code: string;
  name: string;
  description: string;
  permissions: string[];
}

export const ADMIN_ROLE_CODE = "ADMINISTRATOR";

/**
 * Suggested role templates from the brief (section 12). Granted once when the
 * role is first created; after that administrators own the grants.
 */
export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    code: ADMIN_ROLE_CODE,
    name: "Administrator",
    description: "Full access, including users, roles and audit.",
    permissions: PERMISSIONS.map((x) => x.key),
  },
  {
    code: "PRODUCTION_PLANNER",
    name: "Production Planner",
    description: "BOM and Planning: job orders, MRS, planning masters.",
    permissions: [...views, ...all("core."), ...all("bom."), ...all("planning."), "sample.manage", "reports.export"].filter(
      (k) => k !== "planning.completion.override",
    ),
  },
  {
    code: "PRODUCTION_SUPERVISOR",
    name: "Production Supervisor",
    description: "Shopfloor supervision, routines, exceptions and order completion.",
    permissions: [
      ...views,
      ...all("shopfloor."),
      "planning.jo.release",
      "planning.jo.hold",
      "planning.jo.complete",
      "planning.reason.manage",
      "planning.completion.complete",
      "planning.completion.override",
      "planning.schedule.urgent",
      "reports.export",
      "qc.ipqc.inspect",
      "qc.ncr.manage",
      "qc.deviation.request",
    ],
  },
  {
    code: "PRODUCTION_OPERATOR",
    name: "Production Operator",
    description: "Handheld shopfloor transactions only.",
    permissions: [
      "shopfloor.handheld",
      "shopfloor.output.record",
      "shopfloor.breakdown.report",
      "shopfloor.machine.change",
      "shopfloor.material.issue",
      "shopfloor.scrap.record",
      "shopfloor.handover.view",
      "planning.jo.view",
      "bom.view",
    ],
  },
  {
    code: "MATERIAL_CONTROLLER",
    name: "Material Controller",
    description: "Material issue, additional issue, returns and rejects.",
    permissions: [
      "shopfloor.handheld",
      "shopfloor.machine.change",
      "planning.jo.view",
      "planning.pjo.view",
      "planning.mrs.view",
      "planning.mrs.issue",
      "planning.mrs.additional",
      ...all("wms."),
      "planning.epc.view",
      "planning.epc.manage",
      "shopfloor.material.issue",
      "shopfloor.mrs.return",
      "shopfloor.mrs.reject",
      "qc.iqc.view",
      "qc.defect.view",
      "bom.view",
      ...references,
      "planning.reason.view",
      "planning.ink.view",
      "planning.ink.manage",
      "shopfloor.roll.view",
      "shopfloor.roll.manage",
      "qc.colour.view",
    ],
  },
  {
    code: "QC_INSPECTOR",
    name: "QC Inspector",
    description: "Records IQC and OQC inspections and prints labels.",
    permissions: [
      "shopfloor.handheld",
      "shopfloor.machine.change",
      "bom.view",
      "planning.jo.view",
      "planning.pjo.view",
      "shopfloor.wip.view",
      "qc.iqc.view",
      "qc.iqc.inspect",
      "qc.oqc.view",
      "qc.oqc.inspect",
      "qc.oqc.skip",
      "qc.label.view",
      "qc.label.generate",
      "qc.defect.view",
      "qc.colour.view",
      "qc.ipqc.view",
      "qc.ipqc.inspect",
      "qc.ncr.view",
      "qc.ncr.manage",
      "qc.deviation.request",
      "qc.template.view",
      "planning.ink.view",
    ],
  },
  {
    code: "QC_SUPERVISOR",
    name: "QC Supervisor",
    description: "All QC functions including dispositions, templates and the Defect Master.",
    permissions: [...views, ...all("qc."), "sample.accept", "sample.approve", "planning.jo.hold", "shopfloor.handheld", "shopfloor.machine.change", "reports.export"],
  },
  {
    code: "SALES_CS",
    name: "Sales / Customer Service",
    description: "Customer requests: sample requests (accept, send, customer answer), customer approvals and order follow-up.",
    permissions: [
      "bom.view",
      "core.product.view",
      "core.customer.view",
      "core.enduser.view",
      "bom.create",
      "planning.pjo.view",
      "planning.jo.view",
      "planning.schedule.view",
      "sample.view",
      "sample.manage",
      "sample.accept",
      ...all("sales."),
      "bom.approval.manage",
      "qc.oqc.view",
      "qc.ncr.view",
      "qc.ncr.manage",
      "qc.deviation.request",
      "reports.view",
      "reports.trace.view",
      "reports.export",
    ],
  },
  {
    code: "MANAGEMENT",
    name: "Management",
    description: "Read-only access to every module, dashboards and reports.",
    permissions: [...views, "sales.quotation.view", "sales.order.view", "sales.delivery.view", "reports.export"],
  },
].map((r) => ({ ...r, permissions: [...new Set(r.permissions)] }));
