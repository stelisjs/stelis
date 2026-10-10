// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { act } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, settle, type Mounted } from "../../../test/helpers/react.js";
import { BOT_SESSION_RUN_TYPE, Chat, StelisProvider, WORKFLOW_STEP_RUN_TYPE } from "../index.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({ runId, running }: { runId: string; running: boolean }) => (
    <div data-terminal={runId} data-running={running} />
  ),
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

function server(terminals: { runId: string; status: "running" | "exited" }[] = []) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/api/terminals")) return Response.json({ terminals });
    if (url.endsWith("/reopen") && init?.method === "POST")
      return Response.json({}, { status: 201 });
    return Response.json({ plugins: [] });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const nav = () =>
  chatRoot().querySelector('.stelis-chat-navigation button[aria-label="Activity Timeline"]');
const rows = () => [...chatRoot().querySelectorAll(".stelis-chat-activity-item")];
const rowText = (row: Element) => ({
  title: row.querySelector(".stelis-chat-activity-title strong")?.textContent,
  subtitle: row.querySelector(".stelis-chat-activity-title small")?.textContent,
  status: row.querySelector(".stelis-chat-activity-status")?.textContent,
  failed: row.classList.contains("failed"),
  flagged: row.classList.contains("flagged"),
});
const filterButton = (label: string) =>
  [...chatRoot().querySelectorAll(".stelis-chat-monitoring-filter")].find((node) =>
    node.textContent?.startsWith(label),
  ) ?? null;
const counts = () =>
  [...chatRoot().querySelectorAll(".stelis-chat-monitoring-count")].map((node) => node.textContent);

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

const deliver = async (...events: Parameters<MockEventSource["deliver"]>) => {
  await act(async () => {
    MockEventSource.last.deliver(...events);
  });
  await settle();
};

const history = [
  { ...envelope(1, "notes.Tick", { n: 1 }), origin: "server" },
  {
    ...envelope(2, "stelis.RunStarted", {
      runId: "step-1",
      runType: WORKFLOW_STEP_RUN_TYPE,
      input: { workflow: "noteOnTick", command: "claude -p 'write a line'" },
    }),
    origin: "workflow:noteOnTick",
    workflowId: "w-1",
  },
  envelope(3, "stelis.RunFailed", { runId: "step-1", data: { exitCode: 1 } }),
  {
    ...envelope(4, "stelis.RunStarted", {
      runId: "session-1",
      runType: BOT_SESSION_RUN_TYPE,
      input: { bot: "notes" },
    }),
    origin: "bot:notes",
  },
];

test("lists what happened oldest first, with runs summarised and lifecycle events folded in", async () => {
  server([{ runId: "session-1", status: "running" }]);
  await openMonitoring();
  expect(chatRoot().querySelector(".stelis-chat-activity [role=status]")?.textContent).toBe(
    "loading…",
  );
  await deliver(...history);
  await act(async () => MockEventSource.last.caughtUp());
  await settle();

  expect(rows().map(rowText)).toEqual([
    { title: "notes.Tick", subtitle: undefined, status: "recorded", failed: false, flagged: false },
    { title: "noteOnTick", subtitle: "step 1", status: "failed", failed: true, flagged: true },
    { title: "notes", subtitle: "Bot session", status: "running", failed: false, flagged: false },
  ]);
  expect(rows()[1]?.querySelector("code")?.textContent).toBe("claude -p 'write a line'");
  expect(chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent).toBe("All activity");
  expect(chatRoot().querySelector(".stelis-chat-toolbar [role=status]")?.textContent).toBe(
    "1 running",
  );
  expect(counts()).toEqual(["3", "2", "1", "1"]);
  expect(chatRoot().querySelector(".stelis-chat-activity-day")?.textContent).toBe(
    new Date(1000).toLocaleDateString(undefined, { dateStyle: "medium" }),
  );

  await deliver(envelope(5, "stelis.RunSucceeded", { runId: "session-1", data: {} }));
  expect(rows()[2] && rowText(rows()[2]!).status).toBe("succeeded");
  expect(chatRoot().querySelector(".stelis-chat-toolbar [role=status]")?.textContent).toBe("idle");
});

