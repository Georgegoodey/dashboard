"""Council tax lookups: which postcodes are still to be read from the VOA service, and what was found for each home."""
from app.db.database import Database, Row

RECHECK_DAYS = 180       # bands change rarely; a postcode is read again after this long
RETRY_ERRORS_DAYS = 1


def pending_postcodes(db: Database, limit: int) -> list[str]:
    """Postcodes with homes that have not been read lately, those with the most homes lacking a stated band first."""
    rows = db.fetch_all(
        """
        SELECT p.postcode,
               count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM listings s WHERE s.property_id = p.id AND s.council_tax_band IS NOT NULL)) AS unknown,
               count(*) AS homes
        FROM properties p
        WHERE p.postcode IS NOT NULL
          AND EXISTS (SELECT 1 FROM listings l WHERE l.property_id = p.id AND l.status = 'active')
          AND NOT EXISTS (SELECT 1 FROM voa_lookups v WHERE v.postcode = p.postcode AND (
                (v.status <> 'error' AND v.checked_at > now() - make_interval(days => %s))
             OR (v.status = 'error' AND v.checked_at > now() - make_interval(days => %s))))
        GROUP BY p.postcode
        ORDER BY unknown DESC, homes DESC, p.postcode
        LIMIT %s
        """, (RECHECK_DAYS, RETRY_ERRORS_DAYS, limit))
    return [r["postcode"] for r in rows]


def homes_in(db: Database, postcode: str) -> list[Row]:
    return db.fetch_all("SELECT id, address FROM properties WHERE postcode = %s", (postcode,))


def save_matches(db: Database, matches: list[tuple[int, str | None, str | None, str | None]]) -> None:
    """(property id, band, kind, possible range) for every home in a postcode that was read; none found clears old values."""
    with db.conn() as c, c.cursor() as cur:
        cur.executemany(
            "UPDATE properties SET voa_band = %s, voa_match = %s, voa_possible = %s, voa_checked_at = now() WHERE id = %s",
            [(band, kind, possible, pid) for pid, band, kind, possible in matches])


def save_lookup(db: Database, postcode: str, status: str, entries: int = 0, pages: int = 0, note: str | None = None) -> None:
    db.execute(
        "INSERT INTO voa_lookups (postcode, status, entries, pages, note) VALUES (%s, %s, %s, %s, %s) "
        "ON CONFLICT (postcode) DO UPDATE SET status = EXCLUDED.status, entries = EXCLUDED.entries, pages = EXCLUDED.pages, "
        "note = EXCLUDED.note, checked_at = now()", (postcode, status, entries, pages, note))


def count_pending(db: Database) -> int:
    row = db.fetch_one(
        """
        SELECT count(DISTINCT p.postcode) AS n FROM properties p
        WHERE p.postcode IS NOT NULL
          AND EXISTS (SELECT 1 FROM listings l WHERE l.property_id = p.id AND l.status = 'active')
          AND NOT EXISTS (SELECT 1 FROM voa_lookups v WHERE v.postcode = p.postcode AND (
                (v.status <> 'error' AND v.checked_at > now() - make_interval(days => %s))
             OR (v.status = 'error' AND v.checked_at > now() - make_interval(days => %s))))
        """, (RECHECK_DAYS, RETRY_ERRORS_DAYS))
    return int(row["n"]) if row else 0
