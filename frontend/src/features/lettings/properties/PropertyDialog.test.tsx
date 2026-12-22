import { screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { point, property, route } from "@/test/homes";
import { show } from "@/test/render";
import type { Property, PropertyDetail } from "../lib";
import { PropertyDialog } from "./PropertyDialog";

type Listing = PropertyDetail["listings"][number];
const listing = (patch: Partial<Listing>): Listing => ({
  source: "openrent", url: "https://portal.test/1", status: "active", rent_pcm: 2000, deposit: null, furnished: null, let_type: null, min_term_months: null,
  available_from: null, agent_name: null, headline: null, description: null, key_features: null, first_seen: "", last_seen: "", ...patch,
});
const leg = { point_label: "Work", journey: "arrive by 09:00", summary: null, departs: null, arrives: null };

function open(row: Property, detail: Partial<PropertyDetail> | ApiError) {
  mockApi({
    "GET /api/commute-points": [point(1, "Work")],
    "GET /api/properties/1": detail instanceof ApiError ? detail : { property: row, listings: [], price_history: [], commutes: [], ...detail },
  });
  const onClose = vi.fn();
  return { onClose, ...show(<PropertyDialog row={row} onClose={onClose} />) };
}
const fact = async (name: string) => (await screen.findByText(name, { selector: "dt" })).nextElementSibling?.textContent;

it("shows the key figures at once, then the details", async () => {
  open(property({ council_tax_band: "D", council_tax_source: "voa", council_tax_pcm: 100, council_tax_pa: 1200, rent_vs_median_pct: 4, furnish_type: "furnished", days_on_market: 1 }), {
    listings: [
      listing({ status: "withdrawn", deposit: 9000, url: "u1", key_features: ["Garden"] }),
      listing({ source: "foxtons", agent_name: "Foxtons", deposit: 2300, min_term_months: 12, let_type: "Long term", available_from: "2026-11-01", url: "u2", key_features: ["Garden", "Lift"] }),
    ],
    price_history: [{ observed_at: "2026-10-01", rent_pcm: 2100, status: "active" }, { observed_at: "2026-10-09", rent_pcm: 2000, status: "withdrawn" }],
  });
  const stats = within(screen.getByRole("list"));
  for (const text of ["£2,000 pcm", "+4% vs median", "£100 pcm", "Band D · VOA", "2 · 1"]) expect(stats.getByText(text)).toBeInTheDocument();
  expect(await fact("Deposit")).toBe("£2,300");                               // from the live advert, not the withdrawn one
  expect(await fact("Council tax band")).toBe("Band D (VOA lookup)");
  expect(await fact("Council tax")).toBe("£1,200 a year for two adults (Wandsworth average)");
  expect(await fact("Available from")).toBe("01/11/2026");
  expect(await fact("Minimum term")).toBe("12 months");
  expect(await fact("On the market")).toBe("1 day");
  expect(screen.getAllByText("Garden")).toHaveLength(1);                      // said by both adverts, listed once
  expect(screen.getByText("01/10/2026 · £2,100")).toBeInTheDocument();
  expect(screen.getByText("09/10/2026 · £2,000 (withdrawn)")).toBeInTheDocument();
});

it("says when a band is uncertain or its cost unknown", async () => {
  open(property({ council_tax_possible: "C-D" }), {});
  expect(screen.getByText("borough charge unknown")).toBeInTheDocument();
  expect(await fact("Council tax band")).toBe("Band C–D? (could be either)");
  expect(screen.queryByText("Deposit", { selector: "dt" })).toBeNull();       // unknown facts are left out
});

it("shortens a long description until asked", async () => {
  const { user } = open(property(), { listings: [listing({ description: "Lovely. ".repeat(60) })] });
  const text = await screen.findByText(/^Lovely/);
  expect(text).toHaveClass("pd-desc-clamp");
  await user.click(screen.getByRole("button", { name: "Show all" }));
  expect(text).not.toHaveClass("pd-desc-clamp");
  expect(screen.getByRole("button", { name: "Show less" })).toBeInTheDocument();
});

it("gives the directions for each journey on their own tab", async () => {
  const { user } = open(property({ commutes: [route(1, 42)] }), {
    commutes: [
      { ...route(1, 42, { walk_min: 9, transfers: 1, fare_pence: 310 }), ...leg, summary: "Walk to X (7m) > Northern line (20m)", departs: "2026-10-20T08:05:00", arrives: "2026-10-20T08:47:00" },
      { ...route(1, null, { profile_id: 2, walk_min: null, transfers: null, fare_pence: null }), ...leg, journey: "leave at 18:00" },
    ],
  });
  await user.click(await screen.findByRole("button", { name: "Commutes (2)" }));
  expect(screen.getByText("42 min", { selector: "b" })).toBeInTheDocument();
  expect(screen.getByText("Leave 08:05, arrive 08:47 · 9 min walking · 1 change · £3.10 fare")).toBeInTheDocument();
  expect(screen.getAllByRole("listitem").filter((li) => li.closest("ol")).map((li) => li.textContent)).toEqual(["Walk to X (7m)", "Northern line (20m)"]);
  expect(screen.getByText("No route")).toBeInTheDocument();
});

it("links to the advert, and copes with no journeys, no link and an error", async () => {
  const first = open(property(), {});
  expect(screen.getByRole("link", { name: /Open advert/ })).toHaveAttribute("href", "https://portal.test/1");
  await first.user.click(await screen.findByRole("button", { name: "Commutes (0)" }));
  expect(screen.getByText("No journeys planned yet")).toBeInTheDocument();
  await first.user.click(screen.getByRole("button", { name: "Close" }));
  expect(first.onClose).toHaveBeenCalled();
  first.unmount();
  open(property({ url: null, address: null }), new ApiError(404, "No such property"));
  expect(await screen.findByText("No such property")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Open advert/ })).toBeNull();
});
