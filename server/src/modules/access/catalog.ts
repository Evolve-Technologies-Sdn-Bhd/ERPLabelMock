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
 * One tick box = one action (user request 2026-12-28): never two actions in one key.
 * An action taken out of a key names that key in `from`.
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
/** The actions of one list page; the key ending in `.manage` is Edit. */
const list = (module: ModuleKey, area: string, name: string, edit: string): PermissionDef[] => [
  p(module, area, `${name}.create`, "Create", { from: edit }),
  p(module, area, edit, "Edit"),
  p(module, area, `${name}.status`, "Activate and deactivate", { from: edit }),
];
/** View and actions of one master page, split off from the shared keys the masters had before. */
const master = (area: string, name: string, view: string, manage: string) => [
  p("core", area, `core.${name}.view`, "View", { from: view }),
  ...list("core", area, `core.${name}`, `core.${name}.manage`).map((x) => (x.key.endsWith(".manage") ? { ...x, from: manage } : x)),
];
const REFS = ["bom.view", "bom.material.manage"] as const;
const PARTS = ["core.product.view", "bom.material.manage"] as const;
/** No longer in the catalog; roles that held them keep the rows, which is what the split below reads. */
const PLANT = ["planning.master.view", "planning.master.manage"] as const;

export const PERMISSIONS: readonly PermissionDef[] = [
  // Core: master data
  p("core", "Product Master", "core.product.view", "View", { from: "bom.view" }),
  ...list("core", "Product Master", "bom.material", "bom.material.manage"),
  ...master("Product Group Master", "partgroup", ...PARTS),
  ...master("Product Category Master", "partcategory", ...PARTS),
  ...master("Unit of Measure", "unit", ...REFS),
  p("core", "EPC", "planning.epc.view", "View and print"),
  p("core", "EPC", "planning.epc.manage", "Create"),
  p("core", "EPC", "planning.epc.void", "Void", { from: "planning.epc.manage" }),
  ...master("Print Tooling Master", "tooling", ...PLANT),
  p("core", "Print Tooling Master", "core.tooling.verify", "Record the pre-press check", { from: "core.tooling.manage" }),
  p("core", "Print Tooling Master", "core.tooling.usage", "Record the use of a tool", { from: "core.tooling.manage" }),
  ...master("Process", "process", ...PLANT),
  p("core", "Routine Master", "shopfloor.routine.view", "View"),
  ...list("core", "Routine Master", "shopfloor.routine", "shopfloor.routine.manage"),
  ...master("Machine", "machine", ...PLANT),
  p("core", "Machine", "core.machine.speed", "Set speed and setup time", { from: "core.machine.manage" }),
  ...master("Machine Category", "machinecategory", "core.machine.view", "core.machine.manage"),
  p("core", "Machine Category", "core.machinecategory.operators", "Choose the operators", { from: "core.machine.manage" }),
  p("core", "Handheld Device", "core.device.view", "View", { from: "planning.master.view" }),
  p("core", "Handheld Device", "shopfloor.device.manage", "Assign to a machine"),
  ...master("Shift Calendar", "calendar", ...PLANT),
  p("core", "Shift Calendar", "core.calendar.day", "Set holidays and overtime days", { from: "core.calendar.manage" }),
  p("core", "Defect Master", "qc.defect.view", "View"),
  ...list("core", "Defect Master", "qc.defect", "qc.defect.manage"),
  p("core", "Inspection Template", "qc.template.view", "View", { from: "qc.iqc.view" }),
  ...list("core", "Inspection Template", "qc.template", "qc.template.manage"),
  p("core", "Reason Code", "planning.reason.view", "View", { from: "planning.mrs.view" }),
  p("core", "Reason Code", "planning.reason.create", "Create", { from: "planning.reason.manage" }),
  p("core", "Reason Code", "planning.reason.manage", "Activate and deactivate"),
  p("core", "Colour Standard Master", "qc.colour.view", "View"),
  ...list("core", "Colour Standard Master", "qc.colour", "qc.colour.manage"),
  p("core", "Colour Standard Master", "qc.colour.revise", "Change the target colour", { from: "qc.colour.manage" }),
  ...master("Customer Master", "customer", ...REFS),
  ...master("End User Master", "enduser", ...REFS),
  ...master("Supplier Master", "supplier", ...REFS),
  ...master("Warehouse Master", "warehouse", ...REFS),
  p("core", "Warehouse Master", "core.warehouse.location.add", "Add a location", { from: "core.warehouse.manage" }),
  p("core", "Warehouse Master", "core.warehouse.location.edit", "Edit a location", { from: "core.warehouse.manage" }),

  // Master Card (Part Code -> materials -> released card)
  p("bom", "Master Card", "bom.view", "View"),
  p("bom", "Master Card", "bom.product.create", "Create", { from: "bom.product.manage" }),
  p("bom", "Master Card", "bom.product.manage", "Edit a draft"),
  p("bom", "Master Card", "bom.product.discard", "Discard a draft", { from: "bom.product.manage" }),
  p("bom", "Master Card", "bom.mastercard.release", "Release for production"),
  p("bom", "Part Code", "bom.create", "Create"),
  p("bom", "Part Code", "bom.edit", "Edit the details"),
  p("bom", "Part Code", "bom.status", "Activate and deactivate"),
  p("bom", "Artwork", "bom.artwork.upload", "Upload"),
  p("bom", "Artwork", "bom.artwork.revise", "Go back to an earlier version"),
  p("bom", "Materials of a Part Code", "bom.son.add", "Add"),
  p("bom", "Materials of a Part Code", "bom.son.edit", "Edit"),
  p("bom", "Materials of a Part Code", "bom.son.remove", "Remove"),
  p("bom", "Materials of a Part Code", "bom.revision.manage", "Go back to an earlier list"),
  p("bom", "Customer Approval", "bom.approval.manage", "Send to the customer and record the answer"),

  // Planning
  p("planning", "Production Job Order", "planning.pjo.view", "View"),
  p("planning", "Production Job Order", "planning.pjo.create", "Create"),
  p("planning", "Production Job Order", "planning.pjo.edit", "Edit a draft", { from: "planning.pjo.create" }),
  p("planning", "Production Job Order", "planning.pjo.machine", "Choose the machines", { from: "planning.pjo.release" }),
  p("planning", "Production Job Order", "planning.pjo.release", "Release to production"),
  p("planning", "Production Job Order", "planning.pjo.cancel", "Cancel", { from: "planning.pjo.release" }),
  p("planning", "Production Job Order", "planning.completion.complete", "Finish an order"),
  p("planning", "Production Job Order", "planning.completion.override", "Finish an order that has warnings"),
  p("planning", "Job Order", "planning.jo.view", "View"),
  p("planning", "Job Order", "planning.jo.create", "Create"),
  p("planning", "Job Order", "planning.jo.edit", "Edit", { from: "planning.jo.create" }),
  p("planning", "Job Order", "planning.jo.release", "Release"),
  p("planning", "Job Order", "planning.jo.priority", "Set the priority", { from: "planning.jo.release" }),
  p("planning", "Job Order", "planning.jo.cancel", "Cancel", { from: "planning.jo.release" }),
  p("planning", "Job Order", "planning.jo.hold", "Put on hold"),
  p("planning", "Job Order", "planning.jo.unhold", "Release the hold", { from: "planning.jo.hold" }),
  p("planning", "Job Order", "planning.jo.complete", "Confirm it is completed"),
  p("planning", "Machine Schedule", "planning.schedule.view", "View"),
  p("planning", "Machine Schedule", "planning.schedule.manage", "Replan"),
  p("planning", "Machine Schedule", "planning.schedule.settings", "Change the settings", { from: "planning.schedule.manage" }),
  p("planning", "Machine Schedule", "planning.schedule.urgent", "Put a job first"),

  // Material
  p("material", "Material Requisition Sheet", "planning.mrs.view", "View"),
  p("material", "Material Requisition Sheet", "planning.mrs.create", "Create", { from: "planning.mrs.issue" }),
  p("material", "Material Requisition Sheet", "planning.mrs.send", "Send to the WMS", { from: "planning.mrs.issue" }),
  p("material", "Material Requisition Sheet", "planning.mrs.issue", "Issue the material of a sheet"),
  p("material", "Material Requisition Sheet", "planning.mrs.cancel", "Cancel", { from: "planning.mrs.issue" }),
  p("material", "Material Movement", "shopfloor.material.issue", "Issue material to a job", { handheld: ["Material", "Issue material to a job"] }),
  p("material", "Material Movement", "planning.mrs.additional", "Issue additional material", { handheld: ["Material", "Issue additional material"] }),
  p("material", "Material Movement", "shopfloor.mrs.return", "Return material", { handheld: ["Material", "Return material"] }),
  p("material", "Material Movement", "shopfloor.mrs.reject", "Reject material", { handheld: ["Material", "Reject material"] }),
  p("material", "Material Movement", "shopfloor.scrap.record", "Scrap material", { handheld: ["Material", "Scrap material"] }),
  p("material", "Ink Batch", "planning.ink.view", "View"),
  p("material", "Ink Batch", "planning.ink.manage", "Create"),
  p("material", "Ink Batch", "planning.ink.reading", "Record a colour reading", { from: "planning.ink.manage" }),
  p("material", "Ink Batch", "planning.ink.issue", "Issue to a job", { from: "planning.ink.manage", handheld: ["Material", "Issue ink to a job"] }),
  p("material", "Ink Batch", "planning.ink.return", "Return", { from: "planning.ink.manage" }),
  p("material", "Ink Batch", "planning.ink.scrap", "Scrap", { from: "planning.ink.manage" }),
  p("material", "Ink Formula", "planning.ink.formula.create", "Create", { from: "planning.ink.manage" }),
  p("material", "Ink Formula", "planning.ink.formula.edit", "Edit", { from: "planning.ink.manage" }),
  p("material", "Ink Formula", "planning.ink.formula.status", "Activate and deactivate", { from: "planning.ink.manage" }),

  // Shopfloor
  p("shopfloor", "Machine Output Control", "shopfloor.output.view", "View"),
  p("shopfloor", "Check In/Check Out", "shopfloor.wip.view", "View"),
  p("shopfloor", "Check In/Check Out", "shopfloor.session.checkin", "Check In", { from: "shopfloor.output.record", handheld: ["Job on a machine", "Check In"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.output.record", "Record output", { handheld: ["Job on a machine", "Record output"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.session.checkout", "Check Out", { from: "shopfloor.output.record", handheld: ["Job on a machine", "Check Out"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.setup.record", "Fill in the set-up sheet", { from: "shopfloor.output.record", handheld: ["Job on a machine", "Fill in the set-up sheet"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.parameters.record", "Record process parameters", { from: "shopfloor.output.record", handheld: ["Job on a machine", "Record process parameters"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.session.supervise", "Work on another operator's job", { handheld: ["Job on a machine", "Work on another operator's job"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.machine.any", "Use any machine", { handheld: ["Job on a machine", "Use any machine"] }),
  p("shopfloor", "Check In/Check Out", "shopfloor.output.correct", "Correct recorded output"),
  p("shopfloor", "Supervisor approval", "shopfloor.start.early", "Start a job before its planned day", { handheld: ["Supervisor approval", "Start a job before its planned day"] }),
  p("shopfloor", "Supervisor approval", "shopfloor.process.authorize", "Allow partial transfer", { handheld: ["Supervisor approval", "Allow partial transfer"] }),
  p("shopfloor", "Supervisor approval", "shopfloor.process.split", "Allow split production", { from: "shopfloor.process.authorize", handheld: ["Supervisor approval", "Allow split production"] }),
  p("shopfloor", "Supervisor approval", "shopfloor.process.extra", "Allow extra quantity", { from: "shopfloor.process.authorize", handheld: ["Supervisor approval", "Allow extra quantity"] }),
  p("shopfloor", "Supervisor approval", "shopfloor.reject.approve", "Allow work above the reject limit"),
  p("shopfloor", "Machine Downtime", "shopfloor.downtime.view", "View", { from: "shopfloor.output.view" }),
  p("shopfloor", "Machine Downtime", "shopfloor.downtime.record", "Stop and continue a job", { from: "shopfloor.output.record", handheld: ["Job on a machine", "Stop and continue a job"] }),
  p("shopfloor", "Machine Downtime", "shopfloor.breakdown.report", "Report a breakdown", { handheld: ["Machine", "Report a breakdown"] }),
  p("shopfloor", "Machine Downtime", "shopfloor.breakdown.repair", "Start the repair", { from: "shopfloor.breakdown.release" }),
  p("shopfloor", "Machine Downtime", "shopfloor.breakdown.expected", "Set when the machine is ready", { from: "shopfloor.breakdown.release" }),
  p("shopfloor", "Machine Downtime", "shopfloor.breakdown.release", "Put a repaired machine back to work"),
  p("shopfloor", "Machine Downtime", "shopfloor.machine.status", "Change the machine status by hand", { from: "shopfloor.breakdown.release" }),
  p("shopfloor", "Machine Change", "shopfloor.machine.change.view", "View", { from: "shopfloor.output.view" }),
  p("shopfloor", "Machine Change", "shopfloor.machine.change", "Ask for a machine change", { handheld: ["Machine", "Ask for a machine change"] }),
  p("shopfloor", "Machine Change", "shopfloor.machine.change.approve", "Approve a machine change", { handheld: ["Machine", "Approve a machine change"] }),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.view", "View"),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.create", "Create a plan", { from: "shopfloor.maintenance.manage" }),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.manage", "Edit a plan"),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.status", "Activate and deactivate a plan", { from: "shopfloor.maintenance.manage" }),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.order", "Create a work order", { from: "shopfloor.maintenance.manage" }),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.cancel", "Cancel a work order", { from: "shopfloor.maintenance.manage" }),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.perform", "Start the work"),
  p("shopfloor", "Machine Maintenance", "shopfloor.maintenance.finish", "Finish the work", { from: "shopfloor.maintenance.perform" }),
  p("shopfloor", "Shift Handover", "shopfloor.handover.view", "View", { handheld: ["Shift handover", "View"] }),
  p("shopfloor", "Shift Handover", "shopfloor.handover.record", "Write", { handheld: ["Shift handover", "Write"] }),
  p("shopfloor", "Shift Handover", "shopfloor.handover.receive", "Receive", { from: "shopfloor.handover.record", handheld: ["Shift handover", "Receive"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.view", "View", { handheld: ["Rolls", "View"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.manage", "Register", { handheld: ["Rolls", "Register"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.split", "Split", { from: "shopfloor.roll.manage" }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.join", "Join", { from: "shopfloor.roll.manage" }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.move", "Move", { from: "shopfloor.roll.manage", handheld: ["Rolls", "Move"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.hold", "Put on hold", { from: "shopfloor.roll.manage", handheld: ["Rolls", "Put on hold"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.release", "Release the hold", { from: "shopfloor.roll.manage", handheld: ["Rolls", "Release the hold"] }),
  p("shopfloor", "Roll Tracking", "shopfloor.roll.use", "Mark as used", { from: "shopfloor.roll.manage", handheld: ["Rolls", "Mark as used"] }),

  // QC
  p("qc", "IQC (received material)", "qc.iqc.view", "View"),
  p("qc", "IQC (received material)", "qc.iqc.checkin", "Receive a lot", { from: "qc.iqc.inspect", handheld: ["IQC (received material)", "Receive a lot"] }),
  p("qc", "IQC (received material)", "qc.iqc.inspect", "Record the results", { handheld: ["IQC (received material)", "Record the results"] }),
  p("qc", "IQC (received material)", "qc.iqc.disposition", "Decide on failed or held lots", { handheld: ["IQC (received material)", "Decide on failed or held lots"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.view", "View"),
  p("qc", "OQC (finished labels)", "qc.oqc.checkin", "Check in a lot", { from: "qc.oqc.inspect", handheld: ["OQC (finished labels)", "Check in a lot"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.inspect", "Record the results", { handheld: ["OQC (finished labels)", "Record the results"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.reinspect", "Inspect again after rework", { from: "qc.oqc.inspect", handheld: ["OQC (finished labels)", "Inspect again after rework"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.skip", "Skip the inspection", { handheld: ["OQC (finished labels)", "Skip the inspection"] }),
  p("qc", "OQC (finished labels)", "qc.oqc.disposition", "Decide on failed or held lots", { handheld: ["OQC (finished labels)", "Decide on failed or held lots"] }),
  p("qc", "Shipping Label", "qc.label.view", "View"),
  p("qc", "Shipping Label", "qc.label.generate", "Create", { handheld: ["Shipping labels", "Create"] }),
  p("qc", "Shipping Label", "qc.label.print", "Print", { from: "qc.label.generate", handheld: ["Shipping labels", "Print"] }),
  p("qc", "Shipping Label", "qc.label.reprint", "Reprint"),
  p("qc", "Shipping Label", "qc.label.void", "Void", { from: "qc.label.generate" }),
  p("qc", "In-Process Inspection", "qc.ipqc.view", "View"),
  p("qc", "In-Process Inspection", "qc.ipqc.inspect", "Inspect", { handheld: ["Job on a machine", "First article and in-process inspection"] }),
  p("qc", "NCR / CAPA", "qc.ncr.view", "View"),
  p("qc", "NCR / CAPA", "qc.ncr.manage", "Raise"),
  p("qc", "NCR / CAPA", "qc.ncr.edit", "Edit", { from: "qc.ncr.manage" }),
  p("qc", "NCR / CAPA", "qc.ncr.action", "Add an action", { from: "qc.ncr.manage" }),
  p("qc", "NCR / CAPA", "qc.ncr.action.any", "Complete an action given to someone else", { from: "qc.ncr.manage" }),
  p("qc", "NCR / CAPA", "qc.ncr.close", "Close"),
  p("qc", "NCR / CAPA", "qc.ncr.cancel", "Cancel", { from: "qc.ncr.close" }),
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
  p("sales", "Quotation", "sales.quotation.manage", "Create"),
  p("sales", "Quotation", "sales.quotation.edit", "Edit", { from: "sales.quotation.manage" }),
  p("sales", "Quotation", "sales.quotation.issue", "Issue to the customer", { from: "sales.quotation.manage" }),
  p("sales", "Quotation", "sales.quotation.revise", "Make a new revision", { from: "sales.quotation.manage" }),
  p("sales", "Quotation", "sales.quotation.transfer", "Transfer to Master Card", { from: "sales.quotation.manage" }),
  p("sales", "Quotation", "sales.quotation.cancel", "Cancel", { from: "sales.quotation.manage" }),
  p("sales", "Sales order", "sales.order.view", "View with prices"),
  p("sales", "Sales order", "sales.order.manage", "Create"),
  p("sales", "Sales order", "sales.order.edit", "Edit", { from: "sales.order.manage" }),
  p("sales", "Sales order", "sales.order.send", "Send to production", { from: "sales.order.manage" }),
  p("sales", "Sales order", "sales.order.cancel", "Cancel", { from: "sales.order.manage" }),
  p("sales", "Delivery order", "sales.delivery.view", "View"),
  p("sales", "Delivery order", "sales.delivery.manage", "Edit"),
  p("sales", "Delivery order", "sales.delivery.issue", "Issue", { from: "sales.delivery.manage" }),
  p("sales", "Delivery order", "sales.delivery.cancel", "Cancel", { from: "sales.delivery.manage" }),

  // Demo WMS (stands in for the real WMS and Purchase modules)
  p("wms", "Dashboard", "wms.view", "View"),
  p("wms", "Material request", "wms.request.view", "View", { from: "wms.view" }),
  p("wms", "Material request", "wms.request.check", "Check and book the stock", { from: "wms.stock.manage" }),
  p("wms", "Stock", "wms.stock.view", "View", { from: "wms.view" }),
  p("wms", "Stock", "wms.stock.manage", "Add stock"),
  p("wms", "Finished goods", "wms.finished.view", "View", { from: "wms.view" }),
  p("wms", "Purchase request", "wms.pr.view", "View", { from: "wms.view" }),
  p("wms", "Purchase request", "wms.pr.manage", "Create"),
  p("wms", "Purchase request", "wms.pr.receive", "Receive the material", { from: "wms.stock.manage" }),
  p("wms", "Purchase request", "wms.pr.cancel", "Cancel", { from: "wms.pr.manage" }),

  // Configuration
  p("system", "Users", "system.users.view", "View"),
  p("system", "Users", "system.users.create", "Create", { from: "system.users.manage" }),
  p("system", "Users", "system.users.manage", "Edit"),
  p("system", "Users", "system.users.roles", "Choose the roles of a user", { from: "system.users.manage" }),
  p("system", "Users", "system.users.password", "Reset a password", { from: "system.users.manage" }),
  p("system", "Users", "system.users.status", "Activate and deactivate", { from: "system.users.manage" }),
  p("system", "Roles & Permissions", "system.roles.view", "View"),
  ...list("system", "Roles & Permissions", "system.roles", "system.roles.manage"),
  p("system", "Document Templates", "system.documents.view", "View", { from: "system.documents.manage" }),
  ...list("system", "Document Templates", "system.documents", "system.documents.manage"),
  p("system", "Document Templates", "system.documents.default", "Choose the default", { from: "system.documents.manage" }),
  p("system", "Document Templates", "system.documents.letterhead", "Change the company letterhead", { from: "system.documents.manage" }),
  p("system", "Label Templates", "qc.label.template.view", "View", { from: "qc.label.view" }),
  ...list("system", "Label Templates", "qc.label.template", "qc.label.template.manage"),
  p("system", "Audit Trail", "system.audit.view", "View"),
];

/** Any of these lets somebody work on a machine: what its screens and a scan of it need. */
export const MACHINE_WORK = ["shopfloor.session.checkin", "shopfloor.output.record", "shopfloor.session.checkout", "shopfloor.downtime.record", "shopfloor.setup.record", "shopfloor.parameters.record"] as const;

export const PERMISSION_KEYS = new Set(PERMISSIONS.map((x) => x.key));

const all = (prefix: string) => PERMISSIONS.filter((x) => x.key.startsWith(prefix)).map((x) => x.key);
/** Prices are for Sales and Management only, so the sales views are not in every role. */
const views = PERMISSIONS.filter((x) => /\.view$/.test(x.key) && !x.key.startsWith("system.") && x.module !== "sales").map((x) => x.key);
/** Products, units, customers, end users, suppliers and warehouses: one keeper. */
const references = ["core.product.view", "bom.material.manage", ...["partgroup", "partcategory", "unit", "customer", "enduser", "supplier", "warehouse"].flatMap((x) => [`core.${x}.view`, `core.${x}.manage`])];

/** A template names the main action; the actions split off from it come along (a View never does). */
function withSplit(keys: string[]): string[] {
  const held = new Set(keys);
  for (let size = -1; size !== held.size; ) {
    size = held.size;
    for (const x of PERMISSIONS) if (x.from && held.has(x.from) && !x.key.endsWith(".view")) held.add(x.key);
  }
  return [...held];
}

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
].map((r) => ({ ...r, permissions: withSplit(r.permissions) }));
