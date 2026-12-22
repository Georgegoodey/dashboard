import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { mockApi } from "@/test/api";
import { point } from "@/test/homes";
import { show } from "@/test/render";
import { parseFilters, resetFilters, updateFilters } from "../filters/store";
import { CommuteFilter, commuteParams, useCommuteLimits } from "./CommuteFilter";

const rule = (point: string, max: string, key = 1) => ({ key, point, max });
const rules = () => parseFilters(localStorage.getItem("lettings.filters.v1")).commute;
const Limits = () => <CommuteFilter limits={useCommuteLimits()} />;

beforeEach(() => act(resetFilters));

describe("commuteParams", () => {
  it("sends each limit as POINT:MINUTES, in whole minutes", () => {
    expect(commuteParams([rule("all", "45"), rule("4", " 29.6 ")], [{ id: 4 }])).toEqual(["all:45", "4:30"]);
  });
  it.each(["", "  ", "0", "-5", "soon", "Infinity"])("leaves out a limit of %j", (max) => {
    expect(commuteParams([rule("all", max)], [])).toEqual([]);
  });
  it("leaves out a point that is not switched on", () => {
    expect(commuteParams([rule("4", "30"), rule("all", "60")], [{ id: 5 }])).toEqual(["all:60"]);
  });
});

describe("the list of limits", () => {
  it("adds, edits and removes limits", async () => {
    mockApi({ "GET /api/commute-points": [point(1, "Work"), point(2, "Gym")] });
    const { user } = show(<Limits />);
    const add = await screen.findByRole("button", { name: "Add limit" });
    await user.click(add);
    await user.click(add);
    expect(rules().map((r) => r.key)).toEqual([1, 2]);
    await user.selectOptions(screen.getAllByRole("combobox")[1], "Gym");
    await user.type(screen.getAllByLabelText("Maximum minutes")[1], "25");
    expect(rules()).toEqual([rule("all", "", 1), rule("2", "25", 2)]);
    await user.click(screen.getAllByTitle("Remove limit")[0]);
    expect(rules()).toEqual([rule("2", "25", 2)]);
    await user.click(add);
    expect(rules().map((r) => r.key)).toEqual([2, 3]);                         // a new limit never reuses a key still on screen
  });

  it("says when there is nothing to travel to", async () => {
    mockApi({ "GET /api/commute-points": [point(1, "Work", { enabled: false })] });
    show(<Limits />);
    expect(await screen.findByText("No commute points set up")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add limit" })).toBeNull();
  });

  it("shows a limit on a point that has gone as one on every point", async () => {
    updateFilters({ commute: [rule("9", "30")] });
    mockApi({ "GET /api/commute-points": [point(1, "Work"), point(2, "Gym")] });
    show(<Limits />);
    expect(await screen.findByRole("option", { name: "Every point" })).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("all");
  });
});
