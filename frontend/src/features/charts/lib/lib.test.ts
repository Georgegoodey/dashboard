import { describe, expect, it } from "vitest";
import type { ChartResult, ChartSpec, Role, Row } from ".";
import { niceAxis, prepare, retype, seriesFor, setGroup, setX, toggleSeries, xKindOf } from ".";

const ROWS: Row[] = [{ borough: "A", beds: "1", rent: 2000, homes: 12, id: 1 }, { borough: "B", beds: "2", rent: 3000, homes: 20, id: 2 }];
const roles: Record<string, Role> = { borough: "dimension", beds: "dimension", rent: "measure", homes: "measure", id: "label" };
const meta: ChartResult = {
  data: { columns: ["borough", "beds", "rent", "homes", "id"], types: [], rows: ROWS, truncated: false }, roles, formats: { rent: "money" },
  spec: { type: "bar", x: "borough", xKind: "category", xFormat: null, series: [], group: null, stack: false, size: null, label: null, details: [] },
};
const bar: ChartSpec = { ...meta.spec, series: [seriesFor("rent", "bar", meta)] };
const fields = (s: ChartSpec) => s.series.map((x) => [x.field, x.kind, x.axis]);

describe("editing a chart", () => {
  it("puts a much smaller measure on its own axis", () => {
    expect(seriesFor("homes", "bar", meta, bar.series)).toEqual({ field: "homes", name: "Homes", kind: "bar", axis: "right", format: "number" });
    expect(seriesFor("rent", "bar", meta)).toMatchObject({ axis: "left", format: "money" });
  });

  it("becomes a scatter of two measures, and back again", () => {
    const scatter = retype(bar, "scatter", meta);
    expect(scatter).toMatchObject({ type: "scatter", x: "homes", xKind: "number", xFormat: "number", label: "borough", group: null });
    expect(fields(scatter)).toEqual([["rent", "scatter", "left"]]);
    const back = retype(scatter, "bar", meta);
    expect(back).toMatchObject({ type: "bar", x: "borough", xKind: "category", xFormat: null, size: null });
    expect(fields(back)).toEqual([["rent", "bar", "left"]]);
    expect(fields(retype(scatter, "pie", meta))).toEqual([["rent", "bar", "left"]]);
  });

  it("mixes bars and lines for a combo, and gives an empty chart a series", () => {
    const two = toggleSeries(bar, "homes", meta);
    expect(fields(retype(two, "composed", meta)).map(([, kind]) => kind)).toEqual(["bar", "line"]);
    expect(fields(retype(meta.spec, "line", meta))).toEqual([["rent", "line", "left"]]);
  });

  it("adds and removes series, but never the last one", () => {
    const two = toggleSeries(bar, "homes", meta);
    expect(fields(two)).toEqual([["rent", "bar", "left"], ["homes", "bar", "right"]]);
    expect(fields(toggleSeries(two, "rent", meta))).toEqual([["homes", "bar", "right"]]);
    expect(toggleSeries(bar, "rent", meta)).toBe(bar);
  });

  it("splits one series into groups, and stops when the group becomes the axis", () => {
    const grouped = setGroup(toggleSeries(bar, "homes", meta), "beds");
    expect(grouped.group).toBe("beds");
    expect(grouped.series).toHaveLength(1);
    expect(setX(grouped, "beds", meta)).toMatchObject({ x: "beds", xKind: "category", group: null });
    expect(setX(bar, "rent", meta)).toMatchObject({ xKind: "number", xFormat: "money" });
    expect(setGroup(grouped, null).group).toBeNull();
  });

  it("knows what kind of axis each column makes", () => {
    expect((["temporal", "measure", "dimension", "label", undefined] as const).map(xKindOf)).toEqual(["temporal", "number", "category", "category", "category"]);
  });
});

describe("prepare", () => {
  const data = (rows: Row[]) => ({ columns: Object.keys(rows[0]), types: [], rows, truncated: false });

  it("turns one row per group into one column per group", () => {
    const rows = [{ week: "1", beds: "1", homes: "4" }, { week: "1", beds: "2", homes: "6" }, { week: "2", beds: "1", homes: "" }];
    const out = prepare(data(rows), { ...bar, x: "week", group: "beds", series: [seriesFor("homes", "line", meta)] });
    expect(out.rows).toEqual([{ week: "1", "1": 4, "2": 6 }, { week: "2", "1": null }]);
    expect(out.series.map((s) => [s.field, s.kind])).toEqual([["1", "line"], ["2", "line"]]);
  });

  it("reads numbers that arrive as text, leaving the rest alone", () => {
    const out = prepare(data([{ borough: "7", rent: "2000.5", homes: "n/a", id: "3" }]), { ...bar, series: [seriesFor("rent", "bar", meta), seriesFor("homes", "bar", meta)] });
    expect(out).toMatchObject({ xKey: "borough", rows: [{ borough: "7", rent: 2000.5, homes: null, id: "3" }] });
  });
});

it("picks round steps that cover every value", () => {
  expect(niceAxis([12, 97])).toEqual({ top: 100, ticks: [0, 20, 40, 60, 80, 100] });
  expect(niceAxis([3100])).toEqual({ top: 4000, ticks: [0, 1000, 2000, 3000, 4000] });
  expect(niceAxis([]).ticks[0]).toBe(0);
});
