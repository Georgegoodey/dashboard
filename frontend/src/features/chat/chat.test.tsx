import { act, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TracePanel from "@/features/trace/TracePanel";
import { show } from "@/test/render";
import { ChatPanel } from ".";
import { sendChat, useChatStore } from "./lib";

vi.mock("@/features/charts", () => ({ ResultView: ({ sql }: { sql: string }) => <div>result of {sql}</div> }));

const event = (name: string, data: object) => `event: ${name}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
const ANSWER = event("tool_start", { id: "1", name: "query_sql", input: { sql: "SELECT 1" } }) + event("tool_end", { id: "1", name: "query_sql", output: "[]" })
  + event("tool_start", { id: "2", name: "query_sql", input: { sql: "SELECT oops" } }) + event("tool_end", { id: "2", name: "query_sql", output: "SQL error: no column oops" })
  + event("token", { text: "There are " }) + event("token", { text: "**2** homés." }) + ": keep-alive\r\n\r\n" + event("done", {});

/** Answers with a stream cut into pieces of this many bytes, wherever they fall. */
function stream(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    return new Response(new ReadableStream({
      start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size)); c.close(); },
    }));
  });
  return sent;
}
beforeEach(() => act(() => { useChatStore.getState().reset(); useChatStore.setState({ streaming: false }); }));

describe("reading the reply", () => {
  it.each([1, 7, 100000])("puts it together from pieces of %d bytes", async (size) => {
    const sent = stream(ANSWER, size);
    await sendChat("how many?");
    const s = useChatStore.getState();
    expect(sent).toEqual([{ session_id: s.sessionId, message: "how many?" }]);
    expect(s.messages).toEqual([
      { role: "user", content: "how many?" },
      { role: "assistant", content: "There are **2** homés.", results: [{ id: "1", sql: "SELECT 1", ok: true }, { id: "2", sql: "SELECT oops", ok: false }] },
    ]);
    expect(s.trace.map((t) => [t.name, t.output, t.endedAt != null])).toEqual([["query_sql", "[]", true], ["query_sql", "SQL error: no column oops", true]]);
    expect([s.streaming, s.error]).toEqual([false, undefined]);
  });

  it("reports an error from the agent, the server or the network, and stops waiting", async () => {
    stream(event("error", { message: "no API key" }), 50);
    await sendChat("a");
    expect(useChatStore.getState()).toMatchObject({ error: "no API key", streaming: false });
    vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
    await sendChat("b");
    expect(useChatStore.getState()).toMatchObject({ error: "Error: HTTP 500", streaming: false });
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
    await sendChat("c");
    expect(useChatStore.getState()).toMatchObject({ error: "TypeError: offline", streaming: false });
  });
});

it("sends with Enter, shows only the queries that worked, and clears", async () => {
  stream(ANSWER, 40);
  const { user } = show(<><ChatPanel /><TracePanel /></>);
  const box = screen.getByRole("textbox");
  await user.type(box, "line one{Shift>}{Enter}{/Shift}line two{Enter}");
  expect(await screen.findByText("result of SELECT 1")).toBeInTheDocument();
  expect(screen.queryByText("result of SELECT oops")).toBeNull();             // but it is in the trace
  expect(screen.getByText("SELECT oops")).toBeInTheDocument();
  expect(screen.getByText("2", { selector: "strong" })).toBeInTheDocument();
  expect(useChatStore.getState().messages[0].content).toBe("line one\nline two");
  expect(box).toHaveValue("");
  await user.click(screen.getAllByRole("button", { name: "Clear" })[0]);
  expect(screen.queryByText("result of SELECT 1")).toBeNull();
  expect(screen.getByText("0 tool calls")).toBeInTheDocument();
});

it("plays the sample conversation without a server", async () => {
  vi.stubGlobal("fetch", async () => { throw new Error("the sample must not call the server"); });
  vi.useFakeTimers();
  const { runDemo } = await import("./lib");
  const done = runDemo();
  await vi.runAllTimersAsync();
  await done;
  vi.useRealTimers();
  const s = useChatStore.getState();
  expect(s.messages[1].content).toContain("This is a canned sample reply");
  expect(s).toMatchObject({ demo: true, streaming: false, error: undefined });
  await waitFor(() => expect(s.messages[1].results).toHaveLength(1));
});
