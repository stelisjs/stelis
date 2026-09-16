// @vitest-environment happy-dom

import { act, StrictMode, useState } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, type Mounted } from "../../../test/helpers/react.js";
import {
  BOT_SESSION_TASK_TYPE,
  Chat,
  StelisProvider,
  TaskDispatched,
  TaskClaimed,
  TaskSucceeded,
  TaskFailed,
  WORKFLOW_STEP_TASK_TYPE,
} from "../index.js";

vi.mock("../terminal.js", () => ({
  SessionTerminal: ({ taskId, running }: { taskId: string; running: boolean }) => (
    <div data-terminal={taskId} data-running={running} />
  ),
}));

let mounted: Mounted | undefined;
beforeEach(() => {
  MockEventSource.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.useFakeTimers();
  vi.setSystemTime(600_000);
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const json = (runs: { taskId: string; status: string; uptimeMs?: number }[], status = 200) => ({
  ok: status === 200,
  status,
  json: async () => ({ runs }),
});
const watchButton = () =>
  document.querySelector('.stelis-chat-session-sidebar [aria-label="terminal"]');
const rows = () => [...document.querySelectorAll(".stelis-chat-sessions button")];
const modal = () => document.querySelector<HTMLDialogElement>(".stelis-chat-terminal-modal");
const terminal = (attribute: "data-terminal" | "data-running") =>
  modal()?.querySelector("[data-terminal]")?.getAttribute(attribute);
const poll = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
const openSession = async () => {
  await click(rows()[0]);
};

async function render(taskId?: string) {
  mounted = await mount(
    <StrictMode>
      <StelisProvider url="http://stelis.test">
        <Chat bot="notes" entries={[]} catchingUp={false} thinking terminalTaskId={taskId} open />
      </StelisProvider>
    </StrictMode>,
  );
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
}

test("lists this task's terminal in the sidebar and opens it in a nested modal", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "other-bot", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  await render("notes/task");
  expect(rows()).toHaveLength(0);
  expect(document.querySelectorAll(".stelis-chat-session-empty")).toHaveLength(1);
  expect(document.querySelectorAll(".stelis-chat-typing span")).toHaveLength(3);
  fetch.mockResolvedValue(json([{ taskId: "notes/task", status: "running", uptimeMs: 120_000 }]));
  await poll();
  expect(fetch.mock.calls[0][0]).toBe("http://stelis.test/api/runs");
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(1);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(0);
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Started 2 minutes ago"],
  );
  expect(rows()[0]!.querySelector("svg")).not.toBeNull();
  expect(document.querySelectorAll(".stelis-chat-session-sidebar h3")).toHaveLength(0);
  expect(modal()).toBeNull();
  await click(rows()[0]);
  expect(modal()?.open).toBe(true);
  // StrictMode closes and reopens the dialog; browsers queue that first close event.
  await act(async () => {
    modal()!.dispatchEvent(new Event("close"));
  });
  expect(modal()?.open).toBe(true);
  expect(modal()?.querySelector("select")).toBeNull();
  expect(modal()?.querySelector("header")?.textContent).toContain("Bot session · running");
  expect(terminal("data-terminal")).toBe("notes/task");
  expect(terminal("data-running")).toBe("true");
  await click(modal()!.querySelector('[aria-label="close terminal"]'));
  expect(modal()).toBeNull();
  expect(rows()).toHaveLength(1);
  await click(rows()[0]);
  await act(async () => {
    modal()!.dispatchEvent(new Event("cancel"));
  });
  expect(modal()).toBeNull();
  expect(document.querySelector<HTMLDialogElement>(".stelis-chat-panel")?.open).toBe(true);
});

