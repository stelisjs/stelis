// @vitest-environment happy-dom

import { act, StrictMode, useState } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, type Mounted } from "../../../test/helpers/react.js";
import { BOT_SESSION_TASK_TYPE, Chat, StelisProvider, TaskDispatched, WORKFLOW_STEP_TASK_TYPE } from "../index.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({ taskId, running }: { taskId: string; running: boolean }) =>
    <div data-terminal={taskId} data-running={running} />,
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.useFakeTimers();
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const json = (runs: { taskId: string; status: string }[], status = 200) =>
  ({ ok: status === 200, status, json: async () => ({ runs }) });
const toggle = () => document.querySelector(".stelis-chat-sessions-toggle");
const rows = () => [...document.querySelectorAll(".stelis-chat-sessions button")];
const modal = () => document.querySelector<HTMLDialogElement>(".stelis-chat-terminal-modal");
const terminal = (attribute: "data-terminal" | "data-running") =>
  modal()?.querySelector("[data-terminal]")?.getAttribute(attribute);
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
const openSession = async (taskId: string) => {
  if (toggle()?.getAttribute("aria-expanded") !== "true") await click(toggle());
  await click(rows().find(row => row.textContent?.includes(taskId)) ?? rows().at(-1));
};

async function render(taskId?: string) {
  mounted = await mount(<StrictMode><StelisProvider url="http://stelis.test">
    <Chat bot="notes" entries={[]} catchingUp={false} thinking terminalTaskId={taskId} open />
  </StelisProvider></StrictMode>);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
}

test("counts this task's terminal beside the dots, lists it on demand and opens it in the modal", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "other-bot", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  await render("notes/task");
  expect(toggle()).toBeNull();
  expect(document.querySelectorAll(".stelis-chat-typing span")).toHaveLength(3);
  fetch.mockResolvedValue(json([{ taskId: "notes/task", status: "running" }]));
  await poll();
  expect(fetch.mock.calls[0][0]).toBe("http://stelis.test/api/runs");
  expect(toggle()?.textContent).toBe("1 session running");
  expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  expect(rows()).toHaveLength(0);
  await click(toggle());
  expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
  expect(rows().map(row => row.textContent)).toEqual(["Running Bot session"]);
  expect(rows()[0]!.querySelector("svg")).not.toBeNull();
  expect(modal()).toBeNull();
  await click(rows()[0]);
  expect(modal()?.open).toBe(true);
  // StrictMode closes and reopens the dialog; browsers queue that first close event.
  await act(async () => { modal()!.dispatchEvent(new Event("close")); });
  expect(modal()?.open).toBe(true);
  expect(modal()?.querySelector("select")).toBeNull();
  expect(modal()?.querySelector("header")?.textContent).toContain("Bot session · running");
  expect(terminal("data-terminal")).toBe("notes/task");
  expect(terminal("data-running")).toBe("true");
  await click(modal()!.querySelector('[aria-label="close terminal"]'));
  expect(modal()).toBeNull();
  expect(rows()).toHaveLength(1);
  await click(rows()[0]);
  await act(async () => { modal()!.dispatchEvent(new Event("cancel")); });
  expect(modal()).toBeNull();
  await click(toggle());
  expect(rows()).toHaveLength(0);
});

test("keeps the opened terminal after work finishes and stops polling when dismissed", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  function App() {
    const [thinking, setThinking] = useState(true);
    return <StelisProvider url="http://stelis.test">
      <button id="finish" onClick={() => setThinking(false)}>finish</button>
      <Chat bot="notes" entries={[]} catchingUp={false} thinking={thinking}
        terminalTaskId={thinking ? "task" : undefined} open />
    </StelisProvider>;
  }
  mounted = await mount(<App />);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await openSession("task");
  fetch.mockResolvedValue(json([{ taskId: "task", status: "exited" }]));
  await click(mounted.container.querySelector("#finish"));
  expect(toggle()).toBeNull();
  expect(modal()?.open).toBe(true);
  expect(terminal("data-running")).toBe("false");
  await click(modal()!.querySelector("button"));
  const calls = fetch.mock.calls.length;
  await poll();
  expect(fetch).toHaveBeenCalledTimes(calls);
});

test("hides the count when the terminal disappears or the runs endpoint fails", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  await render("task");
  expect(toggle()).not.toBeNull();
  fetch.mockResolvedValue(json([]));
  await poll();
  expect(toggle()).toBeNull();
  fetch.mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  await poll();
  expect(toggle()).not.toBeNull();
  fetch.mockResolvedValue(json([], 503));
  await poll();
  expect(toggle()).toBeNull();
});

