/**
 * Printed documents: what each one can contain (sections, table columns) and
 * its built-in default layout. End users change the layout in Document
 * Templates (System); the server stores only the layout, never a printed copy.
 */
export type DocType = "PJO" | "JOB_ORDER" | "MRS" | "MRS_PICK_LIST" | "MASTER_CARD" | "IQC_REPORT" | "OQC_REPORT";
export type Accent = "primary" | "neutral" | "success" | "warning" | "danger" | "info";

export interface DocLayout {
  page: { size: "A4" | "A5" | "LETTER"; orientation: "portrait" | "landscape"; marginMm: number; fontSizePt: number; accent: Accent; density: "compact" | "comfortable" };
  header: {
    /** The letterhead picture, when there is one, in place of logo and company text. */
    showLetterhead: boolean;
    showLogo: boolean;
    logoAlign: "left" | "right";
    showCompanyName: boolean;
    showAddress: boolean;
    showContact: boolean;
    showRegistration: boolean;
    title: string;
    subtitle: string;
    showDocNo: boolean;
    showDocDate: boolean;
    showBarcode: boolean;
    repeat: "all" | "first";
    divider: boolean;
    extraText: string;
  };
  sections: { key: string; enabled: boolean; title: string; columns?: string[] }[];
  notes: { title: string; text: string };
  signatures: { label: string }[];
  footer: { left: string; center: string; right: string; showPageNumbers: boolean; divider: boolean };
}

export interface SectionDef {
  key: string;
  label: string;
  kind: "fields" | "table" | "text" | "image" | "revision" | "lines" | "winding" | "route";
  /** Table columns, in the default order. */
  columns?: { key: string; label: string; align?: "right" | "center"; blank?: boolean; off?: boolean; /** Share of the table width, when the usual one does not suit. */ weight?: number }[];
  /** Off by default (the user can turn it on). */
  off?: boolean;
  /** Customer's sheet look: a table without a grid, a text under a ruled heading. */
  plain?: boolean;
  /** Printed without a heading unless the template gives it one. */
  untitled?: boolean;
}
export interface DocTypeDef {
  type: DocType;
  label: string;
  title: string;
  hint: string;
  sections: SectionDef[];
  signatures: string[];
  notes?: string;
  /** Print a barcode of the document number by default. */
  barcode?: boolean;
  orientation?: "portrait" | "landscape";
  /** Built-in layout is the title and the sections only (under the letterhead picture, when there is one): no company text, document no. / date or footer. */
  bare?: boolean;
  /** The customer's own sheet: letterhead picture, title at the left under it, serif type, no footer. */
  sheet?: boolean;
  /** A formal company form in the look of the customer's sheet: black serif type, ruled table, title left and barcode right under the letterhead, boxes to sign. */
  formal?: boolean;
  /** Section that came with the present content: a template saved without it takes the built-in content. */
  since?: string;
}

const col = (key: string, label: string, align?: "right" | "center", blank?: boolean) => ({ key, label, align, blank });
/** A column the user can add; not in the built-in layout. */
const optional = (key: string, label: string, align?: "right" | "center") => ({ key, label, align, off: true });

