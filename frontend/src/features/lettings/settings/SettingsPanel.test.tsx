import { screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { show } from "@/test/render";
import SettingsPanel from "./SettingsPanel";

const area = (id: number, outcode: string, enabled = true, label = outcode) => ({ id, outcode, label, enabled, properties: id * 10 });
const AREAS = [area(1, "SW10"), area(2, "SW9", false), area(3, "SW2", true, "Brixton"), area(4, "SE5", false)];

function serve(over: Record<string, unknown> = {}) {
  return mockApi({ "GET /api/filters": { min_bedrooms: 1, max_bedrooms: null, max_rent: 3500 }, "GET /api/areas": AREAS, "POST /api/areas": {}, ...over });
}
const codes = () => screen.getAllByRole("checkbox").map((c) => c.closest("label")!.textContent!.trim());

it("saves the limits, with an empty one meaning no limit", async () => {
  const api = serve({ "PUT /api/filters": { min_bedrooms: 2, max_bedrooms: null, max_rent: null, hidden: 1, restored: 12 } });
  const { user } = show(<SettingsPanel />);
  const rent = await screen.findByDisplayValue("3500");
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  await user.clear(rent);
  await user.selectOptions(screen.getByLabelText("Minimum bedrooms"), "2 bedrooms");
  await user.click(save);
  expect(await screen.findByText("Saved. 1 stored home hidden, 12 restored.")).toBeInTheDocument();
  expect(api.writes()).toEqual([["PUT /api/filters", { min_bedrooms: 2, max_bedrooms: null, max_rent: null }]]);
});

it("lists areas by letter then number, and finds them by code, name or state", async () => {
  serve();
  const { user } = show(<SettingsPanel />);
  await screen.findByText("SW10");
  expect(codes()).toEqual(["SE5", "SW2", "SW9", "SW10"]);
  const find = screen.getByLabelText("Filter areas");
  await user.type(find, "brix");
  expect(codes()).toEqual(["SW2"]);
  await user.clear(find);
  await user.click(screen.getByRole("button", { name: "Off" }));
  expect(codes()).toEqual(["SE5", "SW9"]);
  await user.type(find, "zz");
  expect(screen.getByText("No areas match.")).toBeInTheDocument();
});

it("adds several areas at once and says which were refused", async () => {
  const api = serve({ "POST /api/areas": (body: { outcode: string }) => (body.outcode === "ZZ99" ? new ApiError(422, "ZZ99 is not an outcode") : {}) });
  const { user } = show(<SettingsPanel />);
  await user.type(await screen.findByLabelText("Add outcodes"), "se16, zz99;n1{Enter}");
  expect(await screen.findByText("ZZ99 is not an outcode")).toBeInTheDocument();
  expect(api.writes().map(([, body]) => (body as { outcode: string }).outcode)).toEqual(["SE16", "ZZ99", "N1"]);
});

it("suggests nearby areas that are not there yet", async () => {
  const api = serve();
  const { user } = show(<SettingsPanel />);
  await screen.findByText("SW10");
  expect(screen.queryByRole("button", { name: "+ SE5" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "+ SE15" }));
  await waitFor(() => expect(api.writes()).toEqual([["POST /api/areas", { outcode: "SE15", label: undefined }]]));
});

it("switches one area or a whole group, and removes one", async () => {
  const api = serve({ "PUT /api/areas/2": {}, "PUT /api/areas/4": {}, "DELETE /api/areas/1": {} });
  const { user } = show(<SettingsPanel />);
  await user.click(await screen.findByRole("checkbox", { name: "SE5" }));
  const group = within(screen.getByRole("button", { name: /^SW/ }).closest("section")!);
  expect(group.getByText("2/3 on · 60 homes")).toBeInTheDocument();
  await user.click(group.getByRole("button", { name: "All on" }));            // only SW9 was off
  await user.click(group.getByTitle("Remove SW10"));
  expect(api.writes()).toEqual([["PUT /api/areas/4", { enabled: true }], ["PUT /api/areas/2", { enabled: true }], ["DELETE /api/areas/1", undefined]]);
  await user.click(screen.getByRole("button", { name: /^SW/ }));              // folds away
  expect(codes()).toEqual(["SE5"]);
});
