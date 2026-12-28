import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorState, LoadingState } from "@/components/common";
import { SearchSelect } from "@/components/search-select";
import { Dialog, Field } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/stores/auth";
import { useToast } from "@/stores/toast";
import { BreakdownForm } from "@/modules/handheld/forms";
import type { Dashboard } from "@/modules/handheld/types";
import type { BoardMachine } from "./monitor-pages";

/** Report a breakdown from the desktop: choose the machine, then the same form as the handheld. */
export function ReportBreakdownDialog({ onClose, onReported }: { onClose: () => void; onReported: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [machineId, setMachineId] = useState("");
  const board = useQuery({ queryKey: ["shopfloor", "board"], queryFn: () => api.get<BoardMachine[]>("/shopfloor/machine-board") });
  // Never from the cache: the form starts from the good output recorded now.
  const dash = useQuery({ queryKey: ["breakdown-form", machineId], queryFn: () => api.get<Dashboard>(`/shopfloor/machines/${machineId}/dashboard`), enabled: !!machineId, gcTime: 0, staleTime: 0 });
  const d = dash.data;
  const running = d?.current ?? null;

  const done = ([first, ...rest]: string[]) => {
    toast.success(`${first} reported. ${rest.join(" ")}`);
    for (const key of ["shopfloor", "planning", "hh", "wms", "dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
    onReported();
    onClose();
  };

  return (
    <Dialog open onClose={onClose} title="Report breakdown" description="The machine is blocked until maintenance releases it. For a short stop, keep the job checked in and record a stop instead.">
      {/* Room for the list of machines, which opens inside the window. */}
      <div className="min-h-80 space-y-4">
        {board.error ? (
          <ErrorState error={board.error} onRetry={() => void board.refetch()} />
        ) : (
          <Field label="Machine" required>
            {(p) => (
              <SearchSelect
                {...p}
                value={machineId}
                onChange={setMachineId}
                loading={board.isPending}
                placeholder="Search by code or name"
                options={(board.data ?? []).map((m) => ({
                  value: m.id,
                  label: `${m.code} – ${m.name}`,
                  hint: m.openBreakdown ? `Already reported: ${m.openBreakdown.breakdownNo}` : m.session ? "Job running" : undefined,
                }))}
              />
            )}
          </Field>
        )}
        {machineId && dash.isPending && <LoadingState />}
        {machineId && !d && dash.error && <ErrorState error={dash.error} onRetry={() => void dash.refetch()} />}
        {d &&
          (d.openBreakdown ? (
            <p className="rounded-md edge bg-surface p-4 text-sm">
              {d.machine.code} is already reported as broken down ({d.openBreakdown.breakdownNo}). Release it from the list when it is repaired.
            </p>
          ) : running && !running.isMine && !can("shopfloor.session.supervise") ? (
            <p className="rounded-md edge bg-surface p-4 text-sm">
              {running.workOrder.woNo} is running on {d.machine.code}. Only its operator or a supervisor can report the breakdown, because it ends their session.
            </p>
          ) : (
            <BreakdownForm key={d.machine.id} machine={d.machine} session={running} onCancel={onClose} onDone={done} />
          ))}
      </div>
    </Dialog>
  );
}
