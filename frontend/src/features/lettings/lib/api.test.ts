import { expect, it } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { gbp, lettings } from "./api";

it("repeats the parameter for lists and leaves out what is not set", async () => {
  const api = mockApi({ "GET /api/properties": { total: 0, rows: [] } });
  await lettings.properties({ q: "", min_beds: 0, max_rent: undefined, commute: ["1:30", "all:45"], furnish: [], order: "asc" });
  expect(api.lastQuery("/api/properties")).toBe("min_beds=0&commute=1%3A30&commute=all%3A45&order=asc");
});

it("sends changes as JSON", async () => {
  const api = mockApi({ "POST /api/areas": {}, "PUT /api/areas/3": {}, "DELETE /api/areas/3": {}, "PUT /api/dedupe": { auto: true } });
  await lettings.addArea("SW11", "Battersea");
  await lettings.setArea(3, false);
  await lettings.deleteArea(3);
  await lettings.setDedupeAuto(true);
  expect(api.writes()).toEqual([
    ["POST /api/areas", { outcode: "SW11", label: "Battersea" }], ["PUT /api/areas/3", { enabled: false }], ["DELETE /api/areas/3", undefined],
    ["PUT /api/dedupe", { auto: true }],
  ]);
});

it("raises the reason the server gave", async () => {
  mockApi({ "GET /api/areas": new ApiError(422, "ZZ99 is not an outcode"), "GET /api/jobs": new ApiError(422, [{ msg: "bad" }]) });
  await expect(lettings.areas()).rejects.toThrow("ZZ99 is not an outcode");
  await expect(lettings.jobs()).rejects.toThrow('[{"msg":"bad"}]');
});

it("writes money in whole pounds", () => {
  expect([gbp(1234.5), gbp(0), gbp(null), gbp(undefined)]).toEqual(["£1,235", "£0", "–", "–"]);
});
