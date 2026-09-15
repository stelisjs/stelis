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
  SessionTerminal: ({ taskId, running }: { taskId: string; running: boolean }) => (
    <div data-testid={`terminal-${taskId}`} data-running={running} />
  ),
}));

let mounted: Mounted | undefined;
afterEach(async () => {
  await mounted?.unmount();
  vi.unstubAllGlobals();
});

const dispatch: Envelope = {
  id: "dispatch",
  kind: "event",
  type: "stelis.TaskDispatched",
  position: 1,
  timestamp: new Date(1000),
  correlationId: "corr",
  origin: "workflow:noteOnTick",
  streamId: "$all",
  payload: {
    taskId: "run",
    taskType: "stelis.workflow.step",
    input: { command: "claude --session-id run", workflow: "noteOnTick" },
  },
};
const done: Envelope = {
  ...dispatch,
  id: "done",
  type: "stelis.TaskSucceeded",
  position: 2,
  timestamp: new Date(2000),
  taskId: "run",
  origin: "server",
  payload: { taskId: "run", data: {} },
};
const session: SessionHealth = {
  taskId: "run",
  taskType: "stelis.workflow.step",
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
      <Timeline state={foldDashboard(emptyDashboard, dispatch)} sessions={[session]} />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector("#timeline-event-dispatch"));
  expect(mounted.container.querySelector('[data-testid="terminal-run"]')).toBeNull();
  await click(button("Reattach session"));
  expect(
    mounted.container.querySelector('[data-testid="terminal-run"]')?.getAttribute("data-running"),
  ).toBe("true");
  expect(fetcher.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  await click(button("Hide terminal"));
  expect(mounted.container.querySelector('[data-testid="terminal-run"]')).toBeNull();
});

test("reattach uses current task status even while the timeline holds older rows", async () => {
  const fetcher = vi.fn(async () =>
    Response.json({ entries: [], hasMore: false, available: true }),
  );
  vi.stubGlobal("fetch", fetcher);
  let finish!: () => void;
  let resume!: () => void;
  function LiveTimeline() {
    const [state, setState] = useState(foldDashboard(emptyDashboard, dispatch));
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
  await click(mounted.container.querySelector("#timeline-task-run"));
  await act(async () => finish());
  expect(mounted.container.querySelector("#timeline-event-done")).toBeNull();
  await click(button("Reattach session"));
  expect(fetcher).toHaveBeenCalledWith("http://test/api/runs/run/reopen", { method: "POST" });
  expect((button("Reopening…") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => resume());
  expect(
    mounted.container.querySelector('[data-testid="terminal-run"]')?.getAttribute("data-running"),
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
        state={[dispatch, done].reduce(foldDashboard, emptyDashboard)}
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
  expect(mounted.container.querySelector('[data-testid="terminal-run"]')).toBeNull();
});

test("a failed step with a recorded resume command offers reattachment after its session snapshot is gone", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ entries: [], hasMore: false, available: true })),
  );
  const failedDispatch: Envelope = {
    ...dispatch,
    payload: {
      taskId: "run",
      taskType: "stelis.workflow.step",
      input: {
        command: "claude --session-id run",
        workflow: "noteOnTick",
        reopen: "claude --resume run",
      },
    },
  };
  const failed: Envelope = {
    ...done,
    type: "stelis.TaskFailed",
    payload: { taskId: "run", data: { reason: "Claude reported failure" } },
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
          state={[dispatch, done].reduce(foldDashboard, emptyDashboard)}
          sessions={health ? [health] : []}
        />
      </StelisProvider>,
    );
    await click(mounted.container.querySelector("#timeline-task-run"));
    expect(button("Reattach session")).toBeNull();
  },
);
