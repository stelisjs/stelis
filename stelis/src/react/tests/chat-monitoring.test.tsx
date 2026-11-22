// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { act } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  envelope,
  MockWebSocket,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import {
  BOT_SESSION_RUN_TYPE,
  Chat,
  StelisProvider,
  STEP_RUN_TYPE,
} from "../index.js";
import { done, payloads, systemRequest } from "./system-fetch.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({
    runId,
    running,
  }: {
    runId: string;
    running: boolean;
  }) => <div data-terminal={runId} data-running={running} />,
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

function server() {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (systemRequest(url, init)?.type === "stelis.ReopenRun") {
      return done();
    }
    return Response.json({ plugins: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const nav = () =>
  chatRoot().querySelector(
    '.stelis-chat-navigation button[aria-label="History"]',
  );
const rows = () => [
  ...chatRoot().querySelectorAll(".stelis-chat-activity-item"),
];
const rowText = (row: Element) => ({
  title: row.querySelector(".stelis-chat-activity-title strong")?.textContent,
  subtitle: row.querySelector(".stelis-chat-activity-title small")?.textContent,
  status: row.querySelector(".stelis-chat-activity-status")?.textContent,
  kind: ["event", "command", "run"].find((kind) =>
    row.classList.contains(kind),
  ),
  failed: row.classList.contains("failed"),
  flagged: row.classList.contains("flagged"),
});
const filterCheckbox = (label: string) =>
  [...chatRoot().querySelectorAll(".stelis-chat-monitoring-filter")]
    .find((node) => node.textContent?.startsWith(label))
    ?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
const counts = () =>
  [...chatRoot().querySelectorAll(".stelis-chat-monitoring-count")].map(
    (node) => node.textContent,
  );

async function openMonitoring() {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" entries={[]} catchingUp={false} />
    </StelisProvider>,
  );
  await click(chatRoot().querySelector(".stelis-chat-launcher"));
  await click(nav());
  await settle();
}

const deliver = async (...events: Parameters<MockWebSocket["deliver"]>) => {
  await act(async () => {
    MockWebSocket.last.deliver(...events);
  });
  await settle();
};

const history = [
  { ...envelope(1, "notes.Tick", { n: 1 }), origin: "server" },
  {
    ...envelope(2, "stelis.RunStarted", {
      runId: "step-1",
      runType: STEP_RUN_TYPE,
      tags: {
        commandId: "c-1",
        handler: "WriteNote",
        command: "claude -p 'write a line'",
      },
    }),
    origin: "handler:WriteNote",
  },
  envelope(3, "stelis.RunFailed", { runId: "step-1", data: { exitCode: 1 } }),
  {
    ...envelope(4, "stelis.RunStarted", {
      runId: "session-1",
      runType: BOT_SESSION_RUN_TYPE,
      tags: { bot: "notes" },
    }),
    origin: "bot:notes",
  },
];

test("lists what happened newest first, with runs summarised and lifecycle events folded in", async () => {
  server();
  await openMonitoring();
  expect(
    chatRoot().querySelector(".stelis-chat-activity [role=status]")
      ?.textContent,
  ).toBe("loading…");
  await deliver(...history);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  expect(rows().map(rowText)).toEqual([
    {
      title: "notes",
      subtitle: "Bot session",
      status: "running",
      kind: "run",
      failed: false,
      flagged: false,
    },
    {
      title: "WriteNote",
      subtitle: "step 1",
      status: "failed",
      kind: "run",
      failed: true,
      flagged: true,
    },
    {
      title: "notes.Tick",
      subtitle: undefined,
      status: undefined,
      kind: "event",
      failed: false,
      flagged: false,
    },
  ]);
  expect(rows()[1]?.querySelector("code")?.textContent).toBe(
    "claude -p 'write a line'",
  );
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent,
  ).toBe("History");
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar [role=status]")?.textContent,
  ).toBe("1 running");
  expect(counts()).toEqual(["1", "0", "2"]);
  expect(
    chatRoot().querySelector(".stelis-chat-activity-day")?.textContent,
  ).toBe(new Date(1000).toLocaleDateString(undefined, { dateStyle: "medium" }));

  await deliver(
    envelope(5, "stelis.RunSucceeded", { runId: "session-1", data: {} }),
  );
  expect(rows()[0] && rowText(rows()[0]!).status).toBeUndefined();
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar [role=status]")?.textContent,
  ).toBe("idle");
});