test("filters narrow the feed and keep their counts", async () => {
  server();
  await openMonitoring();
  await deliver(...history);
  await act(async () => MockEventSource.last.caughtUp());
  await settle();

  await click(filterButton("Failures"));
  expect(rows().map((row) => rowText(row).title)).toEqual(["noteOnTick"]);
  expect(chatRoot().querySelector(".stelis-chat-toolbar strong")?.textContent).toBe("Failures");
  expect(filterButton("Failures")?.getAttribute("aria-current")).toBe("true");
  await click(filterButton("Runs"));
  expect(rows().map((row) => rowText(row).title)).toEqual(["noteOnTick", "notes"]);
  await click(filterButton("Events"));
  expect(rows().map((row) => rowText(row).title)).toEqual(["notes.Tick"]);
  expect(counts()).toEqual(["3", "2", "1", "1"]);
});

test("a row opens to its facts and recorded data, and a live run offers its terminal", async () => {
  const fetch = server([{ runId: "session-1", status: "running" }]);
  await openMonitoring();
  await deliver(...history);
  await act(async () => MockEventSource.last.caughtUp());
  await settle();

  const summary = (index: number) =>
    rows()[index]?.querySelector<HTMLButtonElement>(".stelis-chat-activity-summary") ?? null;
  await click(summary(0));
  const details = () => chatRoot().querySelector(".stelis-chat-activity-details");
  expect(summary(0)?.getAttribute("aria-expanded")).toBe("true");
  expect(details()?.querySelector("pre")?.textContent).toBe('{\n  "n": 1\n}');
  expect([...details()!.querySelectorAll("dt")].map((node) => node.textContent)).toEqual([
    "Recorded",
    "Story",
  ]);

  await click(summary(1));
  expect(summary(0)?.getAttribute("aria-expanded")).toBe("false");
  expect([...details()!.querySelectorAll("dt")].map((node) => node.textContent)).toEqual([
    "Started",
    "Finished",
    "Source",
    "Run",
    "Story",
  ]);
  expect(details()?.textContent).toContain("Workflow noteOnTick");
  expect(details()?.querySelector("pre")?.textContent).toBe("$ claude -p 'write a line'");
  expect(
    [...details()!.querySelectorAll(".stelis-chat-activity-events li span")].map(
      (node) => node.textContent,
    ),
  ).toEqual(["stelis.RunStarted", "stelis.RunFailed"]);
  expect(details()?.querySelector(".stelis-chat-activity-actions")).toBeNull();

  await click(summary(2));
  await vi.waitFor(() =>
    expect(details()?.querySelector(".stelis-chat-activity-actions button")?.textContent).toBe(
      "Watch session",
    ),
  );
  await click(details()?.querySelector(".stelis-chat-activity-actions button") ?? null);
  const modal = chatRoot().querySelector(".stelis-chat-terminal-modal");
  expect(modal?.querySelector("[data-terminal]")?.getAttribute("data-terminal")).toBe("session-1");
  expect(modal?.textContent).toContain("Bot session · running");
  expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/api/terminals"))).toBe(true);
});

test("a run that succeeds after a rejected completion is flagged without reading as failed", async () => {
  server();
  await openMonitoring();
  await deliver(
    envelope(1, "stelis.RunStarted", { runId: "x", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }),
    envelope(2, "stelis.RunCompletionRejected", { runId: "x", issues: [] }),
    envelope(3, "stelis.RunSucceeded", { runId: "x", data: {} }),
  );
  expect(rowText(rows()[0]!)).toMatchObject({ status: "succeeded", failed: false, flagged: true });
});

test("reading back keeps its rows while new activity arrives", async () => {
  server();
  await openMonitoring();
  await deliver(...Array.from({ length: 250 }, (_, index) => envelope(index + 1, "notes.Tick")));
  const first = () => rows()[0]?.querySelector("time")?.getAttribute("dateTime");
  const scroller = chatRoot().querySelector<HTMLElement>(".stelis-chat-activity")!;
  const startOfPage = first();

  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 5000 },
    clientHeight: { configurable: true, value: 400 },
  });
  scroller.scrollTop = 0;
  await act(async () => {
    scroller.dispatchEvent(new Event("scroll"));
  });
  await deliver(...Array.from({ length: 30 }, (_, index) => envelope(index + 251, "notes.Tick")));

  expect(rows()).toHaveLength(230);
  expect(first()).toBe(startOfPage);
  expect(chatRoot().querySelector(".stelis-chat-activity-latest")?.textContent).toBe(
    "30 new · Jump to latest",
  );

  await click(chatRoot().querySelector(".stelis-chat-activity-latest"));
  expect(rows()).toHaveLength(200);
});
