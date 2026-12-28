import { useState } from "react";
import { Button, Dialog } from "@/components/ui";
import { useLineLots } from "@/modules/planning/ops-api";
import type { ScannedEpc } from "@/modules/planning/epc-scan";
import { signal } from "./feedback";
import { ScanBox } from "./scan-box";
import { findUnit, sameCode, scanError } from "./scanned";
import { TxButton, TxError, useTransaction } from "./transaction";
import { Alert, FormScreen, TextInput } from "./ui";

export type Unit = { lot: string; epcNo?: string } | { noLabel: true };

/**
 * Which roll, tin or box it is: scan its EPC or lot no. The Material Code only says what
 * kind of material it is. A unit without any label goes on with a reason, which is recorded.
 */
export function UnitScan({ title, material, description, lineId, mrsId, booked: usesBooked, checkEpc, onBack, onUnit }: { title: string; material: string; description: string; lineId: string; mrsId?: string; booked: boolean; checkEpc: (epc: ScannedEpc) => void; onBack: () => void; onUnit: (u: Unit) => void }) {
  const lots = useLineLots(usesBooked ? lineId : null);
  const booked = usesBooked ? (lots.data?.booked ?? null) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const tx = useTransaction();
  const scan = async (code: string) => {
    setBusy(true);
    setError(null);
    try {
      const u = await findUnit(lineId, code, mrsId);
      if ("epc" in u) {
        checkEpc(u.epc);
        signal(true);
        return onUnit({ lot: u.epc.lotRef ?? "", epcNo: u.epc.epcNo });
      }
      const mine = booked?.find((b) => sameCode(b.lotRef, u.lot));
      if (booked && !mine) throw new Error(booked.length ? `The WMS booked lot ${booked.map((b) => b.lotRef).join(", ")}, not ${u.lot}.` : `The WMS has not booked ${material} yet.`);
      signal(true);
      onUnit({ lot: mine?.lotRef ?? u.lot });
    } catch (e) {
      signal(false);
      setError(scanError(e));
    } finally {
      setBusy(false);
    }
  };
  const noLabel = () => tx.run("/shopfloor/handheld/typed", { field: "Unit without a readable label", code: material, reason }, () => onUnit({ noLabel: true }));
  const known = booked?.map((b) => b.lotRef) ?? [];
  return (
    <FormScreen title={title} subtitle={material} onCancel={onBack}>
      <p className="text-base">{description}</p>
      <ScanBox label="Scan the EPC or lot no. on the unit" placeholder="EPC or lot / roll no." onScan={(c) => void scan(c)} busy={busy || (usesBooked && lots.isPending)} />
      {error && <Alert tone="danger">{error}</Alert>}
      {lots.error && !lots.data && <Alert tone="danger">{(lots.error as Error).message}</Alert>}
      {known.length > 0 && <Alert tone="info">Take lot {known.join(", ")}.</Alert>}
      {usesBooked && lots.data && !lots.data.booked && !lots.data.requireIqc && <NoLabelButton onClick={() => setAsking(true)} />}
      {!usesBooked && <NoLabelButton onClick={() => setAsking(true)} />}
      <Dialog
        open={asking}
        onClose={() => !tx.busy && setAsking(false)}
        title="No EPC or lot label?"
        size="sm"
        footer={
          <>
            <Button size="lg" disabled={tx.busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <TxButton tx={tx} size="lg" variant="primary" disabled={!reason.trim()} onClick={noLabel}>
              Continue
            </TxButton>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-base">Check that the unit really is {material}. It is saved without a lot, and your name and reason are recorded.</p>
          <TextInput label="Reason" value={reason} onChange={setReason} />
          <TxError tx={tx} onRetry={noLabel} />
        </div>
      </Dialog>
    </FormScreen>
  );
}

const NoLabelButton = ({ onClick }: { onClick: () => void }) => (
  <Button size="lg" className="w-full" onClick={onClick}>
    The unit has no label
  </Button>
);
