import { Router } from "express";
import { z } from "zod";
import type { Deps } from "../../deps";
import { DAY_KEY } from "../../lib/day";
import { body, changes, idParam, listQuery, ok, pageMeta, params, query } from "../../lib/http";
import { requireAnyPermission, requirePermission } from "../../middleware/auth";
import { requireUser } from "../../middleware/context";
import { cancelInterruption, interruptionsForBoard } from "../shopfloor/cut-queue.service";
import { SHOPFLOOR_TX } from "../shopfloor/session.service";
import { deliveryCheck } from "./delivery.service";
import { saveScheduleSettings, scheduleSettings } from "./schedule-settings";
import { applyRun, boardDowntime, boardDays, boardSessions, createRun, currentRun, discardRun, liveForecast, machineJobs, runView } from "./schedule.service";

/**
 * Production schedule (Planning › Machine Schedule).
 * Replan and Put first both create a DRAFT run; the planner
 * reviews it and applies or discards it.
 */
const settingsSchema = z.object({
  horizonDays: z.number({ message: "Enter 1 to 60 days" }).int("Enter whole days").min(1, "Enter 1 to 60 days").max(60, "Enter 1 to 60 days"),
  frozenHours: z.number({ message: "Enter 0 to 72 hours" }).min(0, "Enter 0 to 72 hours").max(72, "Enter 0 to 72 hours"),
  finishHours: z.number({ message: "Enter 0 to 240 hours" }).min(0, "Enter 0 to 240 hours").max(240, "Enter 0 to 240 hours"),
});

const day = z.string().regex(DAY_KEY).optional();
const text = z.string().trim().max(100).optional();
const whole = z.coerce.number().int().min(0).optional();
const machineJobsQuery = listQuery(["start"] as const).extend({
  show: z.enum(["open", "done", "all"]).default("open"),
  woNo: text,
  partCode: text,
  process: text,
  startFrom: day,
  startTo: day,
  endFrom: day,
  endTo: day,
  qtyFrom: whole,
  qtyTo: whole,
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  requiredFrom: day,
  requiredTo: day,
  status: z.enum(["PENDING", "RUNNING", "PAUSED", "COMPLETED", "ON_HOLD", "CANCELLED"]).optional(),
  late: z.enum(["true"]).optional(),
});

