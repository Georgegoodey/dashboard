import { createContext, forwardRef, useContext, useImperativeHandle } from "react";
import type { ReactNode } from "react";
import { vi } from "vitest";

/** Stands in for react-map-gl, which needs WebGL: it draws the children as plain elements and records what the map was given. */
export const fitBounds = vi.fn();
export const map: { paint?: Record<string, unknown>; homes: { id: number; v: number | null }[] } = { homes: [] };

const Click = createContext<(e: unknown) => void>(() => {});

type MapProps = { children: ReactNode; onClick: (e: unknown) => void; onError: (e: unknown) => void; onLoad: () => void };
const Map = forwardRef<unknown, MapProps>(function FakeMap({ children, onClick, onError, onLoad }, ref) {
  useImperativeHandle(ref, () => ({ fitBounds }));
  return (
    <div data-testid="map">
      <button onClick={() => onClick({ features: [] })}>empty street</button>
      <button onClick={() => onError({ error: new Error("tiles failed") })}>break tiles</button>
      <button onClick={onLoad}>load tiles</button>
      <Click.Provider value={onClick}>{children}</Click.Provider>
    </div>
  );
});
export default Map;

export function Source({ data, children }: { data: { features: { properties: { id: number; v: number | null } }[] }; children: ReactNode }) {
  const click = useContext(Click);
  map.homes = data.features.map((f) => f.properties);
  return <>{map.homes.map((h) => <button key={h.id} onClick={() => click({ features: [{ properties: h }] })}>dot {h.id}</button>)}{children}</>;
}
export function Layer({ paint }: { paint: Record<string, unknown> }) {
  map.paint = paint;
  return null;
}
export const Marker = ({ children }: { children: ReactNode }) => <>{children}</>;
export const NavigationControl = () => null;
export const Popup = ({ children, onClose }: { children: ReactNode; onClose: () => void }) => (
  <div role="dialog" aria-label="Home">{children}<button onClick={onClose}>close popup</button></div>
);