test("keeps the opened terminal after work finishes and stops polling when dismissed", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  function App() {
    const [thinking, setThinking] = useState(true);
    return (
      <StelisProvider url="http://stelis.test">
        <button id="finish" onClick={() => setThinking(false)}>
          finish
        </button>
        <Chat
          bot="notes"
          entries={[]}
          catchingUp={false}
          thinking={thinking}
          terminalTaskId={thinking ? "task" : undefined}
          open
        />
      </StelisProvider>
    );
  }
  mounted = await mount(<App />);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await openSession();
  fetch.mockResolvedValue(json([{ taskId: "task", status: "exited" }]));
  await click(mounted.container.querySelector("#finish"));
  expect(rows()).toHaveLength(0);
  expect(modal()?.open).toBe(true);
  expect(terminal("data-running")).toBe("false");
  await click(modal()!.querySelector("button"));
  const calls = fetch.mock.calls.length;
  await poll();
  expect(fetch).toHaveBeenCalledTimes(calls);
});

test("removes session rows when the terminal disappears or the runs endpoint fails", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  await render("task");
  expect(rows()).toHaveLength(1);
  fetch.mockResolvedValue(json([]));
  await poll();
  expect(rows()).toHaveLength(0);
  fetch.mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  await poll();
  expect(rows()).toHaveLength(1);
  fetch.mockResolvedValue(json([], 503));
  await poll();
  expect(rows()).toHaveLength(0);
  expect(document.querySelector('.stelis-chat-session-sidebar [role="alert"]')?.textContent).toBe(
    "Could not load sessions. Retrying…",
  );
});

test("leaves the dots alone without a terminal task and does not poll", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await render();
  expect(rows()).toHaveLength(0);
  await poll();
  expect(fetch).not.toHaveBeenCalled();
});

test("hides typing while waiting for a reply, keeps session status live, and resumes typing afterward", async () => {
  let waitingForMessage = false;
  let statusOk = true;
  const runs = [{ taskId: "bot", status: "running" }];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/api/runs")
        ? json(runs)
        : {
            ok: statusOk,
            status: statusOk ? 200 : 503,
            json: async () => ({ waitingForMessage, running: "bot" }),
          },
    ),
  );
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        bot="notes"
        chatId="chat"
        entries={[]}
        catchingUp={false}
        thinking
        terminalTaskId="bot"
        open
      />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  expect(document.querySelector(".stelis-chat-typing")).not.toBeNull();
  waitingForMessage = true;
  await poll();
  expect(document.querySelector(".stelis-chat-typing")).toBeNull();
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Waiting for your reply");
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(1);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(0);
  await openSession();
  expect(rows()[0]?.querySelector(".stelis-chat-session-label")?.textContent).toBe("Started");
  expect(modal()?.querySelector("header")?.textContent).toContain("Bot session · waiting");
  expect(terminal("data-running")).toBe("true");
  await act(async () => {
    MockEventSource.last.deliver(
      dispatch(1, "bot", "chat"),
      dispatch(2, "worker", "chat", "workflow"),
    );
    MockEventSource.last.caughtUp();
  });
  runs.push({ taskId: "worker", status: "running" });
  await poll();
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(2);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(0);
  expect(rows()[0]?.querySelector(".stelis-chat-session-label")?.textContent).toBe(
    "Started 10 minutes ago",
  );
  waitingForMessage = false;
  await poll();
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(2);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(0);
  expect(modal()?.querySelector("header")?.textContent).toContain("Bot session · running");
  waitingForMessage = true;
  runs.pop();
  runs[0]!.status = "exited";
  await poll();
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(0);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(1);
  expect(terminal("data-terminal")).toBe("bot");
  expect(modal()?.querySelector("header")?.textContent).toContain("Bot session · exited");
  waitingForMessage = false;
  await poll();
  expect(document.querySelectorAll(".stelis-chat-typing span")).toHaveLength(3);
  waitingForMessage = true;
  await poll();
  statusOk = false;
  await poll();
  expect(document.querySelector(".stelis-chat-typing")).toBeNull();
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(0);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(1);
});

