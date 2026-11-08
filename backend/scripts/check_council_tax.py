"""Explain why a home has, or lacks, a council tax band and a charge.

    backend/.venv/Scripts/python.exe backend/scripts/check_council_tax.py "Osprey Heights"     (address fragment)
    backend/.venv/Scripts/python.exe backend/scripts/check_council_tax.py 16142                 (property id)

For each matching home it prints what the adverts say, what the VOA lookup found, the borough (and the postcode cache's idea of
it) and the rates row it would be priced from, then a verdict. Read-only.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import Settings
from app.db.database import Database


def show(db: Database, p: dict) -> None:
    print(f"\n#{p['id']}  {p['address']}  |  {p['postcode'] or 'no postcode'}  |  borough: {p['borough'] or 'NONE'}")
    adverts = db.fetch_all(
        "SELECT s.name AS source, l.status, l.council_tax_band AS band, l.detail_fetched_at IS NOT NULL AS has_detail "
        "FROM listings l JOIN sources s ON s.id = l.source_id WHERE l.property_id = %s ORDER BY l.status, s.name", (p["id"],))
    for a in adverts:
        fetched = "yes" if a["has_detail"] else "no"
        print(f"  advert  {a['source']:<12} {a['status']:<10} band: {a['band'] or '-':<2} details fetched: {fetched}")
    print(f"  VOA     band: {p['voa_band'] or '-'}  match: {p['voa_match'] or '-'}  range: {p['voa_possible'] or '-'}  "
          f"checked: {p['voa_checked_at'] or 'never'}")
    geo = db.fetch_one("SELECT borough, fetched_at FROM postcode_geo WHERE postcode = %s", (p["postcode"],)) if p["postcode"] else None
    cached = f"{geo['borough']} ({str(geo['fetched_at'])[:10]})" if geo and geo["borough"] else "no borough cached"
    print(f"  postcode cache: {cached}")
    view = db.fetch_one("SELECT council_tax_band, council_tax_source, council_tax_possible, council_tax_pa, council_tax_pcm "
                        "FROM v_properties WHERE id = %s", (p["id"],))
    if view is None:
        print("  not in v_properties (no active advert)")
        return
    print(f"  view    band: {view['council_tax_band'] or '-'} ({view['council_tax_source'] or 'unknown'})  "
          f"range: {view['council_tax_possible'] or '-'}  per year: {view['council_tax_pa'] or '-'}  "
          f"per month: {view['council_tax_pcm'] or '-'}")
    band = view["council_tax_band"]
    rate = db.fetch_one("SELECT authority, annual_gbp FROM council_tax_rates WHERE lower(authority) = lower(%s) AND band = %s "
                        "ORDER BY financial_year DESC LIMIT 1", (p["borough"], band)) if p["borough"] and band else None
    print("  rate    " + (f"{rate['authority']} band {band}: {rate['annual_gbp']} a year" if rate else "none"))

    print("  verdict:", end=" ")
    if not band:
        if view["council_tax_possible"]:
            print(f"no band known; the VOA lookup allows {view['council_tax_possible']}")
        elif not p["voa_checked_at"]:
            print("no band known; the VOA lookup has not read this postcode yet")
        else:
            print("no band known; the VOA lookup could not match the address")
    elif view["council_tax_pa"] is not None:
        print("band and charge both present")
    elif not p["postcode"]:
        print("band known, but the home has no full postcode, so no borough can be found")
    elif not p["borough"] and geo and geo["borough"]:
        print(f"band known, borough empty but the postcode cache says {geo['borough']}: the job 'Enrich: borough and area' "
              "has not run since the postcode arrived (run it from the Jobs panel)")
    elif not p["borough"]:
        print("band known, borough empty and the postcode is not cached: the job 'Enrich: borough and area' has to look it up")
    else:
        near = [r["authority"] for r in db.fetch_all(
            "SELECT DISTINCT authority FROM council_tax_rates WHERE authority ILIKE %s LIMIT 5", (f"%{p['borough'].split()[0]}%",))]
        print(f"band known, but no rate for borough {p['borough']!r}: the name does not match a billing authority"
              + (f" (similar: {', '.join(near)})" if near else ""))


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    s = Settings()
    db = Database(s.database_url, s.readonly_database_url)
    db.open()
    try:
        arg = " ".join(sys.argv[1:])
        homes = db.fetch_all("SELECT * FROM properties WHERE id = %s", (int(arg),)) if arg.isdigit() else db.fetch_all(
            "SELECT * FROM properties WHERE address ILIKE %s ORDER BY id LIMIT 20", (f"%{arg}%",))
        if not homes:
            print(f"no property matches {arg!r}")
        for p in homes:
            show(db, dict(p))
    finally:
        db.close()


if __name__ == "__main__":
    main()
