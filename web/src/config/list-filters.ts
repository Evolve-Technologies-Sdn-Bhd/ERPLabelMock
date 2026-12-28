/**
 * The separate filters of every list paged by the server, in the order of its columns (user request 2026-12-25).
 * The server applies them (`columnFilters()` of the route, same keys; checked by server/tests/column-filters.test.ts).
 * A choice the list's toolbar already offers (Status, Type …) is not repeated here. Lists that are complete in the
 * browser need no entry: DataTable makes their filters from the columns. No imports here: the server test reads this file.
 */
export interface FilterDef {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "choice";
  /** Value and words of a choice. */
  options?: readonly (readonly [string, string])[];
  /** Number: whole numbers only. */
  whole?: boolean;
}
const t = (key: string, label: string): FilterDef => ({ key, label, type: "text" });
const n = (key: string, label: string): FilterDef => ({ key, label, type: "number" });
const w = (key: string, label: string): FilterDef => ({ key, label, type: "number", whole: true });
const d = (key: string, label: string): FilterDef => ({ key, label, type: "date" });
const c = (key: string, label: string, options: FilterDef["options"]): FilterDef => ({ key, label, type: "choice", options });
const yn = (key: string, label: string) => c(key, label, [["yes", "Yes"], ["no", "No"]]);
const PRIORITY = [["LOW", "Low"], ["NORMAL", "Normal"], ["HIGH", "High"], ["URGENT", "Urgent"]] as const;
const CONDITION = [["GOOD", "Good"], ["WORN", "Worn"], ["DAMAGED", "Damaged"]] as const;