export function scheduleRoutes(deps: Deps) {
  const r = Router();
  const { db } = deps;
  const VIEW = requirePermission("planning.schedule.view");

  /** Work done and the applied plan for a number of working days (default: from the working day of now). */
  r.get("/schedule", VIEW, async (req, res) => {
    const { from: asked, days } = query(req, z.object({ from: z.string().regex(DAY_KEY).optional(), days: z.coerce.number().int().min(1).max(14).default(3) }));
    const { from, range, windows, shifts } = await boardDays(db, deps.now(), asked, days);
    const now = deps.now();
    const live = await liveForecast(db, now);
    const machines = await db.machine.findMany({
      where: { isActive: true },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, status: true, category: { select: { name: true, processes: { select: { process: { select: { name: true, sequence: true } } }, orderBy: { process: { sequence: "asc" } } } } }, _count: { select: { processRates: true } } },
    });
    const run = await currentRun(db);
    const drafts = await db.scheduleRun.findMany({ where: { status: "DRAFT" }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, runNo: true, kind: true, createdAt: true } });
    res.json(
      ok({
        range: { from, days, start: range.from, end: range.to },
        machines: machines.map(({ _count, category, ...m }) => ({ ...m, category: { name: category.name }, processes: category.processes.map((p) => p.process), rateCount: _count.processRates })),
        windows,
        shifts,
        sessions: await boardSessions(db, now, range, live),
        downtime: await boardDowntime(db, deps.now(), range),
        run: run ? await runView(db, run.id, { range, live, now }) : null,
        /** Job Orders ready after their required date if the plan goes on from now. */
        late: live.forecast.jobs.filter((j) => (j.lateMinutes ?? 0) > 0).map((j) => j.woNo),
        drafts,
        interruptions: await interruptionsForBoard(db, deps.now(), range),
      }),
    );
  });

  /** Every open Job Order: when it will be ready if the plan goes on from now, and what can make it late. */
  r.get("/schedule/delivery", VIEW, async (_req, res) => {
    res.json(ok(await deliveryCheck(db, deps.now())));
  });

  /** Job Order steps assigned to a machine, on any day (default: those still to do). */
  r.get("/schedule/machines/:id/jobs", VIEW, async (req, res) => {
    const { id } = params(req, idParam);
    const { page, pageSize, late, ...f } = query(req, machineJobsQuery);
    const { rows, ...meta } = await machineJobs(db, deps.now(), id, { ...f, late: !!late });
    res.json(ok(rows.slice((page - 1) * pageSize, page * pageSize), { ...pageMeta(page, pageSize, rows.length), ...meta }));
  });

  r.get("/schedule/runs", VIEW, async (_req, res) => {
    const rows = await db.scheduleRun.findMany({ orderBy: { createdAt: "desc" }, take: 30, select: { id: true, runNo: true, kind: true, status: true, createdAt: true, decidedAt: true, reason: true, urgentWorkOrderId: true } });
    res.json(ok(rows));
  });

  r.get("/schedule/runs/:id", VIEW, async (req, res) => {
    const { id } = params(req, idParam);
    res.json(ok(await runView(db, id)));
  });

  r.get("/schedule/settings", VIEW, async (_req, res) => {
    res.json(ok(await scheduleSettings(db)));
  });
  r.patch("/schedule/settings", requirePermission("planning.schedule.settings"), async (req, res) => {
    const input = changes(req, settingsSchema.partial());
    res.json(ok(await db.$transaction((tx) => saveScheduleSettings(tx, req.ctx, requireUser(req), input))));
  });

  /** Replan: calculate a draft for every open Job Order with the schedule settings. */
  r.post("/schedule/runs", requirePermission("planning.schedule.manage"), async (req, res) => {
    const user = requireUser(req);
    const run = await db.$transaction((tx) => createRun(tx, req.ctx, user, deps.now(), null), { timeout: 30_000 });
    res.status(201).json(ok(await runView(db, run.id)));
  });

  /** Cancel a cut queue that stops a running job (made before 2026-12-24), before the stopped job continues. */
  r.post("/schedule/interruptions/:id/cancel", requirePermission("planning.schedule.urgent"), async (req, res) => {
    const { id } = params(req, idParam);
    res.json(ok(await db.$transaction((tx) => cancelInterruption(tx, req.ctx, id, deps.now()), SHOPFLOOR_TX)));
  });

  /** Put first: a draft with this Job Order at the front of the queue, and its impact. `move` = one of its steps goes to another machine and stays there. */
  r.post("/schedule/urgent", requirePermission("planning.schedule.urgent"), async (req, res) => {
    const user = requireUser(req);
    const input = body(req, z.object({ workOrderId: z.uuid({ message: "Choose a Job Order" }), reason: z.string().trim().min(3, "Enter the reason").max(500), move: z.object({ woProcessId: z.uuid(), machineId: z.uuid() }).optional() }));
    const run = await db.$transaction((tx) => createRun(tx, req.ctx, user, deps.now(), { workOrderId: input.workOrderId, reason: input.reason, move: input.move }), { timeout: 30_000 });
    res.status(201).json(ok(await runView(db, run.id)));
  });

  r.post("/schedule/runs/:id/apply", requireAnyPermission("planning.schedule.manage", "planning.schedule.urgent"), async (req, res) => {
    const user = requireUser(req);
    const { id } = params(req, idParam);
    await db.$transaction((tx) => applyRun(tx, req.ctx, user, deps.now(), id), SHOPFLOOR_TX);
    res.json(ok(await runView(db, id)));
  });

  r.post("/schedule/runs/:id/discard", requireAnyPermission("planning.schedule.manage", "planning.schedule.urgent"), async (req, res) => {
    const user = requireUser(req);
    const { id } = params(req, idParam);
    await db.$transaction((tx) => discardRun(tx, req.ctx, user, deps.now(), id));
    res.json(ok({ discarded: true }));
  });

  return r;
}
