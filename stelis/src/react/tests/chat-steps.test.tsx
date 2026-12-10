// @vitest-environment happy-dom

import { chatRoot } from "./chat-test-root.js";
import { Storage } from "happy-dom";
import { act } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  MockWebSocket,
  envelope,
} from "../../../test/helpers/mock-web-socket.js";
import {
  click,
  mount,
  settle,
  type Mounted,
} from "../../../test/helpers/react.js";
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import { Chat, StelisProvider } from "../index.js";
import { systemRequest } from "./system-fetch.js";

let mounted: Mounted | undefined;
const bot = {
  id: "chef",
  name: "Chef",
  template: "claude",
  config: {},
  version: 1,
};
beforeEach(() => {
  MockWebSocket.install();
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const type = systemRequest(url)?.type;
      if (type === "stelis.ListBots") {
        return Response.json({ bots: [bot] });
      }
      if (type === "stelis.ListDynamicBotTemplates") {
        return Response.json({ templates: [] });
      }
      return Response.json({ status: "idle", queuedMessageIds: [] });
    }),
  );
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

const inChat = (
  seq: number,
  type: string,
  payload: unknown,
  kind: "event" | "command" = "event",
  origin = "test",
) => ({ ...envelope(seq, type, payload), kind, origin, correlationId: "book" });

const cli = (seq: number, command: string) =>
  inChat(seq, "stelis.ExecuteCliCommand", { command }, "command");

const session = (seq: number, origin: string) =>
  inChat(seq, "stelis.RunAgentSession", {}, "command", origin);

const handled = (seq: number, step: number, result: Record<string, unknown>) =>
  inChat(seq, "stelis.CommandHandled", {
    commandId: `e-${step}`,
    command: "stelis.ExecuteCliCommand",
    result,
  });

const failed = (seq: number, step: number, reason: string) =>
  inChat(seq, "stelis.CommandFailed", {
    commandId: `e-${step}`,
    command: "stelis.ExecuteCliCommand",
    reason,
  });

const reply = (seq: number, content: string) =>
  envelope(seq, "stelis.ChannelMessageSent", {
    channelId: "book",
    authorId: bot.id,
    messageId: `reply-${seq}`,
    content,
    mentions: [],
  });

async function openChat(...events: ReturnType<typeof envelope>[]) {
  mounted = await mount(
    <StelisProvider url="http://stelis.test">
      <Chat dynamicBots open />
    </StelisProvider>,
  );
  await act(async () => {
    MockWebSocket.last.deliver(
      envelope(1, "stelis.DynamicBotCreated", bot),
      envelope(2, "stelis.ChannelOpened", {
        channelId: "book",
        name: bot.id,
        bots: [{ bot: bot.id, notify: "all" }],
        direct: true,
      }),
      envelope(3, "stelis.ChannelMessageReceived", {
        channelId: "book",
        messageId: "request",
        content: "Add soup",
        mentions: [],
      }),
      envelope(4, "stelis.RunStarted", {
        runId: "cook",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { channelId: "book" },
      }),
      ...events,
    );
    MockWebSocket.last.caughtUp();
  });
  await settle();
  await click(chatRoot().querySelector(".stelis-chat-bot-row"));
}

async function deliver(...events: ReturnType<typeof envelope>[]) {
  await act(async () => {
    MockWebSocket.last.deliver(...events);
  });
  await settle();
}

const steps = () => [
  ...chatRoot().querySelectorAll('[role="log"] .stelis-chat-step'),
];

const triggerOf = (step: Element | undefined) =>
  step?.querySelector('[data-slot="trace-collapsible-trigger"]') ?? null;

const lines = () =>
  steps().map((step) => {
    const line = step.querySelector('[data-slot="trace-line"]')!;
    return {
      title: line.textContent,
      status: line.getAttribute("data-status") ?? undefined,
      open: triggerOf(step)?.getAttribute("aria-expanded") === "true",
    };
  });

const detailOf = (step: Element | undefined) => ({
  error: step?.querySelector("p")?.textContent,
  output: [...(step?.querySelectorAll("li") ?? [])].map((row) => ({
    text: row.textContent,
    muted: !row.className.includes("text-foreground"),
  })),
});

