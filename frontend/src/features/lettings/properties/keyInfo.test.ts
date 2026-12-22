import { describe, expect, it } from "vitest";
import { property } from "@/test/homes";
import { bandLabel, clock, keyTags, rowTags, steps } from "./keyInfo";

describe("bandLabel", () => {
  it("prefers the band, then the range it could be, then nothing", () => {
    expect(bandLabel({ council_tax_band: "D", council_tax_possible: "C-E" })).toBe("Band D");
    expect(bandLabel({ council_tax_band: null, council_tax_possible: "C-E" })).toBe("Band C–E?");
    expect(bandLabel({ council_tax_band: null, council_tax_possible: null })).toBeNull();
  });
});

describe("tags", () => {
  it("lists what the adverts mention, in a fixed order", () => {
    expect(keyTags(property())).toEqual([]);
    expect(keyTags(property({ has_balcony: true, has_parking: true, has_garden: true, bills_included: true, pets_allowed: true, is_shared: true, furnish_type: "flexible" })))
      .toEqual(["Furnished or unfurnished", "Shared", "Pets allowed", "Bills included", "Garden", "Parking", "Balcony"]);
  });

  it("ends with the council tax, and its cost when the borough's charge is known", () => {
    expect(rowTags(property({ has_garden: true, council_tax_band: "D", council_tax_pcm: 82.4 }))).toEqual(["Garden", "Council tax Band D · £82/mo"]);
    expect(rowTags(property({ council_tax_possible: "D-E" }))).toEqual(["Council tax Band D–E?"]);
  });
});

it("reads the time out of a TfL timestamp", () => {
  expect(clock("2026-10-20T08:15:00")).toBe("08:15");
  expect([clock("2026-10-20"), clock(null), clock(undefined)]).toEqual([null, null, null]);
});

it("splits a journey into its steps", () => {
  expect(steps("Walk to X (7m) > 37 bus to Y (20m)")).toEqual(["Walk to X (7m)", "37 bus to Y (20m)"]);
  expect([steps(""), steps(null)]).toEqual([[], []]);
});
