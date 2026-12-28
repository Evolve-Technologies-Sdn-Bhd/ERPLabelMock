import type { Prisma } from "../../generated/prisma/client";
import type { DbOrTx } from "../../lib/prisma";
import type { AuthUser, RequestContext } from "../../middleware/context";
import { recordAudit } from "../audit/audit.service";

/**
 * How every plan is calculated (user request 2026-12-28): kept in one place,
 * not asked at each calculation, so no plan can put them back to a default.
 */
export interface ScheduleSettings {
  /** Days ahead to plan (working windows are taken from the shift calendar). */
  horizonDays: number;
  /** Operations of the applied plan starting within this many hours keep their machine and order. */
  frozenHours: number;
  /** Working hours for QC and packing after the last step. */
  finishHours: number;
}

const ID = "default";
const DEFAULTS: ScheduleSettings = { horizonDays: 14, frozenHours: 0, finishHours: 0 };

export async function scheduleSettings(db: DbOrTx): Promise<ScheduleSettings> {
  const s = await db.scheduleSetting.findUnique({ where: { id: ID } });
  if (s) return { horizonDays: s.horizonDays, frozenHours: Number(s.frozenHours), finishHours: Number(s.finishHours) };
  // Never saved: as in the applied plan, where they were kept until 2026-12-28.
  const run = await db.scheduleRun.findFirst({ where: { status: "APPLIED" }, orderBy: { decidedAt: "desc" }, select: { summary: true } });
  const was = (run?.summary ?? {}) as Partial<ScheduleSettings>;
  return { horizonDays: was.horizonDays ?? DEFAULTS.horizonDays, frozenHours: was.frozenHours ?? DEFAULTS.frozenHours, finishHours: was.finishHours ?? DEFAULTS.finishHours };
}

export async function saveScheduleSettings(tx: Prisma.TransactionClient, ctx: RequestContext, user: AuthUser, change: Partial<ScheduleSettings>) {
  const previous = await scheduleSettings(tx);
  const next = { ...previous, ...change };
  const data = { ...next, updatedById: user.id };
  await tx.scheduleSetting.upsert({ where: { id: ID }, create: { id: ID, ...data }, update: data });
  await recordAudit(tx, ctx, { module: "planning", action: "SCHEDULE_SETTINGS_UPDATED", entityType: "schedule_settings", entityId: ID, recordRef: "Schedule settings", previous: { ...previous }, next });
  return next;
}