test("logs stay out until their filter is ticked, then show one growing entry per run", async () => {
  const chunk = (id: number, runId: string, text: string, at: number) => ({
    id: String(id),
    runId,
    chunk: text,
    recordedAt: new Date(at).toISOString(),
  });
  const fetch = server();
  fetch.mockImplementation(async (url: string) => {
    const request = systemRequest(url);
    if (request?.type !== "stelis.ReadLogEntries") {
      return Response.json({ plugins: [] });
    }
    const { after } = request.payload;
    const entries =
      after === "9"
        ? [chunk(10, "step-1", "\x1b[32mdone\x1b[0m", 4600)]
        : after !== undefined
          ? []
          : [
              chunk(9, "session-1", "hello", 4500),
              chunk(8, "step-1", "wrote a line\r\n", 2500),
              chunk(7, "step-1", "\x1b[2K\r", 2400),
            ];
    return Response.json({ entries, hasMore: false, available: true });
  });
  await openMonitoring();
  await deliver(...history);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  const titles = () => rows().map((row) => rowText(row).title);
  const logRequests = () => payloads(fetch, "stelis.ReadLogEntries").length;

  expect(filterCheckbox("Logs")?.checked).toBe(false);
  expect(counts()).toEqual(["1", "0", "2"]);
  expect(titles()).toEqual(["notes", "WriteNote", "notes.Tick"]);
  expect(logRequests()).toBe(0);

  await click(filterCheckbox("Logs"));
  await vi.waitFor(() =>
    expect(titles()).toEqual([
      "hello",
      "notes",
      "wrote a line",
      "WriteNote",
      "notes.Tick",
    ]),
  );
  expect(counts()).toEqual(["1", "0", "2", "2"]);
  expect(rows()[2]?.classList.contains("log")).toBe(true);
  expect(rowText(rows()[2]!).subtitle).toBe("WriteNote");

  await vi.waitFor(
    () =>
      expect(titles()).toEqual([
        "hello",
        "notes",
        "done",
        "WriteNote",
        "notes.Tick",
      ]),
    { timeout: 3000 },
  );
  expect(counts()).toEqual(["1", "0", "2", "2"]);

  await click(rows()[2]!.querySelector(".stelis-chat-activity-summary"));
  const details = chatRoot().querySelector(".stelis-chat-activity-details");
  expect(details?.querySelector("pre")?.textContent).toBe("wrote a line\ndone");
  expect(
    [...details!.querySelectorAll("dt")].map((node) => node.textContent),
  ).toEqual(["Started", "Last output", "Run"]);

  await click(filterCheckbox("Logs"));
  expect(titles()).toEqual(["notes", "WriteNote", "notes.Tick"]);
  expect(counts()).toEqual(["1", "0", "2"]);
});

test("rows show how long ago they happened, with the full date and time on hover", async () => {
  server();
  await openMonitoring();
  const ago = (seconds: number) =>
    new Date(Date.now() - seconds * 1000).toISOString();
  await deliver(
    {
      ...envelope(1, "notes.Tick"),
      timestamp: ago(3 * 60 * 60) as unknown as Date,
    },
    { ...envelope(2, "notes.Tick"), timestamp: ago(5 * 60) as unknown as Date },
    { ...envelope(3, "notes.Tick"), timestamp: ago(10) as unknown as Date },
  );

  const times = rows().map((row) => row.querySelector("time")!);
  expect(times.map((time) => time.textContent)).toEqual([
    "a few seconds ago",
    "5 minutes ago",
    "3 hours ago",
  ]);
  const at = new Date(times[1]!.getAttribute("dateTime")!);
  expect(times[1]!.getAttribute("title")).toBe(
    at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }),
  );
});

test("filters narrow the one timeline to events, commands and runs", async () => {
  server();
  await openMonitoring();
  expect(MockWebSocket.last.url).toBe(
    "ws://stelis.test/api/stream?kinds=event&kinds=command",
  );
  await deliver(...history, { ...envelope(5, "notes.Write"), kind: "command" });
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();
  const titles = () => rows().map((row) => rowText(row).title);

  expect(filterCheckbox("Events")?.checked).toBe(true);
  expect(filterCheckbox("Commands")?.checked).toBe(true);
  expect(filterCheckbox("Runs")?.checked).toBe(true);
  expect(counts()).toEqual(["1", "1", "2"]);
  expect(rowText(rows()[0]!)).toMatchObject({
    title: "notes.Write",
    status: undefined,
    kind: "command",
  });

  await click(filterCheckbox("Runs"));
  expect(titles()).toEqual(["notes.Write", "notes.Tick"]);
  await click(filterCheckbox("Events"));
  expect(titles()).toEqual(["notes.Write"]);
  await click(filterCheckbox("Commands"));
  expect(titles()).toEqual([]);
  expect(
    chatRoot().querySelector(".stelis-chat-activity [role=status]")
      ?.textContent,
  ).toBe("Nothing matches these filters.");
  await click(filterCheckbox("Runs"));
  expect(titles()).toEqual(["notes", "WriteNote"]);
  expect(
    chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent,
  ).toBe("History");
  expect(counts()).toEqual(["1", "1", "2"]);
});