export const LIST_FILTERS = {
  approvals: [t("no", "Approval no."), t("artwork", "Artwork"), t("colour", "Colour"), t("partCode", "Part Code"), t("label", "Label Description"), t("customer", "Customer"), d("sent", "Sent"), t("sentBy", "Sent by"), t("reference", "Reference")],
  rawMaterials: [t("code", "Material Code"), t("description", "Description"), t("supplier", "Supplier"), t("uom", "UOM"), t("group", "Group"), w("rev", "Rev"), yn("obsolete", "Obsolete"), d("updated", "Updated")],
  finishedGoods: [t("code", "Material Code"), t("description", "Description"), t("partCode", "Part Code"), t("customer", "Customer"), t("uom", "UOM"), t("group", "Group"), w("rev", "Rev"), yn("obsolete", "Obsolete"), d("updated", "Updated")],
  colourStandards: [t("code", "Colour code"), t("name", "Name"), n("l", "L*"), n("a", "a*"), n("b", "b*"), n("tolerance", "Tolerance ΔE00"), t("customer", "Customer"), t("reference", "Reference"), w("rev", "Rev")],
  dieCuts: [t("code", "Die no."), t("description", "Description"), c("shape", "Shape", [["RECTANGLE", "Rectangle"], ["ROUNDED_RECTANGLE", "Rounded rectangle"], ["CIRCLE", "Circle"], ["OVAL", "Oval"], ["SPECIAL", "Special shape"]]), w("across", "Across"), w("around", "Around"), n("repeat", "Repeat (mm)"), w("teeth", "Gear teeth"), t("location", "Location"), c("condition", "Condition", CONDITION)],
  printTools: [t("code", "Tool no."), t("description", "Description"), t("partCode", "Part Code"), w("artworkRev", "Artwork Rev"), t("colour", "Colour"), w("lines", "Lines"), n("cellVolume", "Cell volume"), n("repeat", "Repeat (mm)"), n("thickness", "Thickness (mm)"), t("location", "Location"), w("impressions", "Impressions"), yn("isChecked", "Pre-press checked"), d("checked", "Checked"), t("checkedBy", "Checked by"), c("condition", "Condition", CONDITION)],
  inkBatches: [t("no", "Batch"), t("name", "Ink"), t("colour", "Colour standard"), c("reading", "Last reading", [["PASS", "Pass"], ["FAIL", "Fail"], ["NONE", "Not read"]]), n("left", "Left"), n("mixedQty", "Mixed quantity"), t("uom", "Unit"), d("mixed", "Mixed"), t("mixedBy", "Mixed by"), t("location", "Location"), d("expiry", "Expiry"), yn("expired", "Expired")],
  requisitions: [t("no", "MRS no."), t("job", "Job Order"), t("pjo", "PJO no."), t("partCode", "Part Code"), t("material", "Material Code"), d("created", "Created")],
  movements: [t("no", "No."), t("mrs", "MRS no."), t("job", "Job Order"), t("material", "Material Code"), t("description", "Material description"), n("qty", "Quantity"), t("uom", "Unit"), t("lot", "Lot / roll"), t("wms", "WMS doc."), t("reason", "Reason"), t("machine", "Machine"), t("process", "Process"), t("by", "By")],
  pjos: [t("no", "PJO no."), t("customerRef", "Customer ref."), t("partCode", "Part Code"), t("label", "Label Description"), w("artworkRev", "Artwork Rev"), w("bomRev", "BOM Rev"), n("qty", "Order quantity"), t("uom", "Unit"), d("required", "Required"), c("priority", "Priority", PRIORITY), yn("sample", "Sample")],
  workOrders: [t("no", "Job Order"), t("pjo", "PJO no."), t("partCode", "Part Code"), t("label", "Label Description"), n("qty", "Quantity"), t("uom", "Unit"), t("process", "Current Process"), d("planned", "Planned"), d("required", "Required"), c("priority", "Priority", PRIORITY), yn("sample", "Sample")],
  inspectionsIQC: [t("no", "No."), t("part", "Material Code"), t("lot", "Lot"), t("supplier", "Supplier"), t("delivery", "Delivery Order"), t("po", "Purchase order"), n("qty", "Quantity"), t("uom", "Unit"), d("checkedIn", "Checked in"), t("checkedInBy", "Checked in by"), c("status", "Status", [["IN_INSPECTION", "In inspection"], ["PENDING_DISPOSITION", "Waiting for disposition"], ["PASSED", "Passed"], ["ACCEPTED", "Accepted (use as is)"], ["REJECTED", "Rejected"], ["REWORK", "Sent to rework"], ["RETURNED", "Returned to supplier"]])],
  inspectionsOQC: [t("no", "No."), t("job", "Job Order"), t("pjo", "PJO no."), t("partCode", "Part Code"), n("qty", "Quantity"), t("uom", "Unit"), d("checkedIn", "Checked in"), t("checkedInBy", "Checked in by"), c("status", "Status", [["IN_INSPECTION", "In inspection"], ["PENDING_DISPOSITION", "Waiting for disposition"], ["PASSED", "Passed"], ["ACCEPTED", "Accepted (use as is)"], ["REJECTED", "Rejected"], ["REWORK", "Sent to rework"]])],
  shippingLabels: [t("no", "Label no."), t("lot", "OQC no."), t("job", "Job Order"), w("carton", "Carton no."), n("qty", "Quantity"), t("uom", "Unit"), w("times", "Times printed"), d("printed", "Last printed")],
  deviations: [t("no", "Deviation"), t("description", "What differs"), t("job", "Job Order"), t("inspection", "Inspection"), t("ncr", "NCR"), t("customerRef", "Customer ref."), n("limit", "Quantity limit"), d("validUntil", "Valid until"), d("asked", "Asked"), t("askedBy", "Asked by"), yn("expired", "Expired")],
  ncrs: [t("no", "NCR"), t("title", "What is wrong"), t("customer", "Customer"), t("job", "Job Order"), c("severity", "Severity", [["MINOR", "Minor"], ["MAJOR", "Major"], ["CRITICAL", "Critical"]]), yn("overdue", "Action overdue"), d("raised", "Raised"), t("raisedBy", "Raised by")],
  processInspections: [t("no", "Inspection"), t("job", "Job Order"), t("process", "Process"), t("machine", "Machine"), n("deltaE", "Highest ΔE"), d("inspected", "Inspected"), t("by", "Inspected by")],
  samples: [t("no", "Request"), t("description", "Sample"), t("partCode", "Part Code"), t("label", "Label Description"), t("customer", "Customer"), t("customerRef", "Customer ref."), n("qty", "Quantity"), t("uom", "Unit"), d("required", "Required"), c("priority", "Priority", PRIORITY), c("stage", "Where it stands", [["WAITING_APPROVAL", "Waiting for approval"], ["DEVELOPMENT", "To make"], ["PRODUCTION", "In production"], ["INTERNAL_CHECK", "To approve inside"], ["READY_TO_SEND", "To send"], ["WITH_CUSTOMER", "With the customer"], ["NEW_ROUND", "Needs a new round"], ["APPROVED", "Approved"], ["DECLINED", "Declined"], ["CANCELLED", "Cancelled"]]), t("job", "Job Order")],
  downtimes: [t("reason", "Reason"), t("remarks", "Remarks"), t("job", "Job Order"), d("stopped", "Stopped"), t("stoppedBy", "Stopped by"), d("ended", "Running again"), t("endedBy", "Ended by")],
  handovers: [d("day", "Day"), t("shift", "Shift"), t("area", "Area"), t("notes", "Notes"), t("givenBy", "Given by"), d("received", "Received"), t("receivedBy", "Received by")],
  maintenanceOrders: [t("no", "Work order"), t("machine", "Machine"), t("title", "Work"), c("kind", "Type", [["PREVENTIVE", "Planned service"], ["CORRECTIVE", "Repair"]]), d("due", "Due"), yn("overdue", "Overdue"), t("assignee", "Given to")],
  sessions: [t("no", "Session"), t("operator", "Operator"), t("job", "Job Order"), t("process", "Process"), d("checkIn", "Check In"), d("checkOut", "Check Out"), n("good", "Good"), n("reject", "Reject"), c("result", "Check Out type", [["COMPLETED", "Completed"], ["PARTIAL", "Partial / Pause"], ["SHIFT_END", "Shift End"], ["MACHINE_CHANGE", "Machine Change"], ["MACHINE_BREAKDOWN", "Machine Breakdown"]])],
  breakdowns: [t("no", "Breakdown"), d("reported", "Reported"), t("machine", "Machine"), t("reason", "Reason"), t("remarks", "Remarks"), t("job", "Job Order"), d("expected", "Expected back"), t("resolvedBy", "Released by")],
  machineChanges: [t("job", "Job Order"), t("process", "Process"), t("from", "From machine"), t("to", "To machine"), n("good", "Previous good"), n("reject", "Previous reject"), n("outstanding", "Outstanding"), t("reason", "Reason"), t("requestedBy", "Requested by"), d("requested", "Requested")],
  rolls: [t("no", "Roll"), t("job", "Job Order"), t("label", "Label Description"), t("process", "Made by"), n("qty", "Quantity"), t("uom", "Unit"), t("location", "Location"), yn("qcHold", "QC hold"), d("made", "Registered")],
  audit: [t("user", "User"), t("record", "Record"), t("type", "Record type"), t("remarks", "Remarks")],
  users: [t("name", "Name"), t("username", "Username"), t("employeeNo", "Employee no."), d("lastLogin", "Last sign-in"), yn("locked", "Locked"), yn("mustChange", "Must change password")],
} satisfies Record<string, FilterDef[]>;
export type ListId = keyof typeof LIST_FILTERS;
