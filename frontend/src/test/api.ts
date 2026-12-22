import { vi } from "vitest";

export type Call = { method: string; path: string; url: URL; body: unknown };

/** An answer that is an error, the way the API sends one. */
export class ApiError {
  constructor(public status: number, public detail: unknown) {}
}

/**
 * Replaces `fetch` with these answers, keyed by "GET /api/areas" (the query string is left out). An answer can be a function of the
 * request body and address. Returns every call made; one without an answer gets a 404, so it shows up as an error on screen.
 */
export function mockApi(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://app.test");
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, url, body });
    const key = `${method} ${url.pathname}`;
    const answer = key in answers ? answers[key] : new ApiError(404, `no answer for ${key}`);
    const value: unknown = typeof answer === "function" ? answer(body, url) : answer;
    return value instanceof ApiError
      ? new Response(JSON.stringify({ detail: value.detail }), { status: value.status })
      : new Response(JSON.stringify(value ?? null), { status: 200 });
  });
  return {
    calls,
    /** The calls that changed something, as "PUT /api/areas/1" with their body. */
    writes: () => calls.filter((c) => c.method !== "GET").map((c) => [`${c.method} ${c.path}`, c.body]),
    /** The query string of the latest call to a path. */
    lastQuery: (path: string) => calls.filter((c) => c.path === path).pop()?.url.searchParams.toString(),
  };
}