test("a row opens to its facts and recorded data, and a live run offers its terminal", async () => {
  server();
  await openMonitoring();
  await deliver(...history);
  await act(async () => MockWebSocket.last.caughtUp());
  await settle();

  const summary = (index: number) =>
    rows()[index]?.querySelector<HTMLButtonElement>(
      ".stelis-chat-activity-summary",
    ) ?? null;
  await click(summary(2));
  const details = () =>
    chatRoot().querySelector(".stelis-chat-activity-details");
  expect(summary(2)?.getAttribute("aria-expanded")).toBe("true");
  expect(details()?.querySelector("pre")?.textContent).toBe('{\n  "n": 1\n}');
  expect(
    [...details()!.querySelectorAll("dt")].map((node) => node.textContent),
  ).toEqual(["Recorded", "Story"]);

  await click(summary(1));
  expect(summary(2)?.getAttribute("aria-expanded")).toBe("false");
  expect(
    [...details()!.querySelectorAll("dt")].map((node) => node.textContent),
  ).toEqual(["Started", "Finished", "Source", "Run", "Story"]);
  expect(details()?.textContent).toContain("Handler WriteNote");
  expect(details()?.querySelector("pre")?.textContent).toBe(
    "$ claude -p 'write a line'",
  );
  expect(
    [
      ...details()!.querySelectorAll(".stelis-chat-activity-events li span"),
    ].map((node) => node.textContent),
  ).toEqual(["stelis.RunStarted", "stelis.RunFailed"]);
  expect(details()?.querySelector(".stelis-chat-activity-actions")).toBeNull();

  await click(summary(0));
  await act(async () =>
    MockWebSocket.watching.terminals([
      { runId: "session-1", status: "running" },
    ]),
  );
  await vi.waitFor(() =>
    expect(
      details()?.querySelector(".stelis-chat-activity-actions button")
        ?.textContent,
    ).toBe("Watch session"),
  );
  await click(
    details()?.querySelector(".stelis-chat-activity-actions button") ?? null,
  );
  const modal = chatRoot().querySelector(".stelis-chat-terminal-modal");
  expect(
    modal?.querySelector("[data-terminal]")?.getAttribute("data-terminal"),
  ).toBe("session-1");
  expect(modal?.textContent).toContain("Bot session · running");
});

test("a run that succeeds after a rejected completion is flagged without reading as failed", async () => {
  server();
  await openMonitoring();
  await deliver(
    envelope(1, "stelis.RunStarted", {
      runId: "x",
      runType: STEP_RUN_TYPE,
      tags: {},
    }),
    envelope(2, "stelis.RunCompletionRejected", { runId: "x", issues: [] }),
    envelope(3, "stelis.RunSucceeded", { runId: "x", data: {} }),
  );
  expect(rowText(rows()[1]!)).toMatchObject({
    status: undefined,
    failed: false,
    flagged: true,
  });
});

test("reading back keeps its rows while new activity arrives", async () => {
  server();
  await openMonitoring();
  await deliver(
    ...Array.from({ length: 250 }, (_, index) =>
      envelope(index + 1, "notes.Tick"),
    ),
  );
  const first = () =>
    rows()[0]?.querySelector("time")?.getAttribute("dateTime");
  const scroller = chatRoot().querySelector<HTMLElement>(
    ".stelis-chat-activity",
  )!;
  const startOfPage = first();

  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 5000 },
    clientHeight: { configurable: true, value: 400 },
  });
  scroller.scrollTop = 2000;
  await act(async () => {
    scroller.dispatchEvent(new Event("scroll"));
  });
  await deliver(
    ...Array.from({ length: 30 }, (_, index) =>
      envelope(index + 251, "notes.Tick"),
    ),
  );

  expect(rows()).toHaveLength(200);
  expect(first()).toBe(startOfPage);
  expect(
    chatRoot().querySelector(".stelis-chat-activity-latest")?.textContent,
  ).toBe("30 new · Jump to latest");

  await click(chatRoot().querySelector(".stelis-chat-activity-latest"));
  expect(rows()).toHaveLength(200);
  expect(first()).not.toBe(startOfPage);
  expect(chatRoot().querySelector(".stelis-chat-activity-latest")).toBeNull();
});
