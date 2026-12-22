import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { setScreen } from "./screen";

// What the app uses that jsdom does not have.
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", NoResizeObserver);
Element.prototype.scrollIntoView = () => {};
// the pane layout draws nothing in a box without a size
Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) });
HTMLCanvasElement.prototype.getContext = () => null;

beforeEach(() => setScreen("desktop"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});
