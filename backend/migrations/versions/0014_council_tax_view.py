"""v_properties carries each home's council tax band and what it costs.

The band is the VOA's when the lookup found one for the home, otherwise the one the advert states. When neither is known, the
range the VOA lookup allows (such as D-E) is shown instead. The yearly charge is the billing authority's figure for that band
(MHCLG Table 9, council_tax_rates), matched on the borough name; the monthly figure is a twelfth of it.

Revision ID: 0014
Revises: 0013
"""
from alembic import op

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None

TAX_ACT = """,
           (array_agg(l.council_tax_band ORDER BY l.rent_pcm) FILTER (WHERE l.council_tax_band IS NOT NULL))[1] AS advert_band"""

TAX_COLUMNS = """,
       coalesce(p.voa_band::text, a.advert_band)                                   AS council_tax_band,
       CASE WHEN p.voa_band IS NOT NULL THEN 'voa' WHEN a.advert_band IS NOT NULL THEN 'advert' END AS council_tax_source,
       CASE WHEN p.voa_band IS NULL AND a.advert_band IS NULL THEN p.voa_possible END AS council_tax_possible,
       r.annual_gbp                                                                AS council_tax_pa,
       round(r.annual_gbp / 12, 2)                                                 AS council_tax_pcm"""

TAX_JOIN = """
LEFT JOIN council_tax_rates r ON lower(r.authority) = lower(p.borough)
     AND r.band = coalesce(p.voa_band::text, a.advert_band)
     AND r.financial_year = (SELECT max(financial_year) FROM council_tax_rates)"""


def view(tax: bool) -> str:
    create = "CREATE OR REPLACE VIEW" if tax else "CREATE VIEW"
    return rf"""
{create} v_properties AS
WITH act AS (
    SELECT l.property_id,
           min(l.rent_pcm)                                      AS rent_pcm,
           max(l.deposit)                                       AS deposit,
           min(l.first_seen)                                    AS first_listed,
           string_agg(DISTINCT s.name, ', ' ORDER BY s.name)    AS sources,
           (array_agg(l.url ORDER BY l.rent_pcm NULLS LAST))[1] AS url,
           max(l.headline)                                      AS headline,
           max(l.furnished)                                     AS furnished,
           max(l.let_type)                                      AS let_type,
           max(l.available_from)                                AS available_from,
           (array_agg(l.key_info ->> 'furnish' ORDER BY (l.key_info ->> 'furnish') IS NULL, l.rent_pcm))[1] AS furnish_type,
           coalesce(bool_or((l.key_info ->> 'shared')::boolean), false)  AS shared,
           coalesce(bool_or((l.key_info ->> 'pets')::boolean), false)    AS pets_allowed,
           coalesce(bool_or((l.key_info ->> 'bills')::boolean), false)   AS bills_included,
           coalesce(bool_or((l.key_info ->> 'garden')::boolean), false)  AS has_garden,
           coalesce(bool_or((l.key_info ->> 'parking')::boolean), false) AS has_parking,
           coalesce(bool_or((l.key_info ->> 'balcony')::boolean), false) AS has_balcony{TAX_ACT if tax else ""}
    FROM listings l JOIN sources s ON s.id = l.source_id
    WHERE l.status = 'active'
    GROUP BY l.property_id
), changes AS (
    SELECT l.property_id, greatest(count(DISTINCT h.rent_pcm) - 1, 0) AS price_changes
    FROM listings l JOIN listing_price_history h ON h.listing_id = l.id
    GROUP BY l.property_id
), med AS (
    SELECT p.borough, p.bedrooms, percentile_cont(0.5) WITHIN GROUP (ORDER BY a.rent_pcm) AS median_rent
    FROM properties p JOIN act a ON a.property_id = p.id
    WHERE p.borough IS NOT NULL
    GROUP BY p.borough, p.bedrooms
)
SELECT p.id,
       a.url,
       p.address,
       a.headline,
       a.sources,
       a.rent_pcm,
       a.deposit,
       p.bedrooms,
       p.bathrooms,
       p.property_type,
       a.furnished,
       a.let_type,
       a.available_from,
       p.postcode,
       p.outcode,
       p.borough,
       greatest(extract(day FROM now() - a.first_listed)::int, 0)                  AS days_on_market,
       coalesce(c.price_changes, 0)::int                                           AS price_changes,
       CASE WHEN m.median_rent > 0 THEN round((100 * (a.rent_pcm / m.median_rent - 1))::numeric, 1) END AS rent_vs_median_pct,
       ST_Y(p.geom::geometry)                                                      AS lat,
       ST_X(p.geom::geometry)                                                      AS lon,
       a.furnish_type,
       (a.shared OR coalesce(p.property_type ~* 'share', false))                   AS is_shared,
       a.pets_allowed,
       a.bills_included,
       a.has_garden,
       a.has_parking,
       a.has_balcony{TAX_COLUMNS if tax else ""}
FROM properties p
JOIN act a ON a.property_id = p.id
LEFT JOIN changes c ON c.property_id = p.id
LEFT JOIN med m ON m.borough = p.borough AND m.bedrooms IS NOT DISTINCT FROM p.bedrooms{TAX_JOIN if tax else ""};

GRANT SELECT ON v_properties TO lettings_ro;
"""