test("uses the app's existing terminal modal callback without polling", async () => {
  const fetch = vi.fn();
  const onWatch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" entries={[]} catchingUp={false} thinking onWatch={onWatch} open />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  expect(watchButton()?.getAttribute("aria-label")).toBe("terminal");
  expect(watchButton()?.querySelector("svg")).not.toBeNull();
  await click(watchButton());
  expect(onWatch).toHaveBeenCalledOnce();
  expect(rows()).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

const dispatch = (position: number, taskId: string, chatId: string, workflowId?: string) => ({
  ...envelope(position, TaskDispatched.name, {
    taskId,
    taskType: workflowId ? WORKFLOW_STEP_TASK_TYPE : BOT_SESSION_TASK_TYPE,
    input: workflowId
      ? { workflow: "changeTemplate", command: `echo ${taskId}`, cwd: "/cookbook" }
      : {},
  }),
  correlationId: chatId,
  workflowId,
});

test("discovers this chat's completed workflow terminals and lets the user inspect any of them", async () => {
  const fetch = vi.fn().mockResolvedValue(
    json([
      { taskId: "bot", status: "exited" },
      { taskId: "worker", status: "exited" },
      { taskId: "checks", status: "exited" },
      { taskId: "other-bot-worker", status: "running" },
    ]),
  );
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" chatId="chat" entries={[]} catchingUp={false} open />
    </StelisProvider>,
  );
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
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(0);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(3);
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Completed", "Completed", "Completed"],
  );
  expect(rows().map((row) => row.querySelector("code")?.textContent)).toEqual([
    "echo checks",
    "echo worker",
    undefined,
  ]);
  expect(rows().map((row) => row.className)).toEqual(["", "", ""]);
  await click(rows()[1]);
  expect(terminal("data-terminal")).toBe("worker");
  expect(terminal("data-running")).toBe("false");
  expect(modal()?.querySelector("header")?.textContent).toContain(
    "changeTemplate · step 1 · exited",
  );
  await click(modal()!.querySelector("summary"));
  expect(modal()?.querySelector("details")?.open).toBe(true);
  expect(modal()?.querySelector("pre")?.textContent).toBe("echo worker");
  expect(modal()?.querySelector("details")?.textContent).toContain("/cookbook");
  await click(modal()!.querySelector('[aria-label="close terminal"]'));
  await click(rows()[2]);
  expect(terminal("data-terminal")).toBe("bot");
});

test("runs that reopen the bot's conversation are listed as one session, the latest", async () => {
  const fetch = vi.fn().mockResolvedValue(
    json([
      { taskId: "first", status: "exited" },
      { taskId: "second", status: "exited" },
      { taskId: "worker", status: "exited" },
      { taskId: "third", status: "running" },
    ]),
  );
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" chatId="chat" entries={[]} catchingUp={false} open />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  const reopened = (position: number, taskId: string) => ({
    ...envelope(position, TaskDispatched.name, {
      taskId,
      taskType: BOT_SESSION_TASK_TYPE,
      input: { reopen: true },
    }),
    correlationId: "chat",
  });
  await act(async () => {
    MockEventSource.last.deliver(
      dispatch(1, "first", "chat"),
      dispatch(2, "worker", "chat", "workflow"),
      reopened(3, "second"),
      reopened(4, "third"),
    );
    MockEventSource.last.caughtUp();
  });
  await poll();
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(1);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(1);
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Started 9 minutes ago", "Completed"],
  );
  await click(rows()[0]);
  expect(terminal("data-terminal")).toBe("third");
});

