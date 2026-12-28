import { ListFilter } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { LIST_FILTERS, type FilterDef, type ListId } from "@/config/list-filters";
import { cn } from "@/lib/utils";
import { compareText, DATE, Filter, NUMBER } from "./table-tools";
import { Button, Input, Select } from "./ui";

/*
 * One separate filter per column (user request 2026-12-25). Lists paged by the server: `useColumnFilters()`, kept in the
 * address and applied by the server. Lists complete in the browser: `useLocalFilters()`, made from what the columns show.
 */

const ENDS = { text: [""], choice: [""], number: [".min", ".max"], date: [".from", ".to"] } as const;
const keysOf = (d: FilterDef) => ENDS[d.type].map((end) => `${d.key}${end}`);
export type FilterValues = Record<string, string>;
const activeOf = (defs: readonly FilterDef[], v: FilterValues) => defs.filter((d) => keysOf(d).some((k) => v[k])).length;

export interface ColumnFilters {
  defs: readonly FilterDef[];
  values: FilterValues;
  /** Filters that narrow the list now. */
  active: number;
  set: (patch: FilterValues) => void;
  clear: () => void;
}

/** Filters of a server-paged list. Spread `query` into the list's request; pass the result to DataTable as `filters`. */
export function useColumnFilters(list: ListId, onChange?: () => void): ColumnFilters & { query: FilterValues } {
  const [params, setParams] = useSearchParams();
  const defs: readonly FilterDef[] = LIST_FILTERS[list];
  const keys = defs.flatMap(keysOf);
  // The list's name is in the address, so tabs of one page never share a filter.
  const values = Object.fromEntries(keys.flatMap((k) => (params.get(`${list}.${k}`) ? [[k, params.get(`${list}.${k}`)!]] : [])));
  const set = (patch: FilterValues) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(patch)) v ? next.set(`${list}.${k}`, v) : next.delete(`${list}.${k}`);
      next.delete("page");
      return next;
    });
    onChange?.();
  };
  return { defs, values, active: activeOf(defs, values), set, clear: () => set(Object.fromEntries(keys.map((k) => [k, ""]))), query: Object.fromEntries(Object.entries(values).map(([k, v]) => [`c.${k}`, v])) };
}

/** Typed filter: used shortly after the last key. A number is only sent when it reads as one. */
export function FilterText({ label, value, onChange, number, whole, placeholder }: { label: string; value: string; onChange: (v: string) => void; number?: boolean; whole?: boolean; placeholder?: string }) {
  const [text, setText] = useState(value);
  const change = useRef(onChange);
  change.current = onChange;
  const sent = useRef(value);
  useEffect(() => {
    // Our own value coming back must not undo what was typed meanwhile.
    if (value !== sent.current) setText(value);
    sent.current = value;
  }, [value]);
  useEffect(() => {
    const t = setTimeout(() => {
      const v = text.trim();
      if (v === sent.current || (number && v && !/^-?\d+(\.\d+)?$/.test(v))) return;
      sent.current = v;
      change.current(v);
    }, 300);
    return () => clearTimeout(t);
  }, [text, number]);
  const clean = (v: string) => (whole ? v.replace(/\D/g, "").slice(0, 9) : number ? v.replace(/[^\d.-]/g, "") : v);
  return <Input value={text} maxLength={100} inputMode={whole ? "numeric" : number ? "decimal" : undefined} placeholder={placeholder} onChange={(e) => setText(clean(e.target.value))} aria-label={label} />;
}

/** The fields of the filters, each with its own label. */
export function FilterFields({ filters }: { filters: ColumnFilters }) {
  const { defs, values, set } = filters;
  const get = (k: string) => values[k] ?? "";
  return (
    <>
      {defs.flatMap((d) => {
        if (d.type === "date")
          return ([[".from", "from"], [".to", "to"]] as const).map(([end, word]) => (
            <Filter key={d.key + end} label={`${d.label} ${word}`} active={!!get(d.key + end)}>
              <Input type="date" value={get(d.key + end)} onChange={(e) => set({ [d.key + end]: e.target.value })} aria-label={`${d.label} ${word}`} />
            </Filter>
          ));
        return (
          <Filter key={d.key} label={d.label} active={keysOf(d).some((k) => !!get(k))}>
            {d.type === "number" ? (
              <div className="flex gap-1">
                <FilterText number whole={d.whole} label={`${d.label}, from`} placeholder="From" value={get(`${d.key}.min`)} onChange={(v) => set({ [`${d.key}.min`]: v })} />
                <FilterText number whole={d.whole} label={`${d.label}, to`} placeholder="To" value={get(`${d.key}.max`)} onChange={(v) => set({ [`${d.key}.max`]: v })} />
              </div>
            ) : d.type === "choice" ? (
              <Select value={get(d.key)} onChange={(e) => set({ [d.key]: e.target.value })} aria-label={d.label}>
                <option value="">All</option>
                {d.options?.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            ) : (
              <FilterText label={d.label} value={get(d.key)} onChange={(v) => set({ [d.key]: v })} />
            )}
          </Filter>
        );
      })}
      {filters.active > 0 && (
        <Button variant="ghost" onClick={filters.clear}>
          Clear column filters
        </Button>
      )}
    </>
  );
}

export function FilterButton({ open, active, onClick }: { open: boolean; active: number; onClick: () => void }) {
  return (
    <button type="button" className={cn("btn btn-ghost btn-sm gap-1.5 px-2.5 font-medium text-muted hover:text-base-content", (open || active > 0) && "bg-neutral-soft text-base-content")} aria-expanded={open} onClick={onClick}>
      <ListFilter className="size-4" /> Filter
      {active > 0 && <span className="grid size-5 place-items-center rounded-full bg-action text-[0.6875rem] text-on-fill tabular-nums">{active}</span>}
    </button>
  );
}
export const FilterPanel = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("flex flex-col gap-2 rounded-lg bg-base-200 p-3 sm:flex-row sm:flex-wrap sm:items-end", className)}>{children}</div>
);

