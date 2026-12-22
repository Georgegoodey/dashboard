import { screen, waitFor, within } from "@testing-library/react";
import type { VisualizationSpec } from "vega-embed";
import { compile } from "vega-lite";
import type { TopLevelSpec } from "vega-lite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { show } from "@/test/render";
import { ChartsPanel, ChartWorkbench, ResultView } from ".";
import type { ChartResult, ChartSpec } from "./lib";
import { retype, seriesFor, setGroup, toggleSeries } from "./lib";

const drawn: VisualizationSpec[] = [];
vi.mock("./vega/VegaView", () => ({ VegaView: ({ spec }: { spec: VisualizationSpec }) => { drawn.push(spec); return <div data-testid="chart" />; } }));
beforeEach(() => { drawn.length = 0; });

/** Vega-Lite itself says whether a spec is good. Returns its warnings (there should be none). */
function problems(spec: VisualizationSpec): string[] {
  const said: string[] = [];
  const note = (...args: unknown[]) => { said.push(args.join(" ")); return logger; };
  const logger = { level: () => logger, error: note, warn: note, info: () => logger, debug: () => logger } as never;
  compile({ ...(spec as object), width: 400, height: 300 } as TopLevelSpec, { logger });
  return said;
}

const SPEC: ChartSpec = { type: "bar", x: "borough", xKind: "category", xFormat: null, series: [], group: null, stack: false, size: null, label: null, details: [] };
const RESULT: ChartResult = {
  data: { columns: ["borough", "beds", "rent", "homes"], types: ["text", "text", "numeric", "int8"], truncated: false,
    rows: [{ borough: "A", beds: "1", rent: 2000, homes: 12 }, { borough: "Home & \"B\"", beds: "2", rent: 3000, homes: 20 }] },
  roles: { borough: "dimension", beds: "dimension", rent: "measure", homes: "measure" }, formats: { rent: "money", homes: "number" }, spec: SPEC,
};
RESULT.spec = { ...SPEC, series: [seriesFor("rent", "bar", RESULT)] };
const answer = (r: ChartResult) => ({ columns: r.data.columns, types: r.data.types, truncated: false, rows: r.data.rows.map((x) => r.data.columns.map((c) => x[c])), spec: r.spec, roles: r.roles, formats: r.formats });

describe("every kind of chart", () => {
  const both = toggleSeries(RESULT.spec, "homes", RESULT);
  const cases: [string, ChartSpec][] = [
    ["bars", RESULT.spec], ["a line", retype(RESULT.spec, "line", RESULT)], ["an area", retype(RESULT.spec, "area", RESULT)], ["two axes", retype(both, "composed", RESULT)],
    ["stacked bars", { ...both, stack: true }], ["groups", setGroup(RESULT.spec, "beds")], ["a donut", { ...retype(RESULT.spec, "pie", RESULT), details: ["homes"] }],
    ["a scatter", { ...retype(RESULT.spec, "scatter", RESULT), size: "homes", details: ["homes"] }],
  ];
  it.each(cases)("draws %s from a spec Vega-Lite accepts", (_, spec) => {
    show(<ChartWorkbench result={{ ...RESULT, spec }} title="t" />);
    expect(screen.getByTestId("chart")).toBeInTheDocument();
    expect(problems(drawn[0])).toEqual([]);
  });

  it("is a table when nothing can be plotted, and says when there are no rows", () => {
    show(<ChartWorkbench result={{ ...RESULT, spec: { ...SPEC, type: "table" } }} title="t" />);
    expect(screen.getByRole("columnheader", { name: "rent" })).toBeInTheDocument();
    show(<ChartWorkbench result={{ ...RESULT, data: { ...RESULT.data, rows: [] } }} title="t" />);
    expect(screen.getByText("The query returned no rows.")).toBeInTheDocument();
  });
});

it("lets a chart be changed and put back", async () => {
  const { user } = show(<ChartWorkbench result={RESULT} title="Rents" />);
  await user.click(screen.getByRole("button", { name: "Customize" }));
  const type = screen.getByLabelText("Chart type");
  await user.selectOptions(type, "Scatter");
  expect(screen.getByLabelText("X axis (measure)")).toHaveValue("homes");
  await user.selectOptions(screen.getByLabelText("Label"), "None");
  await user.selectOptions(type, "Bar");
  await user.click(screen.getByRole("button", { name: "homes" }));
  await user.click(screen.getByLabelText("Stack"));
  await user.selectOptions(screen.getByLabelText("Split by"), "beds");
  await user.selectOptions(screen.getByLabelText("X axis"), "beds");
  expect(drawn.flatMap(problems)).toEqual([]);                                // sound at every step on the way
  await user.click(screen.getByRole("button", { name: "Reset to inferred" }));
  expect(screen.getByLabelText("X axis")).toHaveValue("borough");
  expect(screen.getByLabelText("Stack")).not.toBeChecked();
});

describe("a result in chat", () => {
  it("opens as a chart, and switches to a table", async () => {
    mockApi({ "POST /api/chart": answer(RESULT) });
    const { user } = show(<ResultView sql="SELECT 1" />);
    expect(await screen.findByTestId("chart")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("cell", { name: "2000" })).toBeInTheDocument();
    expect(screen.getByText("2 rows · SELECT 1")).toBeInTheDocument();
  });

  it("opens as a table when there is one row, and shows a query error", async () => {
    mockApi({ "POST /api/chart": answer({ ...RESULT, data: { ...RESULT.data, rows: [{ borough: null, beds: "1", rent: 1, homes: 1 }] } }) });
    const { unmount } = show(<ResultView sql="SELECT 1" />);
    expect(within(await screen.findByRole("table")).getByText("null")).toBeInTheDocument();
    unmount();
    mockApi({ "POST /api/chart": new ApiError(400, "only SELECT is allowed") });
    show(<ResultView sql="DROP TABLE x" />);
    expect(await screen.findByText("only SELECT is allowed")).toBeInTheDocument();
  });
});

it("draws the whole Market Analysis panel from good specs, and runs it again", async () => {
  // each built-in chart asks for its own columns, so answer with whatever its SQL names
  const names = ["borough", "beds", "rent", "lo", "q1", "med", "q3", "hi", "homes", "commute_min", "avg_rent", "week"];
  const row = (n: number) => ["A", String(n), 2000 + n, 1000, 1500, 2000, 2500, 3000, 5 + n, 20 + 5 * n, 2000 + 10 * n, `2026-10-0${n}`];
  const api = mockApi({ "POST /api/sql": { columns: names, rows: [row(1), row(2), row(3)] }, "POST /api/chart": answer(RESULT) });
  const { user } = show(<ChartsPanel />);
  await waitFor(() => expect(screen.getAllByTestId("chart").length).toBe(api.calls.length));
  expect(api.calls.length).toBeGreaterThan(8);
  expect(drawn.flatMap(problems)).toEqual([]);                                // a legend that two layers disagree about is not drawn
  const before = api.calls.length;
  await user.click(screen.getByRole("button", { name: "Re-run" }));
  await waitFor(() => expect(api.calls.length).toBe(before * 2));
});
