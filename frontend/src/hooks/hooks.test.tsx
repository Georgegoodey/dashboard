import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setScreen } from "@/test/screen";
import { MOBILE_QUERY, useDebounced, useMediaQuery, useStoredState, useTheme } from ".";

describe("useDebounced", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("waits for the value to stop changing, and compares by content", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 300), { initialProps: { v: { q: "a" } } });
    rerender({ v: { q: "ab" } });
    act(() => { vi.advanceTimersByTime(200); });
    rerender({ v: { q: "abc" } });                             // typing again starts the wait again
    act(() => { vi.advanceTimersByTime(200); });
    expect(result.current).toEqual({ q: "a" });
    rerender({ v: { q: "abc" } });                             // the same content in a new object does not
    act(() => { vi.advanceTimersByTime(100); });
    expect(result.current).toEqual({ q: "abc" });
  });
});

it("follows the screen as it changes size", () => {
  const { result } = renderHook(() => useMediaQuery(MOBILE_QUERY));
  expect(result.current).toBe(false);
  setScreen("phone");
  expect(result.current).toBe(true);
});

it("remembers a value, but only one that is still allowed", () => {
  const allowed = (v: string): v is "a" | "b" => v === "a" || v === "b";
  const use = () => renderHook(() => useStoredState("key", () => "a", allowed));
  const first = use();
  act(() => first.result.current[1]("b"));
  expect(use().result.current[0]).toBe("b");
  localStorage.setItem("key", "removed option");
  expect(use().result.current[0]).toBe("a");
});

describe("useTheme", () => {
  it.each(["light", "dark"] as const)("starts from the system's %s mode", (scheme) => {
    setScreen("desktop", scheme);
    expect(renderHook(() => useTheme()).result.current.mode).toBe(scheme);
    expect(document.documentElement.classList.contains("dark")).toBe(scheme === "dark");
  });
  it("applies and remembers a choice", () => {
    const { result } = renderHook(() => useTheme());
    act(() => { result.current.setMode("light"); result.current.setPalette("blue"); });
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.documentElement.dataset.theme).toBe("blue");
    expect(renderHook(() => useTheme()).result.current).toMatchObject({ mode: "light", palette: "blue" });
  });
});