/* ---------- Lists complete in the browser ---------- */

/** A column of such a list and the words it shows. */
export interface LocalColumn<T> {
  key: string;
  label: string;
  text: (row: T) => string;
}
const BLANK = "(blank)";
const isBlank = (t: string) => !t || t === "—" || t === "-";
/** Choices up to this many different values; more is typed. */
const MAX_CHOICES = 15;
/** A figure alone or with its unit ("1,200 PCS", "4.5%"); "3 of 5" or "12. Printing" is words. */
const FIGURE = /^-?[\d,]+(\.\d+)?( ?[^\s\d,.]\S{0,9})?$/;
/** A code or a number of a record is looked for, never a range. */
const CODE = /\b(code|no|ref|lot|contact|phone)\b/i;
const amount = (t: string) => Number(NUMBER.exec(t.replace(/,(?=\d{3})/g, ""))?.[0] ?? NaN);
const dayOf = (t: string) => {
  const d = new Date(DATE.exec(t)?.[0] ?? "");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-CA");
};

function defOf(key: string, label: string, texts: string[]): FilterDef | null {
  const values = [...new Set(texts.filter((t) => !isBlank(t)))];
  if (!values.length) return null;
  if (values.every((v) => dayOf(v))) return { key, label, type: "date" };
  if (!CODE.test(label) && values.every((v) => FIGURE.test(v) && !Number.isNaN(amount(v)))) return { key, label, type: "number" };
  if (values.length > MAX_CHOICES) return { key, label, type: "text" };
  const options = values.sort((a, b) => compareText(a, b, 1)).map((v) => [v, v] as const);
  return { key, label, type: "choice", options: texts.some(isBlank) ? [...options, [BLANK, "Blank"]] : options };
}

function matches(d: FilterDef, v: FilterValues, t: string): boolean {
  const [a, b] = keysOf(d).map((k) => v[k] ?? "");
  if (!a && !b) return true;
  if (d.type === "choice") return a === BLANK ? isBlank(t) : t === a;
  if (d.type === "text") return t.toLowerCase().includes(a!.toLowerCase());
  if (isBlank(t)) return false;
  if (d.type === "date") return (!a || dayOf(t) >= a) && (!b || dayOf(t) <= b);
  return (!a || amount(t) >= Number(a)) && (!b || amount(t) <= Number(b));
}

/** Filters made from what the columns show; `open`: they are on screen. */
export function useLocalFilters<T>(rows: T[] | undefined, columns: LocalColumn<T>[], open: boolean): { rows: T[] | undefined; filters: ColumnFilters } {
  const [values, setValues] = useState<FilterValues>({});
  const used = Object.values(values).some(Boolean);
  // The words of every cell are only read when a filter needs them.
  const texts = rows && (open || used) ? columns.map((c) => rows.map((r) => c.text(r))) : null;
  const defs = texts ? columns.map((c, i) => defOf(c.key, c.label, texts[i]!)) : [];
  const shown = defs.filter((d) => d !== null);
  // A choice in use stays on offer when a refresh took its last row away.
  const kept = shown.map((d) => (d.type === "choice" && values[d.key] && !d.options!.some(([v]) => v === values[d.key]) ? { ...d, options: [...d.options!, [values[d.key]!, values[d.key]!] as const] } : d));
  return {
    rows: texts && used ? rows!.filter((_, n) => defs.every((d, i) => !d || matches(d, values, texts[i]![n]!))) : rows,
    filters: { defs: kept, values, active: activeOf(kept, values), set: (patch) => setValues((v) => ({ ...v, ...patch })), clear: () => setValues({}) },
  };
}