test("adds workflow steps to the sidebar and follows the open session's status", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "bot", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(
    <StrictMode>
      <StelisProvider url="http://stelis.test">
        <Chat
          bot="notes"
          chatId="chat"
          entries={[]}
          catchingUp={false}
          thinking
          terminalTaskId="bot"
          open
        />
      </StelisProvider>
    </StrictMode>,
  );
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await act(async () => {
    MockEventSource.last.deliver(
      dispatch(1, "bot", "chat"),
      dispatch(2, "worker", "chat", "workflow"),
    );
    MockEventSource.last.caughtUp();
  });
  await poll();
  expect(rows()).toHaveLength(1);
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(1);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(0);
  fetch.mockResolvedValue(
    json([
      { taskId: "bot", status: "running" },
      { taskId: "worker", status: "running" },
    ]),
  );
  await poll();
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Started 10 minutes ago", "Started 10 minutes ago"],
  );
  expect(rows().map((row) => row.className)).toEqual(["running", "running"]);
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(2);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(0);
  await click(rows()[0]);
  expect(terminal("data-terminal")).toBe("worker");
  expect(terminal("data-running")).toBe("true");
  fetch.mockResolvedValue(
    json([
      { taskId: "bot", status: "exited" },
      { taskId: "worker", status: "running" },
    ]),
  );
  await poll();
  expect(terminal("data-terminal")).toBe("worker");
  expect(terminal("data-running")).toBe("true");
  expect(rows().map((row) => row.className)).toEqual(["running", ""]);
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Started 10 minutes ago", "Completed"],
  );
  expect(rows().filter((row) => row.classList.contains("running"))).toHaveLength(1);
  expect(rows().filter((row) => !row.classList.contains("running"))).toHaveLength(1);
  fetch.mockResolvedValue(
    json([
      { taskId: "bot", status: "exited" },
      { taskId: "worker", status: "exited" },
    ]),
  );
  await poll();
  expect(terminal("data-running")).toBe("false");
  expect(rows().map((row) => row.className)).toEqual(["", ""]);
});

test("dismissing a terminal keeps the chat modal open", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json([{ taskId: "task", status: "running" }])));
  const onOpenChange = vi.fn();
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat
        bot="notes"
        entries={[]}
        catchingUp={false}
        terminalTaskId="task"
        onOpenChange={onOpenChange}
      />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector(".stelis-chat-launcher"));
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await openSession();
  onOpenChange.mockClear();
  await act(async () => {
    modal()!.dispatchEvent(new Event("cancel", { cancelable: true }));
  });
  expect(modal()).toBeNull();
  expect(document.querySelector<HTMLDialogElement>(".stelis-chat-panel")?.open).toBe(true);
  expect(onOpenChange).not.toHaveBeenCalled();
});

test("orders sessions by start time and updates elapsed labels from lifecycle events", async () => {
  const fetch = vi.fn().mockResolvedValue(
    json([
      { taskId: "bot", status: "running" },
      { taskId: "worker", status: "running" },
    ]),
  );
  vi.stubGlobal("fetch", fetch);
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat bot="notes" chatId="chat" entries={[]} catchingUp={false} open />
    </StelisProvider>,
  );
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
  await act(async () => {
    MockEventSource.last.deliver(
      dispatch(1, "bot", "chat"),
      { ...envelope(2, TaskClaimed.name, { taskId: "bot" }), timestamp: new Date(120_000) },
      { ...dispatch(3, "worker", "chat", "workflow"), timestamp: new Date(240_000) },
    );
    MockEventSource.last.caughtUp();
  });
  await poll();
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Started 6 minutes ago", "Started 8 minutes ago"],
  );
  await click(rows()[0]);
  expect(terminal("data-terminal")).toBe("worker");
  fetch.mockResolvedValue(
    json([
      { taskId: "bot", status: "exited" },
      { taskId: "worker", status: "exited" },
    ]),
  );
  await act(async () => {
    MockEventSource.last.deliver(
      {
        ...envelope(4, TaskFailed.name, { taskId: "worker", data: {} }),
        timestamp: new Date(480_000),
      },
      {
        ...envelope(5, TaskSucceeded.name, { taskId: "bot", data: {} }),
        timestamp: new Date(540_000),
      },
    );
  });
  await poll();
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Completed 2 minutes ago", "Completed 1 minute ago"],
  );
  expect(rows().map((row) => row.className)).toEqual(["", ""]);
  expect(terminal("data-running")).toBe("false");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(rows().map((row) => row.querySelector(".stelis-chat-session-label")?.textContent)).toEqual(
    ["Completed 3 minutes ago", "Completed 2 minutes ago"],
  );
});
