"""Shorten Boulevard, Mansions and Heights in the stored addresses used for matching.

`normalise_address` now shortens them, so 'Embassy Boulevard' and 'Embassy Blvd' are one address. An advert only matches a
stored home written the same way, so those already stored are shortened too. The address people see is not changed.

Revision ID: 0015
Revises: 0014
"""
from alembic import op

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None

SHORT = {"boulevard": "blvd", "mansions": "mans", "heights": "hts"}


def upgrade() -> None:
    for word, short in SHORT.items():
        op.get_bind().exec_driver_sql(
            f"UPDATE properties SET address_norm = regexp_replace(address_norm, '\\y{word}\\y', '{short}', 'g') "
            f"WHERE address_norm ~ '\\y{word}\\y'")


def downgrade() -> None:
    """Nothing to undo: which addresses were written short to begin with is not known, and each is rewritten with its advert."""
