import { act } from "@testing-library/react";

type Listener = () => void;
const listeners = new Set<Listener>();
let phone = false;
let light = false;

const matches = (query: string) => (query.includes("max-width") ? phone : query.includes("light") ? light : false);

/** Pretends to be a phone or a wide screen, and to prefer light or dark, for `matchMedia`. Tells whoever is listening. */
export function setScreen(size: "phone" | "desktop", scheme: "light" | "dark" = "dark") {
  phone = size === "phone";
  light = scheme === "light";
  window.matchMedia = ((query: string) => ({
    get matches() { return matches(query); },
    media: query,
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  act(() => listeners.forEach((l) => l()));
}
