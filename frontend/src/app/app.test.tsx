import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockApi } from "@/test/api";
import { HEALTHY } from "@/test/homes";
import { show } from "@/test/render";
import { setScreen } from "@/test/screen";
import App from "./App";
import { isPanelKey, PANEL_SECTIONS, PANELS } from "./panels";
import { useWorkspace } from "./Workspace";

vi.mock("react-map-gl/maplibre", () => import("@/test/fakeMap"));
vi.mock("maplibre-gl", () => ({ setWorkerUrl: () => {} }));
vi.mock("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url", () => ({ default: "" }));
vi.mock("@/features/charts/vega/VegaView", () => ({ VegaView: () => null }));

const LAYOUT = "dashboard.layout.v8";
const tabs = () => [...document.querySelectorAll(".flexlayout__tab_button")].map((t) => t.textContent);
const savedLayout = (...components: string[]) => JSON.stringify({ global: {}, borders: [], layout: { type: "row", children: [
  { type: "tabset", weight: 100, children: components.map((component) => ({ type: "tab", name: `Old ${component}`, component })) }] } });

beforeEach(() => {
  mockApi({
    "GET /health": HEALTHY, "GET /api/commute-points": [], "GET /api/properties": { total: 0, rows: [] }, "GET /api/properties/map": { total: 0, points: [] },
    "GET /api/areas": [], "GET /api/filters": { min_bedrooms: null, max_bedrooms: null, max_rent: null }, "GET /api/jobs": [], "GET /api/sources": [],
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("which panels a build offers", () => {
  it("has everything in development", () => {
    expect(PANEL_SECTIONS.flatMap((s) => s.panels).sort()).toEqual(Object.keys(PANELS).sort());
    expect([isPanelKey("sql"), isPanelKey("nonsense")]).toEqual([true, false]);
  });

  it("hides the developer's tools in a built app, menus and default layout alike", async () => {
    vi.stubEnv("DEV", false);
    vi.resetModules();
    const built = await import("./panels");
    expect(built.PANEL_SECTIONS.flatMap((s) => s.panels)).toEqual(["properties", "map", "commutes", "settings", "vega", "jobs"]);
    expect(["database", "sql", "chat", "trace"].map(built.isPanelKey)).toEqual([false, false, false, false]);
    const layout = JSON.stringify((await import("./Workspace/defaultLayout")).defaultLayout);
    expect(layout).toContain('"vega"');
    expect(layout).not.toMatch(/"(database|sql|chat|trace)"/);
    expect(layout).not.toContain('"children":[]');                            // no empty tab set is left behind
  });
});

describe("the saved layout", () => {
  const load = () => {
    const names: string[] = [];
    renderHook(() => useWorkspace()).result.current.model.visitNodes((n) => { if (n.getType() === "tab") names.push((n as unknown as { getName: () => string }).getName()); });
    return names;
  };

  it("comes back with today's titles, without panels that have gone", () => {
    localStorage.setItem(LAYOUT, savedLayout("vega", "removed_panel", "map"));
    expect(load()).toEqual(["Market Analysis", "Map"]);
  });

  it("falls back to the default when it cannot be read", () => {
    const standard = load();
    expect(standard).toContain("Properties");
    localStorage.setItem(LAYOUT, "{broken");
    expect(load()).toEqual(standard);
  });
});

describe("on a wide screen", () => {
  it("adds a panel from its menu, remembers it, and resets", async () => {
    localStorage.setItem(LAYOUT, savedLayout("properties"));
    const { user } = show(<App />);
    await waitFor(() => expect(tabs()).toContain("Properties"));
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Commute Points" }));
    await waitFor(() => expect(tabs()).toContain("Commute Points"));
    expect(localStorage.getItem(LAYOUT)).toContain('"commutes"');

    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(screen.getByRole("menuitem", { name: "Reset layout" }));
    await waitFor(() => expect(tabs()).toContain("Jobs"));
  });

  it("changes the look from the View menu", async () => {
    localStorage.setItem(LAYOUT, savedLayout("commutes"));
    const { user } = show(<App />);
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    await user.click(screen.getByRole("button", { name: "View" }));
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toBeChecked();
  });
});

describe("on a phone", () => {
  it("shows one panel, switched with one tap or the menu, and remembers it", async () => {
    setScreen("phone");
    const { user, unmount } = show(<App />);
    const quick = within(screen.getByRole("navigation", { name: "Quick switch" }));
    expect(quick.getByRole("button", { name: "Properties" })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText("No homes yet")).toBeInTheDocument();
    await user.click(quick.getByRole("button", { name: "Map" }));
    expect(await screen.findByTestId("map")).toBeInTheDocument();
    expect(screen.queryByText("No homes yet")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Menu" }));
    expect(screen.queryByRole("menuitem", { name: "Reset layout" })).toBeNull();        // there is no layout on a phone
    await user.click(screen.getByRole("menuitem", { name: "Commute Points" }));
    expect(screen.getByRole("button", { name: "Add commute point" })).toBeInTheDocument();
    unmount();
    show(<App />);
    expect(screen.getByRole("button", { name: "Add commute point" })).toBeInTheDocument();
  });

  it("opens Properties when the remembered panel is not offered", () => {
    act(() => setScreen("phone"));
    localStorage.setItem("dashboard.mobilePanel", "removed_panel");
    show(<App />);
    expect(screen.getByRole("button", { name: "Properties" })).toHaveAttribute("aria-current", "page");
  });
});
