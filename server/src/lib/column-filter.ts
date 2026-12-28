import type { Request } from "express";
import { z } from "zod";
import { dateColumn, DAY_KEY, dayRange } from "./day";
import { errors } from "./errors";
import { query } from "./http";
import type { DbOrTx } from "./prisma";

/**
 * One filter per column of a server-paged list. A route declares its columns once:
 *
 *   const columns = columnFilters<Prisma.NcrWhereInput>(db, { title: by.text((c) => ({ title: c })), raised: by.moment((r) => ({ raisedAt: r })) });
 *   const where = { AND: [base, ...(await columns(req))] };
 *
 * Query: `c.title=…`, `c.raised.from=2026-12-01`, `c.qty.min=100`. Every filter given must match.
 * The web declares the same keys in `web/src/config/list-filters.ts` (kept equal by column-filters.test.ts).
 */
type Values = Record<string, string | undefined>;
type Built<W> = W | Promise<W>;
export type FilterType = "text" | "number" | "date" | "choice";
interface Def<W> {
  type: FilterType;
  shape: Record<string, z.ZodType<string | undefined>>;
  build: (v: Values, db: DbOrTx) => Built<W>;
}

const word = z.string().trim().max(100).optional();
const dayIn = z
  .string()
  .regex(DAY_KEY, "Enter a date")
  .refine((v) => {
    const d = dateColumn(v);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, "Enter a date")
  .optional();
const numberIn = (whole: boolean) =>
  z
    .string()
    .trim()
    .regex(whole ? /^\d{1,9}$/ : /^-?\d{1,12}(\.\d{1,6})?$/, whole ? "Enter a whole number" : "Enter a number")
    .optional();

/** Contains the words typed. */
const text = <W>(build: (c: { contains: string }, term: string) => Built<W>): Def<W> => ({ type: "text", shape: { "": word }, build: (v) => build({ contains: v[""]! }, v[""]!) });

/** A person by name, for columns that hold only a user id. */
const person = <W>(build: (ids: { in: string[] }) => Built<W>): Def<W> => ({
  type: "text",
  shape: { "": word },
  build: async (v, db) => build({ in: (await db.user.findMany({ where: { fullName: { contains: v[""]! } }, select: { id: true } })).map((u) => u.id) }),
});

/** One value of a fixed list. */
const choice = <W, const T extends readonly [string, ...string[]]>(values: T, build: (v: T[number]) => Built<W>): Def<W> => ({
  type: "choice",
  shape: { "": z.enum(values).optional() as z.ZodType<string | undefined> },
  build: (v) => build(v[""] as T[number]),
});
const yesNo = <W>(build: (yes: boolean) => Built<W>) => choice<W, readonly ["yes", "no"]>(["yes", "no"], (v) => build(v === "yes"));

/** From / to of a number. `whole`: the column is an integer. */
export interface NumberRange {
  gte?: number;
  lte?: number;
}
const number = <W>(build: (r: NumberRange) => Built<W>, whole = false): Def<W> => ({
  type: "number",
  shape: { ".min": numberIn(whole), ".max": numberIn(whole) },
  build: (v) => build({ ...(v[".min"] ? { gte: Number(v[".min"]) } : {}), ...(v[".max"] ? { lte: Number(v[".max"]) } : {}) }),
});

export interface DayRange {
  gte?: Date;
  lt?: Date;
  lte?: Date;
}
const range = <W>(build: (v: Values) => Built<W>): Def<W> => ({ type: "date", shape: { ".from": dayIn, ".to": dayIn }, build });
/** Plant days of a DATETIME column. */
const moment = <W>(build: (r: DayRange) => Built<W>) => range<W>((v) => build({ ...(v[".from"] ? { gte: dayRange(v[".from"]).start } : {}), ...(v[".to"] ? { lt: dayRange(v[".to"]).end } : {}) }));
/** Days of a DATE column. */
const day = <W>(build: (r: DayRange) => Built<W>) => range<W>((v) => build({ ...(v[".from"] ? { gte: dateColumn(v[".from"]) } : {}), ...(v[".to"] ? { lte: dateColumn(v[".to"]) } : {}) }));

/** The kinds of filter: `by.text`, `by.number` … */
export const by = { text, person, choice, yesNo, number, moment, day };

export function columnFilters<W>(db: DbOrTx, defs: Record<string, Def<W>>) {
  const shape = Object.fromEntries(Object.entries(defs).flatMap(([key, d]) => Object.entries(d.shape).map(([end, schema]) => [`c.${key}${end}`, schema])));
  const schema = z.object(shape);
  return async (req: Request): Promise<W[]> => {
    // A filter this list does not have must not look as if it was applied.
    const unknown = Object.keys(req.query).find((k) => k.startsWith("c.") && !(k in shape));
    if (unknown) throw errors.validation([{ path: unknown, message: "This list has no such filter" }]);
    const v = query(req, schema) as Values;
    const out: W[] = [];
    for (const [key, d] of Object.entries(defs)) {
      const own = Object.fromEntries(Object.keys(d.shape).map((end) => [end, v[`c.${key}${end}`] || undefined]));
      if (Object.values(own).some(Boolean)) out.push(await d.build(own, db));
    }
    return out;
  };
}
