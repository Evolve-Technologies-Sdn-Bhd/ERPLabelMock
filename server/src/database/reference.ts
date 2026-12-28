import type { Db } from "../lib/prisma";
import { NUMBER_SEQUENCES } from "../lib/numbering";
import { ADMIN_ROLE_CODE, PERMISSIONS, ROLE_TEMPLATES } from "../modules/access/catalog";
import { DEFAULT_UOMS } from "../modules/bom/uom";
import { DEFAULT_BREAKDOWN_REASONS, STARTER_REASONS } from "../modules/planning/reasons";
import { STARTER_DEFECTS } from "../modules/qc/defect-defaults";

/**
 * Idempotent reference data, safe in every environment:
 * - permission catalog mirrored into `permissions` (removed keys deactivated),
 * - suggested role templates created when missing (grants applied once, at
 *   creation; afterwards administrators own them). Brand-new catalog keys are
 *   granted to existing system roles whose template lists them; a new key split
 *   off from an older one (`from`) goes to every role that holds the older one
 *   instead, so nobody gains or loses a page by the split.
 * - document number sequences inserted when missing.
 * - default units of measure inserted when missing (never changed afterwards).
 * - starter reason codes / defects for a label plant, only where the list is empty.
 */
export async function syncReferenceData(db: Db, opts: { starterLists?: boolean } = {}) {
  const summary = { permissions: 0, rolesCreated: 0, grantsAdded: 0, sequences: 0, uoms: 0, breakdownReasons: 0, starterReasons: 0, starterDefects: 0 };
  await db.$transaction(async (tx) => {
    const existing = new Set((await tx.permission.findMany({ select: { key: true } })).map((p) => p.key));
    const newKeys = new Set<string>();
    for (const [i, p] of PERMISSIONS.entries()) {
      if (!existing.has(p.key)) newKeys.add(p.key);
      await tx.permission.upsert({
        where: { key: p.key },
        create: { key: p.key, module: p.module, area: p.area, description: p.description, sortOrder: i },
        update: { module: p.module, area: p.area, description: p.description, sortOrder: i, isActive: true },
      });
      summary.permissions++;
    }
    const catalogKeys = new Set(PERMISSIONS.map((p) => p.key));
    await tx.permission.updateMany({ where: { key: { notIn: [...catalogKeys] } }, data: { isActive: false } });

    const split = new Set<string>();
    // A key split off from one that is new too comes after it, so it is given to the same roles.
    const fromOf = new Map(PERMISSIONS.map((p) => [p.key, p.from]));
    const depth = (key: string | undefined): number => (key && newKeys.has(key) ? 1 + depth(fromOf.get(key)) : 0);
    for (const p of [...PERMISSIONS].sort((x, y) => depth(x.key) - depth(y.key))) {
      if (!p.from || !newKeys.has(p.key)) continue;
      const holders = await tx.rolePermission.findMany({ where: { permissionKey: p.from, role: { code: { not: ADMIN_ROLE_CODE } } }, select: { roleId: true } });
      split.add(p.key);
      if (!holders.length) continue;
      await tx.rolePermission.createMany({ data: holders.map((h) => ({ roleId: h.roleId, permissionKey: p.key })), skipDuplicates: true });
      summary.grantsAdded += holders.length;
    }

    for (const t of ROLE_TEMPLATES) {
      const role = await tx.role.findUnique({ where: { code: t.code } });
      // Administrator's grants are implicit (all keys); no rows needed.
      const grants = t.code === ADMIN_ROLE_CODE ? [] : t.permissions;
      if (!role) {
        await tx.role.create({
          data: {
            code: t.code, name: t.name, description: t.description, isSystem: true,
            permissions: { create: grants.map((permissionKey) => ({ permissionKey })) },
          },
        });
        summary.rolesCreated++;
      } else if (role.isSystem) {
        const fresh = grants.filter((k) => newKeys.has(k) && !split.has(k));
        if (fresh.length) {
          await tx.rolePermission.createMany({ data: fresh.map((permissionKey) => ({ roleId: role.id, permissionKey })), skipDuplicates: true });
          summary.grantsAdded += fresh.length;
        }
      }
    }

    for (const s of NUMBER_SEQUENCES) {
      const found = await tx.numberSequence.findUnique({ where: { key: s.key } });
      if (!found) {
        await tx.numberSequence.create({ data: { key: s.key, prefix: s.prefix, padding: s.padding, yearly: s.yearly } });
        summary.sequences++;
      }
    }

    const uoms = new Set((await tx.unitOfMeasure.findMany({ select: { code: true } })).map((u) => u.code));
    const missing = DEFAULT_UOMS.filter((u) => !uoms.has(u.code));
    if (missing.length) {
      await tx.unitOfMeasure.createMany({ data: missing.map((u) => ({ ...u })) });
      summary.uoms += missing.length;
    }

    // Breakdown reasons were a fixed list before the Reason Code master took them over.
    const breakdown = new Set((await tx.reasonCode.findMany({ where: { category: "BREAKDOWN" }, select: { code: true } })).map((r) => r.code));
    const newReasons = DEFAULT_BREAKDOWN_REASONS.filter((r) => !breakdown.has(r.code));
    if (newReasons.length) {
      await tx.reasonCode.createMany({ data: newReasons.map((r) => ({ category: "BREAKDOWN" as const, code: r.code, description: r.description })) });
      summary.breakdownReasons += newReasons.length;
    }

    // Starter lists for a label plant: only into an empty category / an empty Defect Master.
    if (opts.starterLists !== false) for (const [category, list] of Object.entries(STARTER_REASONS) as [keyof typeof STARTER_REASONS, { code: string; description: string }[]][]) {
      if (await tx.reasonCode.count({ where: { category } })) continue;
      await tx.reasonCode.createMany({ data: list.map((r) => ({ category, code: r.code, description: r.description })) });
      summary.starterReasons += list.length;
    }
    if (opts.starterLists !== false && !(await tx.defectCode.count())) {
      await tx.defectCode.createMany({ data: STARTER_DEFECTS.map((d) => ({ ...d })) });
      summary.starterDefects += STARTER_DEFECTS.length;
    }
  });
  return summary;
}
