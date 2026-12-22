import type { CommutePoint } from "../lib";
import { gbp, Property } from "../lib";
import { minutesText } from "../commute";
import { rowTags } from "./keyInfo";

const bedsText = (p: Property) =>
  [p.bedrooms === 0 ? "Studio" : p.bedrooms != null ? `${p.bedrooms} bed` : null, p.bathrooms ? `${p.bathrooms} bath` : null].filter(Boolean).join(", ");

/** The list of homes on a phone: one tappable card each, with the price, commute times and tags a table has no room for. */
export function HomeCards({ rows, points, selected, onSelect }: {
  rows: Property[]; points: CommutePoint[]; selected?: number; onSelect: (p: Property) => void;
}) {
  return (
    <ul className="home-cards">
      {rows.map((p) => {
        const tags = rowTags(p);
        const times = points.map((pt) => ({ id: pt.id, label: pt.label, text: minutesText(p.commutes, pt.id) })).filter((t) => /\d/.test(t.text));
        return (
          <li key={p.id}>
            <button type="button" className={`home-card${selected === p.id ? " open" : ""}`} onClick={() => onSelect(p)}>
              <span className="home-card-top">
                <span className="addr">{p.address}</span>
                <span className="home-card-rent">
                  <b>{gbp(p.rent_pcm)}</b>
                  {p.council_tax_pcm != null && p.rent_pcm != null && <span className="muted small">{gbp(Number(p.rent_pcm) + Number(p.council_tax_pcm))} with tax</span>}
                </span>
              </span>
              <span className="muted small">{[bedsText(p), p.property_type, p.postcode ?? p.outcode].filter(Boolean).join(" · ")}</span>
              {times.length > 0 && <span className="home-card-times small">{times.map((t) => <span key={t.id}><span className="muted">{t.label}</span> {t.text}</span>)}</span>}
              {tags.length > 0 && <span className="row-tags">{tags.map((t) => <span key={t} className="pd-tag">{t}</span>)}</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