const conversation = () =>
  [
    ...chatRoot().querySelectorAll(
      '[role="log"] :is(.stelis-chat-note, .stelis-chat-step [data-slot="trace-line"])',
    ),
  ].map((shown) => {
    if (shown.tagName === "ARTICLE") {
      return [...shown.querySelectorAll("p")]
        .map((line) => line.textContent)
        .join("\n");
    }
    return shown.matches(".stelis-chat-note")
      ? shown.querySelector(".stelis-chat-note-bubble")?.textContent
      : shown.textContent;
  });

test("a command that runs for the chat is a closed running line where it started, and reads as ran once it ends", async () => {
  await openChat(cli(5, "pnpm lint"), reply(6, "Linting now"));
  expect(lines()).toEqual([
    { title: "Running pnpm lint", status: "running", open: false },
  ]);
  expect(triggerOf(steps()[0])).toBeNull();
  expect(conversation()).toEqual([
    "Add soup",
    "Running pnpm lint",
    "Linting now",
  ]);

  const output = Array.from({ length: 30 }, (_, at) => `checked ${at + 1}`);
  await deliver(
    handled(7, 5, { runId: "lint", exitCode: 0, output: output.join("\n") }),
  );
  expect(lines()).toEqual([
    { title: "Ran pnpm lint", status: undefined, open: false },
  ]);
  expect(conversation()).toEqual(["Add soup", "Ran pnpm lint", "Linting now"]);

  await click(triggerOf(steps()[0]));
  expect(lines()[0]?.open).toBe(true);
  expect(detailOf(steps()[0])).toEqual({
    error: undefined,
    output: output.slice(-20).map((text) => ({ text, muted: false })),
  });
});

test("a session reads as the session of the command whose handler started it", async () => {
  await openChat(session(5, "handler:Implement"), session(6, "api"));
  expect(lines()).toEqual([
    {
      title: "Running the Implement session",
      status: "running",
      open: false,
    },
    { title: "Running a session", status: "running", open: false },
  ]);

  await deliver(
    handled(7, 5, {
      outcome: "done",
      sessionId: "s",
      runId: "implement",
      message: "Added the soup recipe.",
    }),
  );
  expect(lines()[0]).toEqual({
    title: "Ran the Implement session",
    status: undefined,
    open: false,
  });
  await click(triggerOf(steps()[0]));
  expect(detailOf(steps()[0]).output).toEqual([
    { text: "Added the soup recipe.", muted: false },
  ]);
});

test("a command that fails is a closed error line that opens to the full error and the output, with the lines from node_modules muted", async () => {
  const error =
    "TypeError: Cannot read properties of undefined (reading 'email')";
  await openChat(cli(5, "pnpm prisma db seed"));
  await deliver(
    failed(
      6,
      5,
      [
        error,
        "    at seedUsers (prisma/seed.ts:27:19)",
        "    at run (node_modules/tsx/dist/loader.js:1:1)",
      ].join("\n"),
    ),
  );
  expect(lines()).toEqual([
    { title: `Failed: ${error}`, status: "error", open: false },
  ]);

  await click(triggerOf(steps()[0]));
  expect(detailOf(steps()[0])).toEqual({
    error,
    output: [
      { text: "    at seedUsers (prisma/seed.ts:27:19)", muted: false },
      { text: "    at run (node_modules/tsx/dist/loader.js:1:1)", muted: true },
    ],
  });
});

test("a command that exits with another code than 0 without failing its command is an error line", async () => {
  await openChat(cli(5, "pnpm test"));
  await deliver(
    handled(6, 5, { runId: "test", exitCode: 1, output: "1 failed" }),
  );
  expect(lines()).toEqual([
    { title: "Failed: Exited with code 1.", status: "error", open: false },
  ]);
  await click(triggerOf(steps()[0]));
  expect(detailOf(steps()[0])).toEqual({
    error: "Exited with code 1.",
    output: [{ text: "1 failed", muted: false }],
  });
});
