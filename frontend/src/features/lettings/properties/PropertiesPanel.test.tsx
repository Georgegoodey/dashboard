import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { HEALTHY, point, property, route } from "@/test/homes";
import { show } from "@/test/render";
import { setScreen } from "@/test/screen";
import { resetFilters, updateFilters } from "../filters";
import PropertiesPanel from "./PropertiesPanel";

const HOMES = [
  property({ id: 1, address: "1 Park Road", rent_pcm: 2000, bedrooms: 0, bathrooms: null, council_tax_band: "D", council_tax_pcm: 100, rent_vs_median_pct: -5,
    commutes: [route(1, 22), route(1, 27, { profile_id: 2 })] }),
  property({ id: 2, address: "2 Hill Street", rent_pcm: 1500, price_changes: 2, council_tax_possible: "C-D", rent_vs_median_pct: 8 }),
];

function serve(over: Record<string, unknown> = {}) {
  return mockApi({
    "GET /health": HEALTHY, "GET /api/commute-points": [point(1, "Work")], "GET /api/properties": { total: 120, rows: HOMES },
    "GET /api/properties/1": { property: HOMES[0], listings: [], price_history: [], commutes: [] }, ...over,
  });
}
const row = async (address: string) => within((await screen.findByText(address)).closest("tr")!);

beforeEach(() => act(resetFilters));

describe("on a wide screen", () => {
  it("lists the homes with rent, tax, commute and comparison", async () => {
    serve();
    show(<PropertiesPanel />);
    const first = await row("1 Park Road");
    await waitFor(() => expect(first.getByText("22 / 27 min")).toBeInTheDocument());
    for (const text of ["£2,000", "£2,100 with tax", "Studio", "£100", "Band D", "-5%"]) expect(first.getByText(text)).toBeInTheDocument();
    const second = await row("2 Hill Street");
    for (const text of ["£1,500", "(2↕)", "2 / 1", "Band C–D?", "+8%"]) expect(second.getByText(text)).toBeInTheDocument();
    expect(second.queryByText(/with tax/)).toBeNull();                        // the band is not certain, so neither is the cost
    expect(screen.getByText("1–50 of 120")).toBeInTheDocument();
  });

  it("sorts, pages, and goes back to the first page when the filters change", async () => {
    const api = serve();
    const { user } = show(<PropertiesPanel />);
    const query = () => new URLSearchParams(api.lastQuery("/api/properties"));
    await row("1 Park Road");
    expect(query().get("sort")).toBe("newest");

    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(query().get("offset")).toBe("50"));
    expect(screen.getByText("51–100 of 120")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("101–120 of 120")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    act(() => updateFilters({ maxRent: "1800" }));
    await waitFor(() => expect(query().get("max_rent")).toBe("1800"));
    await waitFor(() => expect(query().get("offset")).toBe("0"));
    expect(screen.getByText("1 filter on")).toBeInTheDocument();
  });

  it("opens a home by click or Enter", async () => {
    serve();
    const { user } = show(<PropertiesPanel />);
    await user.click(await screen.findByText("1 Park Road"));
    expect(screen.getByRole("dialog", { name: "1 Park Road" })).toBeVisible();
    await user.keyboard("{Escape}");
    act(() => screen.getByText("1 Park Road").closest("tr")!.focus());
    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "1 Park Road" })).toBeVisible();
  });
});

describe("with nothing to show", () => {
  it("tells no homes apart from no match", async () => {
    serve({ "GET /api/properties": { total: 0, rows: [] } });
    show(<PropertiesPanel />);
    expect(await screen.findByText("No homes yet")).toBeInTheDocument();
    act(() => updateFilters({ q: "nowhere" }));
    expect(await screen.findByText("No homes match")).toBeInTheDocument();
  });

  it("shows the server's reason and a database that is down", async () => {
    serve({ "GET /api/properties": new ApiError(503, "database is not open"), "GET /health": { ...HEALTHY, database_ok: false, database_error: "refused" } });
    show(<PropertiesPanel />);
    expect(await screen.findByText("database is not open")).toBeInTheDocument();
    expect(await screen.findByText(/Database unavailable: refused/)).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  beforeEach(() => setScreen("phone"));

  it("shows cards instead of a table, and opens one", async () => {
    serve();
    const { user } = show(<PropertiesPanel />);
    const card = await screen.findByRole("button", { name: /1 Park Road/ });
    expect(screen.queryByRole("table")).toBeNull();
    expect(card).toHaveTextContent("£2,100 with tax");
    expect(card).toHaveTextContent("Studio · Flat · SW11 7FD");
    await waitFor(() => expect(card).toHaveTextContent("Work 22 / 27 min"));
    expect(screen.getByRole("button", { name: /2 Hill Street/ })).not.toHaveTextContent("Work");       // no journey planned
    await user.click(card);
    expect(screen.getByRole("dialog", { name: "1 Park Road" })).toBeVisible();
  });

  it("keeps the filters and the order in a sheet that says how many homes are left", async () => {
    const api = serve();
    const { user } = show(<PropertiesPanel />);
    await screen.findByText("1 Park Road");
    expect(screen.queryByLabelText("Search")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show filters" }));
    const sheet = within(screen.getByRole("region", { name: "Filters" }));
    await user.selectOptions(sheet.getByLabelText("Sort"), "Commute to Work");
    await user.selectOptions(sheet.getByLabelText("Order"), "High to low");
    await waitFor(() => expect(api.lastQuery("/api/properties")).toContain("sort=commute%3A1&order=desc"));
    await user.click(sheet.getByRole("button", { name: "Show 120 homes" }));
    expect(screen.queryByRole("region", { name: "Filters" })).toBeNull();
  });
});
