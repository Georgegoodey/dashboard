import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { mockApi } from "@/test/api";
import { point } from "@/test/homes";
import { show, showHook } from "@/test/render";
import { ClearFilters, filterSummary, ListingFilters, useListingQuery } from "./ListingFilters";
import { NO_FILTERS, parseFilters, resetFilters, updateFilters } from "./store";

const saved = () => parseFilters(localStorage.getItem("lettings.filters.v1"));
const pressed = (name: string) => screen.getAllByRole("button", { name }).map((b) => b.getAttribute("aria-pressed") === "true");

beforeEach(() => {
  act(resetFilters);
  mockApi({ "GET /api/commute-points": [point(1, "Work"), point(2, "Gym", { enabled: false })] });
});

describe("the query sent to the API", () => {
  it("is empty with no filters", () => {
    const { result } = showHook(useListingQuery);
    expect(Object.values(result.current.query).filter((v) => v !== undefined && String(v) !== "")).toEqual([]);
    expect(result.current.count).toBe(0);
  });

  it("carries every filter, with money read however it was typed", async () => {
    updateFilters({
      q: " park ", minBeds: "0", minRent: "£1,500", maxRent: "2 500", maxTax: "abc", maxTotal: "", furnish: ["any"], has: ["pets"], bands: ["C", "D"],
      commute: [{ key: 1, point: "1", max: "30" }, { key: 2, point: "2", max: "20" }, { key: 3, point: "all", max: "" }],
    });
    const { result } = showHook(useListingQuery);
    await waitFor(() => expect(result.current.query).toEqual({
      q: "park", min_beds: 0, min_rent: 1500, max_rent: 2500, max_tax: undefined, max_total: undefined,
      furnish: ["any"], has: ["pets"], band: ["C", "D"], commute: ["1:30"],          // Gym is switched off, and "all" has no minutes
    }));
  });
});

describe("choosing chips", () => {
  it("replaces the bands with Any, and Any with a band", async () => {
    const { user } = show(<ListingFilters />);
    await user.click(screen.getByRole("button", { name: "C" }));
    await user.click(screen.getByRole("button", { name: "D" }));
    expect(saved().bands).toEqual(["C", "D"]);
    const anyBand = screen.getByTitle("Homes with a known band, whichever");
    await user.click(anyBand);
    expect(saved().bands).toEqual(["any"]);
    expect(pressed("C")).toEqual([false]);
    await user.click(screen.getByRole("button", { name: "E" }));
    expect(saved().bands).toEqual(["E"]);
    await user.click(screen.getByRole("button", { name: "E" }));
    expect(saved().bands).toEqual([]);
  });

  it("treats a second click on Any as no filter", async () => {
    const { user } = show(<ListingFilters />);
    const anyFurnishing = screen.getByTitle("Homes that state a furnishing, whichever");
    await user.click(anyFurnishing);
    expect(saved().furnish).toEqual(["any"]);
    await user.click(anyFurnishing);
    expect(saved().furnish).toEqual([]);
  });

  it("says when homes with unknown values are hidden", async () => {
    const { user } = show(<ListingFilters />);
    expect(screen.queryByText(/^Hides homes/)).toBeNull();
    await user.type(screen.getByLabelText("Max £/month"), "150");
    expect(screen.getByText("Hides homes with no known band")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Furnished" }));
    expect(screen.getByText("Hides homes that do not say")).toBeVisible();
  });
});

it("saves what is typed and picked in each field", async () => {
  const { user } = show(<ListingFilters />);
  await user.type(screen.getByLabelText("Search"), "park");
  await user.selectOptions(screen.getByLabelText("Bedrooms"), "2+ beds");
  const rent = within(screen.getByText("Rent £/month").closest("section")!);
  await user.type(rent.getByLabelText("Min"), "1000");
  await user.type(rent.getByLabelText("Max"), "2000");
  await user.type(rent.getByLabelText("Max rent + tax"), "2200");
  await user.click(screen.getByRole("button", { name: "Garden" }));
  expect(saved()).toEqual({ ...NO_FILTERS, q: "park", minBeds: "2", minRent: "1000", maxRent: "2000", maxTotal: "2200", has: ["garden"] });
});

it("clears every filter, and cannot be clicked when there are none", async () => {
  updateFilters({ q: "park", bands: ["A"] });
  const { user } = show(<ClearFilters />);
  const clear = screen.getByRole("button", { name: "Clear filters" });
  await user.click(clear);
  expect(saved()).toEqual(NO_FILTERS);
  expect(clear).toBeDisabled();
});

it("sums up how many filters are on", () => {
  expect([0, 1, 2].map(filterSummary)).toEqual(["No filters", "1 filter on", "2 filters on"]);
});
