import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { fitBounds, map } from "@/test/fakeMap";
import { point, route } from "@/test/homes";
import { show } from "@/test/render";
import { setScreen } from "@/test/screen";
import { resetFilters, updateFilters } from "../filters";
import type { MapPoint } from "../lib";
import MapPanel from "./MapPanel";

vi.mock("react-map-gl/maplibre", () => import("@/test/fakeMap"));
vi.mock("maplibre-gl", () => ({ setWorkerUrl: () => {} }));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url", () => ({ default: "" }));

const home = (id: number, rent_pcm: number | null, patch: Partial<MapPoint> = {}): MapPoint => ({
  id, lat: 51.4 + id / 100, lon: -0.2 + id / 100, address: `${id} Road`, url: `https://portal.test/${id}`, rent_pcm, bedrooms: 2, borough: "Wandsworth",
  rent_vs_median_pct: id * 10 - 20, days_on_market: 1, commutes: [], furnish_type: null, council_tax_band: null, council_tax_pcm: null, ...patch,
});
const HOMES = [
  home(1, 1000, { commutes: [route(1, 20), route(1, 35, { profile_id: 2 })], council_tax_band: "D", council_tax_pcm: 100, furnish_type: "furnished" }),
  home(2, 2000, { commutes: [route(1, 50), route(1, 45, { profile_id: 2 })] }),
  home(3, null),
];
const WORK = point(1, "Work");
WORK.journeys = [{ ...WORK.journeys[0], id: 1 }, { ...WORK.journeys[0], id: 2, direction: "from_place", anchor: "depart_at", local_time: "18:00" }];

const serve = (over: Record<string, unknown> = {}) =>
  mockApi({ "GET /api/commute-points": [WORK, point(2, "Gym", { enabled: false })], "GET /api/properties/map": { total: 3, points: HOMES }, ...over });
const values = () => map.homes.map((h) => h.v);
const legend = () => screen.getByLabelText(/^Colour scale/);

beforeEach(() => { act(resetFilters); fitBounds.mockClear(); map.homes = []; });

it("colours by rent, and by rent against the borough", async () => {
  serve();
  const { user } = show(<MapPanel />);
  await waitFor(() => expect(values()).toEqual([1000, 2000, null]));
  expect(legend()).toHaveTextContent("Rent£1,000£2,000");
  await user.selectOptions(screen.getByLabelText("Value"), "Rent vs borough median");
  expect(values()).toEqual([-10, 0, 10]);
  expect(legend()).toHaveTextContent("-10%+10%");
});

it("colours by travel time: the longest journey, or one of them", async () => {
  serve();
  const { user } = show(<MapPanel />);
  await waitFor(() => expect(values()).toHaveLength(3));
  await user.click(screen.getByRole("button", { name: "Commute" }));
  expect(screen.getByLabelText("Travel time to")).toHaveTextContent("Work");
  expect(screen.queryByRole("option", { name: "Gym" })).toBeNull();           // switched off
  expect(values()).toEqual([35, 50, null]);
  expect(legend()).toHaveTextContent("Travel time to Work35 min50 min");
  await user.selectOptions(screen.getByLabelText("Journey"), "From Work, leave at 18:00");
  expect(values()).toEqual([35, 45, null]);
});

it("keeps the colour stops in order when every home has the same value", async () => {
  serve({ "GET /api/properties/map": { total: 2, points: [home(1, 1500), home(2, 1500)] } });
  show(<MapPanel />);
  await waitFor(() => expect(values()).toEqual([1500, 1500]));
  const ramp = (map.paint!["circle-color"] as unknown[][])[3].slice(3).filter((v) => typeof v === "number") as number[];
  expect(ramp).toEqual([1500, 1501]);                                         // the map refuses stops that do not rise
});

it("fits the map to the homes once, not on every refresh", async () => {
  const api = serve({
    "GET /api/properties/map": (_: unknown, url: URL) => (url.searchParams.has("q") ? { total: 1, points: [home(9, 3000)] } : { total: 3, points: HOMES }),
  });
  show(<MapPanel />);
  await waitFor(() => expect(fitBounds).toHaveBeenCalledTimes(1));
  act(() => updateFilters({ q: "road" }));
  await waitFor(() => expect(api.lastQuery("/api/properties/map")).toBe("q=road"));
  await waitFor(() => expect(values()).toEqual([3000]));
  expect(fitBounds).toHaveBeenCalledTimes(1);
});

it("opens a home's details, and closes them on an empty part of the map", async () => {
  serve();
  const { user } = show(<MapPanel />);
  await user.click(await screen.findByText("dot 1"));
  const popup = within(screen.getByRole("dialog", { name: "Home" }));
  for (const text of ["1 Road", "Wandsworth · 2 bed", "£1,000", "Work 20 / 35 min", "Furnished", "Council tax band D, £100 a month", "-10% vs borough median"]) {
    expect(popup.getByText(text)).toBeInTheDocument();
  }
  expect(popup.getByRole("link")).toHaveAttribute("href", "https://portal.test/1");
  await user.click(screen.getByText("empty street"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("says what went wrong: no homes, a failed request, or no tiles", async () => {
  serve({ "GET /api/properties/map": { total: 0, points: [] } });
  const { user, unmount } = show(<MapPanel />);
  expect(await screen.findByText("No homes with a location match.")).toBeInTheDocument();
  expect(legend()).toHaveTextContent("No data for this measure yet");
  await user.click(screen.getByText("break tiles"));
  expect(screen.getByText(/Could not load the map tiles \(tiles failed\)/)).toBeInTheDocument();
  await user.click(screen.getByText("load tiles"));
  expect(screen.queryByText(/Could not load/)).toBeNull();
  unmount();
  serve({ "GET /api/properties/map": new ApiError(503, "database is not open") });
  show(<MapPanel />);
  expect(await screen.findByText("database is not open")).toBeInTheDocument();
});

it("uses the filters set in Properties, and on a phone keeps them in a sheet", async () => {
  setScreen("phone");
  const api = serve();
  updateFilters({ minBeds: "2" });
  const { user } = show(<MapPanel />);
  await waitFor(() => expect(api.lastQuery("/api/properties/map")).toBe("min_beds=2"));
  expect(screen.getByText("1 filter on")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Show filters" }));
  await user.click(await screen.findByRole("button", { name: "Show 3 on the map" }));
  expect(screen.queryByRole("region", { name: "Filters" })).toBeNull();
});
