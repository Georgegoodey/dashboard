import { useMemo } from "react";
import { Button, Chip, Field, I, ICON_SIZE, Select } from "@/components";
import { useDebounced } from "@/hooks";
import { CommuteFilter, useCommuteLimits } from "../commute";
import type { PropertyFilters } from "../lib";
import { ANY, BAND_OPTIONS, countFilters, FURNISH_OPTIONS, HAS_OPTIONS, resetFilters, useFilters } from "./store";

const BEDS = [{ value: "", label: "Any beds" }, ...[0, 1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 0 ? "Studio+" : `${n}+ beds` }))];
const num = (s: string) => (s.trim() === "" || Number.isNaN(Number(s.replace(/[£,\s]/g, ""))) ? undefined : Number(s.replace(/[£,\s]/g, "")));

/** Choosing a value drops "any"; choosing "any" (which means a value, whichever) replaces the others; choosing it again clears the group. */
const toggle = (list: string[], value: string) => {
  if (value === ANY) return list.includes(ANY) ? [] : [ANY];
  const rest = list.filter((x) => x !== ANY);
  return rest.includes(value) ? rest.filter((x) => x !== value) : [...rest, value];
};

/** The filters as the API takes them, once typing has settled. The same for every panel, because the filters are shared. */
export function useListingQuery(): { query: PropertyFilters; count: number } {
  const [f] = useFilters();
  const { params } = useCommuteLimits();
  const query = useDebounced<PropertyFilters>({
    q: f.q.trim() || undefined, min_beds: num(f.minBeds), min_rent: num(f.minRent), max_rent: num(f.maxRent),
    furnish: f.furnish.length ? f.furnish : undefined, has: f.has.length ? f.has : undefined, commute: params,
    band: f.bands.length ? f.bands : undefined, max_tax: num(f.maxTax), max_total: num(f.maxTotal),
  });
  return { query, count: useMemo(() => countFilters(f), [f]) };
}

/** How many filters are on, as a line that is always there ("No filters" when none), so the layout does not shift. */
export function filterSummary(count: number): string {
  return count === 0 ? "No filters" : `${count} filter${count === 1 ? "" : "s"} on`;
}

/** Clears every filter, in both Properties and Map. Always shown, and disabled when there is nothing to clear. */
export function ClearFilters() {
  const [f] = useFilters();
  return (
    <Button variant="ghost" size="sm" disabled={countFilters(f) === 0} onClick={resetFilters} title="Clear every filter, in both Properties and Map">
      <I.reset size={ICON_SIZE} /> <span className="btn-label">Clear filters</span>
    </Button>
  );
}

/**
 * The filter fields, shared by Properties and Map. They read and write one remembered set, so what you set in one panel is
 * already set in the other. A panel adds its own controls (sort, colour) around this.
 */
export function ListingFilters() {
  const [f, set] = useFilters();
  const limits = useCommuteLimits();
  return (
    <>
      <Field label="Search">
        <input className="input" placeholder="address or headline" value={f.q} onChange={(e) => set({ q: e.target.value })} />
      </Field>
      <Field label="Bedrooms"><Select value={f.minBeds} onChange={(minBeds) => set({ minBeds })} options={BEDS} /></Field>
      <Field label="Min rent £/month">
        <input className="input" inputMode="numeric" placeholder="any" value={f.minRent} onChange={(e) => set({ minRent: e.target.value })} />
      </Field>
      <Field label="Max rent £/month">
        <input className="input" inputMode="numeric" placeholder="any" value={f.maxRent} onChange={(e) => set({ maxRent: e.target.value })} />
      </Field>
      <Field label="Max rent + council tax £/month">
        <input className="input" inputMode="numeric" placeholder="any" value={f.maxTotal} onChange={(e) => set({ maxTotal: e.target.value })} />
      </Field>
      <Field label="Max council tax £/month">
        <input className="input" inputMode="numeric" placeholder="any" value={f.maxTax} onChange={(e) => set({ maxTax: e.target.value })} />
      </Field>
      <div className="filters-wide filters-chips">
        <div className="field">
          <span className="field-label">Council tax band</span>
          <div className="chips">
            <Chip on={f.bands.includes(ANY)} onClick={() => set({ bands: toggle(f.bands, ANY) })} title="Homes with a known band, whichever">Any</Chip>
            {BAND_OPTIONS.map((o) => (
              <Chip key={o.value} on={f.bands.includes(o.value)} onClick={() => set({ bands: toggle(f.bands, o.value) })}>{o.label}</Chip>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Furnishing</span>
          <div className="chips">
            <Chip on={f.furnish.includes(ANY)} onClick={() => set({ furnish: toggle(f.furnish, ANY) })} title="Homes that state a furnishing, whichever">Any</Chip>
            {FURNISH_OPTIONS.map((o) => (
              <Chip key={o.value} on={f.furnish.includes(o.value)} onClick={() => set({ furnish: toggle(f.furnish, o.value) })}>{o.label}</Chip>
            ))}
          </div>
        </div>
        <div className="field">
          <span className="field-label">Must have</span>
          <div className="chips">
            <Chip on={f.has.includes(ANY)} onClick={() => set({ has: toggle(f.has, ANY) })} title="Homes that mention at least one of these">Any</Chip>
            {HAS_OPTIONS.map((o) => (
              <Chip key={o.value} on={f.has.includes(o.value)} onClick={() => set({ has: toggle(f.has, o.value) })}>{o.label}</Chip>
            ))}
          </div>
        </div>
      </div>
      <CommuteFilter limits={limits} />
      {f.furnish.length > 0 && <div className="filters-wide muted small">Homes whose advert does not say how they are furnished are hidden while a furnishing (or Any) is chosen.</div>}
      {(f.bands.length > 0 || f.maxTax.trim() !== "") && <div className="filters-wide muted small">Homes whose council tax band is not known yet are hidden while a band or a council tax limit is set. Rent + council tax judges those homes on rent alone.</div>}
    </>
  );
}

