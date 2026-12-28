import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Factory } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "@/lib/api";
import { useAuth } from "@/stores/auth";
import type { WoView } from "@/modules/planning/api";
import { signal } from "./feedback";
import { START_STEPS, WoHeader } from "./handheld-app";
import { ScreenTitle } from "./handheld-home";
import { ScanBox } from "./scan-box";
import { findMachine, scanError, scannedMachine } from "./scanned";
import type { Dashboard } from "./types";
import { Alert, ErrorPanel, Loading, Panel, RowInfo, StepBar } from "./ui";

/** A Job Order was scanned: now the machine it runs on, scanned too, never taken from the plan. Every process done = none is asked for. */
export function HandheldJob() {
  const { woNo = "" } = useParams();
  const navigate = useNavigate();
  const userId = useAuth().session!.user.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = useQuery({ queryKey: ["hh", "job", woNo], queryFn: () => api.get<WoView>(`/shopfloor/work-orders/by-number/${encodeURIComponent(woNo)}`), retry: false });
  const home = () => navigate("/hh?home=1");
  if (!job.data) return job.error ? <ErrorPanel message={(job.error as Error).message} onRetry={home} retryLabel="Back" /> : <Loading />;
  const wo = job.data;
  const step = wo.processes.find((p) => p.status !== "COMPLETED") ?? null;
  const finished = wo.processes.length > 0 && !step;
  const machine = step?.assignedMachine ?? step?.plannedMachine ?? null;
  const scan = async (code: string) => {
    setBusy(true);
    setError(null);
    try {
      const m = await findMachine(code);
      const d = await api.get<Dashboard>(`/shopfloor/machines/${m.id}/dashboard`);
      signal(true);
      scannedMachine.set(userId, m.id);
      // Already running there: its output and Check Out.
      navigate(d.current?.workOrder.woNo === wo.woNo ? `/hh/m/${m.id}` : `/hh/m/${m.id}/wo/${encodeURIComponent(wo.woNo)}`);
    } catch (e) {
      signal(false);
      setError(scanError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <ScreenTitle icon={ClipboardList} title="Job Order" onBack={home} />
      {finished ? (
        <Alert tone="success">Every process of this job is done, so no machine is needed. QC handles the finished labels in OQC.</Alert>
      ) : (
        <>
          <StepBar steps={START_STEPS} current={1} />
          <ScanBox label="Scan the machine" placeholder="Machine code" onScan={(c) => void scan(c)} busy={busy} />
        </>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      {machine && <RowInfo icon={Factory} highlight title={machine.code} sub={`Planned machine for ${step!.process.name}`} />}
      <Panel>
        <WoHeader pjo={wo.pjo} woNo={wo.woNo} process={step ? `${step.seq}/${wo.processes.length} ${step.process.name}` : "All processes done"} />
      </Panel>
    </div>
  );
}
