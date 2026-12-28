import { api, ApiError, qs } from "@/lib/api";
import type { ScannedEpc } from "@/modules/planning/epc-scan";

/**
 * The machine the user scanned. A machine screen opens only on it, so nothing is
 * recorded on a machine nobody stood at. Forgotten on the start screen.
 */
const KEY = "mes.hhMachine";
export const scannedMachine = {
  is: (userId: string, machineId: string) => sessionStorage.getItem(KEY) === `${userId}:${machineId}`,
  set: (userId: string, machineId: string) => sessionStorage.setItem(KEY, `${userId}:${machineId}`),
  forget: () => sessionStorage.removeItem(KEY),
};

export const sameCode = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

/** A scanned code that must be a machine. */
export async function findMachine(code: string): Promise<{ id: string; code: string }> {
  const f = await api.get<{ kind: string; id: string; code: string }>(`/shopfloor/handheld/scan/${encodeURIComponent(code)}`);
  if (f.kind !== "machine") throw new Error(`${f.code} is not a machine. Scan the label on the machine.`);
  return f;
}

/** The unit in hand for an MRS line: its EPC, or its lot. Throws for the barcode of anything else. */
export async function findUnit(lineId: string, code: string, mrsId?: string): Promise<{ epc: ScannedEpc } | { lot: string }> {
  const u = await api.get<{ kind: "epc" | "lot"; code: string }>(`/shopfloor/handheld/lines/${lineId}/unit/${encodeURIComponent(code.trim())}`);
  return u.kind === "epc" ? { epc: await api.get<ScannedEpc>(`/epc/scan/${encodeURIComponent(u.code)}${qs({ mrsId })}`) } : { lot: u.code };
}

export const scanError = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Scan failed.");
