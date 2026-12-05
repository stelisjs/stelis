import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OpenChannel, OpenChatWindow } from "stelisjs/events";
import { afterEach, expect, test, vi } from "vitest";
import { openAssistant } from "../../ui/job-search/handlers.ts";
import { NavRail } from "../../ui/job-search/NavRail.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sent = vi.hoisted(() => [] as [string, unknown][]);

vi.mock("../../ui/job-search/store.ts", () => ({
  useStore: <Selected,>(
    select: (current: { page: string; assistantChannel?: string }) => Selected,
  ) => select({ page: "jobs" }),
  useCommands: () =>
    new Proxy(
      {},
      {
        get: (_, name: string) => (payload: unknown) => {
          sent.push([name, payload]);
        },
      },
    ),
}));

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  sent.length = 0;
  document.body.innerHTML = "";
});

test("Assistant opens the assistant's direct message", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<NavRail />));

  await act(async () =>
    (
      container.querySelector('[aria-label="Assistant"]') as HTMLElement
    ).click(),
  );
  expect(sent).toEqual([["OpenAssistant", {}]]);

  const sendCommand = vi.fn(async (command: { type: string }) =>
    command.type === OpenChannel.name
      ? { status: "done", result: { channelId: "dm-1" } }
      : { status: "done" },
  );
  await openAssistant.handler(
    { type: "OpenAssistant", payload: {} } as never,
    { sendCommand, emit: vi.fn(), query: vi.fn() } as never,
  );
  expect(sendCommand.mock.calls.map(([command]) => command)).toEqual([
    OpenChannel.create({ bot: "assistant" }),
    OpenChatWindow.create({ channel: "dm-1" }),
  ]);
});

test("Assistant opens the assistant's direct message it already has", async () => {
  const sendCommand = vi.fn(async (_: unknown) => ({ status: "done" }));
  await openAssistant.handler(
    { type: "OpenAssistant", payload: { channel: "dm-1" } } as never,
    { sendCommand, emit: vi.fn(), query: vi.fn() } as never,
  );
  expect(sendCommand.mock.calls.map(([command]) => command)).toEqual([
    OpenChatWindow.create({ channel: "dm-1" }),
  ]);
});