COMMENTS = r"""
COMMENT ON COLUMN v_properties.furnish_type IS 'furnished, part_furnished, unfurnished or flexible (the landlord will do either); null when the advert does not say';
COMMENT ON COLUMN v_properties.is_shared IS 'True for a room in a shared house or flat';
COMMENT ON COLUMN v_properties.pets_allowed IS 'True when an advert says pets are allowed or considered (false means not stated, not forbidden)';
COMMENT ON COLUMN v_properties.bills_included IS 'True when an advert says bills are included (false means not stated)';
COMMENT ON COLUMN v_properties.has_garden IS 'True when an advert mentions a garden (private or communal)';
COMMENT ON COLUMN v_properties.has_parking IS 'True when an advert mentions parking, a garage or a driveway';
COMMENT ON COLUMN v_properties.has_balcony IS 'True when an advert mentions a balcony, terrace or roof garden';
"""

TAX_COMMENTS = r"""
COMMENT ON COLUMN v_properties.council_tax_band IS 'Council tax band A to H: the VOA lookup''s when it found the home, else the one the advert states; null when unknown';
COMMENT ON COLUMN v_properties.council_tax_source IS 'voa (VOA council tax lookup) or advert (stated in the advert text)';
COMMENT ON COLUMN v_properties.council_tax_possible IS 'When the band is unknown: the range the VOA lookup allows for the building or street, such as D-E';
COMMENT ON COLUMN v_properties.council_tax_pa IS 'Council tax per year in pounds for the band in this borough, two adults (MHCLG 2026-27; parish precepts averaged over the borough)';
COMMENT ON COLUMN v_properties.council_tax_pcm IS 'council_tax_pa divided by 12';
"""


def upgrade() -> None:
    # CREATE OR REPLACE keeps the column comments and grants the earlier migrations gave the view (new columns go last)
    op.get_bind().exec_driver_sql((view(True) + COMMENTS + TAX_COMMENTS).replace("%", "%%"))


def downgrade() -> None:
    """A view cannot lose columns in place, so it is dropped and rebuilt; the comments of the columns that remain are put back."""
    c = op.get_bind()
    comments = c.exec_driver_sql(
        "SELECT a.attname, col_description(a.attrelid, a.attnum) FROM pg_attribute a "
        "WHERE a.attrelid = 'v_properties'::regclass AND a.attnum > 0 AND NOT a.attisdropped").fetchall()
    c.exec_driver_sql("DROP VIEW v_properties")
    c.exec_driver_sql(view(False).replace("%", "%%"))
    kept = {r[0] for r in c.exec_driver_sql(
        "SELECT a.attname FROM pg_attribute a WHERE a.attrelid = 'v_properties'::regclass AND a.attnum > 0").fetchall()}
    for name, text in comments:
        if text and name in kept:
            c.exec_driver_sql(f"COMMENT ON COLUMN v_properties.{name} IS '{text.replace(chr(39), chr(39) * 2).replace('%', '%%')}'")
