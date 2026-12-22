import type { CommutePoint, Job, Property, RouteSummary } from "@/features/lettings/lib";

export const property = (patch: Partial<Property> = {}): Property => ({
  id: 1, url: "https://portal.test/1", address: "1 Test Road", headline: null, sources: "openrent", rent_pcm: 2000, deposit: null,
  bedrooms: 2, bathrooms: 1, property_type: "Flat", furnished: null, let_type: null, available_from: null, postcode: "SW11 7FD",
  outcode: "SW11", borough: "Wandsworth", days_on_market: 3, price_changes: 0, rent_vs_median_pct: null, lat: 51.47, lon: -0.16,
  commutes: [], furnish_type: null, is_shared: false, pets_allowed: false, bills_included: false, has_garden: false, has_parking: false,
  has_balcony: false, council_tax_band: null, council_tax_source: null, council_tax_possible: null, council_tax_pa: null,
  council_tax_pcm: null, ...patch,
});

export const route = (point_id: number, duration_min: number | null, patch: Partial<RouteSummary> = {}): RouteSummary => ({
  point_id, profile_id: 1, direction: "to_place", anchor: "arrive_by", local_time: "09:00", duration_min, walk_min: 5, transfers: 1,
  fare_pence: 280, distance_km: 6.2, ...patch,
});

export const point = (id: number, label: string, patch: Partial<CommutePoint> = {}): CommutePoint => ({
  id, label, address: null, postcode: "EC2R 8AH", lat: 51.51, lon: -0.09, enabled: true, position: id,
  journeys: [{ id: id * 10, point_id: id, direction: "to_place", anchor: "arrive_by", local_time: "09:00", weekday: 1, enabled: true }], ...patch,
});

export const job = (id: string, patch: Partial<Job> = {}): Job => ({
  id, title: id, description: `About ${id}`, source: null, enabled: true, interval_minutes: 30, active_from: null, active_to: null,
  running: false, next_run: null, last_ok: null, last_run: null, ...patch,
});

export const HEALTHY = {
  status: "ok", database_ok: true, database_error: "", llm_configured: false, llm_provider: "ollama", llm_model: "m", llm_reason: "",
  tfl_key_configured: true,
};
