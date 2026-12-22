import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, mockApi } from "@/test/api";
import { show } from "@/test/render";
import { DatabasePanel } from "./database";
import { SqlPanel } from "./sql";

vi.mock("@/features/charts/vega/VegaView", () => ({ VegaView: () => <div data-testid="chart" /> }));

describe("SQL Console", () => {
  const RESULT = {
    columns: ["borough", "homes"], types: ["text", "int8"], rows: [["A", 1], ["B", 2]], truncated: false, roles: { borough: "dimension", homes: "measure" }, formats: { homes: "number" },
    spec: { type: "bar", x: "borough", xKind: "category", xFormat: null, series: [{ field: "homes", name: "Homes", kind: "bar", axis: "left", format: "number" }], group: null, stack: false, size: null, label: null, details: [] },
  };

  it("runs a query from the button or Ctrl+Enter, as a table or a chart", async () => {
    const api = mockApi({ "POST /api/chart": RESULT });
    const { user } = show(<SqlPanel />);
    const box = screen.getByRole("textbox");
    await user.clear(box);
    await user.type(box, "SELECT 1{Control>}{Enter}{/Control}");
    expect(await screen.findByRole("cell", { name: "B" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chart" }));
    expect(screen.getByTestId("chart")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Run" }));
    await waitFor(() => expect(api.writes()).toHaveLength(2));
    expect(api.writes()[0]).toEqual(["POST /api/chart", { sql: "SELECT 1" }]);
  });

  it("shows why a query was refused", async () => {
    mockApi({ "POST /api/chart": new ApiError(400, "only SELECT is allowed") });
    const { user } = show(<SqlPanel />);
    await user.click(screen.getByRole("button", { name: "Run" }));
    expect(await screen.findByText("only SELECT is allowed")).toBeInTheDocument();
  });
});

describe("Database", () => {
  const overview = (pending: string[]) => ({
    name: "lettings", role: "app", server_version: "PostgreSQL 16.4 (Debian)", size: "80 MB", migrations: { applied: [{ version: "0001" }], pending },
    relations: [{ name: "listings", kind: "table", rows: 1, size: "8 kB", columns: [{ name: "id", type: "bigint", nullable: false }] }, { name: "v_properties", kind: "view", rows: null, size: null, columns: [] }],
  });

  it("lists the tables, and applies migrations that are waiting", async () => {
    let pending = ["0002"];
    const api = mockApi({ "GET /api/database": () => overview(pending), "POST /api/database/migrate": () => { pending = []; return { applied: ["0002"] }; } });
    const { user } = show(<DatabasePanel />);
    expect(await screen.findByText("lettings · PostgreSQL 16.4 · 80 MB")).toBeInTheDocument();
    expect(screen.getByText("1 row · 8 kB")).toBeInTheDocument();
    expect(screen.getByText(/bigint\s+not null/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Migrations (1 pending)" }));
    await user.click(screen.getByRole("button", { name: "Apply pending" }));
    expect(await screen.findByText("up to date")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply pending" })).toBeDisabled();
    expect(api.writes()).toEqual([["POST /api/database/migrate", undefined]]);
  });

  it("says when the database cannot be reached", async () => {
    mockApi({ "GET /api/database": new ApiError(503, "database is not open") });
    show(<DatabasePanel />);
    expect(await screen.findByText("unreachable")).toBeInTheDocument();
    expect(screen.getByText("database is not open")).toBeInTheDocument();
  });
});
