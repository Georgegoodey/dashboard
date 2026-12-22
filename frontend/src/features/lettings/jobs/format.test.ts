import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { job } from "@/test/homes";
import type { JobRun } from "../lib";
import { ago, every, groupState, jobState, percent, schedule, statsLine, until } from "./format";

const run = (status: string): JobRun => ({ started_at: "", finished_at: null, status, trigger: null, rows_added: 0, rows_updated: 0, detail: null, error: null });

describe("times", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime("2026-10-20T12:00:00Z"); });
  afterEach(() => { vi.useRealTimers(); });
  it.each([
    [null, "never"], ["2026-10-20T11:59:30Z", "30s ago"], ["2026-10-20T11:15:00Z", "45 min ago"], ["2026-10-20T07:00:00Z", "5 h ago"],
    ["2026-10-17T12:00:00Z", "3 d ago"], ["2026-10-20T12:10:00Z", "in 10 min"],
  ])("%s is %s", (iso, text) => expect(ago(iso)).toBe(text));
  it("drops 'ago' for what is still to come", () => {
    expect([until("2026-10-20T12:10:00Z"), until("2026-10-20T11:15:00Z"), until(null)]).toEqual(["in 10 min", "45 min", "–"]);
  });
});

it("never rounds progress to 0% or 100% before it is", () => {
  expect([percent(0, 0), percent(0, 10), percent(1, 1000), percent(999, 1000), percent(10, 10)]).toEqual(["–", "0%", "<1%", "99%", "100%"]);
});

it("writes a schedule", () => {
  expect([every(15), every(60), every(90), every(180)]).toEqual(["every 15 min", "every 1 h", "every 90 min", "every 3 h"]);
  expect(schedule(job("a", { active_from: "07:00", active_to: "23:00" }))).toBe("every 30 min · 07:00–23:00");
  expect(schedule(job("a", { active_from: "07:00" }))).toBe("every 30 min · all day");
});

it("sums up a run, leaving out what is zero or not a figure people read", () => {
  expect(statsLine({ new: 3, seen: 120, touched: 0, detail_pending: 8, areas: 4, note: "" })).toBe("new 3 · seen 120 · detail pending 8");
  expect(statsLine(null)).toBe("");
});

it("gives a job's state", () => {
  expect(jobState(job("a", { running: true, enabled: false }))).toEqual(["run", "running"]);
  expect(jobState(job("a", { enabled: false, last_run: run("error") }))).toEqual(["off", "paused"]);
  expect(jobState(job("a"))).toEqual(["off", "not run yet"]);
  expect(jobState(job("a", { last_run: run("ok") }))).toEqual(["ok", "ok"]);
  expect(jobState(job("a", { last_run: run("error") }))).toEqual(["bad", "error"]);
});

it("gives a group the state that matters most", () => {
  const ok = job("ok", { last_run: run("ok") }), bad = job("bad", { last_run: run("error") });
  const running = job("run", { running: true }), paused = job("off", { enabled: false });
  expect(groupState([ok, bad, running])).toEqual(["run", "1 running"]);
  expect(groupState([ok, bad, paused])).toEqual(["bad", "error"]);
  expect(groupState([ok, ok])).toEqual(["ok", "ok"]);
  expect(groupState([paused, paused])).toEqual(["off", "paused"]);
  expect(groupState([ok, job("new")])).toEqual(["off", "waiting for first run"]);
});