export const DOC_TYPES: DocTypeDef[] = [
  {
    type: "PJO",
    label: "Production Job Order",
    title: "PRODUCTION ORDER",
    hint: "The customer's Production Order sheet: order, label, printing direction, pick list and the process route, with one barcode (the job no.) beside the title.",
    sections: [
      { key: "order", label: "Order details", kind: "lines", untitled: true },
      { key: "product", label: "Label", kind: "lines", untitled: true },
      { key: "direction", label: "Printing direction", kind: "winding", untitled: true },
      { key: "artwork", label: "Artwork", kind: "image", off: true },
      { key: "pickList", label: "Work Order Pick List", kind: "table", plain: true, columns: [col("no", "No."), col("materialCode", "Material Code"), col("description", "Description"), col("uom", "UOM"), col("required", "Qty Required", "right")] },
      { key: "route", label: "Process route", kind: "route", untitled: true },
      { key: "remarks", label: "Remark", kind: "text", plain: true },
      { key: "signoff", label: "Prepared / approved by", kind: "lines", untitled: true },
    ],
    signatures: [],
    sheet: true,
    since: "pickList",
  },
  {
    type: "JOB_ORDER",
    label: "Job Order traveller",
    title: "Job Order",
    hint: "Travels with the job on the floor: barcode, product, artwork and the process route with sign-off columns.",
    sections: [
      { key: "job", label: "Job details", kind: "fields" },
      { key: "product", label: "Product", kind: "fields" },
      { key: "spec", label: "Label specification", kind: "fields" },
      { key: "customer", label: "Customer requirements", kind: "fields" },
      { key: "artwork", label: "Artwork", kind: "image" },
      {
        key: "route",
        label: "Process route",
        kind: "table",
        columns: [col("seq", "#", "center"), col("process", "Process"), col("machine", "Machine"), col("target", "Target", "right"), col("good", "Good", "right"), col("reject", "Reject", "right"), col("status", "Status"), col("operator", "Operator", undefined, true), col("date", "Date / time", undefined, true)],
      },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    signatures: ["Issued by", "Supervisor", "QC"],
    barcode: true,
    orientation: "landscape",
  },
  {
    type: "MRS",
    label: "Material Requisition Sheet",
    title: "MATERIAL REQUISITION SHEET",
    hint: "Formal store form: requisition details, lines with requested / issued balances, and boxes to sign.",
    sections: [
      { key: "details", label: "Requisition", kind: "lines", untitled: true },
      {
        key: "lines",
        label: "Material lines",
        kind: "table",
        untitled: true,
        // Weights are millimetres of the 190 mm between the margins of an A4 portrait.
        columns: [
          { ...col("lineNo", "No.", "center"), weight: 8 },
          { ...col("materialCode", "Material Code"), weight: 25 },
          { ...col("description", "Description"), weight: 38 },
          { ...col("uom", "UOM"), weight: 11 },
          { ...col("requested", "Requested", "right"), weight: 16 },
          { ...col("issued", "Issued", "right"), weight: 14 },
          { ...col("additional", "Additional", "right"), weight: 16 },
          { ...col("returned", "Returned", "right"), weight: 14 },
          { ...col("rejected", "Rejected", "right"), weight: 14 },
          { ...col("remaining", "To issue", "right"), weight: 14 },
          { ...col("lot", "Lot / roll", undefined, true), weight: 20 },
          { ...optional("calculated", "Calculated need"), weight: 30 },
        ],
      },
      { key: "movements", label: "Movements", kind: "table", off: true, columns: [{ ...col("txnNo", "Txn"), weight: 1.6 }, col("type", "Type"), col("material", "Material"), col("qty", "Qty", "right"), col("lot", "Lot"), col("by", "By"), col("at", "At")] },
      { key: "remarks", label: "Remarks", kind: "text", plain: true },
    ],
    signatures: ["Requested by", "Issued by (store)", "Received by"],
    barcode: true,
    formal: true,
  },
  {
    type: "MRS_PICK_LIST",
    label: "Material Pick List",
    title: "MATERIAL PICK LIST",
    hint: "One list for the store from every MRS in the filtered list: the total to pick per material, then the MRS and Job Order each quantity is for.",
    sections: [
      { key: "details", label: "What is on the list", kind: "lines", untitled: true },
      {
        key: "totals",
        label: "Total to pick",
        kind: "table",
        columns: [
          { ...col("no", "No.", "center"), weight: 8 },
          { ...col("materialCode", "Material Code"), weight: 28 },
          { ...col("description", "Description"), weight: 46 },
          { ...col("uom", "UOM"), weight: 12 },
          { ...col("toPick", "To pick", "right"), weight: 20 },
          { ...col("later", "Not to issue yet", "right"), weight: 20 },
          { ...col("lots", "Booked lots"), weight: 38 },
          { ...col("picked", "Picked", undefined, true), weight: 18 },
        ],
      },
      {
        key: "lines",
        label: "By MRS and Job Order",
        kind: "table",
        columns: [
          { ...col("materialCode", "Material Code"), weight: 27 },
          { ...col("mrsNo", "MRS No."), weight: 28 },
          { ...col("jobNo", "Job Order"), weight: 28 },
          { ...col("partCode", "Part Code"), weight: 23 },
          { ...col("requiredDate", "Required"), weight: 20 },
          { ...col("uom", "UOM"), weight: 12 },
          { ...col("toPick", "To pick", "right"), weight: 18 },
          { ...col("lots", "Booked lots"), weight: 34 },
        ],
      },
    ],
    signatures: ["Picked by", "Checked by"],
    formal: true,
  },
  {
    type: "MASTER_CARD",
    label: "Master Card",
    title: "MASTER CARD",
    hint: "One engineering sheet: product, specification, materials, die cut, process detail, packing and revision.",
    sections: [
      { key: "general", label: "Label details", kind: "fields", untitled: true },
      { key: "artwork", label: "Artwork", kind: "image", off: true },
      { key: "productSpec", label: "Product Specification", kind: "fields" },
      { key: "materials", label: "Material Spec - Engineering", kind: "table", columns: [col("materialCode", "Material"), col("description", "Description"), col("qpa", "QPA", "right"), col("width", "Width", "right"), col("length", "Length", "right"), col("height", "Height / Diameter", "right")] },
      { key: "die", label: "Die cut", kind: "fields", untitled: true },
      {
        key: "process",
        label: "Process Detail - Engineering",
        kind: "table",
        columns: [col("seq", "Seq No", "center"), col("process", "Process"), col("category", "Machine Category"), col("machine", "Machine"), col("setup", "Setup Time (mins)", "right"), col("output", "Output Per Press", "right"), col("prints", "No of Print", "right"), col("speed", "Speed Time", "right"), col("speedUom", "Speed Uom")],
      },
      { key: "packing", label: "Packing", kind: "fields", untitled: true },
      { key: "revision", label: "Revision and approval", kind: "revision", untitled: true },
    ],
    signatures: [],
    bare: true,
    since: "general",
  },
  {
    type: "IQC_REPORT",
    label: "IQC inspection report",
    title: "Incoming Inspection Report",
    hint: "Incoming lot: details, check results, defects and disposition.",
    sections: [
      { key: "details", label: "Lot details", kind: "fields" },
      { key: "checks", label: "Check results", kind: "table", columns: [col("no", "#", "center"), col("check", "Check"), col("spec", "Specification"), col("result", "Result", "center"), col("note", "Note")] },
      { key: "defects", label: "Defects", kind: "table", columns: [col("code", "Code"), col("name", "Defect"), col("category", "Category"), col("severity", "Severity"), col("qty", "Qty", "right"), col("remark", "Remark")] },
      { key: "disposition", label: "Disposition", kind: "fields" },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    signatures: ["Inspected by", "Approved by (QC)"],
    barcode: true,
  },
  {
    type: "OQC_REPORT",
    label: "OQC inspection report",
    title: "Outgoing Quality Report",
    hint: "Finished lot: Job Order, check results, defects, disposition – usable as a certificate of conformance.",
    sections: [
      { key: "details", label: "Lot details", kind: "fields" },
      { key: "checks", label: "Check results", kind: "table", columns: [col("no", "#", "center"), col("check", "Check"), col("spec", "Specification"), col("result", "Result", "center"), col("note", "Note")] },
      { key: "defects", label: "Defects", kind: "table", columns: [col("code", "Code"), col("name", "Defect"), col("category", "Category"), col("severity", "Severity"), col("qty", "Qty", "right"), col("remark", "Remark")] },
      { key: "disposition", label: "Disposition", kind: "fields" },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    signatures: ["Inspected by", "Approved by (QC)"],
    notes: "We certify that the goods above were inspected and conform to the agreed specification unless stated otherwise.",
    barcode: true,
  },
];

export const docTypeDef = (t: DocType) => DOC_TYPES.find((d) => d.type === t)!;

export const FOOTER_TOKENS = ["{docNo}", "{printedBy}", "{printedAt}", "{page}", "{pages}", "{company}"];

export function defaultLayout(t: DocType): DocLayout {
  const d = docTypeDef(t);
  const full = !d.bare;
  const sheet = !!d.sheet;
  const plain = sheet || !!d.formal;
  return {
    page: { size: "A4", orientation: d.orientation ?? "portrait", marginMm: full && !plain ? 12 : 10, fontSizePt: d.formal ? 10 : full ? 9 : 8, accent: full && !plain ? "primary" : "neutral", density: full && !plain ? "comfortable" : "compact" },
    header: {
      showLetterhead: true,
      showLogo: full,
      logoAlign: full ? "left" : "right",
      showCompanyName: full,
      showAddress: full,
      showContact: full,
      showRegistration: plain,
      title: d.title,
      subtitle: "",
      showDocNo: full && !plain,
      showDocDate: full && !plain,
      showBarcode: !!d.barcode,
      repeat: sheet ? "first" : "all",
      divider: !sheet,
      extraText: "",
    },
    sections: d.sections.map((s) => ({ key: s.key, enabled: !s.off, title: s.untitled ? "" : s.label, ...(s.columns ? { columns: s.columns.filter((c) => !c.off).map((c) => c.key) } : {}) })),
    notes: { title: d.notes ? "Declaration" : "", text: d.notes ?? "" },
    signatures: d.signatures.map((label) => ({ label })),
    footer: full && !sheet ? { left: "{company}", center: "Printed {printedAt} by {printedBy}", right: "", showPageNumbers: true, divider: true } : { left: "", center: "", right: "", showPageNumbers: false, divider: false },
  };
}

/** A stored layout with any section added since it was saved (appended, off). */
export function normalizeLayout(t: DocType, stored: DocLayout | null | undefined): DocLayout {
  const base = defaultLayout(t);
  if (!stored) return base;
  const { sections: known, since } = docTypeDef(t);
  if (since && !stored.sections.some((s) => s.key === since)) return base;
  // Component Codes (once Son Codes) are not shown (user request 2026-12-23): a title saved before that takes the new words.
  const sections = stored.sections.filter((s) => known.some((k) => k.key === s.key)).map((s) => ({ ...s, title: s.title.replace(/(son|component) codes?/i, "Materials") }));
  for (const k of known) if (!sections.some((s) => s.key === k.key)) sections.push({ key: k.key, enabled: false, title: k.untitled ? "" : k.label, ...(k.columns ? { columns: k.columns.filter((c) => !c.off).map((c) => c.key) } : {}) });
  return { ...base, ...stored, page: { ...base.page, ...stored.page }, header: { ...base.header, ...stored.header }, footer: { ...base.footer, ...stored.footer }, notes: { ...base.notes, ...stored.notes }, sections };
}

export const PAPER_MM: Record<DocLayout["page"]["size"], [number, number]> = { A4: [210, 297], A5: [148, 210], LETTER: [216, 279] };
export const pageMm = (p: DocLayout["page"]): [number, number] => {
  const [w, h] = PAPER_MM[p.size];
  return p.orientation === "landscape" ? [h, w] : [w, h];
};
