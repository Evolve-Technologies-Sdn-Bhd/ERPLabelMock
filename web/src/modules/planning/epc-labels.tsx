import { Link } from "react-router";
import { formatDate, formatQty } from "@/lib/utils";
import { RecordLabelDialog } from "@/modules/labels/record-label";
import { useAuth } from "@/stores/auth";
import type { Epc } from "./epc-scan";

const labelValues = (e: Epc) => ({
  epcNo: e.epcNo,
  materialCode: e.materialCode,
  description: e.description,
  serialNo: String(e.serialNo),
  qty: `${formatQty(e.qty)} ${e.uom}`,
  lotNo: e.lotRef,
  supplier: e.supplierName,
  wmsReceiptRef: e.wmsReceiptRef,
  receivedAt: formatDate(e.createdAt),
  remarks: e.remarks,
});

/** Prints the labels of received units. */
export const EpcLabels = ({ units, onClose }: { units: Epc[]; onClose: () => void }) => (
  <RecordLabelDialog type="EPC" title={units.length === 1 ? `EPC label – ${units[0]!.epcNo}` : `${units.length} EPC labels`} values={units.map(labelValues)} onClose={onClose} />
);

/** The EPCs of a lot, with a link to them. A lot received before they were made has none. */
export function LotEpcs({ epcs, materialCode, lotRef }: { epcs: string[]; materialCode: string; lotRef: string }) {
  const { can } = useAuth();
  if (!epcs.length) return "—";
  const text = epcs.length === 1 ? epcs[0]! : `${epcs[0]} and ${epcs.length - 1} more`;
  if (!can("planning.epc.view")) return <span className="whitespace-nowrap">{text}</span>;
  return (
    <Link to={`/master-data/epc?${new URLSearchParams({ material: materialCode, lot: lotRef })}`} className="whitespace-nowrap text-primary hover:underline">
      {text}
    </Link>
  );
}
