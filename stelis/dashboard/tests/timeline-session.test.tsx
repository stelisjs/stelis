// @vitest-environment happy-dom
import { act, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { StelisProvider, type Envelope } from "stelisjs/react";
import { click, mount, type Mounted } from "../../test/helpers/react.js";
import type { SessionHealth } from "../src/api.ts";
import { emptyDashboard, foldDashboard } from "../src/fold.ts";
import { Timeline } from "../src/timeline.tsx";

vi.mock("stelisjs/react", async (original) => ({
  ...(await original<typeof import("stelisjs/react")>()),
  SessionTerminal: ({ runId, running }: { runId: string; running: boolean }) => (
    <div data-testid={`terminal-${runId}`} data-running={running} />
  ),
}));

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  vi.unstubAllGlobals();
});

const started: Envelope = {
  id: "start",
  kind: "event",
  type: "stelis.RunStarted",
  position: 1,
  timestamp: new Date(1000),
  correlationId: "corr",
  origin: "workflow:noteOnTick",
  streamId: "$all",
  payload: {
    runId: "s1",
    runType: "stelis.workflow.step",
    input: { command: "claude --session-id s1", workflow: "noteOnTick" },
  },
};
const done: Envelope = {
  ...started,
  id: "done",
  type: "stelis.RunSucceeded",
  position: 2,
  timestamp: new Date(2000),
  runId: "s1",
  origin: "server",
  payload: { runId: "s1", data: {} },
};
const session: SessionHealth = {
  runId: "s1",
  runType: "stelis.workflow.step",
  status: "running",
  reopenable: true,
};
const button = (label: string) =>
  [...mounted!.container.querySelectorAll(".timeline-drawer button")].find(
    (node) => node.textContent === label,
  ) ?? null;

test("a session event can reattach its live terminal without restarting the process", async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ entries: [], hasMore: false, available: true }),
  );
  vi.stubGlobal("fetch", fetcher);
  mounted = await mount(
    <StelisProvider url="http://test">
      <Timeline state={foldDashboard(emptyDashboard, started)} sessions={[session]} />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector("#timeline-event-start"));
  expect(mounted.container.querySelector('[data-testid="terminal-s1"]')).toBeNull();
  await click(button("Reattach session"));
  expect(
    mounted.container.querySelector('[data-testid="terminal-s1"]')?.getAttribute("data-running"),
  ).toBe("true");
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  await click(button("Hide terminal"));
  expect(mounted.container.querySelector('[data-testid="terminal-s1"]')).toBeNull();
});

test("reattach uses current run status even while the timeline holds older rows", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({ entries: [], hasMore: false, available: true }),
  );
  vi.stubGlobal("fetch", fetcher);
  let finish!: () => void;
  let resume!: () => void;
  function LiveTimeline() {
    const [state, setState] = useState(foldDashboard(emptyDashboard, started));
    const [health, setHealth] = useState(session);
    finish = () => {
      setState((previous) => foldDashboard(previous, done));
      setHealth({ ...session, status: "exited" });
    };
    resume = () => setHealth(session);
    return <Timeline state={state} sessions={[health]} />;
  }
  mounted = await mount(
    <StelisProvider url="http://test">
      <LiveTimeline />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector("#timeline-run-s1"));
  await act(async () => finish());
  expect(mounted.container.querySelector("#timeline-event-done")).toBeNull();
  await click(button("Reattach session"));
  expect(fetcher).toHaveBeenCalledWith("http://test/api/runs/s1/reopen", { method: "POST" });
  expect((button("Reopening…") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => resume());
  expect(
    mounted.container.querySelector('[data-testid="terminal-s1"]')?.getAttribute("data-running"),
  ).toBe("true");
  expect(button("Reopening…")).toBeNull();
});

test("a refused reopen reports the error and allows retry", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/reopen")
        ? Response.json(
            { error: { code: "not_reopenable", message: "Session is no longer available." } },
            { status: 404 },
          )
        : Response.json({ entries: [], hasMore: false, available: true }),
    ),
  );
  mounted = await mount(
    <StelisProvider url="http://test">
      <Timeline
        state={[started, done].reduce(foldDashboard, emptyDashboard)}
        sessions={[{ ...session, status: "exited" }]}
      />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector("#timeline-event-done"));
  await click(button("Reattach session"));
  expect(mounted.container.querySelector('[role="alert"]')?.textContent).toContain(
    "Session is no longer available.",
  );
  expect((button("Reattach session") as HTMLButtonElement).disabled).toBe(false);
  expect(mounted.container.querySelector('[data-testid="terminal-s1"]')).toBeNull();
});

test("a failed step with a recorded resume command offers reattachment after its session snapshot is gone", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
  );
  const failedDispatch: Envelope = {
    ...started,
    payload: {
      runId: "s1",
      runType: "stelis.workflow.step",
      input: {
        command: "claude --session-id s1",
        workflow: "noteOnTick",
        reopen: "claude --resume s1",
      },
    },
  };
  const failed: Envelope = {
    ...done,
    type: "stelis.RunFailed",
    payload: { runId: "s1", data: { reason: "Claude reported failure" } },
  };
  mounted = await mount(
    <StelisProvider url="http://test">
      <Timeline
        state={[failedDispatch, failed].reduce(foldDashboard, emptyDashboard)}
        sessions={[]}
      />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector("#timeline-event-done"));
  expect(button("Reattach session")).not.toBeNull();
});

test.each([undefined, { ...session, status: "exited" as const, reopenable: false }])(
  "unavailable sessions do not offer reattachment (%j)",
  async (health) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
    );
    mounted = await mount(
      <StelisProvider url="http://test">
        <Timeline
          state={[started, done].reduce(foldDashboard, emptyDashboard)}
          sessions={health ? [health] : []}
        />
      </StelisProvider>,
    );
    await click(mounted.container.querySelector("#timeline-run-s1"));
    expect(button("Reattach session")).toBeNull();
  },
);
