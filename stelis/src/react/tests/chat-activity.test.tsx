// @vitest-environment happy-dom

import { act, StrictMode, useState } from "react";
import { Storage } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { click, mount, type Mounted } from "../../../test/helpers/react.js";
import { Chat, StelisProvider } from "../index.js";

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
const shortcut = () => document.querySelector(".stelis-chat-activity button");
const modal = () => document.querySelector<HTMLDialogElement>(".stelis-chat-terminal-modal");
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(1_000); });

async function render(taskId?: string) {
  mounted = await mount(<StrictMode><StelisProvider url="http://stelis.test">
    <Chat bot="notes" entries={[]} catchingUp={false} thinking terminalTaskId={taskId} open />
  </StelisProvider></StrictMode>);
  await click(mounted.container.querySelector(".stelis-chat-bot-row"));
}

test("waits for this task's terminal, then opens it beside the dots and closes the modal", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "other-bot", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  await render("notes/task");
  expect(shortcut()).toBeNull();
  expect(document.querySelectorAll(".stelis-chat-typing span")).toHaveLength(3);
  fetch.mockResolvedValue(json([{ taskId: "notes/task", status: "running" }]));
  await poll();
  expect(fetch.mock.calls[0][0]).toBe("http://stelis.test/api/runs");
  expect(shortcut()?.getAttribute("aria-label")).toBe("terminal");
  expect(shortcut()?.querySelector("svg")).not.toBeNull();
  await click(shortcut());
  expect(modal()?.open).toBe(true);
  // StrictMode closes and reopens the dialog; browsers queue that first close event.
  await act(async () => { modal()!.dispatchEvent(new Event("close")); });
  expect(modal()?.open).toBe(true);
  expect(modal()?.querySelector("[data-terminal]")?.getAttribute("data-terminal")).toBe("notes/task");
  expect(modal()?.querySelector("[data-terminal]")?.getAttribute("data-running")).toBe("true");
  await click(modal()!.querySelector('[aria-label="close terminal"]'));
  expect(modal()).toBeNull();
  await click(shortcut());
  await act(async () => { modal()!.dispatchEvent(new Event("cancel")); });
  expect(modal()).toBeNull();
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
  await click(shortcut());
  fetch.mockResolvedValue(json([{ taskId: "task", status: "exited" }]));
  await click(mounted.container.querySelector("#finish"));
  expect(shortcut()).toBeNull();
  expect(modal()?.open).toBe(true);
  expect(modal()?.querySelector("[data-terminal]")?.getAttribute("data-running")).toBe("false");
  await click(modal()!.querySelector("button"));
  const calls = fetch.mock.calls.length;
  await poll();
  expect(fetch).toHaveBeenCalledTimes(calls);
});

test("hides the shortcut when the terminal disappears or the runs endpoint fails", async () => {
  const fetch = vi.fn().mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  vi.stubGlobal("fetch", fetch);
  await render("task");
  expect(shortcut()).not.toBeNull();
  fetch.mockResolvedValue(json([]));
  await poll();
  expect(shortcut()).toBeNull();
  fetch.mockResolvedValue(json([{ taskId: "task", status: "running" }]));
  await poll();
  expect(shortcut()).not.toBeNull();
  fetch.mockResolvedValue(json([], 503));
  await poll();
  expect(shortcut()).toBeNull();
});

test("leaves the dots alone without a terminal task and does not poll", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await render();
  expect(shortcut()).toBeNull();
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
  await click(shortcut());
  expect(onWatch).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
