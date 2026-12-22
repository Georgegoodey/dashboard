"""Choosing a chart from the shape of a SQL result."""
from typing import Any

import pytest

from app.charts.infer import column_role, guess_format, infer


def chart(columns: dict[str, str], rows: list[list[Any]]) -> dict[str, Any]:
    spec: dict[str, Any] = infer(list(columns), list(columns.values()), rows)["spec"]
    return spec


def series(spec: dict[str, Any]) -> list[tuple[str, str, str, str]]:
    return [(s["field"], s["kind"], s["axis"], s["format"]) for s in spec["series"]]


@pytest.mark.parametrize(("name", "type_", "values", "role"), [
    ("first_seen", "timestamptz", [None], "temporal"),
    ("week", "text", ["2026-10-19", "2026-10-26", None], "temporal"),         # dates that arrive as text
    ("month", "text", ["2026-10", "soon"], "dimension"),
    ("property_id", "int8", [1, 2], "label"),                                 # an id is not a quantity
    ("homes", "int8", [5, 5, 5], "label"),                                    # nor is the same number on every row
    ("homes", "int8", [5], "measure"),                                        # unless there is only one row
    ("month", "int4", [1, 2], "dimension"),
    ("bedrooms", "int4", [1, 2, 3], "dimension"),
    ("bedrooms", "int4", list(range(40)), "measure"),                         # too many to be categories
    ("borough", "text", ["A", "B"], "dimension"),
    ("borough", "text", ["A", "A"], "label"),
    ("address", "text", [f"{i} Road" for i in range(31)], "label"),
])
def test_what_a_column_is_for(name: str, type_: str, values: list[Any], role: str) -> None:
    assert column_role(name, type_, values) == role


@pytest.mark.parametrize(("name", "values", "fmt"), [
    ("change_pct", [5], "percent_pt"), ("share", [0.2, 0.9], "percent"), ("share", [20, 90], "number"), ("share", [], "number"),
    ("avg_rent", [2000], "money"), ("homes", [3], "number"), ("discount", [True, 0.5], "percent"),
])
def test_how_a_measure_is_written(name: str, values: list[Any], fmt: str) -> None:
    assert guess_format(name, values) == fmt


def test_nothing_to_plot_is_a_table() -> None:
    assert chart({"borough": "text", "homes": "int8"}, [])["type"] == "table"                      # no rows
    assert chart({"borough": "text", "outcode": "text"}, [["A", "x"], ["B", "y"]])["type"] == "table"      # no numbers
    assert chart({"homes": "int8"}, [[653]])["type"] == "table"                                    # one number on its own


def test_one_measure_over_time_is_an_area_and_by_category_is_bars() -> None:
    over_time = chart({"day": "date", "homes": "int8"}, [["2026-10-01", 4], ["2026-10-02", 6]])
    assert (over_time["type"], over_time["x"], over_time["xKind"]) == ("area", "day", "temporal")
    by_borough = chart({"borough": "text", "avg_rent": "numeric"}, [["A", 2000], ["B", 2500]])
    assert (by_borough["type"], by_borough["xKind"], by_borough["stack"]) == ("bar", "category", False)
    assert by_borough["series"][0]["name"] == "Avg rent"


def test_a_second_category_becomes_one_series_per_value() -> None:
    lines = chart({"week": "date", "beds": "text", "homes": "int8"}, [["2026-10-05", "1", 4], ["2026-10-05", "2", 6], ["2026-10-12", "1", 5]])
    assert (lines["type"], lines["group"], lines["stack"]) == ("line", "beds", False)
    bars = chart({"borough": "text", "beds": "text", "homes": "int8"}, [["A", "1", 4], ["A", "2", 6], ["B", "1", 5]])
    assert (bars["type"], bars["group"], bars["stack"]) == ("bar", "beds", True)


def test_measures_with_no_category_are_a_scatter_with_size_and_label() -> None:
    spec = chart({"id": "int8", "commute_min": "int4", "rent_pcm": "numeric", "homes": "int8", "days": "int8"},
                 [[1, 20, 2000, 3, 9], [2, 40, 1500, 4, 8]])
    assert (spec["type"], spec["x"], spec["xKind"], spec["xFormat"]) == ("scatter", "commute_min", "number", "number")
    assert series(spec) == [("rent_pcm", "scatter", "left", "money")]
    assert (spec["size"], spec["label"], spec["details"]) == ("homes", "id", ["days"])
    plain = chart({"commute_min": "int4", "rent_pcm": "numeric"}, [[20, 2000], [40, 1500]])
    assert (plain["size"], plain["label"], plain["details"]) == (None, None, [])


def test_a_small_measure_in_another_unit_gets_its_own_axis() -> None:
    spec = chart({"borough": "text", "avg_rent": "numeric", "homes": "int8"}, [["A", 2000, 12], ["B", 2500, 20]])
    assert spec["type"] == "composed" and spec["stack"] is False
    assert series(spec) == [("avg_rent", "bar", "left", "money"), ("homes", "line", "right", "number")]


def test_measures_in_the_same_unit_share_an_axis_and_stack() -> None:
    spec = chart({"borough": "text", "rent_flats": "numeric", "rent_houses": "numeric"}, [["A", 20, 4000], ["B", 25, 5000]])
    assert [s["axis"] for s in spec["series"]] == ["left", "left"]            # far apart, but both are money
    assert spec["type"] == "bar" and spec["stack"] is True


def test_a_moving_average_is_drawn_like_what_it_averages() -> None:
    spec = chart({"day": "date", "homes": "int8", "moving_avg": "numeric"}, [["2026-10-01", 4, 4], ["2026-10-02", 6, 5]])
    assert series(spec) == [("homes", "bar", "left", "number"), ("moving_avg", "line", "left", "number")]
    money = chart({"day": "date", "income": "int8", "moving_avg": "numeric"}, [["2026-10-01", 4, 4], ["2026-10-02", 6, 5]])
    assert money["series"][1]["format"] == "money"


def test_a_category_axis_never_has_lines_alone() -> None:
    spec = chart({"borough": "text", "avg_rent": "numeric", "median_rent": "numeric"}, [["A", 2000, 1900], ["B", 2500, 2300]])
    assert [s["kind"] for s in spec["series"]] == ["bar", "line"]
