import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { VegaView } from "./VegaView";

const finalize = vi.fn();
const embed = vi.fn(async (..._: unknown[]) => ({ finalize, view: {} }));
vi.mock("vega-embed", () => ({ default: (...args: unknown[]) => embed(...args) }));

it("draws the chart with money in pounds, and cleans up when it changes or goes", async () => {
  const { rerender, unmount } = render(<VegaView spec={{ mark: "bar" } as never} />);
  await waitFor(() => expect(embed).toHaveBeenCalledTimes(1));
  expect(embed.mock.calls[0][2]).toMatchObject({ formatLocale: { currency: ["£", ""] } });
  rerender(<VegaView spec={{ mark: "line" } as never} />);
  await waitFor(() => expect(embed).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(finalize).toHaveBeenCalledTimes(1));
  unmount();
  await waitFor(() => expect(finalize).toHaveBeenCalledTimes(2));
});
