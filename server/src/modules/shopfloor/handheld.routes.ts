import { Router } from "express";
import { z } from "zod";
import type { Deps } from "../../deps";
import { errors } from "../../lib/errors";
import { body, idParam, ok, params } from "../../lib/http";
import { q } from "../../lib/qty";
import { requireAnyPermission, requirePermission } from "../../middleware/auth";
import { hasPermission, requireUser } from "../../middleware/context";
import { MACHINE_WORK } from "../access/catalog";
import { plannedMachines } from "./machine-lock";
import { recordAudit } from "../audit/audit.service";
import { oqcAvailability } from "../qc/inspection.service";
import { openStops } from "./downtime.service";
import { idempotent } from "./session.service";

/**
 * Handheld start screen: one scan field for every barcode, the caller's
 * running work and what waits for them. It finds records and keeps what was
 * typed instead of scanned; every action keeps its own route, rules and permission.
 */
const HANDHELD = requirePermission("shopfloor.handheld");
const MATERIAL = ["planning.mrs.issue", "shopfloor.material.issue", "planning.mrs.additional", "shopfloor.mrs.return", "shopfloor.mrs.reject", "shopfloor.scrap.record"];

export function handheldRoutes(deps: Deps) {
  const r = Router();
  const { db } = deps;

  /** Every process done: no machine is left to scan, OQC is next. Its lots waiting, whether output is left to offer, and its latest lot; null = still in production. */
  const oqcOf = async (wo: { id: string; status: string; processes: { status: string }[] }) => {
    if (!wo.processes.length || wo.processes.some((p) => p.status !== "COMPLETED")) return null;
    const lots = await db.qcInspection.findMany({ where: { type: "OQC", workOrderId: wo.id }, orderBy: [{ checkedInAt: "desc" }, { inspNo: "desc" }], select: { id: true, status: true } });
    const { available } = await oqcAvailability(db, wo.id);
    return {
      open: lots.filter((l) => l.status === "IN_INSPECTION" || l.status === "PENDING_DISPOSITION").map((l) => l.id),
      offer: wo.status !== "CANCELLED" && available.greaterThan(0),
      latest: lots[0]?.id ?? null,
    };
  };

  /** What a scanned code is. Whole codes only, never a part of one. */
  r.get("/scan/:code", HANDHELD, async (req, res) => {
    const user = requireUser(req);
    const may = (...keys: string[]) => keys.some((k) => hasPermission(user, k));
    const code = params(req, z.object({ code: z.string().trim().min(1).max(60) })).code.toUpperCase();
    const allow = (yes: boolean, what: string) => {
      if (!yes) throw errors.forbidden(`This account can't work with ${what} ${code}.`);
    };

    const machine = await db.machine.findUnique({ where: { code }, select: { id: true, code: true } });
    if (machine) {
      allow(may(...MACHINE_WORK), "machine");
      return void res.json(ok({ kind: "machine", id: machine.id, code: machine.code }));
    }

    const wo = await db.workOrder.findUnique({ where: { woNo: code }, select: { id: true, woNo: true, status: true, processes: { orderBy: { seq: "asc" }, select: { id: true, status: true, assignedMachineId: true } } } });
    if (wo) {
      // Where the job is: running now, else the machine its next step belongs to. Several or none = scan the machine.
      const running = await db.productionSession.findMany({ where: { workOrderId: wo.id, status: "RUNNING" }, select: { machineId: true, operatorId: true } });
      const step = wo.processes.find((p) => p.status !== "COMPLETED");
      const planned = step && !step.assignedMachineId ? ((await plannedMachines(db, [step.id])).get(step.id) ?? []) : [];
      const mine = running.find((s) => s.operatorId === user.id);
      const machineId = mine?.machineId ?? (running.length === 1 ? running[0]!.machineId : null) ?? (running.length ? null : (step?.assignedMachineId ?? (planned.length === 1 ? planned[0]!.id : null)));
      return void res.json(ok({ kind: "job", id: wo.id, code: wo.woNo, machineId, running: running.some((s) => s.machineId === machineId), oqc: await oqcOf(wo) }));
    }

    const mrs = await db.materialRequisition.findUnique({ where: { mrsNo: code }, select: { id: true, mrsNo: true } });
    if (mrs) {
      allow(may(...MATERIAL), "MRS");
      return void res.json(ok({ kind: "mrs", id: mrs.id, code: mrs.mrsNo }));
    }

    const roll = await db.productionRoll.findUnique({ where: { rollNo: code }, select: { id: true, rollNo: true } });
    if (roll) {
      allow(may("shopfloor.roll.view"), "roll");
      return void res.json(ok({ kind: "roll", id: roll.id, code: roll.rollNo }));
    }

    const epc = await db.epcTag.findUnique({ where: { epcNo: code }, select: { id: true, epcNo: true } });
    if (epc) {
      allow(may(...MATERIAL), "EPC");
      return void res.json(ok({ kind: "epc", id: epc.id, code: epc.epcNo }));
    }

    const insp = await db.qcInspection.findUnique({ where: { inspNo: code }, select: { id: true, inspNo: true, type: true } });
    if (insp) {
      const type = insp.type.toLowerCase();
      allow(may(`qc.${type}.inspect`, `qc.${type}.disposition`), "inspection");
      return void res.json(ok({ kind: type, id: insp.id, code: insp.inspNo }));
    }
    throw errors.notFound(`"${code}"`);
  });

  /**
   * What was scanned on one unit of an MRS line's material: its EPC, or its lot / roll no.
   * Refuses the barcode of something else, so it can never be saved as a lot by mistake.
   * Whether the lot may be issued stays with `checkIssueLot()`.
   */
  r.get("/lines/:id/unit/:code", HANDHELD, requireAnyPermission(...MATERIAL), async (req, res) => {
    const { id, code } = params(req, idParam.extend({ code: z.string().trim().min(1).max(60) }));
    const line = await db.mrsLine.findUnique({ where: { id }, select: { materialId: true, materialCode: true } });
    if (!line) throw errors.notFound("Material line");
    const wrong = (message: string) => errors.rule("NOT_A_UNIT", message);
    const epc = await db.epcTag.findUnique({ where: { epcNo: code }, select: { epcNo: true } });
    if (epc) return void res.json(ok({ kind: "epc", code: epc.epcNo }));
    const material = await db.material.findUnique({ where: { code }, select: { id: true, code: true } });
    if (material) throw wrong(material.id === line.materialId ? `${material.code} is the Material Code. Now scan the EPC or lot no. on the unit itself.` : `${material.code} is another material. This is ${line.materialCode}.`);
    const others = await Promise.all([
      db.machine.findUnique({ where: { code }, select: { id: true } }).then((x) => x && "a machine"),
      db.workOrder.findUnique({ where: { woNo: code }, select: { id: true } }).then((x) => x && "a Job Order"),
      db.materialRequisition.findUnique({ where: { mrsNo: code }, select: { id: true } }).then((x) => x && "an MRS"),
      db.productionRoll.findUnique({ where: { rollNo: code }, select: { id: true } }).then((x) => x && "a finished roll"),
      db.qcInspection.findUnique({ where: { inspNo: code }, select: { id: true } }).then((x) => x && "an inspection"),
    ]);
    const other = others.find(Boolean);
    if (other) throw wrong(`${code} is ${other}, not a lot of ${line.materialCode}.`);
    const lots = await db.qcInspection.findMany({ where: { type: "IQC", lotRef: code, materialId: { not: null } }, select: { materialId: true, material: { select: { code: true } } } });
    if (lots.length && !lots.some((l) => l.materialId === line.materialId)) throw wrong(`Lot ${code} was received as ${lots[0]!.material!.code}, not ${line.materialCode}.`);
    res.json(ok({ kind: "lot", code }));
  });

  /** A code keyed in because its label can't be scanned: kept in the audit trail with the reason. */
  r.post("/typed", HANDHELD, async (req, res) => {
    const input = body(
      req,
      z.object({
        field: z.string().trim().min(1).max(120),
        code: z.string().trim().min(1, "Type the code").max(60),
        reason: z.string().trim().min(1, "Give the reason it can't be scanned").max(300),
        clientTxnId: z.string().trim().min(8, "Missing transaction id").max(64),
      }),
    );
    const result = await idempotent(db, { user: requireUser(req), ctx: req.ctx }, input.clientTxnId, "CODE_TYPED", async (tx) => {
      await recordAudit(tx, req.ctx, { module: "shopfloor", action: "CODE_TYPED", entityType: "handheld_entry", recordRef: input.code.toUpperCase(), next: { field: input.field, code: input.code.toUpperCase() }, remarks: input.reason });
      return { code: input.code };
    });
    res.status(result.replayed ? 200 : 201).json(ok(result));
  });

  /** The caller's running jobs and what waits for them (only what they may act on). */
  r.get("/home", HANDHELD, async (req, res) => {
    const user = requireUser(req);
    const can = (k: string) => hasPermission(user, k);
    const lots = async (type: "IQC" | "OQC") => {
      const key = type.toLowerCase();
      const status = [...(can(`qc.${key}.inspect`) ? ["IN_INSPECTION" as const] : []), ...(can(`qc.${key}.disposition`) ? ["PENDING_DISPOSITION" as const] : [])];
      return status.length ? db.qcInspection.count({ where: { type, status: { in: status } } }) : 0;
    };
    const [sessions, stops, changes, handovers, iqc, oqc] = await Promise.all([
      db.productionSession.findMany({
        where: { operatorId: user.id, status: "RUNNING" },
        orderBy: { checkInAt: "asc" },
        select: { machineId: true, goodQty: true, machine: { select: { code: true } }, workOrder: { select: { woNo: true, uom: true } }, woProcess: { select: { process: { select: { name: true } } } } },
      }),
      openStops(db),
      can("shopfloor.machine.change.approve") ? db.machineChange.count({ where: { status: "PENDING" } }) : 0,
      can("shopfloor.handover.receive") ? db.shiftHandover.count({ where: { receivedAt: null, givenById: { not: user.id } } }) : 0,
      lots("IQC"),
      lots("OQC"),
    ]);
    res.json(
      ok({
        work: sessions.map((s) => ({ machineId: s.machineId, machine: s.machine.code, woNo: s.workOrder.woNo, process: s.woProcess.process.name, good: q(s.goodQty), uom: s.workOrder.uom, stopped: stops.get(s.machineId)?.reason ?? null })),
        waiting: { changes, handovers, iqc, oqc },
      }),
    );
  });
  return r;
}
