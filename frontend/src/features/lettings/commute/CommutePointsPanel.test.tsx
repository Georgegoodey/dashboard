import { screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { HEALTHY, point } from "@/test/homes";
import { show } from "@/test/render";
import CommutePointsPanel from "./CommutePointsPanel";

function serve(over: Record<string, unknown> = {}) {
  return mockApi({
    "GET /health": HEALTHY, "GET /api/commute-points": [point(1, "Work")], "POST /api/commute-points": { id: 2 }, "PUT /api/commute-points/1": {},
    "DELETE /api/commute-points/1": {}, "POST /api/commute-points/1/journeys": {}, "PUT /api/journeys/10": {}, "DELETE /api/journeys/10": {}, ...over,
  });
}
const card = async () => within((await screen.findByDisplayValue("Work")).closest<HTMLElement>(".point")!);

it("adds a point, with the journey back if asked", async () => {
  const api = serve({ "GET /api/commute-points": [] });
  const { user } = show(<CommutePointsPanel />);
  const add = screen.getByRole("button", { name: "Add commute point" });
  expect(add).toBeDisabled();
  await user.type(screen.getByLabelText("Name"), " Gym ");
  await user.type(screen.getByLabelText("Postcode"), "SW11 1AA");
  await user.selectOptions(screen.getByLabelText("Day"), "Friday");
  await user.click(screen.getByLabelText(/journey back/));
  await user.click(add);
  expect(api.writes()).toEqual([["POST /api/commute-points", { postcode: "SW11 1AA", label: "Gym", am_pm: true, local_time: "09:00", weekday: 4 }]]);
  await waitFor(() => expect(screen.getByLabelText("Postcode")).toHaveValue(""));
});

it("keeps what was typed when a postcode is refused", async () => {
  serve({ "GET /api/commute-points": [], "POST /api/commute-points": new ApiError(422, "Unknown postcode") });
  const { user } = show(<CommutePointsPanel />);
  await user.type(screen.getByLabelText("Postcode"), "XX1 1XX{Enter}");
  expect(await screen.findByText("Unknown postcode")).toBeInTheDocument();
  expect(screen.getByLabelText("Postcode")).toHaveValue("XX1 1XX");
});

it("only sends the postcode when it really changed", async () => {
  const api = serve();
  const { user } = show(<CommutePointsPanel />);
  const c = await card();
  const postcode = c.getByLabelText("Postcode"), save = c.getAllByRole("button", { name: "Save" })[0];
  await user.clear(postcode);
  await user.type(postcode, "ec2r8ah");                                       // the same one, written differently
  expect(save).toBeDisabled();
  await user.type(c.getByLabelText("Name"), " HQ");
  await user.click(save);
  expect(api.writes()).toEqual([["PUT /api/commute-points/1", { label: "Work HQ", enabled: true }]]);
});

it("switches a point off, and deletes it only on the second click", async () => {
  const api = serve();
  const { user } = show(<CommutePointsPanel />);
  const c = await card();
  await user.click(c.getByLabelText("Active"));
  const remove = c.getByTitle("Delete this point and its journeys");
  await user.click(remove);
  expect(remove).toHaveTextContent("Click again to delete");
  await user.click(remove);
  expect(api.writes()).toEqual([["PUT /api/commute-points/1", { label: "Work", enabled: false }], ["DELETE /api/commute-points/1", undefined]]);
});

it("adds, changes and removes journeys", async () => {
  const api = serve();
  const { user } = show(<CommutePointsPanel />);
  const c = await card();
  await user.selectOptions(c.getByLabelText("Direction"), "From point");
  await user.selectOptions(c.getByLabelText("Timing"), "Leave at");
  await user.selectOptions(c.getByLabelText("Day"), "Monday");
  await user.click(c.getAllByRole("button", { name: "Save" })[1]);
  await user.click(c.getByRole("button", { name: "Add journey" }));
  await user.click(c.getByTitle("Remove journey"));
  expect(api.writes()).toEqual([
    ["PUT /api/journeys/10", { direction: "from_place", anchor: "depart_at", local_time: "09:00", weekday: 0, enabled: true }],
    ["POST /api/commute-points/1/journeys", { direction: "to_place", anchor: "arrive_by", local_time: "09:00", weekday: 1, enabled: true }],
    ["DELETE /api/journeys/10", undefined],
  ]);
});

it("explains the slow pace only when there is no TfL key", async () => {
  serve({ "GET /health": { ...HEALTHY, tfl_key_configured: false } });
  const { unmount } = show(<CommutePointsPanel />);
  expect(await screen.findByText(/No TfL key set/)).toBeInTheDocument();
  unmount();
  serve();
  show(<CommutePointsPanel />);
  await card();
  expect(screen.queryByText(/No TfL key set/)).toBeNull();
});
