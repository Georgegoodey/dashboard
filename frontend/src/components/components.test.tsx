import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { show } from "@/test/render";
import { ConfirmButton, I, Menu, Modal, StatStrip, SubLayout } from ".";
import type { MenuEntry } from ".";

describe("ConfirmButton", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    const onConfirm = vi.fn();
    render(<ConfirmButton onConfirm={onConfirm} confirmLabel="Sure?" title="Delete it">Delete</ConfirmButton>);
    return { onConfirm, button: screen.getByRole("button") };
  };

  it("asks in its own text first, and acts on the second click", () => {
    const { onConfirm, button } = setup();
    fireEvent.click(button);
    expect(button).toHaveTextContent("Sure?");
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(button).toHaveTextContent("Delete");
  });

  it.each([
    ["waiting", () => act(() => { vi.advanceTimersByTime(4000); })],
    ["leaving it", (b: HTMLElement) => fireEvent.blur(b)],
    ["pressing Escape", (b: HTMLElement) => fireEvent.keyDown(b, { key: "Escape" })],
  ])("goes back to its first text after %s", (_, change) => {
    const { onConfirm, button } = setup();
    fireEvent.click(button);
    change(button);
    expect(button).toHaveTextContent("Delete");
    fireEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe("Menu", () => {
  const setup = () => {
    const picked = vi.fn();
    const item = (label: string, extra: object = {}): MenuEntry => ({ type: "item", label, onSelect: () => picked(label), ...extra });
    const view = show(
      <>
        <Menu label="View" entries={[{ type: "heading", label: "Mode" }, item("Light", { checked: true }), item("Dark", { checked: false }),
          { type: "separator" }, item("Off", { disabled: true }), item("Reset", { icon: I.reset })]} />
        <p>elsewhere</p>
      </>,
    );
    return { ...view, picked, trigger: screen.getByRole("button", { name: "View" }) };
  };

  it("opens, picks and closes", async () => {
    const { user, picked, trigger } = setup();
    expect(screen.queryByRole("menu")).toBeNull();
    await user.click(trigger);
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toBeChecked();
    expect(screen.getByRole("menuitemradio", { name: "Dark" })).not.toBeChecked();
    await user.click(screen.getByRole("menuitem", { name: "Reset" }));
    expect(picked).toHaveBeenCalledExactlyOnceWith("Reset");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("works from the keyboard, skipping what is disabled", async () => {
    const { user, picked, trigger } = setup();
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    await vi.waitFor(() => expect(screen.getByRole("menuitemradio", { name: "Light" })).toHaveFocus());
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Reset" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");                                        // round to the top
    expect(screen.getByRole("menuitemradio", { name: "Light" })).toHaveFocus();
    await user.keyboard("{End}{Home}{ArrowUp}{Enter}");
    expect(picked).toHaveBeenCalledExactlyOnceWith("Reset");
  });

  it("closes on Escape and on a press outside", async () => {
    const { user, trigger } = setup();
    await user.click(trigger);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    await user.click(trigger);
    await user.click(screen.getByText("elsewhere"));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("Modal", () => {
  function Page() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>Open</button>{open && <Modal title="Home" onClose={() => setOpen(false)}>inside</Modal>}</>;
  }

  it("takes the focus, stops the page scrolling, and puts both back", async () => {
    const { user } = show(<Page />);
    await user.click(screen.getByText("Open"));
    expect(screen.getByRole("dialog", { name: "Home" })).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Open")).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("closes from its button or a click outside, not a click inside", async () => {
    const { user } = show(<Page />);
    await user.click(screen.getByText("Open"));
    await user.click(screen.getByText("inside"));
    expect(screen.getByRole("dialog")).toBeVisible();
    await user.click(screen.getByRole("dialog").parentElement!);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByText("Open"));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

it("keeps a progress bar between empty and full", () => {
  const { container } = render(<StatStrip stats={[{ label: "a", value: 1, progress: 1.4 }, { label: "b", value: 2, progress: -1 }, { label: "c", value: 3 }]} />);
  expect([...container.querySelectorAll<HTMLElement>(".stat-bar-fill")].map((b) => b.style.width)).toEqual(["100%", "0%"]);
});

describe("SubLayout", () => {
  const KEY = "dashboard.sublayout.test";
  const panes = [
    { key: "filters", title: "Filters", weight: 30, group: "side", content: <p>filter fields</p> },
    { key: "sort", title: "Sort", weight: 30, group: "side", content: <p>sort fields</p> },
    { key: "homes", title: "Homes", weight: 70, content: <p>the homes</p> },
  ];
  type Saved = { layout: { children: { weight: number; children: { component: string }[] }[] } };
  const saved = () => (JSON.parse(sessionStorage.getItem(KEY)!) as Saved).layout.children;
  const arrangement = () => saved().map((set) => set.children.map((t) => t.component));

  const tab = (component: string) => ({ type: "tab", component, name: component });
  const layout = (...sets: string[][]) => JSON.stringify({ global: {}, borders: [],
    layout: { type: "row", children: sets.map((s) => ({ type: "tabset", weight: 50, children: s.map(tab) })) } });

  it("brings back an arrangement that has the same panes, and drops one that does not", async () => {
    const tabs = async () => {
      await screen.findByRole("button", { name: "Reset the arrangement" });
      return [...document.querySelectorAll(".flexlayout__tab_button")].map((t) => t.textContent);
    };

    sessionStorage.setItem(KEY, layout(["homes"], ["sort"], ["filters"]));
    const { unmount } = show(<SubLayout id="test" panes={panes} />);
    expect(await tabs()).toEqual(["homes", "sort", "filters"]);                // as saved
    unmount();

    for (const bad of [layout(["homes"], ["filters"]), layout(["homes", "filters", "gone"]), "not json"]) {
      sessionStorage.setItem(KEY, bad);
      const { unmount: close } = show(<SubLayout id="test" panes={panes} />);
      expect(await tabs()).toEqual(["Filters", "Sort", "Homes"]);              // the default
      close();
    }
  });

  it("resets to the panes as they start: those of one group as tabs together", async () => {
    sessionStorage.setItem(KEY, layout(["homes"], ["sort"], ["filters"]));
    const { user } = show(<SubLayout id="test" panes={panes} />);
    await user.click(await screen.findByRole("button", { name: "Reset the arrangement" }));
    expect(arrangement()).toEqual([["filters", "sort"], ["homes"]]);
  });
});
