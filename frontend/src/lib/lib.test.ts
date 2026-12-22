import { expect, it, vi } from "vitest";
import { request, sessionStore, storage } from ".";

it("falls back to the status text when an error has no JSON body", async () => {
  vi.stubGlobal("fetch", async () => new Response("<html>", { status: 502, statusText: "Bad Gateway" }));
  await expect(request("/x")).rejects.toThrow("Bad Gateway");
});

it("stores and removes values", () => {
  storage.set("a", "1");
  sessionStore.set("a", "2");
  expect([storage.get("a"), sessionStore.get("a")]).toEqual(["1", "2"]);
  storage.remove("a");
  expect(storage.get("a")).toBeNull();
});

it("never throws when the browser blocks storage", () => {
  for (const method of ["getItem", "setItem", "removeItem"] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error("blocked"); });
  }
  for (const store of [storage, sessionStore]) {
    expect(() => store.set("a", "1")).not.toThrow();
    expect(store.get("a")).toBeNull();
  }
  expect(() => storage.remove("a")).not.toThrow();
});