test("leaves the dots alone without a terminal task and does not poll", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await render();
  expect(toggle()).toBeNull();
  await poll();
  expect(fetch).not.toHaveBeenCalled();
});

test("uses the app's existing terminal modal callback without polling", async () => {
  const fetch = vi.fn();
  const onWatch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(<StelisProvider url="http://stelis.test">
    <Chat bot="notes" entries={[]} catchingUp={false} thinking onWatch={onWatch} open />
  </StelisProvider>);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  expect(toggle()?.getAttribute("aria-label")).toBe("terminal");
  expect(toggle()?.querySelector("svg")).not.toBeNull();
  await click(toggle());
  expect(onWatch).toHaveBeenCalledOnce();
  expect(rows()).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

const dispatch = (position: number, taskId: string, chatId: string, workflowId?: string) => ({
  ...envelope(position, TaskDispatched.name, {
    taskId, taskType: workflowId ? WORKFLOW_STEP_TASK_TYPE : BOT_SESSION_TASK_TYPE,
    input: workflowId ? { workflow: "changeTemplate", command: `echo ${taskId}`, cwd: "/cookbook" } : {},
  }), correlationId: chatId, workflowId,
});

test("discovers this chat's completed workflow terminals and lets the user inspect any of them", async () => {
  const fetch = vi.fn().mockResolvedValue(json([
    { taskId: "bot", status: "exited" },
    { taskId: "worker", status: "exited" },
    { taskId: "checks", status: "exited" },
    { taskId: "other-bot-worker", status: "running" },
  ]));
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(<StelisProvider url="http://stelis.test">
    <Chat bot="notes" chatId="chat" entries={[]} catchingUp={false} open />
  </StelisProvider>);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await act(async () => {
    MockEventSource.last.deliver(
      dispatch(1, "bot", "chat"),
      dispatch(2, "worker", "chat", "workflow"),
      dispatch(3, "other-bot-worker", "other-chat", "other-workflow"),
      dispatch(4, "checks", "chat", "workflow"),
      dispatch(5, "pruned-terminal", "chat", "old-workflow"),
    );
    MockEventSource.last.caughtUp();
  });
  await poll();
  expect(document.querySelector(".stelis-chat-typing")).toBeNull();
  expect(toggle()?.textContent).toBe("3 sessions finished");
  await click(toggle());
  expect(rows().map(row => row.textContent)).toEqual(["Ran Bot session", "Ran echo worker", "Ran echo checks"]);
  expect(rows().map(row => row.className)).toEqual(["", "", ""]);
  await click(rows()[1]);
  expect(terminal("data-terminal")).toBe("worker");
  expect(terminal("data-running")).toBe("false");
  expect(modal()?.querySelector("header")?.textContent).toContain("changeTemplate · step 1 · exited");
  await click(modal()!.querySelector("summary"));
  expect(modal()?.querySelector("details")?.open).toBe(true);
  expect(modal()?.querySelector("pre")?.textContent).toBe("echo worker");
  expect(modal()?.querySelector("details")?.textContent).toContain("/cookbook");
  await click(modal()!.querySelector('[aria-label="close terminal"]'));
  await click(rows()[0]);
  expect(terminal("data-terminal")).toBe("bot");
});

test("adds workflow steps to the expanded list and follows the open session's status", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "bot", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(<StrictMode><StelisProvider url="http://stelis.test">
    <Chat bot="notes" chatId="chat" entries={[]} catchingUp={false} thinking terminalTaskId="bot" open />
  </StelisProvider></StrictMode>);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await click(toggle());
  await act(async () => {
    MockEventSource.last.deliver(dispatch(1, "bot", "chat"), dispatch(2, "worker", "chat", "workflow"));
    MockEventSource.last.caughtUp();
  });
  await poll();
  expect(rows()).toHaveLength(1);
  expect(toggle()?.textContent).toBe("1 session running");
  fetch.mockResolvedValue(json([{ taskId: "bot", status: "running" }, { taskId: "worker", status: "running" }]));
  await poll();
  expect(rows().map(row => row.textContent)).toEqual(["Running Bot session", "Running echo worker"]);
  expect(rows().map(row => row.className)).toEqual(["running", "running"]);
  expect(toggle()?.textContent).toBe("2 sessions running");
  await click(rows()[1]);
  expect(terminal("data-terminal")).toBe("worker");
  expect(terminal("data-running")).toBe("true");
  fetch.mockResolvedValue(json([{ taskId: "bot", status: "running" }, { taskId: "worker", status: "exited" }]));
  await poll();
  expect(terminal("data-terminal")).toBe("worker");
  expect(terminal("data-running")).toBe("false");
  expect(rows().map(row => row.className)).toEqual(["running", ""]);
  expect(toggle()?.textContent).toBe("1 session running");
});
