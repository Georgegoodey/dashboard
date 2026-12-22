"""Council tax: the band stated in adverts, the band found on the VOA's lookup, and the yearly charge for each band.

* `listing_council_tax_band` reads a stated band ("Council Tax Band C") out of the headline, description and bullet points. A
  generated column keeps it up to date whenever an advert is stored or its details arrive.
* `properties.voa_*` hold what the VOA's "Check your Council Tax band" lookup says: the band when the advert's address pins down
  the entry, or the range of bands when it only pins down a building or street. Only the band is kept, never the VOA's addresses.
* `voa_lookups` records which postcodes have been looked up, so the job knows what is left.
* `council_tax_rates` is MHCLG's "Council Tax levels set by local authorities in England" Table 9: the yearly charge for a
  two-adult household in each band, per billing authority (parish precepts averaged over the area). Loaded from
  app/data/council_tax_2026_27.csv; a new year is a new file and a new migration.

Revision ID: 0013
Revises: 0012
"""
import csv
from pathlib import Path

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None

YEAR = "2026-27"
RATES_FILE = Path(__file__).resolve().parents[2] / "app" / "data" / "council_tax_2026_27.csv"

UPGRADE = r"""
CREATE FUNCTION listing_council_tax_band(headline text, description text, features jsonb) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
WITH t AS (
    SELECT lower(coalesce(headline, '') || ' ' || coalesce(description, '') || ' ' || coalesce(features::text, '')) AS txt
)
SELECT upper(coalesce(
    (regexp_match(txt, 'council\s*tax\W{0,4}(?:is\s+)?band\W{0,4}(?:is\s+)?([a-i])\M'))[1],
    (regexp_match(txt, '\mband\W{0,4}([a-i])\M\W{0,4}council\s*tax'))[1]
)) FROM t
$fn$;

ALTER TABLE listings ADD COLUMN council_tax_band text
    GENERATED ALWAYS AS (listing_council_tax_band(headline, description, key_features)) STORED;

ALTER TABLE properties
    ADD COLUMN voa_band char(1),
    ADD COLUMN voa_match text,
    ADD COLUMN voa_possible text,
    ADD COLUMN voa_checked_at timestamptz;
COMMENT ON COLUMN properties.voa_band IS 'Council tax band from the VOA lookup: set when the advert address matches one entry, or every matching entry has this band';
COMMENT ON COLUMN properties.voa_match IS 'home (one VOA entry matched) or building (several entries matched, all in the same band)';
COMMENT ON COLUMN properties.voa_possible IS 'When the matching VOA entries differ: their lowest and highest band, such as D-E';

CREATE TABLE voa_lookups (
    postcode   text PRIMARY KEY,
    status     text NOT NULL,
    entries    int NOT NULL DEFAULT 0,
    pages      int NOT NULL DEFAULT 0,
    checked_at timestamptz NOT NULL DEFAULT now(),
    note       text
);
COMMENT ON TABLE voa_lookups IS 'Postcodes looked up on the VOA council tax service, and how it went (ok, none, partial)';

CREATE TABLE council_tax_rates (
    ons_code       text NOT NULL,
    financial_year text NOT NULL,
    authority      text NOT NULL,
    band           char(1) NOT NULL CHECK (band ~ '^[A-H]$'),
    annual_gbp     numeric(8, 2) NOT NULL,
    PRIMARY KEY (ons_code, financial_year, band)
);
CREATE INDEX council_tax_rates_authority_idx ON council_tax_rates (lower(authority));
COMMENT ON TABLE council_tax_rates IS 'Yearly council tax for a two-adult household by billing authority and band (MHCLG Table 9; parish precepts are averaged)';
"""

DOWNGRADE = r"""
DROP TABLE council_tax_rates;
DROP TABLE voa_lookups;
ALTER TABLE properties DROP COLUMN voa_band, DROP COLUMN voa_match, DROP COLUMN voa_possible, DROP COLUMN voa_checked_at;
ALTER TABLE listings DROP COLUMN council_tax_band;
DROP FUNCTION listing_council_tax_band(text, text, jsonb);
"""


def upgrade() -> None:
    op.get_bind().exec_driver_sql(UPGRADE.replace("%", "%%"))
    rates = sa.table("council_tax_rates", sa.column("ons_code", sa.Text), sa.column("financial_year", sa.Text),
                     sa.column("authority", sa.Text), sa.column("band", sa.Text), sa.column("annual_gbp", sa.Numeric))
    with RATES_FILE.open(encoding="utf-8", newline="") as f:
        rows = [{"ons_code": r["ons_code"], "financial_year": YEAR, "authority": r["authority"], "band": b.upper(),
                 "annual_gbp": r[f"band_{b}"]} for r in csv.DictReader(f) for b in "abcdefgh"]
    op.bulk_insert(rates, rows)


def downgrade() -> None:
    op.get_bind().exec_driver_sql(DOWNGRADE)
