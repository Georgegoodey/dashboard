"""Turning the many ways adverts write rents, dates and addresses into comparable values."""
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from app.pipeline.normalise import html_to_text, normalise_address, outcode_from_text, parse_date, parse_iso_datetime, pcm_from


@pytest.mark.parametrize(("amount", "period", "pcm", "pw"), [
    (1300, None, "1300", "300.00"),                    # no period stated means per month
    (1300, "PCM", "1300", "300.00"),
    (300, "pw", "1300.00", "300"),
    (3900, "quarterly", "1300.00", "300.00"),
    (15600, "yearly", "1300.00", "300.00"),
    (15600, "pa", "1300.00", "300.00"),
    (12, "daily", "365.00", "84.00"),
])
def test_every_rent_period_becomes_monthly_and_weekly(amount: int, period: str | None, pcm: str, pw: str) -> None:
    assert pcm_from(amount, period) == (Decimal(pcm), Decimal(pw))


def test_an_unknown_period_gives_no_rent_rather_than_a_wrong_one() -> None:
    assert pcm_from(1000, "per person") == (None, None)


@pytest.mark.parametrize("text", ["2026-10-05", "05/10/2026", "5 October 2026", "5 Oct 2026", " 2026-10-05T09:30:00Z ", "2026-10-05 09:30"])
def test_dates_in_every_format(text: str) -> None:
    assert parse_date(text) == date(2026, 10, 5)


@pytest.mark.parametrize("text", [None, "", "Now", "Ask agent", "31/02/2026"])
def test_what_is_not_a_date_is_none(text: str | None) -> None:
    assert parse_date(text) is None


def test_timestamps() -> None:
    assert parse_iso_datetime("2026-10-05T09:30:00Z") == datetime(2026, 10, 5, 9, 30, tzinfo=UTC)
    assert parse_iso_datetime(None) is None and parse_iso_datetime("yesterday") is None


def test_empty_text() -> None:
    assert normalise_address(None) == "" and normalise_address("") == ""
    assert html_to_text(None) is None and html_to_text("<p> </p>") is None
    assert outcode_from_text(None) is None and outcode_from_text("Battersea, London") is None
