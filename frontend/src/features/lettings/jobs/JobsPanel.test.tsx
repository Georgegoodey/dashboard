import { screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { job } from "@/test/homes";
import { show } from "@/test/render";
import type { DedupePreview, SourceStats, Status } from "../lib";
import JobsPanel from "./JobsPanel";

const STATUS: Status = { active_listings: 1200, properties: 1100, detail_pending: 300, areas: 12, commute_points: 2, commute_pending: 0, commute_total: 2000 };
const SOURCE: SourceStats = {
  name: "openrent", enabled: true, active: 200, withdrawn: 3, new_24h: 7, new_7d: 30, detail_pending: 50, median_rent: 2100, areas_done: 6, areas_total: 12, last_scraped: null,
};
const DEDUPE: DedupePreview = {
  auto: false, merged_total: 4,
  preview: { groups: 5, would_absorb: 6, candidate_pairs: 9, ambiguous_skipped: 2, different_street_skipped: 1, rent_too_far_skipped: 1, incomplete_groups_skipped: 1, by_sources: { "a+b": 2, "a+c": 4 } },
  samples: [{ homes: [{ id: 1, address: "1 Park Road", postcode: null, bedrooms: 2, adverts: [{ source: "openrent", rent_pcm: 2000, url: "" }] }] }],
};
const JOBS = [
  job("scrape_openrent", { title: "OpenRent: search", source: "openrent" }), job("dedupe_properties", { title: "Duplicates" }),
  job("commute_pending", { title: "Commutes", active_from: "07:00", active_to: "23:00", last_run: {
    started_at: new Date().toISOString(), finished_at: null, status: "error", trigger: "manual", rows_added: 3, rows_updated: 1, detail: { computed: 3 }, error: "TfL said no" } }),
];

function serve(over: Record<string, unknown> = {}) {
  return mockApi({
    "GET /api/jobs": JOBS, "GET /api/sources": [SOURCE, { ...SOURCE, name: "unused" }], "GET /api/status": STATUS, "GET /api/dedupe": DEDUPE, "GET /api/jobs/runs": [],
    "PUT /api/dedupe": { auto: true }, "POST /api/dedupe/apply": { groups: 5, absorbed: 6, listings_moved: 7 }, "POST /api/jobs/scrape_openrent/run": {},
    "POST /api/jobs/commute_pending/run": new ApiError(409, "Already running"), "PUT /api/jobs/commute_pending": {}, ...over,
  });
}
const section = async (name: string) => within(await screen.findByRole("region", { name }));

it("groups the jobs by site, with progress that never claims to be finished early", async () => {
  serve();
  show(<JobsPanel />);
  const site = await section("OpenRent");
  expect(site.getByText("75%")).toBeInTheDocument();
  expect(site.getByText("6/12")).toBeInTheDocument();
  expect((await section("Data processing")).getByText("100%")).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Unused" })).toBeNull();        // a site with no jobs has no section
  expect(screen.getByText("3 jobs")).toBeInTheDocument();
  expect(await screen.findByText("No runs yet.")).toBeInTheDocument();
});

it("runs a site's search, and shows why a job would not start", async () => {
  const api = serve();
  const { user } = show(<JobsPanel />);
  await user.click((await section("OpenRent")).getByRole("button", { name: "Search now: OpenRent" }));
  await waitFor(() => expect(api.writes()).toEqual([["POST /api/jobs/scrape_openrent/run", undefined]]));

  const other = await section("Data processing");
  await user.click(other.getByRole("button", { name: /^Commutes/ }));
  expect(other.getByText("TfL said no")).toBeInTheDocument();                 // the last run's error
  expect(other.getByText("computed 3")).toBeInTheDocument();
  await user.click(other.getByRole("button", { name: "Run Commutes now" }));
  expect(await other.findByText("Already running")).toBeInTheDocument();
});

it("saves a job's schedule only when it has changed", async () => {
  const api = serve();
  const { user } = show(<JobsPanel />);
  const other = await section("Data processing");
  await user.click(other.getByRole("button", { name: /^Commutes/ }));
  const save = other.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  await user.clear(other.getByLabelText("Every (minutes)"));
  await user.type(other.getByLabelText("Every (minutes)"), "45");
  await user.clear(other.getByLabelText("Only from"));
  await user.click(other.getByLabelText("Enabled"));
  await user.click(save);
  expect(api.writes()).toEqual([["PUT /api/jobs/commute_pending", { enabled: false, interval_minutes: 45, active_from: null, active_to: "23:00" }]]);
});

it("merges duplicates only on the second click, in the button itself", async () => {
  const api = serve();
  const { user } = show(<JobsPanel />);
  const dupes = await section("Duplicates");
  const merge = await dupes.findByRole("button", { name: "Merge 6 now" });
  await user.click(merge);
  expect(merge).toHaveTextContent("Click again to merge 6");
  expect(api.writes()).toEqual([]);
  await user.click(merge);
  expect(await dupes.findByText("Merged 6 homes into 5 groups (7 adverts moved).")).toBeInTheDocument();
  expect(api.writes()).toEqual([["POST /api/dedupe/apply", undefined]]);
  expect(dupes.getByText("a+c: 4 · a+b: 2")).toBeInTheDocument();             // most first
});

it("switches automatic merging on", async () => {
  const api = serve();
  const { user } = show(<JobsPanel />);
  const auto = (await section("Duplicates")).getByRole("checkbox");
  await waitFor(() => expect(auto).toBeEnabled());
  await user.click(auto);
  expect(api.writes()).toEqual([["PUT /api/dedupe", { auto: true }]]);
});

it("lists past runs and shows an error from the API", async () => {
  serve({
    "GET /api/jobs/runs": [{ id: 1, job_id: "voa_bands", started_at: new Date().toISOString(), finished_at: null, status: "ok", trigger: "schedule", rows_added: 0, rows_updated: 9, error: null }],
    "GET /api/sources": new ApiError(500, "sources broke"),
  });
  show(<JobsPanel />);
  expect(await screen.findByText("voa bands")).toBeInTheDocument();
  expect(await screen.findByText("sources broke")).toBeInTheDocument();
});
