import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countFilters, NO_FILTERS, parseFilters, resetFilters, updateFilters, useFilters } from "./store";

const KEY = "lettings.filters.v1";
beforeEach(() => act(resetFilters));

describe("parseFilters", () => {
  it("reads back what was saved", () => {
    const saved = {
      ...NO_FILTERS, q: "park", minBeds: "2", maxRent: "2500", furnish: ["furnished"], has: ["pets", "garden"], bands: ["C", "D"],
      maxTax: "150", commute: [{ key: 1, point: "4", max: "30" }],
    };
    expect(parseFilters(JSON.stringify(saved))).toEqual(saved);
  });

  it.each([null, "", "not json", "null", "3"])("falls back to no filters for %j", (raw) => {
    expect(parseFilters(raw)).toEqual(NO_FILTERS);
  });

  it("drops values it does not know but keeps the rest, and keeps 'any'", () => {
    const raw = JSON.stringify({ q: 7, minBeds: null, maxRent: "2000", furnish: ["any", "gold", 3], has: "pets", bands: ["A", "Z", "any"] });
    expect(parseFilters(raw)).toEqual({ ...NO_FILTERS, maxRent: "2000", furnish: ["any"], bands: ["A", "any"] });
  });

  it("fills in or drops broken commute limits", () => {
    const raw = JSON.stringify({ commute: [{ key: 1 }, { point: "2", max: "30" }, null, { key: 2, point: 9, max: 40 }] });
    expect(parseFilters(raw).commute).toEqual([{ key: 1, point: "all", max: "" }, { key: 2, point: "all", max: "" }]);
  });
});

describe("countFilters", () => {
  it("counts each choice, but not blanks or a commute limit without minutes", () => {
    expect(countFilters(NO_FILTERS)).toBe(0);
    expect(countFilters({
      ...NO_FILTERS, q: "  ", minBeds: "0", maxTotal: "3000", furnish: ["any"], has: ["pets", "garden"], bands: ["A"],
      commute: [{ key: 1, point: "all", max: " " }, { key: 2, point: "3", max: "30" }],
    })).toBe(7);
  });
});

describe("the shared filters", () => {
  it("reach every panel using them, and are remembered", () => {
    const properties = renderHook(() => useFilters());
    const map = renderHook(() => useFilters());
    act(() => properties.result.current[1]({ q: "park" }));
    act(() => map.result.current[1]({ minBeds: "2" }));
    expect(properties.result.current[0]).toEqual({ ...NO_FILTERS, q: "park", minBeds: "2" });
    expect(map.result.current[0]).toBe(properties.result.current[0]);
    expect(parseFilters(localStorage.getItem(KEY))).toEqual(properties.result.current[0]);

    act(() => map.result.current[2]());
    expect(properties.result.current[0]).toEqual(NO_FILTERS);
  });

  it("follow a change made in another browser tab", () => {
    const { result } = renderHook(() => useFilters());
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: "something.else", newValue: JSON.stringify({ q: "no" }) })); });
    expect(result.current[0].q).toBe("");
    act(() => { window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: JSON.stringify({ q: "yes" }) })); });
    expect(result.current[0].q).toBe("yes");
  });

  it("are read back when the page is opened again", async () => {
    updateFilters({ q: "kept", bands: ["D"] });
    vi.resetModules();
    const fresh = await import("./store");
    expect(renderHook(() => fresh.useFilters()).result.current[0]).toEqual({ ...NO_FILTERS, q: "kept", bands: ["D"] });
  });

  it("still work when the browser refuses to store them", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    const { result } = renderHook(() => useFilters());
    act(() => result.current[1]({ q: "park" }));
    expect(result.current[0].q).toBe("park");
  });
});
