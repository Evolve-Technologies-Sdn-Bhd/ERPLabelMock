import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

/* One format everywhere: 28 Dec 2026, 14:01 (24 hours). h23 = midnight is 00:00, never 24:00. */
const dateTime = new Intl.DateTimeFormat("en-MY", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const timeOnly = new Intl.DateTimeFormat("en-MY", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dateOnly = new Intl.DateTimeFormat("en-MY", { day: "2-digit", month: "short", year: "numeric" });

/** en-MY writes September as Sept; three letters like every other month, as the tables sort and filter by it. */
const sep = (t: string) => t.replace("Sept ", "Sep ");

export const formatDateTime = (v: string | Date | null | undefined) => (v ? sep(dateTime.format(new Date(v))) : "—");
export const formatDate = (v: string | Date | null | undefined) => (v ? sep(dateOnly.format(new Date(v))) : "—");
/** Time alone, only where the day is already on screen (a shift, the timeline). A table column uses formatDateTime. */
export const formatTime = (v: string | number | Date) => timeOnly.format(new Date(v));

/** "USER_CREATED" -> "User created". Stored codes keep FATHER / SON; screens say Part Code / material. */
export const humanize = (code: string) => {
  const c = code.replace(/FATHER_CODE/g, "PART_CODE").replace(/SON_CODE/g, "MATERIAL");
  return c.charAt(0) + c.slice(1).toLowerCase().replace(/_/g, " ");
};

/** Quantity for reading: thousands separated, recorded decimals kept ("150000" -> "150,000"). Not for inputs or printed labels. */
export const formatQty = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || v === "") return "—";
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("en-MY", { maximumFractionDigits: 6 }) : String(v);
};
